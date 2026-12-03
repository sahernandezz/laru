/**
 * What sits under the system map: every component in one table, or one component's sheet. A sheet puts together what
 * the code says (extracted), what someone wrote (declared) and what the flows saw on their last run (observed).
 */
import { Braces, Database, Download, GitBranch, Globe, Package, Pencil, Plug, Plus, Server, ShieldCheck, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { api, useApi, type AppCoverage, type ContractRun, type ImageAudit, type ImageScan, type Audit, type DbMigration, type PackageVulns, type DocPiece, type EnvSummary, type Fact, type Finding, type FlowInfo, type Gap, type Indexed, type KnowledgeData, type MapNode, type MockContract, type Seen, type VarsData, type VersionFrom } from '../api.ts';
import { Count, Donut, Gaps, jobSpec, LiveAction, SEVERITIES, SEVERITY_WORDS, SeverityBar, SheetSummary, SummaryHead, useJob, type Part, type Severity, type SheetState, type Tile, type Todo, type Tone } from '../components/Live.tsx';
import { Accept } from '../components/Accept.tsx';
import { AllButton, DesignList, Drift, EndpointBody, EntityRow, EventRow, Missing, MockContractView, Operation, slug, useOpen, type Loaded, type Shape } from '../components/Contract.tsx';
import { ActionButton, CopyButton, Dot, Lead, Origin, Skeleton, Status, Tabs } from '../components/ui.tsx';
import { contractsText, diffsOf, entitiesOf, errorsOf, eventsOf, groupApi, moduleApi, norm, noteParts, opOfEndpoint, opsOf, seenOfOp, serviceApi, strayDrift, type ApiGroup, type ApiRow, type Ev } from '../lib/contracts.ts';
import { ago, FINDING, findingText, findingTextAfter, KIND, kindOf, lastText, MOCK_MODE, pieceLabel, plural, secs, SEVERITY, STATUS } from '../lib/es.ts';
import { Inline } from '../lib/md.tsx';
import { href, queryOf } from '../lib/route.ts';
import { appsOf, groupsOf, pieceOn } from '../lib/sysmap.ts';
import { linkEnd, nodeParts, nodeTab, through } from '../lib/nodeTabs.ts';
import { AddMenu, Anchors, coverageTile, docState, FacetList, facetsOf, flowsTile, PieceFields, staleTodo, useOwed } from './Docs.tsx';
import { failedOn, flowDot, Spark, walkers } from './Flows.tsx';
import { LEVEL_WORD } from './Sheets.tsx';
import { LOCALE, tr, trx } from '../lib/i18n.ts';
import { TechIcon } from '../components/TechIcon.tsx';
import { download } from '../lib/download.ts';
import { fromService } from '../lib/service-es.ts';
import { libInfo, managedName, registryOf } from '../lib/libs.ts';
import { Ring, RunBox, TestLevels, TestsSummary, useTestRuns, type LiveTest } from '../components/TestList.tsx';
import { knownPurpose, readValue } from '../lib/vars.ts';

const ICON: Record<string, LucideIcon> = { service: Server, datastore: Database, external: Globe };
const where = (f: Fact) => (f.anchor ? `${f.anchor.path.split('/').pop()}${f.anchor.line ? `:${f.anchor.line}` : ''}` : '');
const full = (f: Fact) => (f.anchor ? `${f.anchor.repo}:${f.anchor.path}${f.anchor.line ? `:${f.anchor.line}` : ''}` : '');
/** The managed service it is, with its engine and the size its Terraform or manifest gives it: `AWS Lambda (512 MB, 2 réplicas)`. */
const deployedAs = (n: MapNode) => {
  const a = n.attrs ?? {}, size = [a.engine, a.memory, a.cpu, a.replicas && plural(Number(a.replicas), tr('réplica'), tr('réplicas'))].filter(Boolean).join(', ');
  return `${String(a.cloud)}${size ? ` (${size})` : ''}`;
};
type Hop = NonNullable<NonNullable<NonNullable<FlowInfo['last']>['failure']>['hop']>;
const failed = (f: FlowInfo) => f.last?.status === 'failed';

export { through };

/** Its tables and topics: mapped in the code, or held by a store. */
function dataOf(g: Indexed, n: MapNode) {
  const out = g.out(n.id);
  const ids = (ps: string[]) => new Set(out.filter((f) => ps.includes(f.p)).map((f) => f.o)).size;
  if (n.type === 'service') return { tables: ids(['maps-table']), topics: ids(['publishes', 'consumes']) };
  const held = out.filter((f) => f.p === 'contains').map((f) => g.nodes.get(f.o)?.type);
  return { tables: held.filter((t) => t === 'table').length, topics: held.filter((t) => t === 'topic').length };
}
const dataText = (d: { tables: number; topics: number }) => [d.tables && plural(d.tables, tr('tabla'), tr('tablas')), d.topics && plural(d.topics, tr('tema'), tr('temas'))].filter(Boolean).join(' · ');

/** «Componentes»: services, stores and externals, each with what it exposes and holds and how its flows did. */
export function Components({ g, flows, k, onOpen }: { g: Indexed; flows?: FlowInfo[]; k?: KnowledgeData; onOpen: () => void }) {
  const apps = appsOf(g);
  // with several applications, each one's pieces together, in the order laru.yaml lists them
  const order = apps ? groupsOf(g, []).order : [];
  const nodes = g.map.nodes.filter((n) => ICON[n.type]).sort((a, b) => (apps ? order.indexOf(apps.get(a.id)!) - order.indexOf(apps.get(b.id)!) : 0));
  const docs = k && new Set(k.pieces.map((p) => p.id));
  return (
    <section className="panel" aria-labelledby="components-h">
      <header><h2 id="components-h">{tr('Componentes')}</h2><div className="meta">{plural(nodes.length, tr('componente'), tr('componentes'))}</div></header>
      <div className="scroll-x"><table className="t components">
        <thead><tr><th>{tr('Nombre')}</th>{apps && <th>{tr('Aplicativo')}</th>}<th>{tr('Tipo')}</th><th>{tr('Dónde')}</th><th className="r">Endpoints</th><th>{tr('Datos')}</th><th>{tr('Flujos')}</th><th>{tr('Documentación')}</th></tr></thead>
        <tbody>{nodes.map((n) => {
          const Icon = ICON[n.type];
          const eps = n.type === 'service' ? g.out(n.id).filter((f) => f.p === 'exposes').length : undefined;
          const data = dataText(dataOf(g, n));
          const fl = flows && through(flows, n.id), bad = fl?.filter(failed).length ?? 0;
          const flowCell = fl?.length ? <>{fl.length}{bad > 0 && <span className="err-ink"> · {bad} {bad === 1 ? tr('falla') : tr('fallan')}</span>}</> : null;
          return (
            <tr key={n.id}>
              <td className="wrap">
                <a className="rowlink comp-name" href={href('map', n.id)} onClick={onOpen}><TechIcon g={g} node={n} fallback={Icon} />{n.name}</a><span className="only-sm faint"> {kindOf(n)}</span>
                <div className="only-sm faint sub">{[eps !== undefined && plural(eps, tr('endpoint'), tr('endpoints')), data, fl?.length && plural(fl.length, tr('flujo'), tr('flujos'))].filter(Boolean).join(' · ')}{bad > 0 && <span className="err-ink"> · {bad} {bad === 1 ? tr('falla') : tr('fallan')}</span>}</div>
              </td>
              {apps && <td>{apps.get(n.id)}</td>}
              <td>{kindOf(n)}</td>
              <td className="mono clip" title={n.type === 'service' ? `${n.repo}/${String(n.attrs?.dir)}` : undefined}>{n.type === 'service' ? <>{n.repo}<span className="faint">/{String(n.attrs?.dir)}</span></> : <span className="faint">—</span>}</td>
              <td className="r num">{eps ?? <span className="faint">—</span>}</td>
              <td>{data || <span className="faint">—</span>}</td>
              <td className="num">{flowCell ?? <span className="faint">—</span>}</td>
              <td>{!docs ? <span className="faint">—</span> : docs.has(n.id) ? tr('Documentado') : <span className="faint">{tr('Sin documentar')}</span>}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </section>
  );
}

const OPEN_IN: Record<string, [string, string]> = { relational: ['data', tr('Abrir en Bases')], queue: ['queues', tr('Abrir en Colas')], file: ['storage', tr('Abrir en Almacenamiento')] };

/** One service, store or external: its header, how the flows that cross it did, and its tabs. */
export function NodeSheet({ g, node, flows, k, seen, reload, headRef, close, tabArg }: { g: Indexed; node: MapNode; flows?: FlowInfo[]; k?: KnowledgeData; seen: Loaded<Seen>; reload: () => void; headRef: RefObject<HTMLHeadingElement | null>; close: () => void; tabArg?: string }) {
  // the tab is the address's: the sheet keeps no copy of it, so a click moves the menu and the sheet in the same frame
  const parts = nodeParts(g, node, k, flows);
  const { svc, out, inn, endpoints, links, tables, events, vars, flags, libs, held, tests, mine, tabs } = parts;
  const tab = nodeTab(parts, tabArg);
  const Icon = ICON[node.type] ?? Server;
  const piece = pieceOn(g, k?.pieces, node.id);
  const app = k?.pieces.find((p) => p.type === 'application');
  // the documented features whose code lives in it, as their anchors fall in its folder
  const features = (k?.pieces ?? []).filter((p) => (p.type === 'module' || p.type === 'process') && p.homes?.services.includes(node.id));
  // The failing hop of a flow, when it ended in this node.
  // (a run that passed may still carry the failure of a retry before it: that one did not fail here)
  const here = (f: FlowInfo) => (f.last?.status === 'failed' && f.last.failure?.hop?.to === node.name ? f.last.failure.hop : undefined);

  const repo = g.nodes.get(`repo:${node.repo}`);
  const open = node.type === 'external' ? ['mocks', tr('Mocks y fallos')] : OPEN_IN[node.kind ?? ''];

  // what its sheet opens with: how its flows, libraries and documentation are doing, its figures, and what it lacks
  const audit = useApi<{ last: Audit | null }>(svc ? '/api/vulnerabilities' : null).data?.last?.services[node.id];
  const cov = useApi<AppCoverage>(svc && node.repo ? '/api/coverage' : null).data;
  const dast = (useApi<Finding[]>(svc ? '/api/findings' : null).data ?? []).filter((f) => f.subject === node.id && f.type.startsWith('dast-') && !f.accepted).length;
  const owed = useOwed(k, piece);
  const bad = mine.filter(failed), at = mine.filter((f) => here(f));
  const worst = bySeverity(audit?.packages.map((x) => ({ severity: SEVERITIES[worstOf(x)] ?? 'UNKNOWN' })) ?? []);
  const grave = (['MALICIOUS', 'CRITICAL', 'HIGH'] as const).reduce((n, x) => n + (worst[x] ?? 0), 0), vulnerable = audit?.packages.length ?? 0;
  const states: SheetState[] = [
    flows ? (!mine.length ? { tone: 'idle', word: tr('Sin flujos'), title: tr('Ningún flujo lo recorre en su último run.') } : bad.length ? { tone: 'err', word: tr('Falla'), title: bad.map((f) => f.title).join(', ') } : { tone: 'ok', word: tr('Pasa') }) as SheetState : undefined,
    vulnerable ? { tone: grave ? 'err' : 'warn', word: plural(vulnerable, tr('librería vulnerable'), tr('librerías vulnerables')) } as SheetState : undefined,
    dast ? { tone: 'warn', word: tr('DAST: {n}', { n: dast }), title: tr('Cabeceras o respuestas que corregir') } as SheetState : undefined,
    piece?.freshness === 'stale' ? { tone: 'warn', word: tr('Desactualizada'), title: tr('El código anclado cambió') } as SheetState : undefined,
    piece ? docState(piece) : k ? { tone: 'warn', word: tr('Sin documentar') } as SheetState : undefined,
  ].filter((x): x is SheetState => Boolean(x));
  const tab_ = (key: string) => href('map', node.id, 't', key);
  const total = Object.values(tests).reduce((a, b) => a + b, 0);
  const tiles: Tile[] = svc ? [
    { label: tr('Endpoints'), icon: Plug, value: endpoints.length, sub: plural(events.size, tr('evento'), tr('eventos')), to: tab_('contracts') },
    flowsTile(mine, Boolean(flows), tab_('flows')),
    ...(node.repo ? [coverageTile(cov, [node.repo], false, href('repos', node.repo, 't', 'coverage'))] : []),
    { label: tr('Librerías vulnerables'), icon: ShieldCheck, value: audit ? <>{vulnerable}<span className="faint"> / {audit.checked}</span></> : '—', parts: audit ? severityParts(worst) : undefined, total: audit?.checked, sub: audit ? <SeverityBar counts={worst} legend={false} /> : tr('sin revisar'), to: tab_('libs') },
    { label: tr('Pruebas'), value: total, sub: Object.entries(tests).map(([t, n]) => `${t} ${n}`).join(' · ') || undefined, to: tab_('tests') },
  ] : [flowsTile(mine, Boolean(flows), tab_('flows')), ...tabs.filter((t) => t.n !== undefined && t.key !== 'flows').map((t) => ({ label: t.label, value: t.n, to: tab_(t.key) }))];
  const say = (f: FlowInfo) => { const hop = here(f)!; return tr('«{title}» falló aquí: {status} en {what}', { title: f.title, status: String(hop.status ?? hop.error ?? tr('sin respuesta')), what: hop.what }); };
  const line = (key: string, t: string, action?: ReactNode): Todo => ({ key, text: t, plain: t, action });
  const todo: Todo[] = [
    ...(!piece && k ? [line('doc', tr('Escribir para qué está y qué hacer cuando falla'), <a className="btn sm" href={href('docs', 'new', node.type, app?.id ?? '-', node.id)}>{tr('Documentar')}</a>)] : []),
    ...(piece ? staleTodo(piece, reload) : []),
    ...at.map((f) => line(`here-${f.id}`, say(f), <a className="btn sm" href={href('docs', f.id, 'map')}>{tr('Ver')}</a>)),
    ...bad.filter((f) => !at.includes(f)).map((f) => line(`fail-${f.id}`, tr('«{title}» falló en su último run', { title: f.title }), <a className="btn sm" href={href('docs', f.id, 'map')}>{tr('Ver')}</a>)),
    ...(grave ? [line('vulns', plural(grave, tr('librería con vulnerabilidades graves'), tr('librerías con vulnerabilidades graves')), <a className="btn sm" href={tab_('libs')}>{tr('Ver')}</a>)] : []),
    ...(dast ? [line('dast', dast === 1 ? tr('1 cabecera o respuesta que corregir (DAST)') : tr('{n} cabeceras o respuestas que corregir (DAST)', { n: dast }), <a className="btn sm" href={tab_('libs')}>{tr('Ver')}</a>)] : []),
    ...(owed?.lines ?? []),
  ];

  return (
    <div className="node-sheet" onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <SheetSummary headRef={headRef} title={node.name} sub={piece?.summary} states={states} tiles={tiles} todo={todo}
        badge={<><span className="type-badge"><TechIcon g={g} node={node} fallback={Icon} />{pieceLabel(node.type)}{kindOf(node) ? `, ${kindOf(node)}` : ''}</span>{' '}{piece && <Origin of="declared" />} <Origin of="extracted" /></>}
        meta={<>
          <code>{node.id}</code><CopyButton value={node.id} label={tr('Copiar el id')} />
          {node.repo && <a className="rowlink" href={href('repos', node.repo)} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><GitBranch size={13} />{node.repo}</a>}
          {node.attrs?.dir !== undefined && <span className="mono">{String(node.attrs.dir)}/</span>}
          {repo && <span className="mono">{String(repo.attrs?.ref)}@{String(repo.attrs?.commit).slice(0, 7)}</span>}
          {node.attrs?.cloud !== undefined && <span title={String(node.attrs.terraform ?? node.attrs.manifest ?? '')}>{tr('Desplegado como {cloud}', { cloud: deployedAs(node) })}</span>}
          {node.attrs?.source === 'terraform' && node.anchor && <span>{tr('Solo lo declara el Terraform, en')}{' '}<span className="mono">{node.anchor.repo}:{node.anchor.path}:{node.anchor.line}</span></span>}
          {features.length > 0 && <span className="node-features"><span className="faint">{tr('Features que viven aquí:')}</span>{' '}{features.map((p, i) => <span key={p.id}>{i ? ', ' : ''}<a className="rowlink" href={href('docs', p.id)}>{p.title}</a></span>)}</span>}
        </>}
        actions={<>
          {open && <a className="btn" href={href(open[0])}>{node.type === 'external' ? <Plug /> : <Database />}{open[1]}</a>}
          {piece && k ? <><a className="btn" href={href('docs', piece.id, 'edit')}><Pencil />{tr('Editar la documentación')}</a><AddMenu k={k} p={piece} /></>
            : k && <a className="btn primary" href={href('docs', 'new', node.type, app?.id ?? '-', node.id)}><Pencil />{tr('Documentar')}</a>}
        </>}
        more={piece && <a className="rowlink linkish" href={href('docs', piece.id)}>{tr('Ver todo lo que debe ({n}) ›', { n: todo.length })}</a>} />

      <Tabs id="node" label={tr('Secciones de {name}', { name: node.name })} value={tab} className="tabs piece-tabs" onChange={(t) => { location.hash = href('map', node.id, 't', t); }} tabs={tabs} />
      <div role="tabpanel" id="node-panel" aria-labelledby={`node-tab-${tab}`}>
        {tab === 'contracts' && <ServiceContracts g={g} node={node} k={k} seen={seen} flows={flows} />}
        {tab === 'contract' && <MockedFrom g={g} node={node} k={k} seen={seen} />}
        {tab === 'content' && <><Content g={g} held={held} /><Migrations hint={held.length > 0} owners={[...new Set(inn.filter((f) => f.p === 'uses').map((f) => g.nodes.get(f.s)!))].filter((n) => n?.attrs?.migrations)} /></>}
        {tab === 'links' && <Links g={g} node={node} links={links} k={k} seen={seen.data} />}
        {tab === 'data' && <><ServiceData g={g} node={node} k={k} tables={[...tables]} /><Migrations owners={[node]} hint={tables.size > 0} /></>}
        {tab === 'vars' && <ServiceVars g={g} vars={vars} k={k} />}
        {tab === 'flags' && <ServiceFlags g={g} flags={flags} k={k} />}
        {tab === 'tests' && <ServiceTests g={g} node={node} flows={flows} mine={mine} />}
        {tab === 'libs' && <><Received id={node.id} seen={mine.length > 0} /><Libs g={g} libs={libs} k={k} id={node.id} /></>}
        {tab === 'flows' && <NodeFlows g={g} node={node} flows={flows} mine={mine} here={here} />}
        {tab === 'docs' && (!k ? <section className="panel"><div className="empty">—</div></section> : piece ? <><DesignList k={k} g={g} p={piece} seen={seen.data} /><PieceFields k={k} p={piece} /><div style={{ height: 16 }} />{piece.anchors?.length ? <><Anchors p={piece} /><div style={{ height: 16 }} /></> : null}<FacetList k={k} {...facetsOf(k, piece)} /></> : (
          <section className="panel"><div className="empty">{tr('Nadie ha escrito para qué está, qué no debe hacer ni qué hacer cuando falla.')}{' '}<a className="rowlink" href={href('docs', 'new', node.type, app?.id ?? '-', node.id)}>{tr('Documentar')}</a></div></section>
        ))}
      </div>
    </div>
  );
}

/** A finding's severity in its ring: its tone, and its words as the audits' («error» is a high one). */
const FINDING_SEV: Record<Finding['severity'], [Tone, Severity]> = { error: ['err', 'HIGH'], warning: ['warn', 'MEDIUM'], info: ['idle', 'LOW'] };
const FINDING_RANK: Record<Finding['severity'], number> = { error: 0, warning: 1, info: 2 };

/**
 * What its answers to the browser carried, or lacked, in the last runs (passive DAST findings): a ring of them by
 * severity (and those accepted), then each, the gravest first, to accept with its reason.
 */
function Received({ id, seen }: { id: string; seen: boolean }) {
  const fl = useApi<Finding[]>('/api/findings');
  const [accepting, setAccepting] = useState<Finding | null>(null);
  const all = (fl.data ?? []).filter((f) => f.subject === id && f.type.startsWith('dast-'));
  const hits = all.filter((f) => !f.accepted).sort((a, b) => FINDING_RANK[a.severity] - FINDING_RANK[b.severity]);
  // checked and clean is not the same as never checked: a run that went through it says so
  if (!hits.length) return fl.data && seen ? <p className="verdict"><Status state="ok">{all.length ? tr('DAST pasivo: nada que corregir en sus respuestas; {n} aceptados con su motivo.', { n: all.length }) : tr('DAST pasivo: sus respuestas en los últimos runs no traen nada que corregir.')}</Status></p> : null;
  const ring: Part[] = [...(Object.keys(FINDING_SEV) as Array<Finding['severity']>).map((s): Part => { const n = hits.filter((f) => f.severity === s).length, [tone, sev] = FINDING_SEV[s]; return { tone, n, label: SEVERITY_WORDS[sev][n === 1 ? 0 : 1] }; }), { tone: 'ok', n: all.length - hits.length, label: all.length - hits.length === 1 ? tr('aceptado con su motivo') : tr('aceptados con su motivo') }];
  return (
    <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="dast-h">
      <header><h3 id="dast-h"><ShieldCheck size={14} style={{ verticalAlign: -2, marginRight: 6 }} />{tr('Lo que el navegador recibió de él (DAST pasivo)')}</h3><div className="meta"><Origin of="observed" /></div></header>
      <SummaryHead parts={ring} headline={hits.length === 1 ? tr('1 cabecera o respuesta que corregir') : tr('{n} cabeceras o respuestas que corregir', { n: hits.length })} sub={tr('en los últimos runs')} />
      <Lead short={tr('Fallos de seguridad en lo que responde este servicio')}>{tr('Lo que las respuestas de este servicio en los últimos runs no deberían llevar, o les falta: cabeceras de seguridad, cookies, CORS, versiones, secretos en URLs y stack traces. Se lee de las trazas; a la aplicación no se le envía nada.')}</Lead>
      <ul className="owed-list">{hits.map((f) => {
        // the run and the step its evidence comes from: «run 32 registrar-cliente · Registrar un cliente»
        const ev = f.evidence?.match(/^run (\d+) \S+ · (.+)$/);
        return (
        <li key={f.key}><span className="owed-kind"><span className={`sev ${SEVERITY[f.severity].cls}`}><i aria-hidden="true" />{SEVERITY[f.severity].label}</span></span><span className="owed-text" title={FINDING[f.type] ?? f.type}><Inline text={findingText(f)} />
          {ev && <span className="sub faint" style={{ display: 'block', fontSize: 'var(--t-12)' }}><a className="rowlink" href={href('runs', ev[1])}>{tr('run {n}', { n: ev[1] })}</a> · {ev[2]}</span>}</span>
          <span className="owed-btns"><button className="btn sm" onClick={() => setAccepting(f)}>{tr('Aceptar con motivo')}</button></span></li>
        );
      })}</ul>
      {accepting && <Accept f={{ key: accepting.key, title: tr('el hallazgo'), text: `${FINDING[accepting.type] ?? accepting.type}. ${findingText(accepting)}` }} onClose={() => setAccepting(null)} onDone={() => { setAccepting(null); fl.reload(); }} />}
    </section>
  );
}

const nameOf = (g: Indexed, id: string) => { const n = g.nodes.get(id); return n?.type === 'endpoint' ? `${g.nodes.get(n.service ?? '')?.name} ${n.name}` : n?.name ?? id; };

/** A store's tables or topics: who maps them in the code, and who was seen reading or writing them. */
function Content({ g, held }: { g: Indexed; held: MapNode[] }) {
  if (!held.length) return <section className="panel"><div className="empty"><Missing how={tr('Aparece en cuanto el código mapee o cree sus tablas o temas, o un run los toque.')}>{tr('No se conoce nada dentro de este almacén.')}</Missing></div></section>;
  const VERB: Record<string, string> = { 'maps-table': tr('mapea'), 'defines-table': tr('la define'), publishes: tr('publica'), consumes: tr('consume'), reads: tr('lee'), writes: tr('escribe') };
  const said = (fs: Fact[]) => [...Map.groupBy(fs, (f) => f.s)].map(([s, x]) => `${nameOf(g, s)} ${[...new Set(x.map((f) => VERB[f.p]))].join(' y ')}`).join(' · ');
  return (
    <section className="panel"><header><h3>{tr('Contenido')}</h3><div className="meta">{held.every((n) => n.type === 'topic') ? plural(held.length, tr('tema'), tr('temas')) : plural(held.length, tr('tabla'), tr('tablas'))}</div></header>
      <Lead short={tr('Quién crea sus datos y quién los usó en los runs')}>{tr('Lo que guarda: quién lo mapea o lo crea en el código y, aparte, quién lo leyó o escribió en los runs.')}</Lead><div className="scroll-x"><table className="t">
      <thead><tr><th>{held.every((n) => n.type === 'topic') ? tr('Tema@@Kafka') : tr('Tabla')}</th><th>{tr('En el código')}</th><th><Origin of="observed" label={false} />{' '}{tr('Datos reales')}</th></tr></thead>
      <tbody>{held.map((n) => {
        const inn = g.in(n.id);
        const code = inn.filter((f) => f.origin !== 'observed' && f.p in VERB && f.p !== 'reads' && f.p !== 'writes');
        const seen = inn.filter((f) => f.seen && (f.p === 'reads' || f.p === 'writes'));
        const last = seen.reduce<Fact['seen']>((a, f) => (!a || Number(f.seen!.run) > Number(a.run) ? f.seen : a), undefined);
        return (
          <tr key={n.id}>
            <td className="mono">{n.name}</td>
            <td className="wrap">{code.length ? <><Origin of="extracted" label={false} /> {said(code)}</> : <span className="faint">{tr('nadie lo mapea ni lo crea en el código')}</span>}</td>
            <td className="wrap">{seen.length ? <><Origin of="observed" label={false} /> {said(seen)} <span className="faint">{tr('(run')}{' '}{last?.run}, {last?.count}×)</span></> : <span className="faint">{tr('ningún run lo ha tocado todavía')}</span>}</td>
          </tr>
        );
      })}</tbody>
    </table></div></section>
  );
}

const VERB: Record<string, [string, string]> = {
  calls: [tr('Llama a'), tr('Lo llama')], uses: [tr('Usa'), tr('Lo usa')], 'maps-table': [tr('Mapea la tabla'), ''], 'defines-table': [tr('Crea la tabla'), ''], publishes: [tr('Publica en'), ''], consumes: [tr('Consume'), ''], 'reads-var': [tr('Lee'), ''], 'declares-var': [tr('Recibe'), ''],
  reads: [tr('Lee'), tr('Lo lee')], writes: [tr('Escribe en'), tr('Lo escribe')],
};

/** How many endpoints the runs saw, in one env or in any. */
const seenText = (n: number, env?: string) => (env ? (n === 1 ? tr('{n} visto en {env}', { n, env }) : tr('{n} vistos en {env}', { n, env })) : plural(n, tr('visto en los runs'), tr('vistos en los runs')));
const real = (f: Fact) => f.origin === 'observed' || Boolean(f.seen);

/**
 * A fact's note in the interface's language: how the code reaches the other end (its configuration, a REST client, a
 * proxy, the gateway in between). The map writes it in English, for the agent and the vault.
 */
export function noteText(note: string): string {
  return noteParts(note).map((part) => {
    let m: RegExpMatchArray | null;
    if ((m = part.match(/^config (\S+?)(?: \((\w+)\))?$/))) return m[2] ? tr('su configuración {key}, perfil {profile}', { key: m[1], profile: m[2] }) : tr('su configuración {key}', { key: m[1] });
    if ((m = part.match(/^rest client (.+)$/))) return tr('el cliente REST {name}', { name: m[1] });
    if ((m = part.match(/^base URL from (\S+)$/))) return tr('la dirección que le da {v}', { v: m[1] });
    if ((m = part.match(/^via proxy (\S+)$/))) return tr('por su proxy {prefix}', { prefix: m[1] });
    if ((m = part.match(/^through (\S+)(?: (.+))?$/))) return m[2] ? tr('a través de {via} ({route})', { via: m[1], route: m[2] }) : tr('a través de {via}', { via: m[1] });
    if ((m = part.match(/^sends (mail|text messages) \((.+)\)$/))) return m[1] === 'mail' ? tr('envía correo ({p})', { p: m[2] }) : tr('envía SMS ({p})', { p: m[2] });
    if ((m = part.match(/^payload (.+)$/))) return tr('lleva {type}', { type: m[1] });
    if ((m = part.match(/^key (.+)$/))) return tr('con clave {type}', { type: m[1] });
    if ((m = part.match(/^group (.+)$/))) return tr('en el grupo {group}', { group: m[1] });
    if (part === 'compose depends_on') return tr('su compose lo arranca antes (depends_on)');
    if (part === 'listed in an example env file') return tr('aparece en un fichero de ejemplo de variables');
    if (part === 'declared in laru.yaml') return tr('declarado en laru.yaml');
    if (part === 'across projects') return tr('entre proyectos');
    return part;
  }).join(', ');
}
/** Calls shown at once in a card; the rest open with a click. */
const CALLS = 8;

/**
 * Who it talks to, grouped by the relation and by who is at the other end. Each one in a sentence (how many of whose
 * endpoints, through what, whether the runs saw it), then each call: the endpoint, what it is for when a contract says,
 * and where in the code it is made.
 */
function Links({ g, node, links, k, seen }: { g: Indexed; node: MapNode; links: Fact[]; k?: KnowledgeData; seen?: Seen }) {
  const self = (id: string) => id === node.id || g.nodes.get(id)?.service === node.id;
  const into = (f: Fact) => !self(f.s);
  const other = (f: Fact) => linkEnd(g, node, f);
  const groups = [...Map.groupBy(links, (f) => VERB[f.p]?.[into(f) ? 1 : 0] || f.p)];
  const ops = k ? opsOf(k.pieces) : [];
  return (
    <section className="panel" aria-labelledby="links-h">
      <header><h3 id="links-h">{tr('Conexiones')}</h3><div className="meta">{plural(new Set(links.map(other)).size, tr('pieza'), tr('piezas'))}</div></header>
      <Lead short={tr('Quién lo llama y a quién llama él')}>{tr('Con quién habla, en los dos sentidos: quién lo llama y a quién llama él. Cada llamada sale de su código; los runs dicen si la han visto pasar.')}</Lead>
      {!links.length ? <div className="empty"><Missing how={tr('El mapa sale del código: si llama a algo por una URL que Laru no ve (un .env, una variable sin valor de ejemplo), decláralo en laru.yaml bajo services.<nombre>.calls y relee el mapa.')}>{tr('Ni el código ni los runs muestran con quién habla.')}</Missing></div> : groups.map(([label, fs]) => (
        <section key={label} className="link-group" aria-label={label}>
          <h4>{label} <span className="faint">{plural(new Set(fs.map(other)).size, tr('pieza'), tr('piezas'))}</span></h4>
          {[...Map.groupBy(fs, other)].map(([id, xs]) => <LinkCard key={id} g={g} home={node} id={id} xs={xs} incoming={into(xs[0])} ops={ops} seen={seen} />)}
        </section>
      ))}
    </section>
  );
}

function LinkCard({ g, home, id, xs, incoming, ops, seen }: { g: Indexed; home: MapNode; id: string; xs: Fact[]; incoming: boolean; ops: ReturnType<typeof opsOf>; seen?: Seen }) {
  const [all, setAll] = useState(false);
  const n = g.nodes.get(id), name = n?.name ?? nameOf(g, id);
  const code = xs.filter((f) => !real(f)), ran = xs.filter(real);
  const last = ran.reduce<Fact['seen']>((a, f) => (f.seen && (!a || Number(f.seen.run) > Number(a.run)) ? f.seen : a), undefined);
  const epOf = (f: Fact) => [f.s, f.o].map((x) => g.nodes.get(x)).find((x) => x?.type === 'endpoint');
  const calls = code.filter((f) => epOf(f)).sort((a, b) => String(epOf(a)!.attrs?.path).localeCompare(String(epOf(b)!.attrs?.path)));
  const rest = code.filter((f) => !epOf(f));
  // seen also when the runs reached the endpoint it calls, or the tables of the store it uses: the link's own fact comes from the code
  const seenEp = new Set([...ran.map((f) => epOf(f)?.id), ...calls.map((f) => epOf(f)!.id).filter((ep) => seen?.endpoints[ep])].filter(Boolean));
  const store = n?.type === 'datastore' ? id : home.type === 'datastore' ? home.id : undefined;
  const held = new Set(store ? g.out(store).filter((f) => f.p === 'contains').map((f) => f.o) : []);
  const used = held.size > 0 && g.out(store === id ? home.id : id).some((f) => (f.p === 'reads' || f.p === 'writes') && f.seen && held.has(f.o));
  const eps = new Set(calls.map((f) => epOf(f)!.id)).size;
  // a gateway in between, which the map deduced: the caller reaches it, and it forwards those routes here
  const via = [...new Set(calls.map((f) => f.note?.match(/^through (\S+)/)?.[1]).filter((x): x is string => Boolean(x)))];
  const shown = all ? calls : calls.slice(0, CALLS);
  return (
    <div className="link-card">
      <div className="link-h">{ICON[n?.type ?? ''] ? <a className="rowlink" href={href('map', id)}>{name}</a> : <span className="mono">{name}</span>}{n?.kind && <span className="faint">{KIND[n.kind] ?? n.kind}</span>}</div>
      <p className="link-sum">
        {eps > 0 && <>{calls.length > eps ? (incoming ? tr('Hace {calls} llamadas distintas a {n} de sus endpoints', { calls: calls.length, n: eps }) : tr('Hace {calls} llamadas distintas a {n} de los endpoints de {name}', { calls: calls.length, n: eps, name })) : incoming ? tr('Llama a {n} de sus endpoints', { n: eps }) : tr('Llama a {n} de los endpoints de {name}', { n: eps, name })}{via.length ? tr(', a través de {via}', { via: via.join(tr(' y ')) }) : ''}. </>}
        <span className={last ? undefined : 'faint'}><Origin of="observed" label={false} />{' '}{last ? tr('Los runs lo han visto: el último, el {run}; en {n} runs en total.', { run: last.run, n: last.count }) : ran.length || seenEp.size || used ? tr('Los runs lo han visto.') : tr('Ningún run lo ha visto todavía.')}</span>
      </p>
      {via.length > 0 && <p className="link-why"><Origin of="derived" label={false} />{' '}{tr('Deducido del código: {name} llama a {via}, que reenvía esas rutas aquí.', { name: incoming ? name : node(g, calls[0]), via: via.join(tr(' y ')) })}</p>}
      {calls.length > 0 && (
        <div className="scroll-x"><table className="t link-t">
          <thead><tr><th>{tr('Endpoint')}</th><th>{tr('Para qué')}</th><th>{tr('En su código')}</th></tr></thead>
          <tbody>{shown.map((f, i) => {
            const ep = epOf(f)!, op = opOfEndpoint(ep, ops), method = String(ep.attrs?.method ?? ''), path = String(ep.attrs?.path ?? ep.name);
            // what the caller's code calls (`GET /api/files/${id}`), when it is not the endpoint as written (`GET /api/files/**`)
            const parts = noteParts(f.note ?? '').filter((x) => x && !/^through /.test(x));
            const call = parts.find((x) => /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \//.test(x)), extra = parts.filter((x) => x !== call).map(noteText);
            const [cm, ...cp] = (call ?? `${method} ${path}`).split(' ');
            // a route that only forwards has no contract of its own: the call's own path finds the one of the service it reaches
            const doc = op ?? (call ? ops.find((o) => o.method === cm && norm(o.path) === norm(cp.join(' '))) : undefined);
            return (
              <tr key={i}>
                <td className="two">
                  <span className="mono">{seenEp.has(ep.id) && <Dot state="ok" />}<span className={`m m-${cm.toLowerCase()}`}>{cm}</span> {cp.join(' ')}</span>
                  {(call || extra.length > 0) && <span className="sub">{[call ? tr('llega a {ep}', { ep: `${method} ${path}` }) : '', ...extra].filter(Boolean).join(' · ')}</span>}
                </td>
                <td className="wrap">{doc?.summary ? <Inline text={doc.summary} /> : <span className="faint">{tr('ningún contrato lo dice')}</span>}</td>
                <td className="mono faint" title={full(f)}>{where(f) || '—'}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {calls.length > CALLS && <button className="linkish" onClick={() => setAll(!all)} aria-expanded={all}>{all ? tr('Ver menos') : tr('Ver las {n} llamadas', { n: calls.length })}</button>}
      {rest.length > 0 && <ul className="plain link-how">{rest.map((f, i) => <li key={i}><span>{f.note ? noteText(f.note) : VERB[f.p]?.[incoming ? 1 : 0] || f.p}</span>{f.anchor && <span className="mono faint" title={full(f)}>{where(f)}</span>}</li>)}</ul>}
      {!code.length && <p className="faint ep-p">{tr('El código no lo dice: solo lo vieron los runs.')}</p>}
    </div>
  );
}
/** The piece a call comes from, by name. */
const node = (g: Indexed, f: Fact | undefined) => (f ? g.nodes.get(f.s)?.name ?? f.s : '');

/**
 * What a «Secretos» piece says of a variable: the row that names it, by its name or by the property it fills
 * (`jwt.secret`): what it is for, where it lives, who rotates it and how often.
 */
export function secretNeed(k: KnowledgeData | undefined, name: string, keys: string[] = []): Record<string, string> | undefined {
  const want = [name, ...keys].map(flat).filter(Boolean);
  for (const p of k?.pieces ?? []) {
    if (p.type !== 'secrets') continue;
    for (const r of (p.fields.needs ?? []) as Array<Record<string, string>>) if (want.some((w) => secretNames(r).includes(w))) return r;
  }
  return undefined;
}
const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
/** The names a row of «Qué necesita» gives, as compared (`JWT_SECRET / jwt.secret`). */
export const secretNames = (r: Record<string, string>) => String(r.secret ?? '').split(/[\s,/]+/).map(flat).filter(Boolean);
const SECRET = /(SECRET|PASSWORD|PASSWD|TOKEN|API_?KEY|PRIVATE|CREDENTIAL)/i;

/**
 * The configuration it receives as it starts, one row per variable said for a person: what it is for (a secret's
 * documented purpose, what a common one means, what its name says), where its code reads it and who passes it, and its
 * value in an env as a person reads it (86400000 ms is a day). A secret's value shows only when asked.
 */
export function ServiceVars({ g, vars, k, lead, action }: { g: Indexed; vars: Fact[]; k?: KnowledgeData; lead?: ReactNode; action?: ReactNode }) {
  const envs = useApi<EnvSummary[]>('/api/envs');
  const [pick, setPick] = useState<string>();
  // an app by URL has no vault of Laru's: its configuration is where it runs
  const own = (envs.data ?? []).filter((e) => !e.url);
  const env = pick ?? own.find((e) => e.state === 'ready')?.env ?? own[0]?.env;
  const data = useApi<VarsData>(env ? `/api/vars?env=${encodeURIComponent(env)}` : null);
  const [vals, setVals] = useState<Array<{ section: string; key: string; value: string }>>([]);
  useEffect(() => { if (env) api<{ entries: typeof vals }>('/api/vars/values', { method: 'POST', body: { env } }).then((r) => setVals(r.entries), () => setVals([])); }, [env]);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const rows = new Map((data.data?.rows ?? []).map((r) => [r.key, r]));
  const byVar = [...Map.groupBy(vars, (f) => f.o)];
  const readAt = (f: Fact) => `${where(f)}${f.note?.match(/overrides (\S+)/) ? tr(' como {key}', { key: f.note.match(/overrides (\S+)/)![1] }) : ''}${/has a default/.test(f.note ?? '') ? tr(', con valor por defecto') : ''}`;
  return (
    <section className="panel" aria-labelledby="vars-h">
      <header><h3 id="vars-h">{tr('Variables y secretos')}</h3>
        <div className="meta"><Origin of="extracted" />{' '}{tr('+ vault')}{env && <> · <a className="rowlink" href={href('vars', env)}>{tr('Editar ›')}</a></>}{own.length > 1 && <select aria-label={tr('Entorno')} value={env} onChange={(e) => setPick(e.target.value)} style={{ marginLeft: 8 }}>{own.map((e) => <option key={e.env}>{e.env}</option>)}</select>}{action}</div></header>
      {lead ?? <Lead short={tr('Su configuración: cada variable, dónde se lee y su valor')}>{tr('La configuración que recibe al arrancar: para qué es cada variable, dónde la lee su código y qué valor tiene. Un secreto se muestra solo si lo pides.')}</Lead>}
      {!byVar.length ? <div className="empty">{tr('Su código no lee variables de entorno.')}</div> : (
        <div className="scroll-x"><table className="t var-t">
          <thead><tr><th>{tr('Variable')}</th><th>{tr('Para qué es')}</th><th>{env ? tr('Valor en {env}', { env }) : tr('Valor')}</th></tr></thead>
          <tbody>{byVar.map(([id, fs]) => {
            const name = g.nodes.get(id)?.name ?? id.replace(/^var:/, '');
            const reads = fs.filter((f) => f.p === 'reads-var'), gives = fs.filter((f) => f.p === 'declares-var');
            const keys = reads.flatMap((f) => f.note?.match(/overrides (\S+)/)?.[1] ?? []);
            const r = rows.get(name), secret = Boolean(r?.secret) || SECRET.test(name);
            const need = secretNeed(k, name, keys), documented = need?.purpose, known = knownPurpose(name);
            const kept = need ? ([['lives', tr('Dónde vive')], ['rotates', tr('Quién lo rota')], ['every', tr('Cada cuánto')]] as const).filter(([f]) => need[f]) : [];
            const raw = r?.effective ? vals.find((v) => v.section === r.effective && v.key === name)?.value : undefined;
            const read = raw !== undefined ? readValue(name, raw) : undefined;
            const level = r?.effective ? LEVEL_WORD[r.effective] ?? r.effective : '';
            return (
              <tr key={id}>
                <td className="two"><span className="mono var-name">{name}</span><span className="sub">{secret ? tr('secreto') : tr('variable')}</span></td>
                <td className="two wrap">
                  {documented ? <span><Origin of="declared" label={false} /> <Inline text={documented} /></span> : known ? <span>{known}</span> : keys.length ? <span>{tr('Da valor a {keys} en su configuración.', { keys: keys.join(', ') })}</span> : <span className="faint">{tr('Nadie ha escrito para qué es: dilo en la pieza «Secretos» si es un secreto, o en la documentación del servicio.')}</span>}
                  <span className="sub">{reads.length ? <>{tr('La lee')}{' '}<span className="mono" title={reads.map(full).join('\n')}>{reads.map(readAt).join(' · ')}</span></> : known ? tr('No la lee su código sino el framework o la plataforma, al arrancar.') : tr('Ningún código la lee: la recibe y no la usa.')}
                    {gives.map((f, i) => <span key={i}>{' · '}{f.note === 'set by compose' ? <>{tr('se la pasa el compose')}{' '}<span className="mono" title={full(f)}>{where(f)}</span></> : <>{f.note} <span className="mono">{where(f)}</span></>}</span>)}</span>
                  {kept.map(([f, label]) => <span key={f} className="sub"><b>{label}:</b> <Inline text={need![f]} /></span>)}
                </td>
                <td className="two">{!env ? <span className="faint">—</span> : !data.data ? <span className="faint">…</span> : !r ? <span className="faint">{tr('el vault no la conoce')}</span> : !r.effective ? <span className="pending">{tr('sin valor')}</span>
                  : raw === undefined ? <><span className="faint">{r.effective === 'compose' ? tr('la del compose') : '—'}</span>{r.effective !== 'compose' && <span className="sub">{tr('nivel {level}', { level })}</span>}</>
                  : secret && !shown.has(name) ? <><span><span className="mono">••••••••</span>{' '}<button className="linkish inline" onClick={() => setShown(new Set([...shown, name]))}>{tr('Mostrar')}</button></span><span className="sub">{tr('nivel {level}', { level })}</span></>
                  : <><span><span className="mono var-value">{read!.value}</span>{read!.note && <span className="faint">{' · '}{read!.note}</span>}</span><span className="sub" title={r.levels.map((l) => LEVEL_WORD[l] ?? l).join(' › ')}>{tr('nivel {level}', { level })}</span></>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
    </section>
  );
}

/** The feature flags its code reads, where, and what the Versioning piece says of each: what for, whose, and when it goes. */
function ServiceFlags({ g, flags, k }: { g: Indexed; flags: Fact[]; k?: KnowledgeData }) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = (k?.pieces ?? []).filter((p) => p.type === 'versioning').flatMap((p) => (p.fields.flags ?? []) as Array<Record<string, string>>);
  const rowOf = (name: string) => rows.find((r) => r.flag?.replace(/`/g, '').trim().toLowerCase() === name.toLowerCase());
  return (
    <section className="panel" aria-labelledby="flags-h">
      <header><h3 id="flags-h">{tr('Feature flags')}</h3><div className="meta"><Origin of="extracted" /></div></header>
      <Lead short={tr('Los feature flags que usa y para qué sirve cada uno')}>{tr('Los feature flags que lee su código, y lo que dice de cada uno la pieza Versionamiento: para qué es, de quién es y cuándo debe quitarse.')}</Lead>
      <div className="scroll-x"><table className="t var-t">
        <thead><tr><th>{tr('Flag')}</th><th>{tr('Para qué')}</th><th>{tr('Dónde lo lee')}</th></tr></thead>
        <tbody>{[...Map.groupBy(flags, (f) => f.o)].map(([id, fs]) => {
          const name = g.nodes.get(id)?.name ?? id.replace(/^flag:/, ''), r = rowOf(name), by = r?.['remove-by'];
          return (
            <tr key={id}>
              <td className="mono">{name}</td>
              <td className="two wrap">{r ? <>
                <span><Origin of="declared" label={false} /> <Inline text={r.purpose ?? ''} /></span>
                {r.owner && <span className="sub">{tr('De {owner}', { owner: r.owner })}</span>}
                {by && <span className={by < today ? 'sub pending' : 'sub'}>{by < today ? tr('Debía quitarse antes del {date} y su código aún lo lee', { date: by }) : tr('Quitar antes del {date}', { date: by })}</span>}
              </> : <span className="faint">{tr('Sin documentar: escríbelo en «Feature flags» de la pieza Versionamiento.')}</span>}</td>
              <td className="mono" title={fs.map(full).join('\n')}>{fs.map(where).join(' · ')}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
    </section>
  );
}

/** Words of a library that say nothing of which one it is: a stack's row naming «Spring Boot» is not about each starter. */
const GENERIC = new Set(['spring', 'boot', 'starter', 'core', 'common', 'commons', 'api', 'impl', 'quarkus', 'jakarta', 'javax', 'apache', 'client', 'server', 'test', 'tests', 'angular', 'react', 'types']);
/** Why this application needs a library, when someone wrote it: the row of the stack's «Dependencias críticas» that names it (`jjwt 0.12.6`, `spring-kafka`). */
const PART = new Set(['api', 'impl', 'core', 'common', 'commons', 'jackson', 'gson', 'runtime', 'client', 'server', 'annotations', 'plugin']);
function whyOf(k: KnowledgeData | undefined, coords: string): string | undefined {
  const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  // the head word names the library only when the rest are parts of it (jjwt-api, jjwt-jackson), never another product (next-themes is not next)
  // ponytail: a list of part words, not the registry's own grouping
  const artifact = coords.split(':').pop()!.replace(/^@[^/]+\//, ''), [first, ...rest] = artifact.split(/[-.]/), head = rest.every((w) => PART.has(w)) ? first : '';
  for (const p of k?.pieces ?? []) {
    if (p.type !== 'stack') continue;
    for (const r of (p.fields.critical ?? []) as Array<Record<string, unknown>>) {
      const d = String(r.dependency ?? ''), words = d.toLowerCase().replace(/\d[\w.]*/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 1), have = coords.toLowerCase();
      // a row of a framework («Spring GraphQL») is not about a library outside it (npm's graphql)
      // nor a row of what it runs about its test kit (spring-graphql-test)
      if (!r.why || words.some((w) => GENERIC.has(w) && !have.includes(w)) || (/(^|[-.])tests?($|[-.])/.test(artifact) && !words.some((w) => w === 'test' || w === 'tests'))) continue;
      if ((words.some((w) => !GENERIC.has(w)) && words.every((w) => have.includes(w))) || flat(d).includes(flat(artifact)) || (head.length >= 4 && !GENERIC.has(head) && words.includes(head))) return String(r.why);
    }
  }
  return undefined;
}

/** A severity's place, the gravest first; one the kit does not know goes last. */
const rankOf = (s: string) => { const i = SEVERITIES.indexOf(s as Severity); return i < 0 ? SEVERITIES.length : i; };
/** How many of each severity. */
const bySeverity = (xs: Array<{ severity: string }>) => { const c: Partial<Record<string, number>> = {}; for (const x of xs) c[x.severity] = (c[x.severity] ?? 0) + 1; return c; };
/** A library's gravest vulnerability, as its place; one with none, after all. */
const worstOf = (p?: PackageVulns) => (p?.vulns.length ? Math.min(...p.vulns.map((v) => rankOf(v.severity))) : SEVERITIES.length + 1);
const SEV_TONE: Record<Severity, Tone> = { MALICIOUS: 'err', CRITICAL: 'err', HIGH: 'err', MEDIUM: 'warn', LOW: 'warn', UNKNOWN: 'idle' };
/** Counts by severity as a donut's parts, each with its chip («3 críticas»). */
const severityParts = (c: Partial<Record<string, number>>): Part[] => SEVERITIES.map((s) => ({ tone: SEV_TONE[s], n: c[s] ?? 0, label: SEVERITY_WORDS[s][c[s] === 1 ? 0 : 1] }));

/** What an audit of every service's libraries gave, as its job says it. */
type AuditResult = { services: number; checked: number; vulnerable: number; severities: Partial<Record<string, number>>; unresolved: number };
/** What a service's audit could not work out, which its panel says: the versions it does not know, an audit older than its build. */
const AUDIT_GAPS = new Set(['versions', 'lockfile', 'tree-failed', 'stale-audit']);
const VERSION_GAPS = new Set(['versions', 'lockfile', 'tree-failed']);
/** Where the version an audit checked came from. */
const FROM: Record<VersionFrom, string> = { written: tr('escrita en su build'), lock: tr('de su lockfile'), tree: tr('del árbol de su build'), 'spring-boot': tr('la de su Spring Boot') };
/** Why the audit does not know a library's version, said of that one library. */
const UNKNOWN: Record<string, string> = { versions: tr('La fija un BOM o un padre, y aquí no se ha resuelto su árbol.'), 'tree-failed': tr('Su árbol no se pudo resolver.'), lockfile: tr('Su build le da un rango y ningún lockfile lo resuelve.') };

/**
 * Its libraries as its build declares them, each said for a person: what it is (Laru knows the common ones, and links
 * the registry of any other), why this application needs it when the stack says so, its version as the audit checked it
 * and where that came from, and its known vulnerabilities, the vulnerable first. On top, how they stand as a ring of
 * severities and the audit as it goes; what the audit could not work out, with what gets it; apart, the vulnerable
 * libraries its libraries bring, each with the declared ones that bring it.
 */
export function Libs({ g, libs, k, id, title }: { g: Indexed; libs: Fact[]; k?: KnowledgeData; id: string; /** what its header says: «Librerías» on the service's own page, the service and its project in «Seguridad» */ title?: ReactNode }) {
  const gaps = useApi<Gap[]>('/api/gaps');
  const job = useJob<AuditResult, { last: Audit | null }>(jobSpec('audit'), gaps.reload);
  const last = job.data?.last ?? null, running = job.state === 'running';
  const mine = last?.services[id], unresolved = new Set(mine?.unresolved ?? []);
  const own = (gaps.data ?? []).filter((x) => x.subject === id && AUDIT_GAPS.has(x.key));
  const gapOf = (dep: string) => own.find((x) => VERSION_GAPS.has(x.key) && String(x.params.libraries ?? '').split(', ').includes(dep.replace(/^dep:[^:]+:/, '')));
  // the copy its build declares, at the version the audit checked (a copy its tree nests is that same one), else the direct one
  const vulnsOf = (name: string, version: string) => {
    const all = mine?.packages.filter((p) => p.name === name) ?? [];
    return all.find((p) => p.direct && p.version === version) ?? all.find((p) => p.version === version) ?? all.filter((p) => p.direct).at(-1);
  };
  // how this service declares it: the library's node is shared by every service that does
  const how = (f: Fact) => f.attrs ?? g.nodes.get(f.o)?.attrs ?? {};
  const dev = (f: Fact) => /^(test|dev|provided)$/i.test(String(how(f).scope ?? ''));
  // a Maven or Gradle build has no lockfile: its own tool resolves its whole tree, on demand
  const jvm = libs.some((f) => g.nodes.get(f.o)?.kind === 'maven'), failed = mine?.treeFailed;
  const rows = libs.map((f) => {
    const n = g.nodes.get(f.o), coords = n?.name ?? f.o.replace(/^dep:[^:]+:/, ''), a = how(f), v = String(a.version ?? ''), ver = mine?.versions?.[f.o];
    return { f, n, coords, a, v, ver, p: unresolved.has(f.o) ? undefined : vulnsOf(coords, ver?.version ?? v.replace(/^[\^~=v]+/, '')) };
  });
  const shown = new Set(rows.flatMap((r) => (r.p ? [r.p] : [])));
  const transitive = (mine?.packages.filter((p) => !p.direct && !shown.has(p)) ?? []).sort((a, b) => worstOf(a) - worstOf(b) || b.vulns.length - a.vulns.length);
  // the vulnerable ones a declared library brings: a starter with none of its own may bring the gravest (Tomcat by Spring Web)
  const brings = (coords: string) => transitive.filter((t) => t.via?.includes(coords));
  const worst = (r: (typeof rows)[number]) => Math.min(worstOf(r.p), ...brings(r.coords).map(worstOf));
  // the vulnerable first, by what they have or bring, the gravest and the most of them on top
  const many = (r: (typeof rows)[number]) => (r.p?.vulns.length ?? 0) + brings(r.coords).reduce((n, t) => n + t.vulns.length, 0);
  const order = (xs: typeof rows) => [...xs].sort((a, b) => worst(a) - worst(b) || many(b) - many(a));
  // what brings each, when its tree says (a Maven or Gradle tree does; a lockfile may not)
  const brought = transitive.some((p) => p.via?.length);
  const parts: Array<[string, string, typeof rows]> = [
    [tr('Con las que corre'), tr('Van dentro de la aplicación: sin ellas no arranca o no hace su trabajo.'), rows.filter((r) => !dev(r.f))],
    [tr('Solo para pruebas y build'), tr('Las usan sus pruebas o su compilación; no viajan con la aplicación.'), rows.filter((r) => dev(r.f))],
  ];
  // how it stands: each vulnerable library at its gravest, those with none known, and those whose version is not known
  const checked = mine?.checked ?? 0, vulnerable = mine?.packages.length ?? 0;
  // libraries, not vulnerabilities: «6 con críticas», beside «113 sin vulnerabilidades conocidas»
  const worstCounts = bySeverity(mine?.packages.map((p) => ({ severity: SEVERITIES[worstOf(p)] ?? 'UNKNOWN' })) ?? []);
  const ring: Part[] = mine ? [...SEVERITIES.map((s): Part => ({ tone: SEV_TONE[s], n: worstCounts[s] ?? 0, label: s === 'UNKNOWN' ? tr('de gravedad desconocida') : tr('con {w}', { w: SEVERITY_WORDS[s][1] }) })), { tone: 'ok', n: checked - vulnerable, label: tr('sin vulnerabilidades conocidas') }, { tone: 'idle', n: mine.unresolved.length, label: tr('sin versión conocida') }] : [];
  // versions its build does not write, and its tree never resolved: the button that reads them is the one to press
  const needTree = jvm && unresolved.size > 0 && !mine?.tree;
  const audit = (
    <LiveAction job={job} icon={ShieldCheck} primary={!needTree && (!mine || own.some((x) => x.auto))} label={last ? tr('Revisar de nuevo') : tr('Revisar vulnerabilidades')} again={tr('Revisar de nuevo')}
      result={(r, fresh) => (fresh ? trx('Revisadas {n} librerías de {services}', { n: <Count n={r.checked} from={0} />, services: plural(r.services, tr('servicio'), tr('servicios')) }) : null)} />
  );
  return (
    <>
      <section className="panel" aria-labelledby={`libs-h-${id}`}>
        <header><h3 id={`libs-h-${id}`}>{title ?? tr('Librerías')}</h3><div className="meta"><Origin of="extracted" /> · {plural(libs.length, tr('librería'), tr('librerías'))}
          {' '}{libs.length > 0 && <ActionButton sm icon={Download} title={tr('CycloneDX 1.5: sus librerías con la versión que resolvió su lockfile, en cada lenguaje, y su imagen base')} run={() => api(`/api/sbom?id=${encodeURIComponent(id)}`).then((b) => download(`${id.replace(/^svc:/, '')}.cdx.json`, JSON.stringify(b, null, 2), 'application/vnd.cyclonedx+json'))}>{tr('Descargar el SBOM')}</ActionButton>}</div></header>
        {job.loading ? <div className="body"><Skeleton lines={3} /></div> : <>
        {libs.length > 0 && (
          <SummaryHead parts={ring} total={checked + (mine?.unresolved.length ?? 0) || libs.length} running={running}
            headline={mine ? (vulnerable ? tr('{n} de {all} librerías con vulnerabilidades', { n: vulnerable, all: checked }) : tr('Ninguna de sus {n} librerías tiene vulnerabilidades conocidas', { n: checked })) : running ? tr('Revisando sus vulnerabilidades con OSV…') : tr('Vulnerabilidades sin revisar')}
            sub={last && mine ? tr('Vulnerabilidades revisadas {ago} con OSV', { ago: ago(last.at) }) : undefined}
            action={running ? audit : <div className="lv">{audit}{jvm && <ActionButton sm primary={needTree} icon={GitBranch} title={tr('Su propio Maven o Gradle resuelve aquí el árbol entero de sus dependencias, y se revisan también las que traen sus librerías.')} run={() => job.start({ resolve: [id] })}>{tr('Resolver su árbol y revisar')}</ActionButton>}</div>} />
        )}
        {/* what it could not work out, with what gets it (the versions, by the button their cells name); while the audit goes, the head says how */}
        {/* and a map read by an older Laru: what this one reads of its build (developmentOnly) would change these rows; an audit does not change it, so it stays while one goes */}
        <Gaps subject={[id, `repo:${g.nodes.get(id)?.repo}`]} of={(x) => x.key === 'old-map' || (!running && AUDIT_GAPS.has(x.key) && !(needTree && x.key === 'versions'))} onEnd={job.reload} />
        {failed && !own.some((x) => x.key === 'tree-failed') && <div className="notice warn">{tr('{tool} no pudo resolver su árbol de dependencias (terminó con {code}):', { tool: failed.tool === 'gradle' ? 'Gradle' : 'Maven', code: String(failed.code) })}{' '}<span className="mono">{failed.said ?? ''}</span></div>}
        {mine?.tree && <p className="api-note">{tr('Sus versiones salen del árbol que resolvió su build {ago}; si su build cambia, deja de valer hasta que lo resuelvas otra vez.', { ago: ago(mine.tree) })}</p>}
        {libs.length > 0 && !last && !running && <Lead short={tr('Revisa sus versiones con OSV; tus librerías no salen de aquí')}>{tr('Laru descarga la base pública de OSV (la de npm pesa unos 220 MB la primera vez) y la cruza aquí con las versiones de cada librería: ningún nombre de tus librerías sale de esta máquina.')}</Lead>}
        <Lead short={tr('Lo que usa este servicio y si es seguro')}>{tr('Las librerías que declara su build (pom.xml, Gradle, package.json, requirements o pyproject, go.mod, .csproj, Gemfile, composer.json, Cargo.toml), qué es cada una y, cuando la documentación lo dice, por qué la necesita esta aplicación.')}</Lead>
        {!libs.length ? <div className="empty"><Missing how={<>{tr('Laru las lee de los manifiestos de Java, JavaScript, Python, Go, .NET, Ruby, PHP y Rust; un build de otro tipo no las muestra aquí.')}{' '}{tr('Si su build sí las declara, el mapa es del {date}, quizá de antes de que Laru las leyera: pulsa «Releer el código» en', { date: new Date(g.map.builtAt).toLocaleDateString(LOCALE) })}{' '}<a className="rowlink" href={href('repos')}>{tr('Proyectos')}</a>.</>}>{tr('Su build no declara dependencias que Laru lea.')}</Missing></div> : parts.filter(([, , rs]) => rs.length).map(([label, why, rs]) => (
          <section key={label} className="link-group" aria-label={label}>
            <h4>{label} <span className="faint">{rs.length}</span></h4>
            <p className="group-why">{why}</p>
            <div className="scroll-x"><table className="t lib-t libs">
              <thead><tr><th>{tr('Librería')}</th><th>{tr('Para qué sirve')}</th><th>{tr('Versión')}</th>{mine && <th className="vulns">{tr('Vulnerabilidades')}</th>}</tr></thead>
              <tbody>{order(rs).map(({ f, n, coords, a, v, ver, p }) => {
                const info = libInfo(coords), reason = whyOf(k, coords), reg = registryOf(coords, n?.kind);
                const managed = a.managedBy ? managedName(String(a.managedBy)) : '', prop = a.property ? String(a.property) : '', gap = gapOf(f.o), maven = n?.kind === 'maven';
                return (
                  <tr key={f.o + full(f)}>
                    <td className="two"><span className="lib-name">{n && <TechIcon g={g} node={n} size={14} fallback={Package} />}{f.o.startsWith('repo:') ? <a className="rowlink" href={href('repos', f.o.slice(5))}>{f.o}</a> : info?.name ?? coords.split(':').pop()}</span><span className="sub mono" title={full(f)}>{coords} · {where(f)}</span></td>
                    <td className="two wrap">{info ? <span>{info.what}</span> : <span className="faint">{tr('Laru no la conoce.')}{' '}<a className="rowlink" href={reg.url} target="_blank" rel="noreferrer">{tr('Qué es, en {label} ›', { label: reg.label })}</a></span>}
                      {reason && <span className="sub why"><Origin of="declared" label={false} /><span><Inline text={reason} /></span></span>}</td>
                    <td className="two">{ver ? <><span className="mono">{ver.version}</span><span className="sub">{ver.from === 'written' && prop ? tr('de la propiedad {p}', { p: prop }) : ver.from === 'spring-boot' && managed ? tr('la que fija {by}', { by: managed }) : FROM[ver.from]}</span></>
                      : unresolved.has(f.o) ? <><span className="faint">{tr('sin versión conocida')}</span>{gap && <span className="sub">{gap.key === 'versions' && gap.params.tree ? tr('El árbol que resolvió su build no la tiene.') : UNKNOWN[gap.key]}</span>}</>
                      : !v ? <><span>{managed ? managed.replace(/^.* /, '') : <span className="faint">{tr('sin escribir')}</span>}</span><span className="sub">{managed ? tr('la que fija {by}', { by: managed }) : maven ? tr('La fija su build; revisar sus vulnerabilidades la lee de su árbol.') : tr('la que fije su build')}</span></>
                      : /^\$\{/.test(v) ? <><span className="mono">{v}</span><span className="sub">{tr('una propiedad que su build no define')}</span></>
                      : <><span className="mono">{v}</span>{prop && <span className="sub">{tr('de la propiedad {p}', { p: prop })}</span>}</>}</td>
                    {mine && <td className="two"><VulnCell p={p} unresolved={unresolved.has(f.o)} declared={ver?.version ?? v} jvm={maven && !mine.tree} brings={brings(coords)} /></td>}
                  </tr>
                );
              })}</tbody>
            </table></div>
          </section>
        ))}
        {transitive.length > 0 && (
          <section className="link-group" aria-label={tr('Vulnerables entre las dependencias de sus dependencias')}>
            <h4>{tr('Vulnerables entre las dependencias de sus dependencias')} <span className="faint">{transitive.length}</span></h4>
            <p className="group-why">{tr('No las declara su build: las trae otra librería, según su lockfile o el árbol que resolvió su build. Se arreglan subiendo la que las trae.')}</p>
            <div className="scroll-x"><table className="t lib-t"><thead><tr><th>{tr('Librería')}</th>{brought && <th>{tr('La trae')}</th>}<th className="ver">{tr('Versión')}</th><th className="vulns">{tr('Vulnerabilidades')}</th></tr></thead>
              <tbody>{transitive.map((p) => (
                <tr key={`${p.name}@${p.version}`}>
                  <td className="two"><span className="lib-name">{libInfo(p.name)?.name ?? p.name.split(':').pop()}</span><span className="sub mono">{p.name}</span></td>
                  {brought && <td className="two wrap">{p.via?.length ? <span className="chips-inline">{p.via.map((x) => <span key={x} className="chip" title={x}>{libInfo(x)?.name ?? x.split(':').pop()}</span>)}</span> : <span className="faint">{tr('Su lockfile o su árbol no dicen cuál')}</span>}</td>}
                  <td className="two mono">{p.version}</td>
                  <td className="two"><VulnCell p={p} /></td>
                </tr>
              ))}</tbody></table></div>
          </section>
        )}
        </>}
      </section>
      <ServiceImages id={id} />
    </>
  );
}

/** What a scan of the images gave, as its job says it. */
type ImagesResult = { images: number; failed: number; severities: Partial<Record<string, number>> };

/**
 * The images Laru built for it, as Trivy read them: the system of its base image and what is installed in it, each env's
 * with its digest, its counts by severity and its critical and high ones; on top, the newest as a ring of severities and
 * the scan as it goes. A scan is asked for here: Trivy downloads its public database the first time, and the image never
 * leaves this machine.
 */
function ServiceImages({ id }: { id: string }) {
  const job = useJob<ImagesResult, { last: ImageAudit | null }>(jobSpec('images', { service: id }));
  const running = job.state === 'running';
  // Trivy reads the image an env runs: with none up, the button can only fail
  const envs = useApi<EnvSummary[]>('/api/envs').data, up = envs?.some((e) => e.state === 'ready');
  const scans = Object.entries(job.data?.last?.envs ?? {}).flatMap(([env, s]) => (s[id] ? [{ env, x: s[id] }] : []));
  const newest = [...scans].sort((a, b) => b.x.at.localeCompare(a.x.at))[0];
  const total = newest ? Object.values(newest.x.counts).reduce((a, b) => a + b, 0) : 0;
  return (
    <section className="panel" style={{ marginTop: 16 }} aria-labelledby="img-h">
      <header><h3 id="img-h">{tr('Su imagen')}</h3>{scans.length > 0 && <div className="meta">{plural(scans.length, tr('entorno'), tr('entornos'))}</div>}</header>
      <SummaryHead parts={newest && !newest.x.error ? (total ? severityParts(newest.x.counts) : [{ tone: 'ok', n: 1 }]) : []} total={total || 1} running={running}
        headline={running ? tr('Revisándola con Trivy…') : !newest ? tr('Su imagen sin revisar') : newest.x.error ? <>{tr('No se pudo revisar:')}{' '}{fromService(newest.x.error)}</> : total ? tr('{n} en su imagen de {env}', { n: plural(total, tr('vulnerabilidad'), tr('vulnerabilidades')), env: newest.env }) : tr('Ninguna vulnerabilidad conocida en su imagen de {env}', { env: newest.env })}
        sub={newest ? tr('revisada {ago}', { ago: ago(newest.x.at) }) : up ? tr('Pulsa «Revisar la imagen»: Trivy la lee del entorno levantado.') : trx('Ninguna imagen revisada: levanta un entorno ({cmd}) y pulsa «Revisar la imagen».', { cmd: <code>laru up {envs?.[0]?.env ?? '<entorno>'}</code> })}
        action={<LiveAction job={job} icon={ShieldCheck} disabled={!up && !running} title={up ? undefined : tr('Levanta un entorno para revisar su imagen')} label={scans.length ? tr('Revisar de nuevo la imagen') : tr('Revisar la imagen')} again={tr('Revisar de nuevo la imagen')}
          result={(r, fresh) => (fresh ? <><Count n={r.images} from={0} /> {r.images === 1 ? tr('imagen revisada') : tr('imágenes revisadas')}</> : null)} />} />
      <Lead short={tr('Vulnerabilidades del sistema dentro de su imagen')}>{tr('Lo que trae la imagen que Laru construye para sus entornos: el sistema de su imagen base y lo instalado en ella, revisado con Trivy. Trivy descarga su base pública; la imagen no sale de esta máquina.')}</Lead>
      {scans.length > 0 && <div className="scroll-x"><table className="t lib-t">
        <thead><tr><th>{tr('Entorno')}</th><th>{tr('Imagen')}</th><th className="vulns">{tr('Vulnerabilidades')}</th></tr></thead>
        <tbody>{scans.map(({ env, x }) => (
          <tr key={env}>
            <td className="two">{env}<span className="sub">{tr('revisada {ago}', { ago: ago(x.at) })}</span></td>
            <td className="two"><span className="mono">{x.image}</span><span className="sub mono" title={x.digest}>{[x.digest?.slice(0, 19), x.os].filter(Boolean).join(' · ')}</span></td>
            <td className="two">{x.error ? <span className="faint">{tr('No se pudo revisar:')}{' '}{fromService(x.error)}</span> : <ImageVulnCell x={x} />}</td>
          </tr>
        ))}</tbody>
      </table></div>}
    </section>
  );
}

/** An image's vulnerabilities by severity, and its critical and high ones by id (to OSV's page) with the package that has each. */
function ImageVulnCell({ x }: { x: ImageScan }) {
  const grave = x.vulns.filter((v) => v.severity === 'CRITICAL' || v.severity === 'HIGH');
  return (
    <>
      <SeverityBar counts={x.counts} />
      {grave.length > 0 && (
        <details><summary className="sub">{tr('Las críticas y altas ({n})', { n: grave.length })}</summary>
          <span className="chips-inline">{grave.map((v) => <a key={`${v.id} ${v.pkg} ${v.version}`} className="chip err" href={`https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`} target="_blank" rel="noreferrer" title={`${v.title ?? v.id}\n${v.pkg} ${v.version}${v.fixed ? ` → ${v.fixed}` : ''}`}>{v.id} · {v.pkg}</a>)}</span>
        </details>
      )}
    </>
  );
}

/** The first three of the vulnerable libraries one brings, by artifact; two versions of one, once. */
const names = (xs: PackageVulns[]) => { const all = [...new Set(xs.map((t) => t.name.split(':').pop()))]; return all.slice(0, 3).join(', ') + (all.length > 3 ? '…' : ''); };

/**
 * A library's known vulnerabilities: a bar of their severities, and one click away each advisory (to OSV's page) with
 * its severity, the version that fixes it and what it is; then the version that fixes them all.
 */
function VulnCell({ p, unresolved, declared, jvm, brings = [] }: { p?: PackageVulns; unresolved?: boolean; declared?: string; jvm?: boolean; brings?: PackageVulns[] }) {
  if (unresolved) return <span className="faint">{jvm ? tr('Sin versión escrita aquí: «Resolver su árbol y revisar» la lee de su build.') : tr('Sin versión escrita aquí: no se puede revisar.')}</span>;
  // none of its own, but it brings some: those are its risk too
  if (!p && brings.length) return <><SeverityBar counts={bySeverity(brings.flatMap((t) => t.vulns))} /><span className="sub">{tr('Ninguna propia; trae {n}: {names}', { n: brings.length, names: names(brings) })}</span></>;
  if (!p) return <span className="faint">{tr('Ninguna conocida')}</span>;
  // the version that fixes them all: the highest of their fixes, compared by number (2.10 after 2.9)
  const fixed = p.vulns.map((v) => v.fixed).filter((v): v is string => !!v).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
  const sorted = [...p.vulns].sort((a, b) => rankOf(a.severity) - rankOf(b.severity) || a.id.localeCompare(b.id));
  return (
    <>
      {/* its own and what it brings: both are its risk */}
      <SeverityBar counts={bySeverity([...p.vulns, ...brings.flatMap((t) => t.vulns)])} />
      <details><summary className="sub">{p.vulns.length === 1 ? tr('Ver su aviso') : tr('Ver sus {n} avisos', { n: p.vulns.length })}</summary>
        <ul className="plain" style={{ gap: 8, marginTop: 6, fontSize: 'var(--t-12)' }}>{sorted.map((v) => (
          <li key={v.id}>
            <a className={`chip ${rankOf(v.severity) <= 2 ? 'err' : 'warn'}`} href={`https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`} target="_blank" rel="noreferrer">{v.id}</a>{' '}
            {SEVERITY_WORDS[v.severity as Severity]?.[0] ?? v.severity}{v.fixed && <span className="faint"> · {tr('Corregida en {v}', { v: v.fixed })}</span>}
            {v.summary && <div className="faint">{v.summary}</div>}
          </li>
        ))}</ul>
      </details>
      {brings.length > 0 && <span className="sub">{tr('y trae {n}: {names}', { n: brings.length, names: names(brings) })}</span>}
      {/* a range in the build: the version its lockfile installed is the one these are of */}
      {declared && declared !== p.version && <span className="sub">{tr('En la {v} que instala su lockfile', { v: p.version })}</span>}
      {fixed && <span className="sub">{tr('Corregida en {v}', { v: fixed })}</span>}
    </>
  );
}

/**
 * Its tests by level, each said in its own words: the file by what it tests (its class's @DisplayName or Javadoc, else
 * the class its name names) and each case by its title (its @DisplayName, an `it`'s text), its method small beside it;
 * apart, what the runs say: the flows whose last run went through it and the endpoints none walked.
 */
function ServiceTests({ g, node, flows, mine }: { g: Indexed; node: MapNode; flows?: FlowInfo[]; mine: FlowInfo[] }) {
  const t = useApi<LiveTest[]>(`/api/service-tests?id=${encodeURIComponent(node.id)}`);
  const eps = g.out(node.id).filter((f) => f.p === 'exposes').map((f) => g.nodes.get(f.o)).filter((x): x is MapNode => Boolean(x));
  return <TestsPanel files={t.data ?? (t.error ? [] : undefined)} reload={t.reload} eps={eps} flows={flows} mine={mine} empty={<Missing how={tr('Laru las lee de src/test (Java) y de los ficheros .test y .spec (JavaScript) bajo la carpeta del servicio; las de otro repositorio no cuentan aquí.')}>{tr('No hay pruebas bajo su carpeta.')}</Missing>} />;
}

/**
 * Tests by level, each in its own words and with how it did in its newest report, run again from here; apart, the flows
 * whose last run went through what they test. `files`: none yet while they load; `reload` reads them anew after a run.
 */
export function TestsPanel({ files: got, reload, eps, flows, mine, empty, title = tr('Pruebas'), note }: { files?: LiveTest[]; reload: () => void; eps: MapNode[]; flows?: FlowInfo[]; mine: FlowInfo[]; empty: ReactNode; title?: string; note?: ReactNode }) {
  const walked = flows ? eps.filter((ep) => walkers(flows, ep.id).length) : [];
  const files = got ?? [];
  // a case with no title and no words of its own (a Java method) is read from its name
  const guessed = files.some((x) => x.cases.some((c) => !c.title && !/\s/.test(c.name)));
  const runs = useTestRuns(files.map((x) => x.file), reload);
  return (
    <section className="panel" aria-labelledby="tests-h">
      <header><h3 id="tests-h">{title}</h3><div className="meta"><Origin of="extracted" />{got && <> · {plural(files.reduce((n, x) => n + x.count, 0), tr('prueba'), tr('pruebas'))}{' '}{tr('en')}{' '}{plural(files.length, tr('fichero'), tr('ficheros'))}</>}</div></header>
      <Lead short={tr('Sus pruebas automáticas y cómo les fue la última vez')}>{tr('Lo que comprueban sus pruebas automáticas y cómo les fue la última vez: según el informe de su herramienta de pruebas (Maven, Gradle, Vitest, Jest…), o el que Laru pide al ejecutarlas desde aquí.')}{guessed ? ' ' + tr('Los casos sin @DisplayName se leen del nombre de su método.') : ''}</Lead>
      {note && <p className="api-note"><span>{note}</span></p>}
      {files.length > 0 && <TestsSummary files={files} runs={runs} />}
      <RunBox files={files} runs={runs} />
      {!got ? <div className="body"><Skeleton lines={4} /></div> : !files.length ? <div className="empty">{empty}</div> : <TestLevels files={files} eps={eps} runs={runs} />}
      <section className="link-group real-box" aria-label={tr('Flujos que pasan por aquí')}>
        <h4><Origin of="observed" label={false} />{tr('Flujos que pasan por aquí')} <span className="faint">{tr('lo que vieron los runs')}</span></h4>
        <p className="group-why">{tr('Además de sus pruebas, los flujos de Laru lo recorren de punta a punta con la aplicación entera.')}</p>
        {!flows ? <p className="faint ep-p">{tr('No se pudo leer el historial de runs.')}</p> : !mine.length ? (
          <Missing how={tr('Lo trae el primer run de un flujo que pase por aquí: escribe uno en Documentación, o graba una sesión de «Probar en vivo» y conviértela en flujo.')}>{tr('Ningún flujo ha pasado por aquí en su último run.')}</Missing>
        ) : (
          <>
            <ul className="plain link-how">{mine.map((f) => <li key={f.id}><Dot state={flowDot(f)} /><a className="rowlink" href={href('docs', f.id, 'map')}>{f.title}</a><span className="faint">{lastText(f.last)}</span></li>)}</ul>
            {eps.length > 0 && <p className="ep-p">{tr('{walked} de sus {n} endpoints, recorridos por algún flujo en su último run.', { walked: walked.length, n: eps.length })}</p>}
          </>
        )}
      </section>
    </section>
  );
}

/**
 * The flows whose last run went through it, failing first, and how its endpoints are walked: a ring of them (walked well,
 * walked where a call failed, not walked), each flow with its last runs, how long the last took and when, the endpoints of
 * it it walked and, when it failed here, the hop; then the endpoints no flow walks.
 */
function NodeFlows({ g, node, flows, mine, here }: { g: Indexed; node: MapNode; flows?: FlowInfo[]; mine: FlowInfo[]; here: (f: FlowInfo) => Hop | undefined }) {
  const own = new Set(g.out(node.id).filter((f) => f.p === 'exposes').map((f) => f.o));
  const list = [...mine].sort((a, b) => Number(failed(b)) - Number(failed(a)));
  // each endpoint of it a flow walked, at its worst: a call answered with an error in a flow that failed (bad), or in one
  // that passed (warn: what a validation step expects), else ok
  const RANK = { ok: 0, warn: 1, bad: 2 } as const;
  const stateOf = (f: FlowInfo, e: { ok: boolean }) => (e.ok ? 'ok' : failed(f) ? 'bad' : 'warn') as keyof typeof RANK;
  const walked = new Map<string, keyof typeof RANK>();
  for (const f of mine) for (const e of f.last?.endpoints ?? []) if (own.has(e.id)) { const st = stateOf(f, e), was = walked.get(e.id); if (!was || RANK[st] > RANK[was]) walked.set(e.id, st); }
  const bad = [...walked.values()].filter((x) => x === 'bad').length;
  const unwalked = [...own].filter((id) => !walked.has(id)).map((id) => g.nodes.get(id)).filter((x): x is MapNode => Boolean(x));
  const newest = mine.map((f) => f.last?.at).filter((x): x is string => Boolean(x)).sort().at(-1);
  const name = (id: string) => g.nodes.get(id)?.name ?? id;
  return (
    <section className="panel" aria-labelledby="flows-h">
      <header><h3 id="flows-h">{tr('Flujos')}</h3><div className="meta"><Origin of="observed" /> · {plural(mine.length, tr('flujo'), tr('flujos'))}</div></header>
      <Lead short={tr('Los flujos que pasan por aquí y cómo les fue')}>{tr('Los flujos cuyo último run pasó por aquí: cómo les fue en sus últimos runs, qué endpoints suyos recorrieron y, si fallaron aquí, en qué salto; y los que ninguno recorre.')}</Lead>
      {!flows ? <div className="empty">{tr('No se pudo leer el historial de runs.')}</div> : !mine.length ? (
        <div className="empty"><Missing how={tr('Escribe un flujo que lo use (Documentación › Crear un flujo), o graba una sesión de «Probar en vivo» y conviértela en flujo; su primer run lo trae aquí.')}>{tr('Ningún flujo lo ha recorrido en su último run.')}</Missing></div>
      ) : (
        <>
          {own.size > 0 && (
            <div className="tsum">
              <Ring t={{ passed: walked.size - bad, failed: bad, skipped: 0, none: own.size - walked.size }} size={34} />
              <div className="tsum-text">
                <p className="tsum-h">{tr('{n} de {all} endpoints recorridos', { n: walked.size, all: own.size })}</p>
                <p className="tsum-sub">{bad > 0 && <span className="err">{tr('{n} donde un flujo falló', { n: bad })}</span>}<span>{plural(mine.length, tr('flujo'), tr('flujos'))}</span>{newest && <span>{tr('último run {when}', { when: ago(newest) })}</span>}</p>
              </div>
            </div>
          )}
          <ul className="nflows">{list.map((f) => {
            const hop = here(f), eps = (f.last?.endpoints ?? []).filter((e) => own.has(e.id)), last = f.history.at(-1);
            return (
              <li key={f.id}>
                <div className="nflow-h">
                  <Dot state={flowDot(f)} />
                  <a className="rowlink nflow-t" href={href('docs', f.id, 'map')}>{f.title}</a>
                  <Spark history={f.history} />
                  <span className="faint nflow-m">{[lastText(f.last), last?.ms ? secs(last.ms) : '', f.last ? ago(f.last.at) : ''].filter(Boolean).join(' · ')}</span>
                </div>
                {eps.length ? <p className="nflow-eps">{eps.map((e) => { const st = stateOf(f, e); return <span key={e.id} className={`ep-chip ${st}`} title={st === 'ok' ? tr('Todas sus llamadas fueron bien') : st === 'warn' ? tr('Alguna llamada respondió con error y el flujo pasó: lo que espera un paso de validación') : tr('Alguna llamada respondió con error y el flujo falló')}>{name(e.id)}</span>; })}</p>
                  : node.type === 'service' && <p className="nflow-eps faint">{own.size ? tr('ningún endpoint suyo: pasó por sus datos o sus mensajes') : tr('no expone endpoints')}</p>}
                {hop && <p className="nflow-hop">{tr('Falló aquí:')}{' '}{hop.status ?? hop.error ?? tr('sin respuesta')}{' '}{tr('en')}{' '}<span className="mono">{hop.what}</span></p>}
              </li>
            );
          })}</ul>
          {unwalked.length > 0 && (
            <div className="nflow-none">
              <h4>{tr('Sin recorrer')} <span className="faint">{plural(unwalked.length, tr('endpoint'), tr('endpoints'))}</span></h4>
              <p className="nflow-eps">{unwalked.map((ep) => <span key={ep.id} className="ep-chip none">{ep.name}</span>)}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/* ------------------------------ contracts on a sheet ------------------------------ */

const at = (n: MapNode) => (n.anchor ? `${n.anchor.path.split('/').pop()}${n.anchor.line ? `:${n.anchor.line}` : ''}` : '');

/** The endpoints a route that only forwards names. */
const reach = (g: Indexed, ep: MapNode) => g.out(ep.id).filter((f) => f.p === 'forwards-to').map((f) => g.nodes.get(f.o)).filter((x): x is MapNode => Boolean(x));
/**
 * The services an endpoint only passes calls on to: those its forwards reach, else, for a wildcard route, the services
 * its own calls under that prefix (it passes calls on even where no route below takes its method).
 */
const forwardsOf = (g: Indexed) => (ep: MapNode): string[] => {
  const to = [...new Set(reach(g, ep).map((x) => x.service ?? ''))].filter(Boolean), path = String(ep.attrs?.path);
  if (to.length || !path.endsWith('/**')) return to;
  const called = [...new Set(g.out(ep.service ?? '').filter((f) => f.p === 'calls').map((f) => g.nodes.get(f.o)).flatMap((n) => (n?.type === 'service' ? [n.id] : n?.service ? [n.service] : [])))];
  return called.filter((d) => g.out(d).some((f) => f.p === 'exposes' && String(g.nodes.get(f.o)?.attrs?.path).startsWith(path.slice(0, -3))));
};

/**
 * The request and response types of these services' code, by name. Known limit: one map for all of them, so a type two
 * services name alike shows the last one's; one per service if a module ever spans two that clash.
 */
function useShapes(ids: string[]): Record<string, Shape> | undefined {
  const [shapes, setShapes] = useState<Record<string, Shape>>();
  const key = ids.join(' ');
  useEffect(() => {
    let live = true;
    Promise.all(ids.map((id) => api<Record<string, Shape>>(`/api/service-shapes?id=${encodeURIComponent(id)}`).catch(() => ({})))).then((xs) => { if (live) setShapes(Object.assign({}, ...xs)); });
    return () => { live = false; };
  }, [key]);
  return shapes;
}

/**
 * A service's contracts: what it exposes and what it publishes or consumes, contract by contract, each operation with its
 * states and each event with what was seen of it; what its code exposes or sends that no contract documents, apart.
 * `seen` is the runs' (every env), or one env's interceptor's on «Mocks y fallos» (`env`), where only what reaches it
 * through the interceptor shows: its HTTP operations.
 */
export function ServiceContracts({ g, node, k, seen, flows, env, title = tr('Contratos'), lead }: { g: Indexed; node: MapNode; k?: KnowledgeData; seen: Loaded<Seen>; flows?: FlowInfo[]; env?: string; title?: string; lead?: ReactNode }) {
  const eps = g.out(node.id).filter((f) => f.p === 'exposes').map((f) => g.nodes.get(f.o)).filter((x): x is MapNode => Boolean(x));
  const piece = pieceOn(g, k?.pieces, node.id);
  const ops = k ? opsOf(k.pieces) : [];
  const evs = k && !env ? eventsOf(k.pieces).filter((e) => e.service === node.id) : [];
  // the contracts that document it, by an operation or an event of its own, show even when its code has none of them
  const own = (k?.pieces ?? []).filter((c) => c.type === 'contract' && (ops.some((o) => o.contract.id === c.id && o.service === node.id) || evs.some((e) => e.contract.id === c.id)));
  // what its code publishes or consumes that no contract declares
  const loose = env ? [] : g.out(node.id).filter((f) => (f.p === 'publishes' || f.p === 'consumes') && !evs.some((e) => e.direction === f.p && `topic:${e.topic}` === f.o))
    .map((f) => ({ topic: g.nodes.get(f.o)?.name ?? f.o.replace(/^topic:/, ''), direction: f.p, service: node.id }));
  const rows = serviceApi(node.id, eps, ops, forwardsOf(g));
  // what the runs saw reach it out of every contract and no row stands for (a chip of «Desacuerdos» opens here)
  const fl = useApi<Finding[]>(env ? null : '/api/findings');
  // a client of other services: their contracts are on their own sheets
  const called = [...new Set(g.out(node.id).filter((f) => f.p === 'calls').map((f) => { const n = g.nodes.get(f.o); return n?.type === 'endpoint' ? n.service : n?.id; }))].filter((x): x is string => Boolean(x) && x !== node.id && g.nodes.get(x!)?.type === 'service');
  return (
    <ApiView g={g} k={k} seen={seen} flows={flows} rows={rows} services={[node.id]} title={title} env={env} write={href('docs', 'new', 'contract', piece?.id ?? '-')}
      own={own} events={(c) => evs.filter((e) => e.contract.id === c.id)} apart loose={loose} strays={strayDrift(fl.data ?? [], node, rows)} onAccepted={fl.reload}
      lead={lead ?? <Lead short={tr('Lo que expone y publica, contrato a contrato')}>{tr('Lo que expone y lo que publica o consume, contrato a contrato: para qué sirve cada operación, qué recibe y sus estados —lo que su contrato dice de cada respuesta, lo que responde su código y lo que vieron los runs—, y cada evento con lo que lleva y lo que se vio de él.')}</Lead>}
      empty={<>{called.length > 0 && <p style={{ margin: '0 0 8px' }}>{trx('Llama a {list}: sus contratos están en la ficha de cada uno.', { list: called.map((id, i) => <span key={id}>{i ? ', ' : ''}<a className="rowlink" href={href('map', id, 't', 'contracts')}>{g.nodes.get(id)?.name ?? id}</a></span>) })}</p>}<Missing how={trx('Si los tiene y Laru no los ve (un router propio, una imagen sin código), decláralos en laru.yaml bajo {endpoints} y relee el mapa; otra mensajería, bajo {publishes} y {consumes}.', { endpoints: <code>{`services.<${tr('nombre')}>.endpoints`}</code>, publishes: <code>{`services.<${tr('nombre')}>.publishes`}</code>, consumes: <code>consumes</code> })}>{tr('Ni su código ni sus contratos le dan endpoints HTTP o eventos a {name}.', { name: node.name })}</Missing></>} />
  );
}

/**
 * A contract's newest verification against an env, in its group's head: a small ring and how many of its operations
 * complied, where and when; never verified, the way to its page, where «Verificar contra el entorno» is.
 */
function ContractVerdict({ c }: { c: DocPiece }) {
  const last = useApi<ContractRun | null>(`/api/contract-tests?id=${encodeURIComponent(c.id)}`).data;
  if (last === undefined) return null;
  if (!last) return <a className="rowlink faint" href={href('docs', c.id)}>{tr('Sin verificar contra un entorno · Verificar ›')}</a>;
  const n = (st: string) => last.cases.filter((x) => x.status === st).length, ok = n('passed'), bad = n('failed'), all = last.cases.length;
  const when = { env: last.env, when: ago(new Date(last.at).toISOString()) };
  return (
    <a className="rowlink api-verdict" href={href('docs', c.id)} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      <Donut size={16} parts={[{ tone: 'ok', n: ok }, { tone: 'err', n: bad }, { tone: 'idle', n: all - ok - bad }]} total={all} />
      <span className={bad ? 'err-ink' : 'faint'}>{bad ? tr('{n} de {all} no cumplen en {env}, {when}', { n: bad, all, ...when }) : tr('{n} de {all} cumplen en {env}, {when}', { n: ok, all, ...when })}</span>
    </a>
  );
}

/**
 * A module's contracts with the endpoints of its code, as its service's sheet shows them: each contract (what it is for,
 * how a caller proves who it is, its operations and its events, each with what the code and the runs say), what its code
 * exposes that no contract documents, and its contracts' operations no code has. Its contracts with nothing to match
 * still show, with what they say.
 */
export function ModuleApi({ g, k, p, seen, flows, eps, own }: { g: Indexed; k: KnowledgeData; p: DocPiece; seen: Loaded<Seen>; flows?: FlowInfo[]; eps: MapNode[]; own: DocPiece[] }) {
  const rows = moduleApi(eps, g.map.nodes.filter((n) => n.type === 'endpoint'), opsOf(k.pieces), new Set(own.map((c) => c.id)), forwardsOf(g));
  const services = [...new Set(rows.flatMap((r) => (r.ep?.service ? [r.ep.service] : [])))];
  const evs = eventsOf(k.pieces);
  const write = href('docs', 'new', 'contract', p.id);
  return (
    <ApiView g={g} k={k} seen={seen} flows={flows} rows={rows} services={services} title={tr('Contratos')} write={write} own={own} events={(c) => evs.filter((e) => e.contract.id === c.id)}
      action={<a className="btn sm" href={write}><Plus />{tr('Crear contrato')}</a>}
      lead={<Lead short={tr('Lo que este módulo expone o consume, contrato a contrato')}>{tr('Lo que este módulo expone o consume, contrato a contrato: para qué sirve cada uno y cómo se identifica quien llama; cada operación, qué recibe, qué responde y qué errores da, con lo que dice su código y lo que vieron los runs.')}
        {services.length > 0 && <>{' '}{tr('Su código está en')}{' '}{services.map((s, i) => <span key={s}>{i ? ', ' : ''}<a className="rowlink" href={href('map', s, 't', 'contracts')}>{g.nodes.get(s)?.name ?? s}</a></span>)}{tr(': en Mapa y estado está el servicio entero.')}</>}</Lead>}
      empty={<>{tr('Ni su código expone endpoints ni lo documenta ningún contrato.')}{' '}<a className="rowlink" href={write}>{tr('Crear contrato')}</a></>} />
  );
}

/**
 * Endpoints grouped as a reader looks for them: by the contract that documents them (what the contract is for names the
 * group), the rest by the resource of their path, and those that only forward to other services last. Each opens into
 * its contract (what it is for, takes and answers, with what its code says under each part) and, apart, what the runs
 * saw of it and where that strays from the contract. Nothing is left blank: what is not known says what brings it.
 * `own`: contracts that show even with no endpoint, with their `events`.
 */
function ApiView({ g, k, seen, flows, rows, services, title, lead, empty, write, own = [], events, action, env, apart, loose = [], strays = [], onAccepted }: { env?: string; apart?: boolean; loose?: Array<Omit<Ev, 'contract'>>; strays?: Array<Finding & { op: string }>; onAccepted?: () => void; g: Indexed; k?: KnowledgeData; seen: Loaded<Seen>; flows?: FlowInfo[]; rows: ApiRow[]; services: string[]; title: string; lead: ReactNode; empty: ReactNode; write: string; own?: DocPiece[]; events?: (c: DocPiece) => Ev[]; action?: ReactNode }) {
  const shapes = useShapes(services);
  const ops = k ? opsOf(k.pieces) : [];
  // What a route that only forwards reaches, each with its own contract: the endpoints its forwards name, else those of
  // the services under its prefix with its method (`GET /api/files/**` reaches every GET of file-service under /api/files).
  const reached = (r: ApiRow) => {
    if (!r.ep || !r.forward) return [];
    const direct = reach(g, r.ep), path = String(r.ep.attrs?.path ?? ''), method = String(r.ep.attrs?.method ?? '');
    const list = direct.length || !path.endsWith('/**') ? direct : r.forward.flatMap((svc) => g.out(svc).filter((f) => f.p === 'exposes').map((f) => g.nodes.get(f.o))
      .filter((x): x is MapNode => Boolean(x) && String(x!.attrs?.path).startsWith(path.slice(0, -3)) && (method === 'ANY' || String(x!.attrs?.method) === method)));
    return list.map((x) => ({ ep: x, service: x.service ? g.nodes.get(x.service) : undefined, op: opOfEndpoint(x, ops) }));
  };
  // a forward is documented when all it reaches is
  const documented = (r: ApiRow) => Boolean(r.op) || (Boolean(r.forward) && reached(r).length > 0 && reached(r).every((x) => x.op));
  const grouped = groupApi(rows);
  // a contract of its own that documents none of these endpoints still says what it is, after those that do
  const groups = [...grouped, ...own.filter((c) => !grouped.some((x) => x.contract?.id === c.id)).map((c): ApiGroup => ({ key: `ctr ${c.id}`, kind: 'contract', contract: c, rows: [] }))];
  const o = useOpen();
  // a chip of what strays from the contracts opens here with only the differences (`?diff=1`), so they are in sight
  const [diff, setDiff] = useState(() => queryOf(location.hash).get('diff') === '1');
  // a GraphQL operation sees only its own requests on the endpoint it shares with the others
  const seenOf = (r: ApiRow) => (r.ep ? seenOfOp(seen.data?.endpoints[r.ep.id], r.op?.summary) : undefined);
  // an endpoint documented by several operations (POST /graphql) is one endpoint, in as many rows
  const endpoints = (list: ApiRow[]) => new Set(list.flatMap((r) => (r.ep ? [r.ep.id] : []))).size;
  const said = new Map(services.map((s) => [s, contractsText(ops, s)]));
  const diffs = new Map(rows.map((r) => [r.key, diffsOf(r, seenOf(r), said.get(r.ep?.service ?? ''))]));
  const off = (r: ApiRow) => Boolean(r.drift) || Boolean(diffs.get(r.key)?.length);
  const nOff = rows.filter(off).length + strays.length;
  const [accepting, setAccepting] = useState<Finding | null>(null);
  // seen is said of endpoints: the runs keep one example per status, so a GraphQL operation's own calls are not counted
  const nSeen = endpoints(rows.filter((r) => seenOf(r)));
  const nEvents = (events ? groups.reduce((n, gr) => n + (gr.contract ? events(gr.contract).length : 0), 0) : 0) + loose.length;
  const shown = (list: ApiRow[]) => (diff ? list.filter(off) : list);
  // the head below says how many the runs saw: the meta does not say it again
  const headed = !env && Boolean(seen.data) && endpoints(rows) > 0;
  return (
    <section className="panel" aria-labelledby="api-h">
      <header>
        <h3 id="api-h">{title}</h3>
        <div className="meta">
          {(!k || rows.length > 0 || nEvents > 0) && <span>{k ? [plural(endpoints(rows), tr('endpoint'), tr('endpoints')), tr('{n} con contrato', { n: endpoints(rows.filter((r) => r.ep && documented(r))) }), nEvents ? plural(nEvents, tr('evento'), tr('eventos')) : '', seen.data && !headed ? seenText(nSeen, env) : ''].filter(Boolean).join(' · ') : tr('Leyendo los contratos…')}</span>}
          {nOff > 0 && <button type="button" className="btn sm" aria-pressed={diff} onClick={() => setDiff((d) => !d)}>{tr('Solo diferencias ({n})', { n: nOff })}</button>}
          {rows.length > 0 && <AllButton o={o} keys={rows.map((r) => r.key)} />}
          {action}
        </div>
      </header>
      {/* how its endpoints stand against the runs, as the tests' head: seen and as the contract says, seen and off, never seen */}
      {headed && (() => {
        const all = endpoints(rows), seenIds = new Set(rows.filter((r) => r.ep && seenOf(r)).map((r) => r.ep!.id)), offIds = new Set(rows.filter((r) => r.ep && off(r)).map((r) => r.ep!.id));
        const fine = [...seenIds].filter((x) => !offIds.has(x)).length, unseen = all - new Set([...seenIds, ...offIds]).size;
        return <SummaryHead parts={[{ tone: 'ok', n: fine, label: fine === 1 ? tr('visto sin diferencias') : tr('vistos sin diferencias') }, { tone: 'warn', n: offIds.size, label: tr('con diferencias') }, { tone: 'idle', n: unseen, label: tr('sin ver en los runs') }]} total={all}
          headline={nSeen === all ? tr('Los runs vieron sus {all} endpoints', { all }) : tr('{n} de {all} endpoints vistos en los runs', { n: nSeen, all })} />;
      })()}
      {lead}
      {seen.error && <p className="api-note err-ink">{env ? tr('No se pudo leer lo que vio el interceptor de {env}:', { env }) : tr('No se pudo leer lo que vieron los runs:')}{' '}{seen.error}</p>}
      {!groups.length && !loose.length && !strays.length ? <div className="empty">{empty}</div> : groups.map((gr) => {
        const list = shown(gr.rows), evs = gr.contract && events ? events(gr.contract) : [];
        if (!list.length && (diff || gr.rows.length)) return null;
        // its authentication in two lines: the text as one paragraph, without the marks of its lists
        const c = gr.contract, auth = c && typeof c.fields.auth === 'string' ? c.fields.auth.replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '').replace(/\s*\n+\s*/g, ' ').trim() : '';
        const seenHere = endpoints(gr.rows.filter((r) => seenOf(r))), eps = endpoints(gr.rows), shared = eps > 0 && eps < gr.rows.length;
        return (
          <section key={gr.key} className={`api-group ${gr.kind}`} aria-label={c ? c.title : gr.prefix ?? tr('Reenvíos')}>
            <header className="api-group-h">
              <div className="api-group-t">
                <h4 className={`ttl${gr.kind === 'resource' ? ' mono' : ''}`}>{c ? <a className="rowlink" href={href('docs', c.id)}><Braces />{c.title}</a> : gr.kind === 'forward' ? tr('Reenvía a otros servicios') : gr.prefix}</h4>
                {c ? <Status state={c.status === 'deprecated' ? 'idle' : c.status === 'active' ? 'ok' : 'queue'}>{STATUS[c.status] ?? c.status}</Status> : gr.kind === 'resource' ? <Drift>{tr('Sin contrato')}</Drift> : null}
                {c && !env && gr.rows.some((r) => r.op) && <ContractVerdict c={c} />}
                <span className="faint">{[gr.rows.length ? (shared ? tr('{ops} en {eps}', { ops: plural(gr.rows.length, tr('operación'), tr('operaciones')), eps: plural(eps, tr('endpoint'), tr('endpoints')) }) : plural(gr.rows.length, tr('endpoint'), tr('endpoints'))) : '', evs.length ? plural(evs.length, tr('evento'), tr('eventos')) : '', gr.rows.length && seen.data ? seenText(seenHere, env) : ''].filter(Boolean).join(' · ')}</span>
              </div>
              {c ? <p className="api-group-d"><Inline text={c.summary} /></p> : gr.kind === 'forward' ? <p className="api-group-d faint">{tr('Pasan las llamadas a otros servicios: el contrato de cada una es el de lo que alcanza, que se ve al abrirla.')}</p> : <p className="api-group-d faint">{tr('Ningún contrato los documenta todavía.')}</p>}
              {auth && <p className="api-group-auth" title={auth}><span className="faint">{tr('Autenticación:')}</span>{' '}<Inline text={auth} /></p>}
            </header>
            <div className="ops">{list.map((r) => {
              const s = seenOf(r), d = diffs.get(r.key) ?? [];
              const callers = r.ep ? [...new Set(g.in(r.ep.id).filter((f) => f.p === 'calls' || f.p === 'forwards-to').map((f) => f.s))] : [];
              const w = r.ep && flows ? walkers(flows, r.ep.id) : [];
              const facts: Array<[string, ReactNode]> = r.ep ? [
                [tr('Implementación'), <span className="mono" title={r.ep.anchor ? `${r.ep.anchor.repo}:${r.ep.anchor.path}` : undefined}>{String(r.ep.attrs?.handler ?? (r.ep.attrs?.declared ? tr('declarado en laru.yaml') : r.ep.attrs?.contract ? tr('fichero OpenAPI') : ''))} <span className="faint">{at(r.ep)}</span></span>],
                [tr('Quién llega'), callers.length ? <span className="callers">{callers.map((x) => <span key={x} className="chip">{nameOf(g, x)}</span>)}</span> : <span className="faint">{tr('Nadie en el mapa: ni el código ni los runs muestran quién lo llama.')}</span>],
                [tr('Lo recorren'), !flows ? <span className="faint">—</span> : w.length ? <span>{w.map((x, i) => <span key={x.id}>{i ? ', ' : ''}<a className={`rowlink${failedOn(x, r.ep!.id) ? ' err-ink' : ''}`} href={href('docs', x.id)}>{x.title}</a></span>)}</span> : <span className="faint">{tr('Ningún flujo en su último run: escribe uno que lo use.')}</span>],
              ] : [];
              const summary = r.op?.summary ?? (typeof r.ep?.attrs?.summary === 'string' ? r.ep.attrs.summary : undefined);
              const reaches = reached(r), withOp = reaches.filter((x) => x.op).length;
              const to = r.forward?.map((x) => g.nodes.get(x)?.name ?? x), prefix = String(r.ep?.attrs?.path ?? '').endsWith('/**');
              const forwardSays = to && `${tr('reenvía a {services}', { services: to.join(', ') })}${reaches.length ? ` · ${withOp === reaches.length ? plural(withOp, tr('operación con contrato'), tr('operaciones con contrato')) : tr('{n} de {m} operaciones con contrato', { n: withOp, m: reaches.length })}` : prefix ? ` · ${tr('ninguna operación {method} allí', { method: r.method })}` : ''}`;
              return (
                <Operation key={r.key} id={`ep-${slug(r.key)}`} method={r.method} path={r.path} summary={summary ?? forwardSays ?? undefined} seen={s} errors={r.op ? errorsOf(r.op.contract, r.op) : undefined} facts={facts}
                  chips={<>{r.drift === 'not-in-code' && <Drift>{tr('No está en el código')}</Drift>}{r.drift === 'no-contract' && <Drift>{tr('Sin contrato')}</Drift>}{d.length > 0 && <Drift title={tr('Lo que el código o los runs hacen y el contrato no dice')}>{plural(d.length, tr('diferencia'), tr('diferencias'))}</Drift>}</>}
                  body={<EndpointBody r={r} seen={seen} diffs={d} write={write} reaches={reaches} to={to} shapes={shapes} env={env} />}
                  open={o.has(r.key)} onToggle={() => o.toggle(r.key)} grouped={false} />
              );
            })}</div>
            {evs.length > 0 && <ul className="evs">{evs.map((e, i) => <EventRow key={i} e={e} g={g} seen={seen.data} shapes={shapes} self={apart} apart={apart} />)}</ul>}
            {!gr.rows.length && !evs.length && !ops.some((x) => x.contract.id === gr.contract?.id) && <div className="empty">{tr('Todavía no declara operaciones ni eventos: escríbelos en su pieza de contrato.')}{gr.contract && <>{' '}<a className="rowlink" href={href('docs', gr.contract.id, 'edit')}>{tr('Editar')}</a></>}</div>}
          </section>
        );
      })}
      {strays.length > 0 && (
        <section className="api-group resource" aria-label={tr('Vistas en los runs sin contrato')}>
          <header className="api-group-h">
            <div className="api-group-t"><h4 className="ttl">{tr('Vistas en los runs sin contrato')}</h4><Drift>{tr('Fuera de contrato')}</Drift><span className="faint">{plural(strays.length, tr('operación'), tr('operaciones'))}</span></div>
            <p className="api-group-d faint">{tr('Lo que los runs vieron llegar a este servicio y no tienen ni su código ni sus contratos: escríbelo en un contrato, o acéptalo con su motivo.')}</p>
          </header>
          <ul className="owed-list">{strays.map((f) => (
            <li key={f.key}><span className="owed-kind"><Drift>{f.op}</Drift></span><span className="owed-text"><Inline text={findingTextAfter(f, f.op)} /></span>
              <span className="owed-btns"><button className="btn sm" onClick={() => setAccepting(f)}>{tr('Aceptar con motivo')}</button></span></li>
          ))}</ul>
          {accepting && <Accept f={{ key: accepting.key, title: tr('el hallazgo'), text: `${FINDING[accepting.type] ?? accepting.type}. ${findingText(accepting)}` }} onClose={() => setAccepting(null)} onDone={() => { setAccepting(null); onAccepted?.(); }} />}
        </section>
      )}
      {loose.length > 0 && !diff && (
        <section className="api-group resource" aria-label={tr('Eventos sin contrato')}>
          <header className="api-group-h">
            <div className="api-group-t"><h4 className="ttl">{tr('Eventos sin contrato')}</h4><Drift>{tr('Sin contrato')}</Drift><span className="faint">{plural(loose.length, tr('evento'), tr('eventos'))}</span></div>
            <p className="api-group-d faint">{tr('Lo que su código publica o consume y ningún contrato declara.')}</p>
          </header>
          <ul className="evs">{loose.map((e) => <EventRow key={e.direction + e.topic} e={e} g={g} seen={seen.data} shapes={shapes} self apart unlisted={Boolean(k)} />)}</ul>
        </section>
      )}
    </section>
  );
}

/** The tables it maps or was seen touching, each as its data model describes it, and the rules of those models. */
function ServiceData({ g, node, k, tables }: { g: Indexed; node: MapNode; k?: KnowledgeData; tables: string[] }) {
  if (!tables.length) return <section className="panel"><div className="empty"><Missing how={tr('Si guarda datos por un camino que Laru no lee (SQL suelto, otro ORM), los runs lo muestran en cuanto toque la base.')}>{tr('{name} no mapea tablas, ni los runs lo han visto tocar ninguna.', { name: node.name })}</Missing></div></section>;
  const ents = k ? entitiesOf(k.pieces) : [];
  const rows = tables.map((t) => ({ t, e: ents.find((x) => `tbl:${x.table}` === t) }));
  const models = [...new Set(rows.flatMap((r) => (r.e ? [r.e.model] : [])))];
  return (
    <>
      <section className="panel" aria-labelledby="data-h">
        <header><h3 id="data-h">{tr('Tablas y modelos de datos')}</h3><div className="meta">{plural(tables.length, tr('tabla'), tr('tablas'))}{k ? tr(' · {length} en modelos de datos', { length: rows.filter((r) => r.e).length }) : ''}</div></header>
        <Lead short={tr('Sus tablas: lo que dicen el modelo, el código y los runs')}>{tr('Cada tabla que mapea o que los runs le vieron tocar: lo que dice su modelo de datos, lo que dice el código y, aparte, lo que hicieron los runs con ella.')}</Lead>
        <div className="ents">{rows.map(({ t, e }) => <EntityRow key={t} e={e ?? { table: g.nodes.get(t)?.name ?? t.replace(/^tbl:/, '') }} g={g} self={node.id} />)}</div>
      </section>
      {models.map((m) => {
        const rules = (m.fields.rules ?? []) as string[];
        return rules.length ? <section key={m.id} className="panel" style={{ marginTop: 16 }}><header><h3>{tr('Reglas de «')}{m.title}»</h3></header><ul className="rules">{rules.map((x, i) => <li key={i}><Inline text={x} /></li>)}</ul></section> : null;
      })}
    </>
  );
}

const SHOWN = 20;
/** The migrations that make a schema: the version each history leaves the database at, then every migration, newest first. */
function Migrations({ owners, hint }: { owners: MapNode[]; hint?: boolean }) {
  const [all, setAll] = useState(false);
  const list = owners.flatMap((n) => ((n.attrs?.migrations ?? []) as DbMigration[]).map((m) => ({ n, m })));
  // said only where a schema is expected: a store, or a service with tables
  if (!list.length) return hint ? (
    <section className="panel" aria-labelledby="mig-h" style={{ marginTop: 16 }}>
      <header><h3 id="mig-h">{tr('Migraciones')}</h3></header>
      <div className="empty">{tr('Ninguna migración que Laru lea (Flyway, Liquibase, Alembic, Prisma, EF Core y otras herramientas de cada lenguaje): unos .sql que la imagen de la base corre al arrancar no son un historial de migraciones.')}</div>
    </section>
  ) : null;
  const last = new Map<string, { n: MapNode; m: DbMigration }>();
  for (const x of list) if (x.m.version) last.set(`${x.n.id} ${x.m.group}`, x);
  const tables = (ts?: string[]) => ts?.join(', ') ?? '';
  return (
    <section className="panel" aria-labelledby="mig-h" style={{ marginTop: 16 }}>
      <header><h3 id="mig-h">{tr('Migraciones')}</h3><div className="meta">{plural(list.length, tr('migración'), tr('migraciones'))}</div></header>
      <Lead short={tr('Los cambios del esquema, en el orden en que se aplican')}>{tr('Lo que crea y cambia el esquema, en el orden en que se aplica: cada historial deja la base de datos en su última versión.')}</Lead>
      <ul className="rules">{[...last.values()].map(({ n, m }) => <li key={`${n.id} ${m.group}`}>{owners.length > 1 ? `${n.name}, ` : ''}{m.group}: {tr('última versión')} <code>{m.version}</code> «{m.name}»</li>)}</ul>
      <div className="scroll-x"><table className="t">
        <thead><tr><th>{tr('Versión')}</th><th>{tr('Nombre')}</th><th>{tr('Crea')}</th><th>{tr('Cambia')}</th><th>{tr('Archivo')}</th></tr></thead>
        <tbody>{[...list].reverse().slice(0, all ? undefined : SHOWN).map(({ n, m }) => (
          <tr key={`${n.id} ${m.file} ${m.line}`}>
            <td className="mono">{m.version || <span className="faint">{tr('repetible')}</span>}</td><td>{m.name}</td>
            <td className="mono wrap">{tables(m.creates)}</td><td className="mono wrap">{tables(m.alters)}</td>
            <td className="mono" title={`${m.tool}, ${n.name}`}>{m.file}{m.line > 1 ? `:${m.line}` : ''}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {list.length > SHOWN && <button type="button" className="btn sm" onClick={() => setAll(!all)}>{all ? tr('Ver solo las {n} últimas', { n: SHOWN }) : tr('Ver las {n}', { n: list.length })}</button>}
    </section>
  );
}

/** What Laru mocks an external from: its mode in each env, the files it answers from, its OpenAPI operations. */
function MockedFrom({ g, node, k, seen }: { g: Indexed; node: MapNode; k?: KnowledgeData; seen: Loaded<Seen> }) {
  const mc = useApi<Record<string, MockContract>>('/api/mock-contracts');
  const m = mc.data?.[node.name];
  const t = seen.data?.targets[node.name];
  const piece = pieceOn(g, k?.pieces, node.id);
  const o = useOpen();
  const keys = m?.operations?.map((x) => `${x.method} ${x.path}`) ?? [];
  return (
    <>
      <section className="panel" aria-labelledby="mock-h">
        <header><h3 id="mock-h">{tr('Cómo lo imita Laru')}</h3><div className="meta"><AllButton o={o} keys={keys} /></div></header>
        <Lead short={tr('Cómo se imita cada sistema externo que usa')}>{tr('Lo que usamos de un sistema que no es nuestro: cómo lo imita Laru en cada entorno y desde qué contrato; aparte, lo que vieron los runs al hablarle.')}</Lead>
        {mc.error ? <p className="api-note err-ink">{tr('No se pudieron leer los mocks:')}{' '}{mc.error}</p> : !mc.data ? <div className="body"><Skeleton lines={2} /></div> : !m ? (
          <div className="empty">{tr('Ningún entorno lo imita: los runs hablan con el')}{' '}{node.name}{' '}{tr('real. Un mock se declara en')}{' '}<code>{tr('envs/<entorno>.yaml')}</code>{' '}{tr('bajo')}{' '}<code>mocks:</code>.</div>
        ) : (
          <div className="body mock-of">
            {m.envs.map((e) => <p key={e.env}><a className="rowlink mono" href={href('envs', e.env)}>{e.env}</a>{tr(': modo')}{' '}<b>{MOCK_MODE[e.mode]?.label ?? e.mode}</b> <span className="faint">({e.mode})</span>. {MOCK_MODE[e.mode]?.hint}</p>)}
            <p>{tr('Responde desde')}{' '}<span className="mono">{m.dir}/</span>{m.files.length ? <>: {m.files.map((f) => <code key={f} className="file">{f}</code>)}</> : <span className="err-ink">{tr(', que no existe o está vacía.')}</span>}</p>
            {!m.operations && !m.sources?.length && !m.error && <p className="faint">{tr('Sin fichero OpenAPI:')}{' '}{m.envs.some((e) => e.mode === 'script') ? tr('lo que responde está escrito en su guion.') : tr('responde con lo grabado.')}</p>}
          </div>
        )}
        {m && <MockContractView m={m} o={o} />}
      </section>
      <section className="panel" aria-labelledby="mock-seen-h" style={{ marginTop: 16 }}>
        <header><h3 id="mock-seen-h">{tr('Datos reales')}</h3><div className="meta"><Origin of="observed" />{' '}{tr('lo que vieron los runs')}</div></header>
        <div className="body">{seen.error ? <span className="err-ink">{tr('No se pudo leer lo que vieron los runs:')}{' '}{seen.error}</span> : !seen.data ? <span className="faint">{tr('Leyendo…')}</span> : !t ? <span className="faint">{tr('Ningún flujo le ha hablado en su último run.')}</span> : (
          <>
            <p className="api-p">{plural(t.count, tr('intercambio'), tr('intercambios'))} ({t.kinds.join(', ')}{tr('), el último en el')}{' '}<a className="rowlink" href={href('runs', t.run)}>run {t.run}</a>{t.mock ? <>{tr('; respondidos por el mock (')}<span className="mono">{t.mock}</span>)</> : tr('; con el real')}.</p>
            {t.drift.length > 0 && <><p className="api-p"><Drift>{tr('El mock vio peticiones fuera de su contrato')}</Drift></p><ul className="plain">{t.drift.map((d) => <li key={d} className="mono">{d}</li>)}</ul></>}
          </>
        )}</div>
      </section>
      {k && piece && <div style={{ marginTop: 16 }}><DesignList k={k} g={g} p={piece} seen={seen.data} /></div>}
    </>
  );
}

