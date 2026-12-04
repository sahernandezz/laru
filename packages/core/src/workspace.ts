/**
 * The workspace: a folder outside the repos, with its own git. `laru.yaml` says which repos make the
 * application (by URL and branch); where each one is cloned on this machine lives in
 * `~/.laru/<app>/checkouts.yaml`, which is never versioned; `laru.lock` says at which commit each
 * repo was last verified.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isMap, isSeq, parse, parseDocument, stringify } from 'yaml';

export const ROLES = ['service', 'frontend', 'library', 'infra', 'docs'] as const;
/** The roles Laru acts on (a library or docs project holds no services); any other is the project's own word, kept as said. */
export type RepoRole = (typeof ROLES)[number] | (string & {});

/**
 * A project: a git repo (by URL and branch) or a plain folder (`source: folder`). A folder has no URL and no branch:
 * both are `''`, so every `r.url`/`r.branch` stays typed and the UI branches on `source`.
 */
export interface RepoConfig { name: string; source: 'git' | 'folder'; url: string; branch: string; role: RepoRole; title?: string; ignore?: string[]; group?: string }
/**
 * A service said by hand, for what the code does not show (a Lambda's own router, a gateway that is only an image):
 * `kind` its technology, `endpoints` «GET /x» (or just «/x»), `calls` the names it reaches («pagos», «pagos POST /cobros»,
 * «postgres», «api.vendor.example»). Without `dir`, a name the project's compose runs is that container.
 */
export interface ServiceOverride {
  name: string; repo?: string; dir: string; kind?: string; endpoints?: string[]; calls?: string[];
  /** the application it belongs to, over its project's `group`; the topics or queues it sends to and listens on */
  group?: string; publishes?: string[]; consumes?: string[];
}
/** A store or system said by hand: a container whose image Laru does not know, or something outside any compose. `kind` is free text. */
export interface StoreDecl {
  name: string; repo?: string; kind: string; external?: boolean;
  /**
   * How to look inside it from Laru, with what its container already has: `query` is a shell command that reads what is
   * typed from stdin and prints the answer (CSV or TSV with a header shows as a table); `tables` is input whose answer
   * lists what there is to open; `table` is the input that opens one, `{table}` replaced by its name.
   */
  explore?: { query: string; tables?: string; table?: string };
}
export interface Workspace {
  root: string;
  app: string;
  title: string;
  docsLanguage: string;
  repos: RepoConfig[];
  services: ServiceOverride[];
  stores?: StoreDecl[];
  /** repo name → absolute path of its checkout on this machine */
  checkouts: Record<string, string>;
  /** repo name → last verified commit */
  lock: Record<string, string>;
  /** which lifecycle stages each container class must cover; merged over the default */
  profile?: Record<string, Array<'plan' | 'design' | 'build' | 'test' | 'deploy' | 'operate'>>;
  /** minimum notes that make `laru check` fail; both off unless the workspace turns them on */
  /**
   * what a check holds the workspace to: a document's note, a sheet's, and how much of the changed lines its tests run
   * (`cobertura`) and how many of their mutants they kill (`mutacion`); and a story's pages (webquality.ts): the highest axe-core impact allowed (`a11y`), LCP and INP in ms, CLS; and the % of a step's pixels that may change before its screenshot drifts (`visual`);
   * and what its gates hold it to besides (`laru gate`): the highest severity of a library's known
   * vulnerability allowed, and no open secret in the code (`secretos`) nor unstable test or flow (`inestables`); the
   * highest severity of an env image's (`imagenes`); and, each true, no breaking contract change since the last tag
   * (`incompatibles`), no load row over its budget (`carga`), no SLO breached (`slo`), no operation breaking its contract
   * against an env (`contratos`) nor open passive DAST finding (`dast`) nor accepted risk expired or with no owner or date (`aceptados`); the OWASP ASVS
   * level to reach (`asvs`)
   */
  policies?: {
    documento?: number; hoja?: number; cobertura?: number; mutacion?: number; visual?: number; a11y?: A11yImpact | 'none'; lcp?: number; cls?: number; inp?: number; vulnerabilidades?: VulnLevel; secretos?: boolean; inestables?: boolean;
    imagenes?: VulnLevel; incompatibles?: boolean; carga?: boolean; slo?: boolean; contratos?: boolean; dast?: boolean; aceptados?: boolean;
    /** the libraries' licences: those refused, and (when listed) the only ones allowed, by SPDX id or as their files write them */
    licencias?: { prohibidas?: string[]; permitidas?: string[] };
    /** the OWASP ASVS level the application must reach, among the requirements Laru checks and those declared by hand */
    asvs?: 1 | 2 | 3;
  };
  /** hosts the code names that are not part of the system (a search engine, a vendor's API): left off the map; `*` stands for any part */
  ignoreExternals?: string[];
}

