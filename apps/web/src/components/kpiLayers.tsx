/**
 * The numbers only «Calidad» and «Seguridad» show: traceability, architecture rules and endpoints with a flow; the
 * passive DAST, auth in the code, secrets and images. Each a tile as kpiTiles.tsx describes it.
 */
import type { Gap } from '../api.ts';
import { Donut, SeverityBar } from './Live.tsx';
import { Origin } from './ui.tsx';
import { plural } from '../lib/es.ts';
import { findingHome, href, pageOf } from '../lib/route.ts';
import { authUnmeasured } from '../lib/system.ts';
import { tr } from '../lib/i18n.ts';

import { fig, nameOf, said, sum, svcs, type BandData, type Tile } from './kpiTiles.tsx';

export function traceTile(d: BandData): Tile {
  const rows = d.trace ?? [],
    proven = rows.filter((r) => r.status === 'proven').length,
    failing = rows.filter((r) => r.status === 'failing').length,
    notRun = rows.filter((r) => r.status === 'not-run').length;
  const app = d.k?.pieces.find((p) => p.type === 'application');
  return {
    key: 'trace',
    label: tr('Trazabilidad'),
    n: proven,
    figure: d.trace ? fig(proven, rows.length) : undefined,
    bad: failing > 0,
    blank: Boolean(d.trace) && !rows.length,
    viz: d.trace ? (
      <Donut
        size={34}
        parts={[
          { tone: 'ok', n: proven },
          { tone: 'err', n: failing },
          { tone: 'idle', n: notRun },
        ]}
        total={rows.length}
      />
    ) : undefined,
    ...(!d.trace
      ? { sub: '…' }
      : !rows.length
        ? { sub: tr('Ningún criterio de aceptación escrito') }
        : said([
            tr('criterios probados'),
            failing && plural(failing, tr('falla'), tr('fallan')),
            notRun && tr('{n} sin ejecutar', { n: notRun }),
            rows.length - proven - failing - notRun
              ? tr('{n} sin flujo', { n: rows.length - proven - failing - notRun })
              : '',
          ])),
    to: app ? href('docs', app.id, 't', 'trace') : href('docs'),
  };
}

export function rulesTile(d: BandData): Tile {
  const rules = (d.arch ?? []).flatMap((a) =>
    a.rules.map((r) => ({ r, broken: a.violations.filter((v) => v.index === r.index).length, piece: a.piece })),
  );
  const kept = rules.filter((x) => !x.broken).length,
    violations = sum(rules.map((x) => x.broken));
  return {
    key: 'rules',
    label: tr('Reglas de arquitectura'),
    n: kept,
    figure: d.arch ? fig(kept, rules.length, tr('se cumplen')) : undefined,
    bad: violations > 0,
    blank: Boolean(d.arch) && !rules.length,
    viz:
      d.arch && rules.length ? (
        <Donut
          size={34}
          parts={[
            { tone: 'ok', n: kept },
            { tone: 'err', n: rules.length - kept },
          ]}
          total={rules.length}
        />
      ) : undefined,
    sub: !d.arch
      ? '…'
      : !rules.length
        ? tr('Sin reglas escritas')
        : violations
          ? plural(violations, tr('violación'), tr('violaciones'))
          : tr('ninguna violación'),
    to: d.arch?.[0] ? pageOf(d.arch[0].piece) : href('docs'),
  };
}

export function endpointsTile(d: BandData): Tile {
  // until the flows load, which endpoints have one is not known
  if (!d.flows) return { key: 'endpoints', label: tr('Endpoints con flujo'), blank: true, to: href('map'), sub: '…' };
  const eps = svcs(d).flatMap((n) =>
    (d.g?.out(n.id) ?? []).filter((f) => f.p === 'exposes' && d.g?.nodes.get(f.o)?.type === 'endpoint').map((f) => f.o),
  );
  const covered = new Set(d.flows.flatMap((f) => f.last?.endpoints.map((e) => e.id) ?? [])),
    withFlow = eps.filter((id) => covered.has(id)).length;
  const subjects = eps.filter((id) => !covered.has(id));
  return {
    key: 'endpoints',
    label: tr('Endpoints con flujo'),
    n: withFlow,
    figure: fig(withFlow, eps.length),
    bad: false,
    blank: !eps.length,
    viz: (
      <Donut
        size={34}
        parts={[
          { tone: 'ok', n: withFlow },
          { tone: 'warn', n: eps.length - withFlow },
        ]}
        total={eps.length}
      />
    ),
    sub: !eps.length
      ? tr('Ningún servicio expone endpoints')
      : subjects.length
        ? tr('{n} sin ningún flujo', { n: subjects.length })
        : tr('todos con un flujo'),
    to: findingHome('untested-endpoint', subjects, (id) => Boolean(d.g?.nodes.has(id))),
    spot: new Set(
      svcs(d)
        .filter((n) => d.g?.out(n.id).some((f) => f.p === 'exposes'))
        .map((n) => n.id),
    ),
  };
}

