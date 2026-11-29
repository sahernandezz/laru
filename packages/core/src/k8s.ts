/**
 * What the checkouts' Kubernetes manifests and Helm charts declare, read as YAML and never applied: each workload with
 * its containers (image, ports, environment), the Services and Ingresses in front of them and the ConfigMaps they read.
 * A chart's templates are filled from its values.yaml, best effort: what only an install says (a `--set`, a lookup in
 * the cluster) is left out. The deployment diagram draws it, and an env can run it as a compose (`k8sCompose`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse, parseAllDocuments, stringify } from 'yaml';
import type { Workspace } from './workspace.ts';

export type K8sKind = 'Deployment' | 'StatefulSet' | 'DaemonSet' | 'Service' | 'Ingress' | 'ConfigMap';
export interface K8sContainer {
  name: string; image: string; ports: number[];
  /** what its manifest writes as is */
  env: Record<string, string>;
  /** a variable a ConfigMap's key gives: name → [ConfigMap, key] */
  fromConfig: Record<string, [string, string]>;
  /** a variable a Secret gives: its value is never in the manifests */
  secrets: string[];
  /** every key of these ConfigMaps and Secrets (`envFrom`) */
  configMaps: string[]; secretSets: string[];
  command?: string[]; args?: string[];
  /** it answers HTTP: a probe asks it by HTTP, or a port of its is named so */
  http?: boolean;
}
export interface K8sObject {
  repo: string;
  /** the file, from the root of its checkout (a chart's template) */
  file: string;
  kind: K8sKind; name: string; namespace: string;
  /** the chart it was rendered from */
  chart?: string;
  /** a workload's pod labels; a Service's selector */
  labels: Record<string, string>;
  containers?: K8sContainer[]; replicas?: number;
  ports?: Array<{ port: number; target?: number | string }>;
  data?: Record<string, string>;
  /** an Ingress: its hosts and the Services it sends to */
  hosts?: string[]; backends?: string[];
}
export const WORKLOADS = new Set<K8sKind>(['Deployment', 'StatefulSet', 'DaemonSet']);
const KINDS = new Set<string>([...WORKLOADS, 'Service', 'Ingress', 'ConfigMap']);

const strs = (o: any): Record<string, string> => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && typeof v !== 'object').map(([k, v]) => [k, String(v)])) : {});
const words = (v: any): string[] | undefined => (Array.isArray(v) ? v.map(String) : undefined);

function container(c: any): K8sContainer {
  const out: K8sContainer = { name: String(c?.name ?? ''), image: String(c?.image ?? ''), ports: [], env: {}, fromConfig: {}, secrets: [], configMaps: [], secretSets: [] };
  for (const p of c?.ports ?? []) if (Number(p?.containerPort)) { out.ports.push(Number(p.containerPort)); if (/^http/i.test(String(p.name ?? ''))) out.http = true; }
  for (const e of c?.env ?? []) {
    if (!e?.name) continue;
    if (e.valueFrom?.secretKeyRef) out.secrets.push(String(e.name));
    else if (e.valueFrom?.configMapKeyRef) out.fromConfig[e.name] = [String(e.valueFrom.configMapKeyRef.name), String(e.valueFrom.configMapKeyRef.key)];
    else if (e.value !== undefined && e.value !== null) out.env[e.name] = String(e.value);
  }
  for (const f of c?.envFrom ?? []) { if (f?.configMapRef?.name) out.configMaps.push(String(f.configMapRef.name)); if (f?.secretRef?.name) out.secretSets.push(String(f.secretRef.name)); }
  if ([c?.readinessProbe, c?.livenessProbe, c?.startupProbe].some((p) => p?.httpGet)) out.http = true;
  const command = words(c?.command), args = words(c?.args);
  return { ...out, ...(command ? { command } : {}), ...(args ? { args } : {}) };
}