/** axe-core's impacts, mildest first */
export const A11Y_IMPACTS = ['minor', 'moderate', 'serious', 'critical'] as const;
export type A11yImpact = (typeof A11Y_IMPACTS)[number];

/** The highest severity of a known vulnerability a gate lets through. */
export const VULN_LEVELS = ['none', 'low', 'medium', 'high'] as const;
export type VulnLevel = (typeof VULN_LEVELS)[number];

export class WorkspaceError extends Error {
  readonly at?: string;
  constructor(message: string, at?: string) { super(at ? `${at}: ${message}` : message); this.at = at; }
}

export const CONFIG_FILE = 'laru.yaml';
export const LOCK_FILE = 'laru.lock';
/**
 * The names from before the product was called Laru. A workspace and a machine set up then keep their files and
 * folders: each is used where it is the only one there, and the new name everywhere else.
 */
const LEGACY = { config: 'keelson.yaml', lock: 'keelson.lock', state: '.keelson', env: 'KEELSON_' }; // legacy-name
const either = (fresh: string, old: string) => (!existsSync(fresh) && existsSync(old) ? old : fresh);
/** The workspace's config file: `laru.yaml`, or its old name when only that one exists. */
export const configFile = (root: string): string => either(join(root, CONFIG_FILE), join(root, LEGACY.config));
export const isWorkspace = (root: string): boolean => existsSync(configFile(root));
/** `LARU_<name>` from the environment, or the variable's old name. */
export const envOf = (name: string): string | undefined => process.env[`LARU_${name}`] ?? process.env[`${LEGACY.env}${name}`];
export const laruHome = (): string => envOf('HOME') ?? either(join(homedir(), '.laru'), join(homedir(), LEGACY.state));
export const appHome = (app: string): string => join(laruHome(), app);
export const stateDir = (ws: Pick<Workspace, 'root'>): string => either(join(ws.root, '.laru'), join(ws.root, LEGACY.state));
/** The copy of each folder project that git shares with the team (folder.ts). */
export const sharedFolder = (ws: Pick<Workspace, 'root'>, repo: string): string => join(ws.root, 'projects', repo);
/**
 * `base/…parts` as a real path when nothing below `base` is a link, else undefined: git checks a link out as one, and a
 * link anywhere in the way would make Laru read or write outside the workspace.
 * Known limit: a check, then a use, as runner-file.ts; a folder swapped for a link in between gets through.
 */
export function plainPath(base: string, ...parts: string[]): string | undefined {
  try { const path = join(realpathSync(base), ...parts); return realpathSync(path) === path ? path : undefined; } catch { return undefined; }
}
/** A short, stable id of the workspace on this machine: two clones of the same app never share containers. */
export const workspaceKey = (ws: Pick<Workspace, 'root'>): string => createHash('sha1').update(ws.root).digest('hex').slice(0, 10);

const ID = /^[a-z0-9][a-z0-9-]*$/;
/**
 * A repo URL and a branch reach git as arguments, from a laru.yaml anyone on the team may have written: one that starts
 * with `-` would be read as an option (`--upload-pack=<command>` runs that command), and `<transport>::` URLs call
 * a program. Neither is a place to clone from, so neither gets that far.
 */
