/**
 * What a card of the architecture shows, built once per change of the data (never per hover or layer switch): its line
 * of what it is, its coverage ring and libraries with their tips, its tests and flows, the chips of each layer, its STRIDE
 * strip, its shield, the secrets it holds and the env it runs in, and everything said in words (`cardWords`).
 */
import type { EnvSummary, FlowInfo, Gap, Indexed, MapNode, NodeHealth, Seen, SystemHealth } from '../api.ts';
import { SEVERITIES, SEVERITY_WORDS, type Severity, type Tone } from './Live.tsx';
import { HEALTH, norm } from './EnvMap.tsx';
import { fitText } from './MapCanvas.tsx';
import type { DotState } from './ui.tsx';
import { dec, gapText, KIND, kindOf, pct, plural } from '../lib/es.ts';
import {
  authText,
  bareAuth,
  cardWords,
  coverTone,
  keyText,
  flowCount,
  hasCode,
  shieldTone,
  strideCells,
  type GateTone,
} from '../lib/system.ts';
import { tr } from '../lib/i18n.ts';

export type Chip = { label: string; tone: 'err' | 'warn' | 'idle' };
export interface CardModel {
  node: MapNode;
  compact: boolean;
  sub: string;
  words: string;
  /** nothing about it is measured or modelled */
  blank: boolean;
  flag?: string;
  ring?: { covered: number; total: number; tone: Tone; tip: string } | { tip: string };
  libs?:
    | { worst: Partial<Record<string, number>>; line: string; tip: string; stale: boolean }
    | { line: string; tip: string; stale: boolean };
  tests?: string;
  flows: { total: number; ok: number; failed: number };
  big?: string;
  extra?: string;
  chips: { a: Chip[]; q: Chip[]; /** how it is deployed */ d?: Chip[] };
  /** where its big line leads, its flows when absent */
  bigTo?: string;
  /** its big line whole, on hover */
  bigTip?: string;
  stride: ReturnType<typeof strideCells>;
  pill?: { label: string; tone: 'err' | 'warn' | 'dashed' };
  shield?: { tone: GateTone; words: string };
  /** its key's title: the secrets it holds and those written in its code; red when a leak is open or one is in its code */
  key?: { words: string; red: boolean };
  env?: { state: DotState; word: string };
}

const sevWord = (s: string) => SEVERITY_WORDS[s as Severity]?.[0] ?? s;
/** The gap that says why a service's coverage is unknown: none of its project, or a build Laru cannot measure. */
export const coverGap = (gaps: Gap[], n: MapNode) => {
  const dir = String(n.attrs?.dir ?? '');
  return gaps.find(
    (x) =>
      x.subject === `repo:${n.repo}` &&
      (x.key === 'no-coverage' ||
        (x.key === 'coverage-tool' && [dir, n.name, `${n.repo}:${dir}`].includes(String(x.params.build)))),
  );
};

function ringOf(h: NodeHealth | undefined, n: MapNode, gaps: Gap[]): CardModel['ring'] {
  const c = h?.coverage;
  if (!c) {
    const gap = coverGap(gaps, n),
      said = gap && gapText(gap);
    return {
      tip: said
        ? `${said.what}: ${said.why}${gap.command ? ` · ${gap.command}` : ''}`
        : tr('Cobertura sin medir: ningún informe de cobertura cubre su carpeta'),
    };
  }
  const tone = coverTone(c.lines) === 'ok' ? 'ok' : coverTone(c.lines) === 'warn' ? 'warn' : 'err';
  const worst = c.worst
    .map(
      (f) =>
        `${f.file
          .split('/')
          .pop()
          ?.replace(/\.\w+$/, '')} ${f.covered}/${f.total}`,
    )
    .join(', ');
  const tip = [
    tr('{p} % de líneas ({c}/{t})', { p: pct(c.lines) ?? '0', c: dec(c.lines.covered), t: dec(c.lines.total) }),
    c.branches &&
      tr('ramas {p} % ({c}/{t})', { p: pct(c.branches) ?? '0', c: dec(c.branches.covered), t: dec(c.branches.total) }),
    c.tool,
    c.inherited !== undefined && tr('del informe de {project}', { project: c.inherited || (n.repo ?? '') }),
    worst && tr('peor: {worst}', { worst }),
  ]
    .filter(Boolean)
    .join(' · ');
  return { covered: c.lines.covered, total: c.lines.total, tone, tip };
}