export function dastTile(d: BandData): Tile {
  const all = Object.entries(d.sys?.nodes ?? {}).filter(([, h]) => h.dast),
    n = sum(all.map(([, h]) => h.dast!.error + h.dast!.warning + h.dast!.info));
  const has = (id: string) => Boolean(d.g?.nodes.has(id)),
    subjects = all.map(([id]) => id);
  if (!all.length)
    return {
      key: 'dast',
      label: tr('DAST pasivo'),
      blank: !d.ov?.runs.length,
      n: 0,
      figure: d.ov?.runs.length ? fig(0) : undefined,
      to: findingHome('dast-csp', subjects, has),
      sub: d.ov?.runs.length ? tr('nada que decir en lo que vieron los runs') : tr('sin medir: ningún run todavía'),
    };
  const w = sum(all.map(([, h]) => h.dast!.warning)),
    e = sum(all.map(([, h]) => h.dast!.error)),
    i = sum(all.map(([, h]) => h.dast!.info));
  const words = [
    e ? plural(e, tr('grave'), tr('graves')) : '',
    w ? plural(w, tr('aviso'), tr('avisos')) : '',
    i ? plural(i, tr('informativo'), tr('informativos')) : '',
  ].filter(Boolean);
  return {
    key: 'dast',
    label: tr('DAST pasivo'),
    n,
    figure: fig(n),
    bad: e > 0,
    to: findingHome('dast-csp', subjects, has),
    spot: new Set(subjects),
    // the DAST's own grades (error, warning, info), never read as a library's severities
    viz: (
      <Donut
        size={34}
        parts={[
          { tone: 'err', n: e },
          { tone: 'warn', n: w },
          { tone: 'idle', n: i },
        ]}
        total={n}
        label={words.join(' · ')}
      />
    ),
    ...said([...words, tr('en {names}', { names: subjects.map((id) => nameOf(d.g, id)).join(', ') })]),
  };
}