export const gitUrlError = (url: string): string | undefined =>
  !url.trim() ? 'required' : /^\s*-/.test(url) ? 'a URL cannot start with "-"' : /^[a-z][a-z0-9+.-]*::/i.test(url) ? 'a remote-helper transport (<name>::) is not a repository address' : /[\0-\x1f]/.test(url) ? 'a URL has no control characters' : undefined;
/** Only what would reach git as something else: any name git itself accepts (`release/1.2`, `feat/ñandú+x`) still loads. */
export const branchError = (branch: string): string | undefined =>
  !branch.trim() ? 'required' : /^\s*-/.test(branch) ? 'a branch cannot start with "-"' : /[\0-\x1f\x7f]/.test(branch) ? 'a branch has no control characters' : undefined;

export function findWorkspace(from: string = process.cwd()): string | null {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (isWorkspace(dir)) return dir;
    if (dirname(dir) === dir) return null;
  }
}

/** Reads and validates `laru.yaml`. Errors name the field that fails: `repos.billing.url`. */
export function loadWorkspace(root: string): Workspace {
  const file = configFile(root);
  if (!existsSync(file)) throw new WorkspaceError(`no ${CONFIG_FILE} here; run \`laru init\``);
  const raw = (parse(readFileSync(file, 'utf8')) ?? {}) as Record<string, unknown>;
  const app = String(raw.app ?? '');
  if (!ID.test(app)) throw new WorkspaceError('must be kebab-case, e.g. `my-app`', 'app');
  const repos: RepoConfig[] = Object.entries((raw.repos as Record<string, Record<string, unknown>>) ?? {}).map(([name, r]) => {
    if (!ID.test(name)) throw new WorkspaceError('repo names are kebab-case', `repos.${name}`);
    const source = r?.source ?? 'git';
    if (source !== 'git' && source !== 'folder') throw new WorkspaceError('git or folder', `repos.${name}.source`);
    if (source === 'folder' && r.url !== undefined) throw new WorkspaceError('a folder project has no url', `repos.${name}.url`);
    if (source === 'folder' && r.branch !== undefined) throw new WorkspaceError('a folder project has no branch', `repos.${name}.branch`);
    if (source === 'git' && r?.ignore !== undefined) throw new WorkspaceError('only a folder project ignores paths', `repos.${name}.ignore`);
    const urlIssue = source === 'git' ? gitUrlError(String(r?.url ?? '')) : undefined;
    if (urlIssue) throw new WorkspaceError(urlIssue, `repos.${name}.url`);
    const branchIssue = source === 'git' && r?.branch !== undefined ? branchError(String(r.branch)) : undefined;
    if (branchIssue) throw new WorkspaceError(branchIssue, `repos.${name}.branch`);
    const ignore = r?.ignore;
    if (ignore !== undefined && (!Array.isArray(ignore) || ignore.some((x) => typeof x !== 'string'))) throw new WorkspaceError('a list of paths in gitignore syntax', `repos.${name}.ignore`);
    if (r?.group !== undefined && (typeof r.group !== 'string' || !r.group.trim())) throw new WorkspaceError('the name of the application it belongs to, e.g. `Tienda`', `repos.${name}.group`);
    const role = (r?.role ?? 'service') as RepoRole;
    return {
      name, source, url: source === 'git' ? String(r.url) : '', branch: source === 'git' ? String(r.branch ?? 'main') : '', role,
      ...(r?.title ? { title: String(r.title) } : {}), ...(ignore ? { ignore: ignore as string[] } : {}),
      ...(r?.group ? { group: String(r.group).trim() } : {}),
    };
  });
  const exploreOf = (e: unknown): StoreDecl['explore'] => {
    if (!e || typeof e !== 'object' || !String((e as Record<string, unknown>).query ?? '').trim()) return undefined;
    const x = e as Record<string, unknown>;
    return { query: String(x.query), ...(x.tables ? { tables: String(x.tables) } : {}), ...(x.table ? { table: String(x.table) } : {}) };
  };
  const strings = (v: unknown) => (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => String(x).trim()).filter(Boolean);
  const lists = (s: Record<string, unknown>, ...keys: string[]) => Object.fromEntries(keys.map((k) => [k, strings(s[k])]).filter(([, v]) => v.length));
  // A project named must exist; without one, the piece belongs to the application and to no project's code.
  const known = (repo: unknown, at: string) => { if (repo !== undefined && !repos.some((r) => r.name === repo)) throw new WorkspaceError(`unknown repo "${repo}"`, at); return repo === undefined ? {} : { repo: String(repo) }; };
  const services: ServiceOverride[] = Object.entries((raw.services as Record<string, Record<string, unknown>>) ?? {}).map(([name, s]) => ({
    name, ...known(s?.repo, `services.${name}.repo`), dir: String(s?.dir ?? '').replace(/^\.?\/|\/$/g, ''),
    ...(s?.kind ? { kind: String(s.kind) } : {}), ...(String(s?.group ?? '').trim() ? { group: String(s.group).trim() } : {}),
    ...lists(s ?? {}, 'endpoints', 'calls', 'publishes', 'consumes'),
  }));
  const stores: StoreDecl[] = Object.entries((raw.stores as Record<string, Record<string, unknown>>) ?? {}).map(([name, d]) => ({
    name, ...known(d?.repo, `stores.${name}.repo`), kind: String(d?.kind ?? 'store'), ...(d?.external ? { external: true } : {}),
    ...(exploreOf(d?.explore) ? { explore: exploreOf(d?.explore)! } : {}),
  }));
  // Only the projects this laru.yaml names: another workspace with this app id shares the file.
  const checkouts = Object.fromEntries(Object.entries(readCheckouts(app)).filter(([name]) => repos.some((r) => r.name === name)));
  // A folder not linked on this machine is read from the copy the workspace carries, as a teammate's clone has it.
  for (const r of repos) {
    const copy = r.source === 'folder' && !(checkouts[r.name] && existsSync(checkouts[r.name])) ? plainPath(root, 'projects', r.name) : undefined;
    if (copy) checkouts[r.name] = copy;
  }
  const lockFile = either(join(root, LOCK_FILE), join(root, LEGACY.lock));
  const lock = existsSync(lockFile) ? (((parse(readFileSync(lockFile, 'utf8')) ?? {}) as { repos?: Record<string, string> }).repos ?? {}) : {};
  const stages = ['plan', 'design', 'build', 'test', 'deploy', 'operate'];
  const profile = (raw.profile ?? undefined) as Workspace['profile'];
  // a stage Laru has no measure for is left out of the count; a class it does not know is kept as said
  for (const [cls, list] of Object.entries(profile ?? {})) {
    if (!Array.isArray(list)) throw new WorkspaceError(`a list of stages: ${stages.join(', ')}`, `profile.${cls}`);
    profile![cls] = list.filter((s) => stages.includes(s));
  }
  const policies = (raw.policies ?? undefined) as Workspace['policies'];
  for (const [name, v] of Object.entries(policies ?? {})) {
    if ((name === 'vulnerabilidades' || name === 'imagenes') && !VULN_LEVELS.includes(v as VulnLevel)) throw new WorkspaceError('the highest severity allowed: none, low, medium or high', `policies.${name}`);
    if (['secretos', 'inestables', 'incompatibles', 'carga', 'slo', 'contratos', 'dast', 'aceptados'].includes(name) && typeof v !== 'boolean') throw new WorkspaceError('true or false', `policies.${name}`);
    if (name === 'asvs' && ![1, 2, 3].includes(v as number)) throw new WorkspaceError('the OWASP ASVS level to reach: 1, 2 or 3', 'policies.asvs');
    if (name === 'licencias') {
      const l = v as Record<string, unknown> | null;
      if (!l || typeof l !== 'object' || Array.isArray(l) || Object.entries(l).some(([k, x]) => !['prohibidas', 'permitidas'].includes(k) || !Array.isArray(x) || x.some((y) => typeof y !== 'string'))) throw new WorkspaceError('prohibidas and permitidas: lists of licences (MIT, Apache-2.0, GPL-3.0…)', 'policies.licencias');
      continue;
    }
    if (!['documento', 'hoja', 'cobertura', 'mutacion', 'visual'].includes(name)) continue; // a policy Laru does not measure blocks nothing
    if (typeof v !== 'number' || v < 0 || v > 100) throw new WorkspaceError('a note between 0 and 100', `policies.${name}`);
  }
  if (policies?.a11y !== undefined && !['none', ...A11Y_IMPACTS].includes(policies.a11y)) throw new WorkspaceError('the highest impact allowed: none, minor, moderate, serious or critical', 'policies.a11y');
  for (const name of ['lcp', 'cls', 'inp'] as const) {
    const v = policies?.[name];
    if (v !== undefined && (typeof v !== 'number' || v < 0)) throw new WorkspaceError('a number, 0 or more', `policies.${name}`);
  }
  const ignoreExternals = raw['ignore-externals'];
  if (ignoreExternals !== undefined && (!Array.isArray(ignoreExternals) || ignoreExternals.some((x) => typeof x !== 'string' || !x.trim()))) throw new WorkspaceError('a list of hosts; * stands for any part, e.g. `*.example.com`', 'ignore-externals');
  return {
    root, app, title: String(raw.title ?? app), docsLanguage: String(raw['docs-language'] ?? 'en'), repos, services, checkouts, lock, profile, policies,
    ...(stores.length ? { stores } : {}),
    ...(ignoreExternals ? { ignoreExternals: ignoreExternals as string[] } : {}),
  };
}