function object(x: any, repo: string, file: string, chart?: string): K8sObject | null {
  if (!x || typeof x !== 'object' || !KINDS.has(x.kind) || !x.metadata?.name) return null;
  const base = { repo, file, kind: x.kind as K8sKind, name: String(x.metadata.name), namespace: String(x.metadata.namespace ?? 'default'), ...(chart ? { chart } : {}) };
  const spec = x.spec ?? {};
  if (x.kind === 'ConfigMap') return { ...base, labels: {}, data: strs(x.data) };
  if (x.kind === 'Service') return { ...base, labels: strs(spec.selector), ports: (spec.ports ?? []).filter((p: any) => Number(p?.port)).map((p: any) => ({ port: Number(p.port), ...(p.targetPort !== undefined ? { target: /^\d+$/.test(String(p.targetPort)) ? Number(p.targetPort) : String(p.targetPort) } : {}) })) };
  if (x.kind === 'Ingress') {
    // networking.k8s.io/v1 says `service.name`; v1beta1, `serviceName`
    const to = (b: any) => b?.service?.name ?? b?.serviceName;
    const rules = Array.isArray(spec.rules) ? spec.rules : [];
    return { ...base, labels: {}, hosts: rules.map((r: any) => r?.host).filter(Boolean).map(String), backends: [...new Set([to(spec.defaultBackend ?? spec.backend), ...rules.flatMap((r: any) => (r?.http?.paths ?? []).map((p: any) => to(p?.backend)))].filter(Boolean).map(String))] };
  }
  const pod = spec.template?.spec ?? {};
  return { ...base, labels: strs(spec.template?.metadata?.labels ?? spec.selector?.matchLabels), ...(Number(spec.replicas) >= 0 && spec.replicas !== undefined ? { replicas: Number(spec.replicas) } : {}), containers: (Array.isArray(pod.containers) ? pod.containers : []).map(container).filter((c: K8sContainer) => c.image) };
}

/** The objects of one manifest file: every document of it, and the items of a `List`; a document that does not parse says nothing. */
export function parseK8s(text: string, repo = '', file = '', chart?: string): K8sObject[] {
  const out: K8sObject[] = [];
  for (const d of parseAllDocuments(text) as Array<ReturnType<typeof parseAllDocuments>[number] & { errors: unknown[]; toJS(): unknown }>) {
    if (d.errors?.length) continue;
    const o = d.toJS();
    for (const x of o?.kind === 'List' && Array.isArray(o.items) ? o.items : [o]) { const k = object(x, repo, file, chart); if (k) out.push(k); }
  }
  return out;
}

// ---------- Helm, best effort ----------
type Tpl = { t: 'text'; s: string } | { t: 'out'; e: string } | { t: 'if' | 'with' | 'range'; e: string; body: Tpl[]; other: Tpl[] };
interface Scope { root: Record<string, unknown>; vars: Record<string, unknown>; helpers: Record<string, string> }

/** A template as text and actions, its `{{-` and `-}}` eating the blanks beside them, its blocks nested. */
function parseTpl(tpl: string): Tpl[] {
  const src = tpl.replace(/\{\{-?\s*\/\*[\s\S]*?\*\/\s*-?\}\}/g, '');
  const top: Tpl[] = [], stack: Array<{ list: Tpl[]; node?: { body: Tpl[]; other: Tpl[] }; chained?: boolean }> = [{ list: top }];
  const cur = () => stack[stack.length - 1];
  let at = 0, trimNext = false;
  for (const m of src.matchAll(/\{\{(-?)\s*([\s\S]*?)\s*(-?)\}\}/g)) {
    let text = src.slice(at, m.index);
    if (trimNext) text = text.replace(/^\s+/, '');
    if (m[1]) text = text.replace(/\s+$/, '');
    if (text) cur().list.push({ t: 'text', s: text });
    at = m.index + m[0].length;
    trimNext = Boolean(m[3]);
    const [, word = '', rest = ''] = /^(\w+)\b\s*([\s\S]*)$/.exec(m[2]) ?? [];
    const open = (t: 'if' | 'with' | 'range', e: string, chained?: boolean) => { const node = { t, e, body: [] as Tpl[], other: [] as Tpl[] }; cur().list.push(node); stack.push({ list: node.body, node, chained }); };
    if (word === 'if' || word === 'with' || word === 'range') open(word, rest);
    // a named template is the helpers' (helpersOf), never output where it is written
    else if (word === 'define' || word === 'block') stack.push({ list: [], node: { body: [], other: [] } });
    else if (word === 'else' && cur().node) {
      cur().list = cur().node!.other;
      // `else if x`: an if inside the else, closed by the same end
      const chain = /^(if|with)\s+([\s\S]*)$/.exec(rest);
      if (chain) open(chain[1] as 'if' | 'with', chain[2], true);
    } else if (word === 'end') {
      // an end closes the block and the ifs its `else if`s opened
      while (stack.length > 1 && stack.pop()!.chained) { /* each chained if goes with the block it hangs from */ }
    } else if (word !== 'else') cur().list.push({ t: 'out', e: m[2] });
  }
  const tail = trimNext ? src.slice(at).replace(/^\s+/, '') : src.slice(at);
  if (tail) cur().list.push({ t: 'text', s: tail });
  return top;
}