function libsOf(h: NodeHealth | undefined, id: string, gaps: Gap[]): CardModel['libs'] {
  const stale = gaps.some((x) => x.key === 'stale-audit' && x.subject === id);
  const l = h?.libs;
  if (!l)
    return { line: tr('sin auditar'), tip: tr('Sus librerías no se han revisado contra OSV: laru deps audit'), stale };
  const crit = (l.worst.CRITICAL ?? 0) + (l.worst.MALICIOUS ?? 0);
  // what is counted, said: libraries with a known vulnerability out of those audited, never vulnerabilities
  const line = stale ? tr('auditoría antigua') : tr('{v} de {c} librerías', { v: l.vulnerable, c: dec(l.checked) });
  const head = `${tr('{v} de {c} librerías con vulnerabilidades conocidas', { v: l.vulnerable, c: dec(l.checked) })}${crit ? `, ${plural(crit, tr('crítica'), tr('críticas'))}` : ''}`;
  const list =
    l.gravest
      .map((p) =>
        [
          `${p.name} ${p.version}`,
          sevWord(p.severity),
          p.direct ? tr('directa') : tr('transitiva'),
          p.fixed && tr('arreglada en {v}', { v: p.fixed }),
        ]
          .filter(Boolean)
          .join(' · '),
      )
      .join('\n');
  const tip = l.vulnerable ? [head, list].filter(Boolean).join('\n') : tr('Ninguna vulnerabilidad conocida en {n} librerías', { n: l.checked });
  return { worst: l.worst, line, tip, stale };
}

/** The open rows of the gravest kinds with nothing written, why a card carries its red corner. */
function flagOf(h: NodeHealth | undefined, failing: number): string | undefined {
  const why: string[] = [];
  const crit = (h?.libs?.worst.CRITICAL ?? 0) + (h?.libs?.worst.MALICIOUS ?? 0);
  if (crit) why.push(plural(crit, tr('librería crítica'), tr('librerías críticas')));
  const bare = bareAuth(h?.threats ?? []);
  if (bare)
    why.push(
      plural(
        bare,
        tr('amenaza abierta de suplantación o escalada sin mitigación'),
        tr('amenazas abiertas de suplantación o escalada sin mitigación'),
      ),
    );
  if (failing) why.push(plural(failing, tr('flujo falla aquí'), tr('flujos fallan aquí')));
  return why.length ? why.join(' · ') : undefined;
}

/** The worst of each kind a card can say in its corner and its chips. */
const crit = (h?: NodeHealth) => (h?.libs?.worst.CRITICAL ?? 0) + (h?.libs?.worst.MALICIOUS ?? 0);
const openRows = (h?: NodeHealth) => h?.threats.filter((r) => r.status === 'open') ?? [];
const dastCount = (d?: NodeHealth['dast']) => (d ? d.error + d.warning + d.info : 0);

/** «Todo»: the two gravest of a failing flow, critical libraries, the DAST's findings and open threats. */
/** A card's row of chips: 12px words, 5px of padding each side and 4px apart, in its 162px. */
const CHIP_FONT = '12px Geist, ui-sans-serif, system-ui, sans-serif',
  CHIP_ROW = 162;
/** The first chip, and the second when both fit whole: the rest is in the card's words, never cut mid-word. */
export function firstChips(all: Chip[]): Chip[] {
  const [a, b] = all;
  if (!b) return all;
  const both = `${a.label}${b.label}`;
  return fitText(both, CHIP_FONT, CHIP_ROW - 24) === both ? [a, b] : [a];
}

