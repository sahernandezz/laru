/**
 * The architecture's numbers as tiles: what each says, where it lives and which pieces it is about (KpiBand.tsx draws
 * them). These are «Todo»'s, and the ones «Calidad» and «Seguridad» share with it; kpiLayers.tsx holds the rest.
 */
import type { ReactNode } from 'react';
import type {
  ArchitectureCheck,
  EnvSummary,
  FlowInfo,
  Gap,
  Indexed,
  KnowledgeData,
  Overview,
  SystemHealth,
  TraceRow,
} from '../api.ts';
import { Count, Donut, Meter, SeverityBar, type Part } from './Live.tsx';
import { StrideStrip } from './NodeCard.tsx';
import { Dot } from './ui.tsx';
import { ago, dec, ENV_STATE, flowDot, gapText, pct, plural, STATE_DOT } from '../lib/es.ts';
import { href, pageOf } from '../lib/route.ts';
import { coverTone, hasCode, strideCells } from '../lib/system.ts';
import { tr } from '../lib/i18n.ts';

export interface Tile {
  key: string;
  label: string;
  origin?: 'extracted' | 'declared';
  n?: number;
  figure?: ReactNode;
  viz?: ReactNode;
  sub: ReactNode;
  to: string;
  spot?: Set<string>;
  bad?: boolean;
  gap?: Gap;
  act?: ReactNode;
  blank?: boolean;
}
export interface BandData {
  g: Indexed | null;
  ov?: Overview;
  flows?: FlowInfo[];
  envs?: EnvSummary[];
  sys?: SystemHealth | null;
  k?: KnowledgeData;
  trace?: TraceRow[];
  arch?: ArchitectureCheck[];
  reloadSystem: () => void;
}

/** The services with code of their own: what coverage, tests, libraries and auth are about. */
export const svcs = (d: Pick<BandData, 'g' | 'sys'>) =>
  (d.g?.map.nodes ?? []).filter((n) => d.g && hasCode(d.g, n, d.sys?.nodes[n.id]));
/** A tile's figure: its number counting up once, out of a total, and the unit after it. */
export const fig = (n: number, of?: number, unit?: string) => (
  <>
    <Count from={0} n={n} />
    {of !== undefined && `/${dec(of)}`}
    {unit && (
      <>
        {' '}
        <small>{unit}</small>
      </>
    )}
  </>
);
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const nameOf = (g: Indexed | null, id: string) => g?.nodes.get(id)?.name ?? id.replace(/^\w+:/, '');

export function flowsTile(d: BandData): Tile {
  const fl = d.flows ?? [],
    ok = fl.filter((f) => flowDot(f) === 'ok').length,
    err = fl.filter((f) => flowDot(f) === 'err').length;
  const last = d.ov?.runs.find((r) => r.phase === 'done' && r.kind !== 'session');
  const hit = d.ov?.impact?.flows.length ?? 0;
  return {
    key: 'flows',
    label: tr('Flujos'),
    n: ok,
    figure: fig(ok, fl.length),
    bad: err > 0,
    to: href('docs'),
    viz: (
      <Donut
        size={34}
        parts={[
          { tone: 'ok', n: ok },
          { tone: 'err', n: err },
          { tone: 'idle', n: fl.length - ok - err },
        ]}
        total={fl.length}
      />
    ),
    sub: [
      last ? tr('último run #{id} {ago}', { id: last.id, ago: ago(last.startedAt) }) : tr('todavía no hay runs'),
      hit ? tr('{n} afectados por tus cambios', { n: hit }) : '',
      err ? plural(err, tr('falla'), tr('fallan')) : '',
    ]
      .filter(Boolean)
      .join(' · '),
    spot: new Set(fl.flatMap((f) => f.last?.nodes ?? [])),
  };
}