const truthy = (v: unknown) => !(v === undefined || v === null || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length));
const indentText = (s: string, n: number) => s.split('\n').map((l) => (l ? ' '.repeat(n) + l : l)).join('\n');

/** The words of an action and its pipes, strings and parentheses kept whole. */
const tokens = (e: string) => e.match(/"(?:[^"\\]|\\.)*"|`[^`]*`|\([^()]*\)|\||[^\s()|]+/g) ?? [];

/** One value of an action: a literal, `.a.b` from the dot, `$.a` or `$x.a` from the root or a variable, a parenthesized pipeline. */
function valueOf(tok: string, dot: unknown, sc: Scope): unknown {
  if (/^".*"$/.test(tok)) { try { return JSON.parse(tok) as string; } catch { return tok.slice(1, -1); } }
  if (/^`.*`$/.test(tok)) return tok.slice(1, -1);
  if (/^-?\d+(\.\d+)?$/.test(tok)) return Number(tok);
  if (tok === 'true' || tok === 'false') return tok === 'true';
  if (tok === 'nil') return undefined;
  if (tok.startsWith('(')) return pipeline(tok.slice(1, -1), dot, sc);
  const walk = (from: unknown, path: string) => path.split('.').filter(Boolean).reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), from);
  if (tok === '.') return dot;
  if (tok.startsWith('$.') || tok === '$') return walk(sc.root, tok.slice(1));
  if (tok.startsWith('$')) { const [v, ...rest] = tok.slice(1).split('.'); return walk(sc.vars[v], rest.join('.')); }
  if (tok.startsWith('.')) return walk(dot, tok);
  return undefined;
}

