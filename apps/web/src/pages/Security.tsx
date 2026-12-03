/**
 * «Seguridad», an area of its own (docs/seguridad-plan.md): its menu on the left, each part on the right. Resumen says
 * what is unsafe split by whose it is: tus librerías (what the code brings from others, fixed by moving to another
 * version) and tu aplicativo (what was written here, fixed by changing the code or the design). Then each part on its
 * own page: the libraries service by service, what the code and the running app showed, and the design's threats.
 */
import { Code2, ListChecks, Package, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { type Indexed } from '../api.ts';
import { SeverityBar } from '../components/Live.tsx';
import { Lead, Skeleton } from '../components/ui.tsx';
import { plural } from '../lib/es.ts';
import { href } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';
import { FeatureList } from '../components/FeatureList.tsx';
import { SEC_FEATURE_GROUP, SEC_FEATURES, SEC_PARTS } from '../lib/securityParts.ts';
import { LEVEL, SecurityMap } from '../components/SecurityMap.tsx';
import { firstFixes, INTERNET, securityModel, worse, type Level } from '../lib/secmap.ts';
import { Stat } from './secUi.tsx';
import { useSecurity, type Sec } from './secShared.ts';
import { ScopeBar, type Scope } from '../components/Scope.tsx';
import { Authz, Data, Threats, Zones } from './SecDesign.tsx';
import { CodeAndRun, Replays } from './SecTests.tsx';
import { FlowList } from './FlowList.tsx';
import { Accepted, Asvs, Infra, Libraries } from './SecLevel.tsx';

/** What each part of the menu counts. */
const COUNT: Partial<Record<string, (x: Sec) => number>> = {
  replay: (x) => (x.ctx?.replays ?? []).filter((r) => !r.flow).length,
  flows: (x) => (x.ctx?.abuse.cases ?? []).filter((a) => a.last === 'failed').length,
  accepted: (x) => (x.ctx?.accepted ?? []).filter((r) => r.state === 'expired' || r.state === 'incomplete').length,
  asvs: (x) => (x.ctx?.asvs?.requirements ?? []).filter((r) => r.state === 'failing' || r.state === 'expired').length,
  libs: (x) => x.vulnerable,
  infra: (x) => (x.ctx?.infra?.issues ?? []).filter((i) => i.severity === 'CRITICAL' || i.severity === 'HIGH').length,
  code: (x) => x.secrets.length + x.dast.length + x.auth.reduce((k, a) => k + a.n, 0),
  threats: (x) => x.open.length + (x.ctx ? x.ctx.threats.rows.filter((r) => r.proven === 'failing' || r.chaos?.outcome === 'broke').length + x.ctx.decisions.filter((d) => !d.checked).length + x.ctx.abuse.cases.filter((a) => a.last === 'failed').length : 0),
  data: (x) => (x.ctx ? x.ctx.data.columns.filter((c) => c.class === 'secret' || c.class === 'financial' || c.class === 'personal').length + x.ctx.data.exposure.length + (x.ctx.data.hashes?.columns ?? []).filter((c) => c.plain || c.fast).length : 0),
  zones: (x) => (x.ctx ? x.ctx.findings.filter((f) => f.type.startsWith('zone-')).length : 0),
  authz: (x) => (x.ctx ? x.ctx.authz.undeclared + x.ctx.authz.mismatched + (x.ctx.authz.tested?.calls ?? []).filter((c) => c.expected === false && c.got === 'allowed').length : 0),
};
const PARTS = SEC_PARTS.map((p) => ({ ...p, n: COUNT[p.key] }));
const PART_NAME: Record<string, string> = Object.fromEntries(SEC_PARTS.map((p) => [p.key, p.label]));

export function Security({ g, parts }: { g: Indexed | null; parts: string[] }) {
  // one project or service at a time, chosen in the section's menu: every part's lists keep only what belongs to it
  const [scope, setScope] = useState<Scope>({});
  const x: Sec = { ...useSecurity(), scope };
  const at = PARTS.find((p) => p.key === parts[0])?.key ?? 'summary';
  const part = (): ReactNode => {
    if (!x.s) return <Skeleton lines={8} />;
    if (at === 'libs') return <Libraries g={g} x={x} />;
    if (at === 'code') return <CodeAndRun g={g} x={x} />;
    if (at === 'infra') return <Infra c={x.ctx} g={g} scope={x.scope} />;
    if (at === 'asvs') return <Asvs x={x} />;
    if (at === 'accepted') return <Accepted x={x} />;
    if (at === 'threats') return <Threats g={g} x={x} />;
    if (at === 'replay') return <Replays g={g} x={x} />;
    if (at === 'flows') return <FlowList abuse />;
    if (at === 'authz') return <Authz g={g} x={x} />;
    if (at === 'zones') return <Zones g={g} x={x} />;
    if (at === 'data') return <Data g={g} x={x} />;
    return <Summary g={g} x={x} />;
  };
  if (x.error) return <div className="page"><div className="notice" role="alert">{x.error}</div></div>;
  return (
    <div className="with-docs-menu">
      <nav className="docs-menu" aria-label={tr('Seguridad')}>
        <p className="docs-menu-t"><ShieldCheck aria-hidden="true" /><span><small>{tr('Sección')}</small>{tr('Seguridad')}</span></p>
        {PARTS.map((p, i) => (
          <Fragment key={p.key}>
            {p.group !== PARTS[i - 1]?.group && <h4>{p.group}</h4>}
            <a href={p.key === 'summary' ? href('security') : href('security', p.key)} aria-current={at === p.key ? 'page' : undefined}>
              <p.icon aria-hidden="true" /><span className="ellipsis">{p.label}</span>{p.n && x.s ? <span className="n num">{p.n(x)}</span> : null}
            </a>
          </Fragment>
        ))}
      </nav>
      {/* what to see, over every part but the summary and the map: the whole application or one piece */}
      <div className="page">{at !== 'summary' && at !== 'asvs' && at !== 'accepted' && at !== 'flows' && <ScopeBar g={g} value={scope} onChange={setScope} />}{part()}</div>
    </div>
  );
}

/**
 * Resumen: how the application stands against an attack at a glance (its riskiest piece, what it brings from others,
 * what was written here, what Laru checks), what to fix first across every part, the security map, and each check.
 */
function Summary({ g, x }: { g: Indexed | null; x: Sec }) {
  const c = x.ctx;
  const m = useMemo(() => (g && c ? securityModel(g, c) : undefined), [g, c]);
  if (!c) return <Skeleton lines={8} />;
  const appIssues = x.secrets.length + x.dast.length + x.auth.reduce((n, a) => n + a.n, 0) + x.open.length;
  const worst = (m?.pieces ?? []).reduce<Level>((w, p) => (p.id === INTERNET ? w : worse(w, p.level)), 'unknown');
  const count = (l: Level) => (m?.pieces ?? []).filter((p) => p.level === l).length;
  const fs = c.features, ok = fs.filter((f) => f.state === 'ok').length, bad = fs.filter((f) => f.state === 'problems').length;
  const fixes = m ? firstFixes(m, c) : { fixes: [], more: 0 };
  return (
    <>
      <div className="head"><div><h1>{tr('Seguridad')}</h1><Lead short={tr('Cómo está tu aplicativo frente a un ataque, y qué arreglar primero')}>{tr('Una vulnerabilidad de una librería es de otros: se arregla subiendo a la versión que la corrige. Una del aplicativo es de tu código o de tu diseño: un secreto escrito en el código, un puerto publicado, un endpoint sin autenticación o una amenaza sin mitigar; se arregla cambiándolos. El mapa enseña cada pieza en su zona de confianza, de la menos confiable a la más, y el camino que tendría un atacante hasta tus datos.')}</Lead></div></div>
      <div className="fh-band sec-band sec-band4">
        <Stat k={<><ShieldAlert aria-hidden="true" />{tr('Riesgo del aplicativo')}</>} n={<span className={`sec-level l-${worst}`}>{LEVEL[worst]}</span>} tone={worst === 'critical' || worst === 'high' ? 'bad' : worst === 'medium' ? 'warn' : undefined}
          s={[count('critical') ? plural(count('critical'), tr('pieza crítica'), tr('piezas críticas')) : '', count('high') ? plural(count('high'), tr('pieza de riesgo alto'), tr('piezas de riesgo alto')) : '', m && m.attack.length > 1 ? tr('hay un camino de Internet a tus datos') : ''].filter(Boolean).join(' · ') || tr('ninguna pieza de riesgo alto')} at="sec-map" />
        <Stat k={<><Package aria-hidden="true" />{tr('Tus librerías')}</>} n={x.vulnerable} of={tr('de {n} con vulnerabilidades', { n: x.checked })} tone={x.grave ? 'bad' : undefined} to={href('security', 'libs')}
          s={x.libs.length ? <>{<SeverityBar counts={x.worst} legend={false} />}{`${x.grave ? plural(x.grave, tr('grave'), tr('graves')) : tr('ninguna grave')} · ${tr('{n} con arreglo', { n: x.fixable })}`}</> : tr('sin revisar todavía')} />
        <Stat k={<><Code2 aria-hidden="true" />{tr('Tu aplicativo')}</>} n={appIssues} of={appIssues === 1 ? tr('cosa por arreglar') : tr('cosas por arreglar')} tone={x.secrets.length || x.open.some((t) => !t.mitigation) ? 'bad' : undefined} to={href('security', 'code')}
          s={[plural(x.secrets.length, tr('secreto'), tr('secretos')), plural(x.dast.length, tr('hallazgo en ejecución'), tr('hallazgos en ejecución')), plural(x.open.length, tr('amenaza abierta'), tr('amenazas abiertas'))].join(' · ')} />
        <Stat k={<><ListChecks aria-hidden="true" />{tr('Lo que Laru comprueba')}</>} n={ok} of={tr('de {n} cumplen', { n: fs.length })} tone={bad ? 'warn' : 'ok'} at="sec-checks" s={bad ? tr('{n} con algo por resolver', { n: bad }) : tr('nada por resolver')} />
      </div>
      {fixes.fixes.length > 0 && (
        <section className="panel sec-block sec-fix-first">
          <header><h3>{tr('Qué arreglar primero')}</h3><div className="meta faint">{fixes.more ? tr('las {n} más graves de {all}', { n: fixes.fixes.length, all: fixes.fixes.length + fixes.more }) : tr('de lo más grave a lo menos')}</div></header>
          <div className="body"><ol className="sec-items sec-fixes">{fixes.fixes.map((f, i) => (
            <li key={i} className={`sec-issue t-${f.tone}`}><a className="sec-line" href={href('security', f.part)}><span className="sec-n num">{i + 1}</span><span className="sec-title">{f.text}</span>{f.where && <span className="sec-where faint">{f.where}</span>}<span className="grow" /><span className="rowlink">{PART_NAME[f.part] ?? tr('Ver')}</span></a></li>
          ))}</ol></div>
        </section>
      )}
      {g && <div id="sec-map"><SecurityMap g={g} c={c} /></div>}
      <div id="sec-checks"><FeatureList fs={c.features} words={SEC_FEATURES} groups={SEC_FEATURE_GROUP} screen="security" title={tr('Qué tiene Laru y cómo está')} /></div>
    </>
  );
}