function todoChips(h: NodeHealth | undefined, failed: number): Chip[] {
  const dast = dastCount(h?.dast),
    open = openRows(h).length;
  const all: Chip[] = [
    ...(failed ? [{ label: plural(failed, tr('flujo falla'), tr('flujos fallan')), tone: 'err' as const }] : []),
    ...(crit(h) ? [{ label: `${crit(h)} ${tr('crít.')}`, tone: 'err' as const }] : []),
    ...(dast ? [{ label: `DAST ${dast}`, tone: h?.dast?.error ? ('err' as const) : ('warn' as const) }] : []),
    ...(open ? [{ label: plural(open, tr('amenaza abierta'), tr('amenazas abiertas')), tone: 'warn' as const }] : []),
  ];
  return firstChips(all);
}

/** «Calidad»: endpoints no flow goes through, cases with no result, tests that fail. */
function qualityChips(t: NodeHealth['tests'], untested: number): Chip[] {
  const all: Chip[] = [
    ...(untested
      ? [{ label: plural(untested, tr('endpoint sin flujo'), tr('endpoints sin flujo')), tone: 'warn' as const }]
      : []),
    ...(t?.none ? [{ label: tr('{n} sin resultado', { n: t.none }), tone: 'idle' as const }] : []),
    ...(t?.failed ? [{ label: plural(t.failed, tr('prueba falla'), tr('pruebas fallan')), tone: 'err' as const }] : []),
  ];
  return firstChips(all);
}

/** What it is, in one line: a service by its kind and endpoints, a store by its tables, an external by how it speaks. */
function subOf(g: Indexed, n: MapNode, code: boolean, eps: number, several: boolean): string {
  if (code)
    return [kindOf(n), eps && plural(eps, tr('endpoint'), tr('endpoints')), several && n.repo]
      .filter(Boolean)
      .join(' · ');
  if (n.type === 'datastore') {
    const tables = g.out(n.id).filter((f) => f.p === 'contains' && g.nodes.get(f.o)?.type === 'table').length;
    return [KIND[n.kind ?? ''] ?? n.kind, tables && plural(tables, tr('tabla'), tr('tablas'))]
      .filter(Boolean)
      .join(' · ');
  }
  if (n.attrs?.messaging) return String(n.attrs.messaging).toUpperCase();
  return n.kind === 'infra' ? tr('infra · en el compose') : kindOf(n);
}

/** Its threats in a pill: the open ones (red when one has nothing written), else the suggestions nobody modelled. */
function pillOf(h?: NodeHealth): CardModel['pill'] {
  const open = openRows(h);
  if (open.length)
    return {
      label: plural(open.length, tr('abierta'), tr('abiertas')),
      tone: open.some((r) => !r.mitigation) ? 'err' : 'warn',
    };
  const n = h?.suggested.length ?? 0;
  // dashed, «sugerida» fits beside STRIDE; its tip says nobody modelled it
  return n ? { label: plural(n, tr('sugerida'), tr('sugeridas')), tone: 'dashed' } : undefined;
}

/** How it runs in an env that is up, by the map's name or the compose's. */
function envOf(ready: EnvSummary[], n: MapNode): CardModel['env'] {
  const s = ready
    .flatMap((e) => e.services)
    .find((x) => norm(x.service) === norm(n.name) || norm(x.compose) === norm(n.name));
  if (!s) return undefined;
  const [state, word] = HEALTH[s.health] ?? ['idle', s.health];
  return { state, word };
}

/** One more line of a store's or an external's card: what its image's scan found, or that the runs mocked it. */
function extraOf(h: NodeHealth | undefined, n: MapNode, seen?: Seen): string | undefined {
  const sev = h?.image && SEVERITIES.find((s) => h.image!.counts[s]);
  if (sev) return tr('imagen: {x}', { x: `${h.image!.counts[sev]} ${sevWord(sev)}` });
  return n.type === 'external' && seen?.targets[n.name]?.mock
    ? tr('en los runs: {mock}', { mock: tr('mock') })
    : undefined;
}

/** Nothing about it is measured or modelled. */
const blankOf = (h: NodeHealth | undefined, flows: number) =>
  !h || (!h.coverage && !h.libs && !h.tests && !h.threats.length && !h.suggested.length && !flows && !h.dast);