/** A function of Helm's that Laru knows: what it gives with these arguments (the piped value last), or undefined. */
function call(fn: string, args: unknown[], sc: Scope): unknown {
  const s = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'object' ? stringify(v).trimEnd() : String(v));
  const last = args[args.length - 1];
  switch (fn) {
    case 'default': return truthy(last) && args.length > 1 ? last : args[0];
    case 'quote': return JSON.stringify(s(last));
    case 'squote': return `'${s(last)}'`;
    case 'toYaml': return last === undefined ? '' : s(last);
    case 'toString': case 'tpl': case 'b64enc': case 'toJson': return typeof last === 'object' ? JSON.stringify(last) : s(args[0]);
    case 'nindent': return '\n' + indentText(s(last), Number(args[0]));
    case 'indent': return indentText(s(last), Number(args[0]));
    case 'trunc': return s(last).slice(0, Number(args[0]));
    case 'trimSuffix': return s(last).endsWith(s(args[0])) ? s(last).slice(0, -s(args[0]).length || undefined) : s(last);
    case 'trimPrefix': return s(last).startsWith(s(args[0])) ? s(last).slice(s(args[0]).length) : s(last);
    case 'lower': return s(last).toLowerCase();
    case 'upper': return s(last).toUpperCase();
    case 'replace': return s(last).split(s(args[0])).join(s(args[1]));
    case 'printf': { let i = 1; return s(args[0]).replace(/%[sdvq]/g, () => s(args[i++])); }
    case 'required': return last;
    case 'int': case 'int64': return Number(last) || 0;
    case 'not': return !truthy(last);
    case 'and': return args.every(truthy) ? last : args.find((a) => !truthy(a));
    case 'or': return args.find(truthy) ?? last;
    case 'eq': return args.slice(1).some((a) => a === args[0]);
    case 'ne': return args[0] !== args[1];
    case 'empty': return !truthy(last);
    case 'hasKey': return Boolean(args[0] && typeof args[0] === 'object' && s(args[1]) in (args[0]));
    case 'ternary': return truthy(args[2]) ? args[0] : args[1];
    // a named template of the chart's helpers, rendered; a missing one of the usual names is the release's name
    case 'include': case 'template': { const name = s(args[0]); return sc.helpers[name] !== undefined ? renderTpl(parseTpl(sc.helpers[name]), args[1] ?? sc.root, sc).trim() : /name$/i.test(name) ? s((sc.root.Release as Record<string, unknown>)?.Name) : ''; }
    default: return undefined;
  }
}

/** `a | f x | g`: each command with the value before it as its last argument. */
function pipeline(e: string, dot: unknown, sc: Scope): unknown {
  const parts: string[][] = [[]];
  for (const t of tokens(e)) if (t === '|') parts.push([]); else parts[parts.length - 1].push(t);
  let v: unknown;
  parts.filter((p) => p.length).forEach(([head, ...rest], i) => {
    const args = rest.map((t) => valueOf(t, dot, sc));
    v = /^[a-zA-Z]\w*$/.test(head) && !['true', 'false', 'nil'].includes(head) ? call(head, i ? [...args, v] : args, sc) : valueOf(head, dot, sc);
  });
  return v;
}

function renderTpl(nodes: Tpl[], dot: unknown, sc: Scope): string {
  let out = '';
  for (const n of nodes) {
    if (n.t === 'text') out += n.s;
    else if (n.t === 'out') {
      // `$x := …` sets a variable and prints nothing
      const assign = /^\$(\w+)\s*:?=\s*([\s\S]+)$/.exec(n.e);
      if (assign) { sc.vars[assign[1]] = pipeline(assign[2], dot, sc); continue; }
      const v = pipeline(n.e, dot, sc);
      out += v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    } else if (n.t === 'range') {
      const m = /^(?:\$(\w+)\s*(?:,\s*\$(\w+))?\s*:=\s*)?([\s\S]+)$/.exec(n.e)!;
      const v = pipeline(m[3], dot, sc);
      const items: Array<[unknown, unknown]> = Array.isArray(v) ? v.map((x, i) => [i, x]) : v && typeof v === 'object' ? Object.entries(v).sort(([a], [b]) => a.localeCompare(b)) : [];
      if (!items.length) { out += renderTpl(n.other, dot, sc); continue; }
      for (const [k, x] of items) {
        if (m[1] && m[2]) Object.assign(sc.vars, { [m[1]]: k, [m[2]]: x }); else if (m[1]) sc.vars[m[1]] = x;
        out += renderTpl(n.body, x, sc);
      }
    } else {
      const v = pipeline(n.e, dot, sc);
      out += truthy(v) ? renderTpl(n.body, n.t === 'with' ? v : dot, sc) : renderTpl(n.other, dot, sc);
    }
  }
  return out;
}