/** Adds or replaces one repo in `laru.yaml`, keeping the file's comments and order. */
export function saveRepo(ws: Workspace, repo: RepoConfig): void {
  // the application a project belongs to is set by hand in laru.yaml: adding the project again keeps it
  const group = repo.group ?? ws.repos.find((r) => r.name === repo.name)?.group;
  if (group) repo = { ...repo, group };
  const file = configFile(ws.root);
  const doc = parseDocument(readFileSync(file, 'utf8'));
  const entry: Record<string, unknown> = repo.source === 'folder'
    ? { source: 'folder', role: repo.role, ...(repo.title ? { title: repo.title } : {}), ...(repo.ignore?.length ? { ignore: repo.ignore } : {}), ...(group ? { group } : {}) }
    : { url: repo.url, branch: repo.branch, role: repo.role, ...(repo.title ? { title: repo.title } : {}), ...(group ? { group } : {}) };
  doc.setIn(['repos', repo.name], doc.createNode(entry));
  const repos = doc.get('repos', true);
  if (isMap(repos)) {
    repos.flow = false;
    for (const it of repos.items) {
      if (!isMap(it.value)) continue;
      it.value.flow = false;
      const ignore = it.value.get('ignore', true);
      if (isSeq(ignore)) ignore.flow = true; // ignore: [data/, "*.zip"]
    }
  }
  writeFileSync(file, doc.toString());
  const i = ws.repos.findIndex((r) => r.name === repo.name);
  if (i >= 0) ws.repos[i] = repo; else ws.repos.push(repo);
}

const readCheckouts = (app: string): Record<string, string> => {
  const file = join(appHome(app), 'checkouts.yaml');
  // in this system's form: a path git gave with `/` on Windows (C:/Users/…) is made native, so every comparison holds
  return existsSync(file) ? Object.fromEntries(Object.entries((parse(readFileSync(file, 'utf8')) ?? {}) as Record<string, string>).map(([k, v]) => [k, typeof v === 'string' ? resolve(v) : v])) : {};
};

/** Writes this workspace's checkouts over the file's, keeping the entries of another workspace with the same app id. */
export function saveCheckouts(ws: Workspace): void {
  const dir = appHome(ws.app);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'checkouts.yaml'), '# Where each repo of this application is cloned on this machine. Not versioned.\n' + stringify({ ...readCheckouts(ws.app), ...ws.checkouts }));
}

export function saveLock(ws: Workspace): void {
  writeFileSync(either(join(ws.root, LOCK_FILE), join(ws.root, LEGACY.lock)), '# Commit at which each repo was last verified. Written by `laru verify`.\n' + stringify({ repos: ws.lock }));
}
