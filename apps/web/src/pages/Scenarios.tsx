/**
 * «Escenarios»: the named states of the system, on an env, by the module or process each belongs to. Each says what it
 * leaves (who can sign in, what data, how its mocked services answer, its faults, the mailbox, what it restarts), what it
 * needs running, which flows start from it and how they last went, how it is put back on this env (from snapshots, or its
 * setup played again; how long; since when) and how its setup gets there, step by step, in words (its «Preparación»). It applies in one action: on an env that keeps its data
 * the service first says what applying deletes (`askFirst`), and nothing happens until «Aplicar» in that dialog. Who can
 * sign in comes with the apply; their passwords never reach this page.
 */
import { CircleX, Database, DatabaseBackup, ListOrdered, Mail, Play, Plug, RotateCcw, User, Zap, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { api, useApi, type AppliedShown, type DocPiece, type EnvSummary, type FlowInfo, type KnowledgeData, type ScenarioRow, type ScenariosData } from '../api.ts';
import { ActionButton, CopyButton, Dot, Lead, Segmented, Skeleton, toast, type DotState } from '../components/ui.tsx';
import { askFirst } from '../lib/ask.ts';
import { ago, faultText, flowDot, lastText, MOCK_MODE, plural, secs } from '../lib/es.ts';
import { Inline } from '../lib/md.tsx';
import { href, pageOf } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';

/** What it leaves, by kind: who can sign in, its data, how its mocks answer, its faults. */
const GIVEN: Array<[string, LucideIcon, string]> = [['identity', User, tr('Quién entra')], ['data', Database, tr('Datos')], ['mock', Plug, tr('Mocks')], ['fault', Zap, tr('Fallos')]];

export function Scenarios({ embedded }: { embedded?: boolean }) {
  const envs = useApi<EnvSummary[]>('/api/envs');
  // a scenario is put into stores Laru runs: an app by URL keeps its data where it lives
  const ready = (envs.data ?? []).filter((e) => e.state === 'ready' && !/^f-/.test(e.env) && !e.url);
  const [env, setEnv] = useState<string>();
  const pick = env && ready.some((e) => e.env === env) ? env : ready[0]?.env;
  const data = useApi<ScenariosData>(pick ? `/api/scenarios?env=${encodeURIComponent(pick)}` : null);
  const kd = useApi<KnowledgeData>('/api/knowledge'), fl = useApi<FlowInfo[]>('/api/flows');
  const [applied, setApplied] = useState<AppliedShown>();
  const rows = data.data?.scenarios ?? [];
  const byId = new Map((kd.data?.pieces ?? []).map((p) => [p.id, p]));
  // where each lives: the module or process above it, said as its path from the application down
  const ownerOf = (id: string) => { const p = byId.get(id); const o = p?.parent ? byId.get(p.parent) : undefined; return o?.type === 'application' ? undefined : o; };
  const pathOf = (o: DocPiece) => { const out: string[] = []; for (let x: DocPiece | undefined = o; x && x.type !== 'application'; x = byId.get(x.parent ?? '')) out.unshift(x.title); return out.join(' › '); };
  const groups = [...Map.groupBy(rows, (s) => ownerOf(s.id)?.id ?? '')].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : pathOf(byId.get(a)!).localeCompare(pathOf(byId.get(b)!))));
  const flowsOf = (id: string) => (kd.data?.pieces ?? []).filter((x) => x.type === 'flow' && ([] as string[]).concat(x.meta?.scenario ?? []).includes(id));
  const ready2 = rows.filter((s) => s.state && !s.state.broken).length, broken = rows.filter((s) => s.state?.broken).length;
  return (
    <div className={embedded ? undefined : 'page'}>
      <div className="head"><div>{embedded ? <h2 className="section-h">{tr('Escenarios')}</h2> : <h1>{tr('Escenarios')}</h1>}<Lead short={tr('Estados con nombre desde los que arranca un flujo')}>{tr('Estados del sistema con nombre: quién puede entrar, qué datos hay, cómo responden los mocks y qué falla. Un flujo arranca desde uno, «Aplicar» lo pone en el entorno en segundos y «Probar en vivo» abre el aplicativo ya en él.')}</Lead></div></div>
      {envs.error ? <div className="notice" role="alert"><CircleX />{envs.error}</div> : !envs.data ? <Skeleton lines={4} /> : !ready.length ? (
        <section className="panel"><div className="empty">{tr('Ningún entorno está arriba. Levanta uno en')}{' '}<a className="rowlink" href={href('envs')}>{tr('Entornos')}</a>{tr(', o con')}{' '}<code>laru up local</code>.</div>
          {/* which exist is read from the documentation, Docker or not: only applying one needs an env */}
          <ul className="feed">{(kd.data?.pieces ?? []).filter((x) => x.type === 'scenario').map((x) => <li key={x.id} className="feed-2 piece-row"><span className="piece-row-h"><a className="rowlink" href={pageOf(x.id)}>{x.title}</a></span>{x.summary && <span className="piece-row-d faint"><Inline text={x.summary} /></span>}</li>)}</ul></section>
      ) : (
        <>
          <div className="scn-bar">
            {ready.length > 1 && <Segmented label={tr('Entorno')} options={ready.map((e) => ({ key: e.env, label: e.env }))} value={pick!} onChange={setEnv} />}
            {data.data && <span className="faint">{[plural(rows.length, tr('escenario'), tr('escenarios')), tr('{n} preparados en {env}', { n: ready2, env: pick! }), broken ? plural(broken, tr('roto'), tr('rotos')) : ''].filter(Boolean).join(' · ')}</span>}
          </div>
          {applied && <AppliedNotice a={applied} />}
          {data.error ? <div className="notice" role="alert"><CircleX />{data.error}</div> : !data.data ? <Skeleton lines={6} /> : !rows.length ? (
            <section className="panel"><div className="empty">{tr('Todavía no hay escenarios. Escribe uno en')}{' '}<a className="rowlink" href={href('docs')}>{tr('Documentación y flujos')}</a>{' '}{tr('(o con')}{' '}<code>knowledge_write</code>{tr(', tipo')}{' '}<code>scenario</code>{tr(') y su')}{' '}<code>&lt;slug&gt;.setup.ts</code>{' '}{tr('junto a su')}{' '}<code>scenario.md</code>.</div></section>
          ) : groups.map(([owner, list]) => (
            <section key={owner || 'app'} className="scn-group" aria-label={owner ? pathOf(byId.get(owner)!) : tr('Del aplicativo')}>
              <h3 className="scn-group-h">{owner ? <a className="rowlink" href={pageOf(owner)}>{pathOf(byId.get(owner)!)}</a> : tr('Del aplicativo')}<span className="faint">{list.length}</span></h3>
              <div className="scn-list">{list.map((s) => (
                <Card key={s.id} s={s} env={pick!} on={data.data!.applied?.slug === s.slug} users={flowsOf(s.id)} flows={fl.data} base={s.extends ? rows.find((x) => x.id === s.extends) : undefined} children={rows.filter((x) => x.extends === s.id)} onApplied={(a) => { setApplied(a); data.reload(); }} />
              ))}</div>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

function stateOf(s: ScenarioRow): [string, DotState, string] {
  const st = s.state;
  if (!s.setup && !s.data.length && !s.extends) return [tr('Sin preparación'), 'idle', tr('Falta {dir}/{slug}.setup.ts', { dir: s.dir, slug: s.slug })];
  if (!st) return [tr('Sin aprovisionar'), 'idle', tr('La primera vez juega su preparación')];
  if (st.broken) return [tr('Roto'), 'err', st.broken.split('\n')[0]];
  return st.mode === 'snapshot' ? [tr('Desde instantáneas'), 'ok', tr('Escribe en {p0}', { p0: st.touched.join(', ') || tr('nada') })] : [tr('Vuelve a prepararse'), 'run', tr('{join} no tienen instantánea: conservan lo de antes', { join: st.keeps.join(', ') })];
}

/** A name of the map, short: `svc:api-gateway` is api-gateway, on its sheet. */
const Node = ({ id }: { id: string }) => <a className="chip" href={href('map', id)}>{id.replace(/^[a-z]+:/, '')}</a>;

function Card({ s, env, on, users, flows, base, children, onApplied }: { s: ScenarioRow; env: string; on: boolean; users: DocPiece[]; flows?: FlowInfo[]; base?: ScenarioRow; children: ScenarioRow[]; onApplied: (a: AppliedShown) => void }) {
  const [word, dot, why] = stateOf(s);
  // An env that keeps its data answers 409 with what applying would delete: `askFirst` asks, and sends it again with `confirm`.
  const apply = () => askFirst((confirm) => api<AppliedShown>('/api/scenarios/apply', { method: 'POST', body: { name: s.id, env, confirm } }).then(onApplied), tr('Aplicar'), tr('Aplicar «{title}» en {env}', { title: s.title, env }));
  const provision = () => askFirst((confirm) => api<unknown>('/api/scenarios/provision', { method: 'POST', body: { name: s.id, env, confirm } }).then(() => toast(tr('«{title}» aprovisionado en {env}', { title: s.title, env }))), tr('Aprovisionar'), tr('Aprovisionar «{title}» en {env}', { title: s.title, env }));
  const live = () => askFirst((confirm) => api<{ run: { id: string } }>('/api/session/start', { method: 'POST', body: { env, scenario: s.id, title: s.title, browser: true, confirm } }).then(({ run }) => { location.hash = href('live', run.id); }), tr('Aplicar y abrir'), tr('Aplicar «{title}» en {env}', { title: s.title, env }));
  const given = GIVEN.map(([kind, I, label]) => [kind, I, label, s.given.filter((g) => String(g.kind) === kind)] as const).filter(([, , , xs]) => xs.length);
  const ids = s.state?.identities ?? [];
  const byFlow = new Map((flows ?? []).map((f) => [f.id, f]));
  return (
    <section className="panel scn" aria-labelledby={`scn-${s.slug}`}>
      <header className="scn-h">
        <div className="scn-t">
          <h3 id={`scn-${s.slug}`}><a className="rowlink" href={pageOf(s.id)}>{s.title}</a></h3>
          <span className="status" title={why}><Dot state={dot} />{word}</span>
          {on && <span className="chip accent">{tr('aplicado')}</span>}
          {s.exclusive && <span className="chip" title={tr('Necesita el entorno entero: en un run corre solo, al final, restaurado desde su instantánea')}>{tr('exclusivo')}</span>}
        </div>
        <div className="meta"><span className="mono">{s.id}</span><CopyButton value={s.id} label={tr('Copiar el id')} /></div>
      </header>
      {s.summary && <p className="scn-sum"><Inline text={s.summary} /></p>}
      <div className="scn-grid">
        <div className="scn-given">
          <Steps s={s} />
          {given.map(([kind, I, label, xs]) => (
            <div key={kind} className="scn-part"><h4><I size={14} aria-hidden="true" />{label}</h4>
              <ul>{xs.map((g, i) => <li key={i}><Inline text={String(g.what)} /></li>)}</ul>
              {kind === 'identity' && ids.length > 0 && <ul className="scn-ids" aria-label={tr('Cuentas que dejó su preparación en {env}', { env })}>{ids.map((i) => <li key={i.name}><span>{i.name}</span>{(i.username ?? i.email) && <><code>{i.username ?? i.email}</code><CopyButton value={i.username ?? i.email!} label={tr('Copiar el usuario')} /></>}</li>)}</ul>}
            </div>
          ))}
          {s.data.length > 0 && <div className="scn-part"><h4><Database size={14} aria-hidden="true" />{tr('Sus datos, antes de su preparación')}</h4><ul>{s.data.map((d) => <li key={d.file}><code>{d.file.split('/').pop()}</code> {tr('en')} <Node id={`ds:${d.store}`} /></li>)}</ul></div>}
          {s.mocks.length > 0 && <div className="scn-part"><h4><Plug size={14} aria-hidden="true" />{tr('Cómo responden sus mocks')}</h4><ul>{s.mocks.map((m) => <li key={m.service}><Node id={`ext:${m.service}`} /> {MOCK_MODE[m.mode]?.label ?? m.mode}<span className="faint"> · {MOCK_MODE[m.mode]?.hint}</span></li>)}</ul></div>}
          {s.faults.length > 0 && <div className="scn-part"><h4><Zap size={14} aria-hidden="true" />{tr('Sus fallos')}</h4><ul>{s.faults.map((f, i) => <li key={i}><span className="mono">{f.service}</span>: {faultText(f.rule)}</li>)}</ul></div>}
          {s.mailbox.length > 0 && <div className="scn-part"><h4><Mail size={14} aria-hidden="true" />{tr('Buzón')}</h4><ul>{s.mailbox.map((m, i) => <li key={i}>{m.action === 'clear' ? tr('Se vacía al aplicarlo') : <>{tr('Llega un SMS al aplicativo:')} <code>{m.detail}</code></>}</li>)}</ul></div>}
          {s.restart.length > 0 && <div className="scn-part"><h4><RotateCcw size={14} aria-hidden="true" />{tr('Reinicia')}</h4><p>{s.restart.map((r) => <Node key={r} id={`svc:${r}`} />)} <span className="faint">{tr('guardan estado en memoria')}</span></p></div>}
        </div>
        <aside className="scn-side">
          <div className="scn-part"><h4>{tr('Lo usan')}</h4>{users.length ? <ul>{users.map((f) => { const i = byFlow.get(f.id); return <li key={f.id}>{i && <Dot state={flowDot(i)} />}<a className="rowlink" href={pageOf(f.id)}>{f.title}</a>{i && <span className="faint"> · {lastText(i.last)}</span>}</li>; })}</ul> : <p className="faint">{tr('Ningún flujo arranca desde él todavía.')}</p>}</div>
          {s.needs.length > 0 && <div className="scn-part"><h4>{tr('Necesita en marcha')}</h4><p className="chips-inline">{s.needs.map((n) => <Node key={n} id={n} />)}</p></div>}
          {(base || s.extends) && <div className="scn-part"><h4>{tr('Parte de')}</h4><p>{base ? <a className="rowlink" href={pageOf(base.id)}>{base.title}</a> : <span className="mono">{s.extends}</span>} <span className="faint">{tr('comparte su instantánea y solo cambia mocks y fallos')}</span></p></div>}
          {children.length > 0 && <div className="scn-part"><h4>{tr('Parten de él')}</h4><ul>{children.map((c) => <li key={c.id}><a className="rowlink" href={pageOf(c.id)}>{c.title}</a></li>)}</ul></div>}
          <div className="scn-part"><h4>{tr('En {env}', { env })}</h4>
            <p className="status"><Dot state={dot} />{word}</p>
            <p className="faint">{why}</p>
            {s.state && !s.state.broken && <p className="faint">{[tr('preparado {ago}, en {secs}', { ago: ago(s.state.provisionedAt), secs: secs(s.state.ms) }), s.state.applyMs !== undefined ? tr('se aplica en {secs}', { secs: secs(s.state.applyMs) }) : ''].filter(Boolean).join(' · ')}</p>}
          </div>
        </aside>
      </div>
      <div className="scn-foot">
        <div className="scn-btns">
          <ActionButton icon={DatabaseBackup} disabled={!s.setup && !s.data.length && !s.extends} run={apply}>{tr('Aplicar')}</ActionButton>
          <ActionButton icon={DatabaseBackup} disabled={!s.setup && !s.data.length} run={provision} title={tr('Vuelve a jugar su preparación desde «base» y guarda lo que pueda como instantáneas')}>{tr('Aprovisionar')}</ActionButton>
          <ActionButton icon={Play} disabled={!s.setup && !s.data.length && !s.extends} run={live}>{tr('Probar en vivo')}</ActionButton>
        </div>
      </div>
    </section>
  );
}

/**
 * How its setup gets there, step by step, in the words of its scenario.md («Preparación»), with the service each goes
 * through; one that has a setup and says nothing of it is told where to write it. One that only extends another has none.
 */
function Steps({ s }: { s: ScenarioRow }) {
  if (s.extends && !s.setup) return null;
  return (
    <div className="scn-part"><h4><ListOrdered size={14} aria-hidden="true" />{tr('Cómo se prepara')}</h4>
      {s.steps.length ? <ol className="scn-steps">{s.steps.map((x, i) => <li key={i}><span className="scn-step"><Inline text={x.step} /></span>{x.service && <Node id={`svc:${x.service}`} />}</li>)}</ol>
        : s.setup ? <p className="faint">{tr('Su scenario.md no dice todavía cómo se prepara: lo cuenta su tabla «Preparación», un paso por fila, con las palabras de quien lo lee.')}</p> : null}
    </div>
  );
}

function AppliedNotice({ a }: { a: AppliedShown }) {
  return (
    <div className={`notice ${a.keeps.length ? 'warn' : 'info'}`} role="status" style={{ marginBottom: 16, display: 'grid', gap: 8 }}>
      <div><b>{a.slug}{' '}{tr('aplicado en')}{' '}{a.env}</b>{' '}{tr('en')}{' '}{secs(a.ms)}{a.provisioned ? tr(', jugando su preparación') : tr(', desde sus instantáneas')}.{a.keeps.length ? tr(' {join} conservan lo que tenían.', { join: a.keeps.join(', ') }) : ''}{a.signedIn ? tr(' «Probar en vivo» abre el aplicativo con la sesión iniciada.') : ''}</div>
      {a.identities.map((i) => (
        <div key={i.name} className="who"><span>{i.name}</span>{(i.username ?? i.email) && <><code>{i.username ?? i.email}</code><CopyButton value={i.username ?? i.email!} label={tr('Copiar el usuario')} /></>}</div>
      ))}
      {a.identities.length > 0 && <div className="faint">{tr('Las contraseñas no se muestran aquí: son las que dejó la preparación del escenario (su')}{' '}<code>.setup.ts</code>).</div>}
    </div>
  );
}