/** The named templates of a chart's helpers (`{{ define "x.fullname" }}…{{ end }}`), as their source. */
function helpersOf(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of src.matchAll(/\{\{-?\s*define\s+"([^"]+)"\s*-?\}\}([\s\S]*?)\{\{-?\s*end\s*-?\}\}(?=\s*(?:\{\{-?\s*(?:define|\/\*)|$))/g)) out[m[1]] = m[2];
  return out;
}

/** A chart's template filled from its values: its release named as the chart, in namespace `default`. */
export function renderHelm(tpl: string, values: Record<string, unknown>, chart: { name: string; version?: string; appVersion?: string }, helpers = ''): string {
  const root = { Values: values, Release: { Name: chart.name, Namespace: 'default', Service: 'Helm' }, Chart: { Name: chart.name, Version: chart.version ?? '', AppVersion: chart.appVersion ?? '' }, Capabilities: { KubeVersion: { Version: '' }, APIVersions: [] } };
  return renderTpl(parseTpl(tpl), root, { root, vars: {}, helpers: helpersOf(helpers) });
}

/** The objects of a chart's templates, filled from its values.yaml. */
function chartObjects(dir: string, root: string, repo: string): K8sObject[] {
  let meta: Record<string, unknown> = {}, values: Record<string, unknown> = {};
  try { meta = (parse(readFileSync(join(dir, 'Chart.yaml'), 'utf8')) ?? {}) as Record<string, unknown>; } catch { return []; }
  try { values = (parse(readFileSync(join(dir, 'values.yaml'), 'utf8')) ?? {}) as Record<string, unknown>; } catch { /* a chart with no values has its defaults in its templates */ }
  const chart = { name: String(meta.name ?? ''), version: String(meta.version ?? ''), appVersion: String(meta.appVersion ?? '') };
  const tdir = join(dir, 'templates');
  if (!chart.name || !existsSync(tdir)) return [];
  const files = (readdirSync(tdir, { recursive: true }) as string[]).sort();
  const helpers = files.filter((f) => /\.tpl$/.test(f)).map((f) => readFileSync(join(tdir, f), 'utf8')).join('\n');
  return files.filter((f) => /\.ya?ml$/.test(f)).flatMap((f) => {
    try { return parseK8s(renderHelm(readFileSync(join(tdir, f), 'utf8'), values, chart, helpers), repo, relative(root, join(tdir, f)).split('\\').join('/'), chart.name); } catch { return []; }
  });
}

const looksK8s = (t: string) => /^apiVersion:/m.test(t) && /^kind:\s*(Deployment|StatefulSet|DaemonSet|Service|Ingress|ConfigMap|List)\s*$/m.test(t);

/** The Kubernetes objects of one folder of a checkout (its charts rendered), or of every checkout. */
export function k8sIn(dir: string, root: string, repo: string): K8sObject[] {
  const out: K8sObject[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > 8) return;
    // a chart is read whole, rendered; its subcharts (charts/) with it, as Helm does not
    if (existsSync(join(d, 'Chart.yaml'))) { out.push(...chartObjects(d, root, repo)); return; }
    for (const n of readdirSync(d)) {
      if (/^(node_modules|target|build|dist|vendor|\.git|\.terraform)$/.test(n)) continue;
      const f = join(d, n), st = statSync(f);
      if (st.isDirectory()) walk(f, depth + 1);
      else if (/\.ya?ml$/.test(n) && st.size < 1_000_000) {
        const t = readFileSync(f, 'utf8');
        if (looksK8s(t)) out.push(...parseK8s(t, repo, relative(root, f).split('\\').join('/')));
      }
    }
  };
  try { if (existsSync(dir)) walk(dir, 0); } catch { /* an unreadable folder declares nothing */ }
  return out;
}
export const k8sOf = (ws: Pick<Workspace, 'checkouts'>): K8sObject[] => Object.entries(ws.checkouts ?? {}).flatMap(([repo, root]) => (root ? k8sIn(root, root, repo) : []));

/** The Service in front of a workload: one of its namespace whose selector its pod's labels hold. */
export const serviceOf = (objs: K8sObject[], w: K8sObject) => objs.find((s) => s.kind === 'Service' && s.namespace === w.namespace && Object.keys(s.labels).length && Object.entries(s.labels).every(([k, v]) => w.labels[k] === v));