interface Ctx {
  g: Indexed;
  sys?: SystemHealth | null;
  flows?: FlowInfo[];
  seen?: Seen;
  several: boolean;
  exits: Map<string, Array<{ to: string; tone: GateTone; guess?: boolean }>>;
  covered: Set<string>;
  ready: EnvSummary[];
}

/** A service's numbers: its coverage ring, its libraries, its tests. */
function codeParts(h: NodeHealth | undefined, n: MapNode, gaps: Gap[]): Pick<CardModel, 'ring' | 'libs' | 'tests'> {
  const t = h?.tests;
  const tests = t ? `${t.passed}/${t.passed + t.failed + t.skipped + t.none} ${tr('pruebas')}` : tr('sin pruebas');
  return { ring: ringOf(h, n, gaps), libs: libsOf(h, n.id, gaps), tests };
}

/** What security adds: the auth shield, with why it is red when it is; the secrets it holds (red when a leak is open). */
function guardParts(h: NodeHealth | undefined, old: boolean): Pick<CardModel, 'shield' | 'key'> {
  if (!h) return {};
  const red = Boolean(h.codeSecrets?.length) || openRows(h).some((r) => r.stride === 'information-disclosure');
  const key = keyText(h);
  const tone = shieldTone(h.auth, h.threats),
    bare = bareAuth(h.threats);
  const why =
    tone === 'err' &&
    plural(
      bare,
      tr('amenaza abierta de suplantación o escalada sin mitigación'),
      tr('amenazas abiertas de suplantación o escalada sin mitigación'),
    );
  return {
    shield: h.auth?.endpoints ? { tone, words: [authText(h.auth, old), why].filter(Boolean).join(' · ') } : undefined,
    key: key ? { words: key[0].toUpperCase() + key.slice(1), red } : undefined,
  };
}

function modelOf(c: Ctx, n: MapNode): CardModel {
  const h = c.sys?.nodes[n.id],
    code = hasCode(c.g, n, h),
    old = Boolean(c.sys?.gaps.some((x) => x.key === 'old-map' && x.subject === `repo:${n.repo}`));
  const eps = c.g
    .out(n.id)
    .filter((f) => f.p === 'exposes' && c.g.nodes.get(f.o)?.type === 'endpoint')
    .map((f) => f.o);
  const flows = flowCount(c.flows, n.id);
  const failing = (c.flows ?? []).filter(
    (f) => f.last?.status === 'failed' && f.last.failure?.hop?.to === n.name,
  ).length;
  return {
    node: n,
    compact: !code,
    flows,
    sub: subOf(c.g, n, code, eps.length, c.several),
    words: cardWords(n, { code, endpoints: eps.length, h, flows, exits: c.exits.get(n.id), old }),
    blank: Boolean(c.sys) && blankOf(h, flows.total),
    flag: flagOf(h, failing),
    ...(code ? codeParts(h, n, c.sys?.gaps ?? []) : {}),
    big: flows.total ? plural(flows.total, tr('flujo'), tr('flujos')) : tr('ningún flujo lo ve'),
    extra: extraOf(h, n, c.seen),
    chips: { a: todoChips(h, flows.failed), q: qualityChips(h?.tests, eps.filter((id) => !c.covered.has(id)).length) },
    stride: strideCells(h?.threats ?? []),
    pill: pillOf(h),
    ...guardParts(h, old),
    env: envOf(c.ready, n),
  };
}

/** Everything every card shows, from the data the home has: built once per change of it, never per hover. */
export function cardModels(o: Omit<Ctx, 'covered' | 'ready'> & { envs?: EnvSummary[] }): Map<string, CardModel> {
  const c: Ctx = {
    ...o,
    covered: new Set((o.flows ?? []).flatMap((f) => f.last?.endpoints.map((e) => e.id) ?? [])),
    ready: (o.envs ?? []).filter((e) => e.state === 'ready' && !e.url),
  };
  const pieces = o.g.map.nodes.filter(
    (x) => (x.type === 'service' || x.type === 'datastore' || x.type === 'external') && x.kind !== 'actor',
  );
  return new Map(pieces.map((n) => [n.id, modelOf(c, n)]));
}