export function authTile(d: BandData): Tile {
  const all = svcs(d)
    .map((n) => [n, d.sys?.nodes[n.id]?.auth] as const)
    .filter(([, a]) => a?.endpoints);
  // a service whose central rules Laru cannot read counts in no figure: «sin medir», never «no auth»
  const read = all.filter(([, a]) => a!.code !== undefined);
  const eps = sum(read.map(([, a]) => a!.endpoints)),
    code = sum(read.map(([, a]) => a!.code ?? 0)),
    open = sum(read.map(([, a]) => a!.open)),
    contract = sum(all.map(([, a]) => a!.contract));
  // unmeasured because its map is older than Laru's reading of the central rules: the gap that reads it again
  const unread = all.filter(([, a]) => a!.code === undefined).map(([n]) => n);
  const old = d.sys?.gaps.find((x) => x.key === 'old-map' && unread.some((n) => x.subject === `repo:${n.repo}`));
  const unmeasured = authUnmeasured(Boolean(old));
  const most = [...all].sort((a, b) => b[1]!.endpoints - a[1]!.endpoints)[0]?.[0];
  const opened = open ? plural(open, tr('declarado público'), tr('declarados públicos')) : '';
  return {
    key: 'auth',
    label: tr('Auth en el código'),
    ...(read.length ? { origin: 'extracted' as const } : {}),
    n: code + open,
    figure: read.length ? fig(code + open, eps, tr('endpoints')) : undefined,
    blank: !read.length,
    gap: read.length ? undefined : old,
    viz: eps ? (
      <Donut
        size={34}
        parts={[
          { tone: 'ok', n: code },
          { tone: 'run', n: open },
          { tone: contract ? 'warn' : 'idle', n: eps - code - open },
        ]}
        total={eps}
      />
    ) : undefined,
    tip: all.length
      ? [
          opened,
          contract ? tr('el contrato la documenta en {n}', { n: contract }) : tr('ningún contrato la documenta'),
          unread.length ? `${unread.map((n) => n.name).join(', ')}: ${unmeasured}` : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : undefined,
    sub: !all.length ? (
      d.sys ? (
        tr('Ningún endpoint en el mapa')
      ) : (
        '…'
      )
    ) : !read.length ? (
      unmeasured
    ) : (
      <>
        {opened && `${opened} · `}
        {contract ? tr('{n} en el contrato', { n: contract }) : tr('ningún contrato la documenta')}
        {contract ? <Origin of="declared" label={false} /> : null}
      </>
    ),
    to: most ? href('map', most.id, 't', 'contracts') : href('docs'),
    spot: new Set(all.map(([n]) => n.id)),
  };
}

export function secretsTile(d: BandData): Tile {
  const inCode = d.ov?.findings.byType['secret-in-code'] ?? 0;
  const pieces = (d.k?.pieces ?? []).filter((p) => p.type === 'secrets'),
    documented = sum(pieces.map((p) => ((p.fields.needs ?? []) as unknown[]).length));
  const holders = Object.entries(d.sys?.nodes ?? {})
    .filter(([, h]) => h.secrets)
    .map(([id]) => id);
  // the services whose own code holds one written
  const coded = Object.entries(d.sys?.nodes ?? {})
    .filter(([, h]) => h.codeSecrets?.length)
    .map(([id]) => id);
  return {
    key: 'secrets',
    label: tr('Secretos'),
    origin: 'extracted',
    n: inCode,
    figure: d.ov ? fig(inCode, undefined, tr('en el código')) : undefined,
    bad: inCode > 0,
    blank: !d.ov,
    tip: [
      pieces.length ? tr('{n} documentados en Secretos', { n: documented }) : tr('ninguna pieza de Secretos'),
      holders.length ? tr('{n} piezas los guardan', { n: holders.length }) : '',
      coded.length ? tr('escritos en el código de {names}', { names: coded.map((id) => nameOf(d.g, id)).join(', ') }) : '',
    ]
      .filter(Boolean)
      .join(' · '),
    // the line says what is documented; who holds them, on hover and for a screen reader
    sub: (
      <>
        {pieces.length ? tr('{n} documentados', { n: documented }) : tr('ninguna pieza de Secretos')}
        <Origin of="declared" label={false} />
        {holders.length > 0 && (
          <span className="sr-only"> · {tr('{n} piezas los guardan', { n: holders.length })}</span>
        )}
      </>
    ),
    // where they are fixed: the Secrets piece, which lists them
    to: findingHome('secret-in-code', d.ov?.findings.subjects?.['secret-in-code'], (id) => Boolean(d.g?.nodes.has(id)), d.k?.pieces),
    spot: new Set([...holders, ...coded]),
  };
}

export function imagesTile(d: BandData): Tile {
  const all = Object.entries(d.sys?.nodes ?? {}).filter(([, h]) => h.image),
    counts: Record<string, number> = {};
  for (const [, h] of all) for (const [s, n] of Object.entries(h.image!.counts)) counts[s] = (counts[s] ?? 0) + n;
  const env = (d.envs ?? []).find((e) => !e.url && !/^f-/.test(e.env))?.env ?? '<env>';
  if (!all.length) {
    // what Laru could not measure, as a gap: its command, and the button that scans here (off with no env up)
    const why = tr('sin auditar');
    const gap: Gap = {
      key: 'gate',
      subject: '',
      what: tr('Imágenes'),
      why,
      command: `laru images audit ${env}`,
      auto: { job: 'images' },
      params: {},
    };
    return {
      key: 'images',
      label: tr('Imágenes'),
      blank: true,
      to: href('envs'),
      sub: d.sys ? why : '…',
      gap: d.sys ? gap : undefined,
    };
  }
  const n = sum(Object.values(counts));
  return {
    key: 'images',
    label: tr('Imágenes'),
    n,
    figure: fig(n, undefined, tr('vulnerabilidades')),
    bad: (counts.CRITICAL ?? 0) > 0,
    viz: <SeverityBar counts={counts} legend={false} />,
    sub: tr('en {n} imágenes', { n: all.length }),
    to: href('map', all[0][0], 't', 'libs'),
    spot: new Set(all.map(([id]) => id)),
  };
}