/**
 * The workloads as compose services, as `docker compose config` would give them: each container a service named as
 * the Service in front of it (another container of its pod after it: `orders-worker`), its image, its ports and its
 * environment: its own values, its ConfigMaps', and `${NAME}` for what a Secret gives, which the vault then asks for.
 * A cluster's long names (`orders.shop.svc.cluster.local`) become the service's, and a Service's port its container's.
 */
export function k8sCompose(objs: K8sObject[]): { services: Record<string, Record<string, unknown>>; warnings: string[] } {
  const services: Record<string, Record<string, unknown>> = {}, warnings: string[] = [];
  const cm = (ns: string, name: string) => objs.find((o) => o.kind === 'ConfigMap' && o.namespace === ns && o.name === name)?.data;
  const named = new Map<string, string>(); // `<ns>/<Service>` → compose name
  const ports = new Map<string, Map<number, number>>(); // compose name → Service port → container port
  const plan = objs.filter((o) => WORKLOADS.has(o.kind)).flatMap((w) => (w.containers ?? []).map((c, i) => {
    const front = serviceOf(objs, w);
    let name = `${front?.name ?? w.name}${i ? `-${c.name}` : ''}`;
    if (services[name] || [...named.values()].includes(name)) name = `${w.namespace}-${name}`;
    services[name] = {};
    if (front && !i) {
      named.set(`${w.namespace}/${front.name}`, name);
      const map = new Map<number, number>();
      for (const p of front.ports ?? []) {
        const to = typeof p.target === 'number' ? p.target : p.target === undefined ? p.port : undefined;
        if (to !== undefined) map.set(p.port, to);
        if (to !== p.port) warnings.push(`${name}: its Service listens on ${p.port} and its container on ${String(p.target)}; in the env it is reached on ${String(to ?? p.target)}`);
      }
      ports.set(name, map);
    }
    return { w, c, name };
  }));
  // a value that names a Service the long way, or by its Service's port, names the compose service and its container's port
  const address = (ns: string, v: string) => v
    .replace(/\b([a-z0-9][a-z0-9-]*)\.([a-z0-9][a-z0-9-]*)\.svc(?:\.cluster\.local)?\b/g, (all, s: string, n: string) => named.get(`${n}/${s}`) ?? all)
    .replace(/\b([a-z0-9][a-z0-9-]*):(\d+)\b/g, (all, s: string, p: string) => { const n = named.get(`${ns}/${s}`) ?? s; const to = ports.get(n)?.get(Number(p)); return to !== undefined ? `${n}:${to}` : all; });
  const literal = (ns: string, v: string) => address(ns, v).replace(/\$/g, '$$$$');
  for (const { w, c, name } of plan) {
    const environment: Record<string, string> = {};
    for (const ref of c.configMaps) { const d = cm(w.namespace, ref); if (!d) warnings.push(`${name}: ConfigMap ${ref} is not in the manifests`); for (const [k, v] of Object.entries(d ?? {})) environment[k] = literal(w.namespace, v); }
    for (const [k, v] of Object.entries(c.env)) environment[k] = literal(w.namespace, v);
    for (const [k, [ref, key]] of Object.entries(c.fromConfig)) { const v = cm(w.namespace, ref)?.[key]; if (v === undefined) warnings.push(`${name}: ${k} comes from ConfigMap ${ref}, which the manifests do not have`); else environment[k] = literal(w.namespace, v); }
    for (const k of c.secrets) environment[k] = `\${${k}}`;
    for (const s of c.secretSets) warnings.push(`${name}: every key of Secret ${s} is a variable it reads; Laru cannot see which: add them to its environment in the env's overlay, with \${NAME}, and the vault asks for them`);
    services[name] = {
      image: c.image,
      ...(c.command ? { entrypoint: c.command } : {}), ...(c.args ? { command: c.args } : {}),
      ...(Object.keys(environment).length ? { environment } : {}),
      ...(c.ports.length ? { ports: c.ports.map((target) => ({ target, protocol: 'tcp' })) } : {}),
      ...(c.http ? { labels: { 'laru.http': 'true' } } : {}),
    };
  }
  return { services, warnings };
}