export function coverageTile(d: BandData, quality: boolean): Tile {
  const with_ = svcs(d).filter((n) => d.sys?.nodes[n.id]?.coverage),
    without = svcs(d).filter((n) => !d.sys?.nodes[n.id]?.coverage);
  const lines = {
    covered: sum(with_.map((n) => d.sys!.nodes[n.id].coverage!.lines.covered)),
    total: sum(with_.map((n) => d.sys!.nodes[n.id].coverage!.lines.total)),
  };
  const br = with_
    .map((n) => d.sys!.nodes[n.id].coverage!.branches)
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  const branches = { covered: sum(br.map((b) => b.covered)), total: sum(br.map((b) => b.total)) };
  const repos = [...new Set(svcs(d).map((n) => n.repo!))];
  const to = repos.length === 1 ? href('repos', repos[0], 't', 'coverage') : href('repos');
  if (!with_.length) {
    const gap = d.sys?.gaps.find((x) => x.key === 'no-coverage') ?? d.sys?.gaps.find((x) => x.key === 'coverage-tool');
    return {
      key: 'coverage',
      label: tr('Cobertura'),
      to,
      blank: true,
      gap,
      sub: gap ? gapText(gap).why : d.sys ? tr('Ningún informe de cobertura todavía') : '…',
    };
  }
  const p = Math.round((lines.covered / lines.total) * 1000) / 10,
    tone = coverTone(lines) ?? 'idle';
  return {
    key: 'coverage',
    label: tr('Cobertura'),
    n: p,
    figure: (
      <>
        <Count from={0} n={Math.round(p * 10)} format={(x) => dec(x / 10)} /> %
      </>
    ),
    bad: tone === 'err',
    to,
    spot: new Set(with_.map((n) => n.id)),
    viz: quality ? (
      <Meter value={p} target={80} max={100} label={tr('referencia')} format={(x) => `${dec(x)} %`} />
    ) : (
      <Donut size={34} parts={[{ tone, n: lines.covered }]} total={lines.total} />
    ),
    sub: [
      tr('líneas'),
      branches.total ? tr('ramas {p} %', { p: pct(branches) ?? '0' }) : '',
      without.length ? tr('{names} sin medir', { names: without.map((n) => n.name).join(', ') }) : '',
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

export function testsTile(d: BandData): Tile {
  const all = svcs(d)
    .map((n) => [n, d.sys?.nodes[n.id]?.tests] as const)
    .filter(([, t]) => t);
  const t = {
    passed: sum(all.map(([, x]) => x!.passed)),
    failed: sum(all.map(([, x]) => x!.failed)),
    skipped: sum(all.map(([, x]) => x!.skipped)),
    none: sum(all.map(([, x]) => x!.none)),
  };
  const failing = all.filter(([, x]) => x!.failed),
    first = failing[0]?.[0] ?? all[0]?.[0];
  const parts: Part[] = [
    { tone: 'ok', n: t.passed },
    { tone: 'err', n: t.failed },
    { tone: 'idle', n: t.skipped },
  ];
  return {
    key: 'tests',
    label: tr('Pruebas de código'),
    n: t.passed,
    figure: fig(t.passed, t.passed + t.failed + t.none),
    bad: t.failed > 0,
    blank: !all.length,
    viz: <Donut size={34} parts={parts} total={t.passed + t.failed + t.skipped + t.none} />,
    sub: !all.length
      ? d.sys
        ? tr('Ningún servicio tiene pruebas leídas')
        : '…'
      : failing.length
        ? tr('{n} fallan en {names}', { n: t.failed, names: failing.map(([n]) => n.name).join(', ') })
        : t.none
          ? tr('{n} sin resultado', { n: t.none })
          : tr('todas con resultado'),
    to: first ? href('map', first.id, 't', 'tests') : href('repos'),
    spot: new Set(all.map(([n]) => n.id)),
  };
}

export function envsTile(d: BandData): Tile {
  const envs = (d.envs ?? []).filter((e) => !e.url),
    ready = envs.filter((e) => e.state === 'ready');
  if (!envs.length)
    return {
      key: 'envs',
      label: tr('Entornos'),
      blank: true,
      to: href('envs'),
      sub: d.envs ? tr('Sin entornos todavía') : '…',
      act: d.envs ? <code className="mc-cmd">laru env init local --from &lt;repo&gt;:&lt;compose&gt;</code> : undefined,
    };
  const running = new Set(ready.flatMap((e) => e.services.map((s) => s.service)));
  return {
    key: 'envs',
    label: tr('Entornos'),
    n: ready.length,
    figure: fig(ready.length, undefined, tr('de {n} en marcha', { n: envs.length })),
    to: href('envs'),
    viz: (
      <span className="mc-pips">
        {envs.map((e) => (
          <span key={e.env} title={`${e.env}: ${ENV_STATE[e.state] ?? e.state}`}>
            <Dot state={STATE_DOT[e.state] ?? 'idle'} />
          </span>
        ))}
      </span>
    ),
    sub: envs.map((e) => `${e.env} ${(ENV_STATE[e.state] ?? e.state).toLowerCase()}`).join(' · '),
    spot: new Set((d.g?.map.nodes ?? []).filter((n) => running.has(n.name)).map((n) => n.id)),
  };
}

/** Each service's libraries as the last audit found them, summed by gravity. */
function libsSum(d: BandData) {
  const all = svcs(d).flatMap((n) => {
    const l = d.sys?.nodes[n.id]?.libs;
    return l ? [{ n, l }] : [];
  });
  const worst: Record<string, number> = {};
  for (const { l } of all) for (const [s, k] of Object.entries(l.worst)) worst[s] = (worst[s] ?? 0) + (k ?? 0);
  const crit = (x: Partial<Record<string, number>>) => (x.CRITICAL ?? 0) + (x.MALICIOUS ?? 0);
  const most = [...all].sort((a, b) => crit(b.l.worst) - crit(a.l.worst))[0]?.n;
  return { all, worst, crit: crit(worst), most };
}

export function vulnsTile(d: BandData): Tile {
  const { all, worst, crit, most } = libsSum(d);
  if (!all.length) {
    const gap = d.sys?.gaps.find((x) => x.key === 'no-audit');
    const sub = gap ? gapText(gap).why : d.sys ? tr('Ningún servicio con librerías que revisar') : '…';
    return { key: 'vulns', label: tr('Vulnerabilidades'), to: href('repos'), blank: true, gap, sub };
  }
  const n = sum(all.map((x) => x.l.vulnerable));
  const sub = [
    crit ? plural(crit, tr('crítica'), tr('críticas')) : tr('ninguna crítica'),
    tr('de {n} revisadas', { n: dec(sum(all.map((x) => x.l.checked))) }),
    tr('{n} con arreglo', { n: sum(all.map((x) => x.l.fixable)) }),
    all.length > 1 ? tr('en {n} servicios', { n: all.length }) : '',
    d.sys?.audit ? tr('revisado {ago}', { ago: ago(d.sys.audit.at) }) : '',
  ];
  return {
    key: 'vulns',
    label: tr('Vulnerabilidades'),
    n,
    figure: fig(n, undefined, n === 1 ? tr('librería') : tr('librerías')),
    bad: crit > 0,
    viz: <SeverityBar counts={worst} legend={false} />,
    sub: sub.filter(Boolean).join(' · '),
    to: most ? href('map', most.id, 't', 'libs') : href('repos'),
    spot: new Set(all.filter((x) => x.l.vulnerable).map((x) => x.n.id)),
  };
}

/** Where a threat model is written, or where one is started. */
function modelHome(d: BandData): string {
  if (d.sys?.architecture) return pageOf(d.sys.architecture);
  const app = d.k?.pieces.find((p) => p.type === 'application');
  return app ? href('docs', 'new', 'architecture', app.id) : href('docs');
}

export function threatsTile(d: BandData): Tile {
  const nodes = Object.entries(d.sys?.nodes ?? {}),
    pairs = Object.entries(d.sys?.pairs ?? {});
  const rows = [...nodes, ...pairs].flatMap(([, h]) => h.threats),
    sug = [...nodes, ...pairs].flatMap(([, h]) => h.suggested);
  if (!rows.length) {
    const sub = d.sys ? tr('Sin modelo de amenazas · el mapa sugiere {n}', { n: sug.length }) : '…';
    return { key: 'threats', label: tr('Amenazas'), blank: true, to: modelHome(d), sub };
  }
  const open = rows.filter((r) => r.status === 'open'),
    bare = open.filter((r) => !r.mitigation).length;
  const isOpen = ([, h]: [string, { threats: typeof rows }]) => h.threats.some((r) => r.status === 'open');
  const lit = new Set([
    ...nodes.filter(isOpen).map(([id]) => id),
    ...pairs.filter(isOpen).flatMap(([id]) => id.split(' -> ')),
  ]);
  const sub = [
    bare ? tr('{n} sin mitigación escrita', { n: bare }) : tr('todas con mitigación escrita'),
    sug.length ? plural(sug.length, tr('sugerida sin modelar'), tr('sugeridas sin modelar')) : '',
    d.sys?.stray ? tr('{n} sin elemento del mapa', { n: d.sys.stray }) : '',
  ];
  return {
    key: 'threats',
    label: tr('Amenazas'),
    n: open.length,
    figure: fig(open.length, undefined, tr('abiertas de {n}', { n: rows.length })),
    bad: bare > 0,
    viz: <StrideStrip cells={strideCells(rows)} />,
    to: modelHome(d),
    spot: lit,
    sub: sub.filter(Boolean).join(' · '),
  };
}
