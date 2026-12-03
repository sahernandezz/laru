/**
 * Mocks and faults: every dependency the tap stands in front of, with its mock mode, its fault rules and the
 * requests it receives, live. Faults are edited here, applied live (the tap reloads its rules within a second) and
 * reach envs/<env>.yaml only through «Guardar en el entorno».
 */
import { ArrowLeftRight, CircleX, Pause, Play, Plug, Plus, Save, Trash2, Zap } from 'lucide-react';
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, useApi, type EnvSummary, type FaultRule, type FlowInfo, type Indexed, type JournalEndpoint, type JournalOther, type Pulse, type KnowledgeData, type MockContract, type MocksData, type Seen, type TapRoute, type TrafficRecord, apiUrl } from '../api.ts';
import { AllButton, MockContractView, useOpen } from '../components/Contract.tsx';
import { ServiceContracts } from './Service.tsx';
import { ActionButton, Code, CopyButton, HttpStatus, Kind, Lead, Skeleton, Status, toast } from '../components/ui.tsx';
import { langOf } from '../lib/syntax.ts';
import { ago, faultText, MOCK_MODE, plural, secs, faultLabel } from '../lib/es.ts';
import { href } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';
import { mockRoutes } from '../lib/mockRoutes.ts';

const MODES = ['contract', 'record', 'simulate', 'spy', 'script'] as const;
const PRESETS: Array<[string, FaultRule]> = [
  [tr('Latencia 800 ms'), { latency: 800 }],
  ['Error 503', { status: 503 }],
  [tr('Corte'), { abort: true }],
  [tr('Sin respuesta'), { timeout: true }],
  [tr('Ancho de banda'), { bandwidth: 16 * 1024 }],
];
/** What a mail or SMS sink can be made to do: the stage is the method, the recipient the path, and `code` the provider's own. */
const SINK_PRESETS: Array<[string, FaultRule[], 'smtp' | 'twilio']> = [
  [tr('Servidor de correo caído'), [{ method: 'CONNECT', status: 421 }], 'smtp'],
  [tr('Credenciales rechazadas'), [{ method: 'AUTH', status: 535 }], 'smtp'],
  [tr('Destinatario rechazado'), [{ method: 'RCPT', status: 550 }], 'smtp'],
  [tr('Buzón lleno, temporal'), [{ method: 'RCPT', status: 452 }], 'smtp'],
  [tr('Fallo tras el DATA'), [{ method: 'DATA', status: 451 }], 'smtp'],
  [tr('Conexión cortada'), [{ method: 'DATA', abort: true }], 'smtp'],
  [tr('Latencia de 3 s'), [{ latency: 3000 }], 'smtp'],
  [tr('Rebote tras aceptar'), [{ method: 'DELIVERY', status: 550 }, { method: 'DELIVERY', latency: 2000 }], 'smtp'],
  [tr('SMS: límite de tasa'), [{ method: 'POST', status: 429 }], 'twilio'],
  [tr('SMS: número inválido'), [{ method: 'POST', status: 400 }], 'twilio'],
  [tr('SMS no entregado'), [{ method: 'DELIVERY', code: 30003 }], 'twilio'],
  [tr('Llamada de estado lenta'), [{ method: 'DELIVERY', latency: 5000 }], 'twilio'],
];
const KEEP = 200;

/** The same rules, whatever the order of their keys: what decides whether the env file is behind the live rules. */
const canon = (faults: Record<string, FaultRule[]> = {}) =>
  JSON.stringify(Object.entries(faults).filter(([, v]) => v?.length).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, v.map((r) => Object.entries(r).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b)))]));

export function Mocks({ parts, g }: { parts: string[]; g: Indexed | null }) {
  const [envArg, svcArg] = parts;
  const envs = useApi<EnvSummary[]>('/api/envs');
  const list = envs.data ?? [];
  const env = list.find((e) => e.env === envArg)?.env ?? list.find((e) => e.state === 'ready')?.env ?? list[0]?.env;
  const m = useApi<MocksData>(env ? `/api/mocks?env=${encodeURIComponent(env)}` : null);
  const d = m.data;
  // how each dependency is being used, from the journal: asked again every 10 s while the page is open
  const pulse = useApi<Record<string, Pulse>>(env ? `/api/mocks/pulse?env=${encodeURIComponent(env)}` : null);
  useEffect(() => { const t = setInterval(() => document.visibilityState === 'visible' && pulse.reload(), 10_000); return () => clearInterval(t); }, [pulse.reload]);
  // only the mocks, and what outside the application could be one; a dependency named in the address still opens
  const { mocked, could } = d ? mockRoutes(d, g) : { mocked: [], could: [] };
  const route = d?.routes.find((r) => r.svc === svcArg) ?? mocked[0] ?? could[0];

  const head = (
    <div className="head">
      <div><h1>{tr('Mocks y fallos')}</h1><Lead short={tr('Los mocks de cada entorno y los fallos que les inyectas')}>{tr('Cada mock del entorno (lo que simula un sistema de fuera: un correo, un pago, una API de otros) y los sistemas de fuera que van reales y se podrían simular: su modo, sus fallos y lo que reciben en vivo. Los servicios y almacenes del aplicativo van reales y no salen aquí. Los fallos se aplican al momento y solo pasan a')}{' '}<span className="mono">envs/{env ?? tr('<entorno>')}.yaml</span>{' '}{tr('al guardarlos.')}</Lead></div>
      {list.length > 1 && <div className="actions"><nav className="seg" aria-label={tr('Entorno')}>{list.map((e) => <a key={e.env} href={href('mocks', e.env)} aria-current={e.env === env ? 'page' : undefined}>{e.env}</a>)}</nav></div>}
    </div>
  );
  if (envs.error) return <div className="page wide">{head}<div className="notice" role="alert"><CircleX />{envs.error}</div></div>;
  if (envs.data && !env) return <div className="page wide">{head}<section className="panel"><div className="empty">{tr('Este workspace no tiene entornos. Crea uno en')}{' '}<a className="rowlink" href={href('envs')}>{tr('Entornos')}</a>{tr(': el interceptor nace con su primer arranque.')}</div></section></div>;
  if (m.error) {
    const fresh = /has not been started/.test(m.error);
    return (
      <div className="page wide">{head}
        {fresh ? <section className="panel"><div className="empty"><span>{env}{' '}{tr('no se ha levantado todavía: el interceptor y sus reglas nacen con el primer arranque.')}</span><span>{tr('Levántalo en')}{' '}<a className="rowlink" href={href('envs', env!)}>{tr('Entornos')}</a>{' '}{tr('o con')}{' '}<code>laru up {env}</code>.</span></div></section>
          : <div className="notice" role="alert"><CircleX />{m.error}</div>}
        {fresh && <DeclaredMocks env={env!} />}
      </div>
    );
  }
  if (!d) return <div className="page wide">{head}<div className="mocks"><Skeleton lines={6} /><Skeleton lines={8} /></div></div>;

  const unsaved = canon(d.rules.faults) !== canon(d.spec.faults);
  const peers = [...new Set(Object.values(d.rules.peers))].filter((p) => p !== 'ks-tap' && p !== 'ks-otel').sort();

  return (
    <div className="page wide">
      {head}
      {unsaved && (
        <div className="notice warn">
          <Zap />
          <div className="grow"><b>{tr('Hay fallos en vivo que no están en envs/')}{env}.yaml.</b>{' '}{tr('El próximo arranque de')}{' '}{env}{' '}{tr('los pierde si no los guardas.')}</div>
          <ActionButton icon={Save} sm run={() => api('/api/mocks/save', { method: 'POST', body: { env } }).then(m.reload)} done={() => tr('Fallos guardados en envs/{env}.yaml', { env })}>{tr('Guardar en el entorno')}</ActionButton>
        </div>
      )}
      {!mocked.length && !could.length ? (
        <><section className="panel"><div className="empty">{tr('{env} no tiene ningún mock: sus servicios y almacenes van reales, y no llama a ningún sistema de fuera que se pueda simular. Un mock se declara en envs/{env}.yaml (mocks:).', { env: env })}</div></section><DeclaredMocks env={env} /></>
      ) : (
        <div className="mocks">
          <nav className="env-list dep-list" aria-label={tr('Mocks')}>
            {([[tr('Mocks'), mocked], [tr('Sistemas de fuera que van reales'), could]] as const).filter(([, rs]) => rs.length).map(([title, rs]) => (
              <Fragment key={title}>
                <h4 className="dep-h">{title}</h4>
                {rs.map((r) => {
                  const mock = d.rules.mocks[r.svc];
                  const n = d.rules.faults[r.svc]?.length ?? 0;
                  const Icon = n ? Zap : mock ? Plug : ArrowLeftRight;
                  return (
                    <a key={r.svc} href={href('mocks', env, r.svc)} aria-current={r === route ? 'page' : undefined}>
                      <Icon className={n ? 'ic-fault' : undefined} aria-hidden="true" />
                      <b className="mono">{r.svc}</b>
                      <span>{r.proto.toUpperCase()} · {mock ? tr('mock: {p0}', { p0: MOCK_MODE[mock.mode]?.label.toLowerCase() ?? mock.mode }) : tr('real: se puede simular')}{n ? ` · ${plural(n, tr('fallo'), tr('fallos'))}` : ''}</span>
                      <PulseLine p={pulse.data?.[r.svc]} />
                    </a>
                  );
                })}
              </Fragment>
            ))}
          </nav>
          {route && <Dependency key={`${env}/${route.svc}`} env={env!} route={route} data={d} peers={peers} reload={m.reload} g={g} />}
        </div>
      )}
    </div>
  );
}

function Dependency({ env, route, data, peers, reload, g }: { env: string; route: TapRoute; data: MocksData; peers: string[]; reload: () => void; g: Indexed | null }) {
  const svc = route.svc;
  const mock = data.rules.mocks[svc];
  const startMode = data.spec.mocks[svc]?.mode;
  // what its mock answers from: its OpenAPI operations, or its script, with what its files say it does
  const mc = useApi<Record<string, MockContract>>('/api/mock-contracts');
  const contract = mc.data?.[svc];
  const o = useOpen();
  // what it exposes, when the map knows it as a service: its contracts, with the states only this env's interceptor saw
  const node = g?.nodes.get(`svc:${svc}`);
  const k = useApi<KnowledgeData>(node ? '/api/knowledge' : null), flows = useApi<FlowInfo[]>(node ? '/api/flows' : null);
  const t = useTraffic(env, svc);
  const seen = useMemo(() => ({ data: t.data ? { endpoints: t.data.endpoints, topics: {}, targets: {} } as Seen : undefined, error: t.error }), [t.data, t.error]);
  return (
    <div style={{ minWidth: 0 }}>
      <div className="dep-head">
        <h2 className="mono">{svc}</h2>
        <span className="chip">{route.proto.toUpperCase()} {route.ports.map((p) => `:${p}`).join(' ')}</span>
        <span className="faint dep-up">{tr('Reenvía a')}{' '}<span className="mono">{route.upstream}</span></span>
      </div>

      <section className="panel block" aria-labelledby="mode-h">
        <header><h3 id="mode-h">{tr('Modo')}</h3><div className="meta">{mock ? (mock.dir ? <span>{tr('Contrato y grabaciones en')}{' '}<span className="mono">mocks/{mock.dir}</span></span> : null) : tr('Sin mock')}</div></header>
        {mock?.mode === 'sink' ? (
          <div className="empty"><span>{MOCK_MODE.sink.hint}</span><span>{tr('Lo que recibe se ve en')}{' '}<a className="rowlink" href={href('mail', env)}>{tr('Correo y mensajes')}</a>.</span></div>
        ) : mock ? <ModeControl env={env} svc={svc} mode={mock.mode} startMode={startMode} reload={reload} /> : (
          <div className="mk-none">
            <p>{tr('Sin mock: el interceptor pasa cada petición a')}{' '}<span className="mono">{route.upstream}</span>{' '}{tr('y la registra (abajo, lo que recibió y respondió).')}</p>
            <p className="faint">{tr('Para simularlo, añade esto a')}{' '}<span className="mono">envs/{env}.yaml</span>{' '}{tr('y vuelve a levantar')}{' '}{env}: <b>{tr('record')}</b>{' '}{tr('graba lo que responde el real y')}{' '}<b>{tr('simulate')}</b>{' '}{tr('lo repite sin él. Si es correo o mensajería, usa el buzón en')}{' '}<a className="rowlink" href={href('mail', env)}>{tr('Correo y mensajes')}</a>.</p>
            <pre className="mono mk-snippet" data-lang="yaml"><Code text={tr('mocks:\n  {svc}:\n    mode: record', { svc })} lang="yaml" /><CopyButton value={`mocks:\n  ${svc}:\n    mode: record\n`} label={tr('Copiar')} /></pre>
          </div>
        )}
      </section>

      {node && g && (
        <div className="block">
          <ServiceContracts g={g} node={node} k={k.data} seen={seen} flows={flows.data} env={env} title={tr('Contratos que expone')}
            lead={<Lead short={tr('Lo que {svc} respondió en {env}, contrato a contrato', { svc, env })}>{tr('Lo que {svc} expone, contrato a contrato, con los estados que vio el interceptor de {env}: cuántas veces respondió cada uno, un ejemplo y lo que se sale de su contrato. Solo de este entorno; lo de los runs de todos está en Mapa y estado.', { svc, env })}</Lead>} />
        </div>
      )}
      {contract && (contract.operations || contract.sources?.length || contract.error) && (
        <section className="panel block" aria-labelledby="mctr-h">
          <header><h3 id="mctr-h">{node ? tr('Cómo responde su mock') : tr('Contrato')}</h3><div className="meta"><span className="mono">{contract.dir}/</span><AllButton o={o} keys={contract.operations?.map((x) => `${x.method} ${x.path}`) ?? []} /></div></header>
          <MockContractView m={contract} o={o} />
        </section>
      )}

      <Answered env={env} svc={svc} t={t} apart={Boolean(node)} />
      <FaultEditor env={env} svc={svc} live={data.rules.faults[svc] ?? []} peers={peers} onApplied={reload} sink={mock?.mode === 'sink' && mock.sink !== 'api' ? mock.sink : undefined} />
      <Live env={env} svc={svc} peers={data.rules.peers} />
    </div>
  );
}

/** What an env not started yet will mock: each service it declares a mock for, with the contract its mock answers from. */
function DeclaredMocks({ env }: { env: string }) {
  const mc = useApi<Record<string, MockContract>>('/api/mock-contracts');
  return <>{Object.entries(mc.data ?? {}).filter(([, c]) => c.envs.some((e) => e.env === env)).map(([name, c]) => <DeclaredMock key={name} name={name} c={c} env={env} />)}</>;
}

function DeclaredMock({ name, c, env }: { name: string; c: MockContract; env: string }) {
  const o = useOpen();
  const mode = c.envs.find((e) => e.env === env)?.mode;
  return (
    <section className="panel block" aria-labelledby={`dm-${name}`} style={{ marginTop: 16 }}>
      <header><h3 id={`dm-${name}`} className="mono">{name}</h3><div className="meta">{mode && <span className="chip">{MOCK_MODE[mode]?.label ?? mode}</span>}<span className="mono">{c.dir}/</span><AllButton o={o} keys={c.operations?.map((x) => `${x.method} ${x.path}`) ?? []} /></div></header>
      <MockContractView m={c} o={o} />
    </section>
  );
}

/** Buttons, not a radio group: each one changes the tap at once, so moving through them must not. */
function ModeControl({ env, svc, mode, startMode, reload }: { env: string; svc: string; mode: string; startMode?: string; reload: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const set = async (to: string) => {
    if (busy || to === mode) return;
    setBusy(to);
    setError('');
    try { await api('/api/mocks/mode', { method: 'POST', body: { env, service: svc, mode: to } }); toast(tr('{svc} en modo {toLowerCase}', { svc, toLowerCase: MOCK_MODE[to].label.toLowerCase() })); reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  return (
    <div className="body mode">
      <div className="seg" role="group" aria-label={tr('Modo del mock de {svc}', { svc })}>
        {MODES.map((k) => <button key={k} type="button" aria-pressed={k === mode} aria-busy={busy === k || undefined} onClick={() => set(k)}>{MOCK_MODE[k].label}</button>)}
      </div>
      <p className="mode-hint" aria-live="polite">{MOCK_MODE[mode]?.hint}</p>
      {startMode && startMode !== mode && <p className="faint mode-hint">{tr('En vivo hasta el próximo arranque:')}{' '}<span className="mono">envs/{env}.yaml</span>{' '}{tr('arranca en')}{' '}{MOCK_MODE[startMode]?.label.toLowerCase() ?? startMode}.</p>}
      {error && <p className="form-err" role="alert">{error}</p>}
    </div>
  );
}

type Kind = 'latency' | 'status' | 'abort' | 'timeout' | 'bandwidth' | 'code';
const kindOf = (r: FaultRule): Kind => (r.latency !== undefined ? 'latency' : r.status !== undefined ? 'status' : r.code !== undefined ? 'code' : r.abort ? 'abort' : r.timeout ? 'timeout' : 'bandwidth');

/** What is wrong with a rule before the tap sees it, by field. */
function problems(r: FaultRule): Partial<Record<keyof FaultRule, string>> {
  const out: Partial<Record<keyof FaultRule, string>> = {};
  const k = kindOf(r);
  if (k === 'latency' && !(r.latency! > 0)) out.latency = tr('Milisegundos, más que cero.');
  if (k === 'status' && !(r.status! >= 100 && r.status! <= 599)) out.status = tr('Un estado HTTP, de 100 a 599.');
  if (k === 'bandwidth' && !(r.bandwidth! > 0)) out.bandwidth = tr('Bytes por segundo, más que cero.');
  if (k === 'code' && !(Number.isInteger(r.code) && r.code! >= 1 && r.code! <= 99999)) out.code = tr('El código del proveedor, por ejemplo 30003.');
  if (r.p !== undefined && !(r.p >= 0 && r.p <= 1)) out.p = tr('De 0 a 100 %.');
  if (r.path) { try { new RegExp(r.path); } catch { out.path = tr('No es una expresión regular válida.'); } }
  return out;
}

function FaultEditor({ env, svc, live, peers, onApplied, sink }: { env: string; svc: string; live: FaultRule[]; peers: string[]; onApplied: () => void; sink?: 'smtp' | 'twilio' }) {
  const [draft, setDraft] = useState<FaultRule[]>(live);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const focusRow = useRef<number | null>(null);
  const ids = useId();
  const liveKey = JSON.stringify(live);
  const dirty = JSON.stringify(draft) !== liveKey;
  // Applied (or changed from the CLI): the draft starts again from what the tap has, without remounting what has the focus.
  useEffect(() => { setDraft(live); setBusy(false); }, [liveKey]);
  const bad = draft.some((r) => Object.keys(problems(r)).length);

  // A row added or removed moves the focus on purpose: to the new row, or to what took the removed one's place.
  useEffect(() => {
    if (focusRow.current === null) return;
    const rows = box.current?.querySelectorAll<HTMLElement>('.fault');
    const row = rows?.[Math.min(focusRow.current, rows.length - 1)];
    const target = row?.querySelector<HTMLElement>('input') ?? box.current?.querySelector<HTMLElement>('.presets button');
    focusRow.current = null;
    target?.focus();
  }, [draft.length]);

  const put = (i: number, patch: Partial<FaultRule>) => setDraft((l) => l.map((r, j) => (j === i ? clean({ ...r, ...patch }) : r)));
  const apply = async () => {
    if (busy || !dirty) return;
    if (bad) { setError(tr('Corrige los campos marcados antes de aplicar.')); return; }
    setBusy(true);
    setError('');
    try {
      await api('/api/mocks/faults', { method: 'POST', body: { env, service: svc, rules: draft } });
      toast(draft.length ? tr('{plural} a {svc}, en vivo', { plural: plural(draft.length, tr('fallo aplicado'), tr('fallos aplicados')), svc }) : tr('{svc} sin fallos', { svc }));
      onApplied();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  return (
    <section className="panel block" aria-labelledby={`${ids}-h`} ref={box}>
      <header>
        <h3 id={`${ids}-h`}>{tr('Fallos')}</h3>
        <div className="meta">{live.length ? tr('{plural} ahora', { plural: plural(live.length, tr('activo'), tr('activos')) }) : tr('Ninguno activo')}</div>
      </header>
      <div className="presets toolbar" role="group" aria-label={tr('Añadir un fallo')}>
        <span className="faint">{tr('Añadir')}</span>
        {sink ? SINK_PRESETS.filter(([, , k]) => k === sink).map(([label, rules]) => <button key={label} type="button" className="flt" onClick={() => { focusRow.current = draft.length; setDraft((l) => [...l, ...rules.map((r) => ({ ...r }))]); }}><Plus />{label}</button>)
          : PRESETS.map(([label, rule]) => <button key={label} type="button" className="flt" onClick={() => { focusRow.current = draft.length; setDraft((l) => [...l, { ...rule }]); }}><Plus />{label}</button>)}
      </div>
      {draft.length ? (
        <ol className="faults">
          {draft.map((r, i) => <FaultRow key={i} sink={sink} n={i + 1} r={r} peers={peers} peersId={`${ids}-peers`} ids={`${ids}-${i}`} put={(p) => put(i, p)} remove={() => { focusRow.current = i; setDraft((l) => l.filter((_, j) => j !== i)); }} />)}
        </ol>
      ) : <div className="empty">{tr('Sin fallos:')}{' '}{svc}{' '}{tr('responde como siempre. Añade uno arriba; nada cambia hasta «Aplicar en vivo».')}</div>}
      <datalist id={`${ids}-peers`}>{peers.map((p) => <option key={p} value={p} />)}</datalist>
      <footer className="fault-foot">
        <span className="faint grow" aria-live="polite">{error ? '' : dirty ? tr('Cambios sin aplicar') : live.length ? tr('Aplicado en vivo') : ''}</span>
        {error && <p className="form-err grow" role="alert">{error}</p>}
        <button type="button" className="btn sm" aria-disabled={!dirty || busy || undefined} onClick={() => { if (dirty && !busy) { setDraft(live); setError(''); } }}>{tr('Descartar')}</button>
        <button type="button" className="btn sm primary" aria-disabled={!dirty || busy || undefined} onClick={apply}><Zap className={busy ? 'spin' : undefined} />{tr('Aplicar en vivo')}</button>
      </footer>
    </section>
  );
}

/** Empty fields leave the rule, so the tap reads only what was set. */
function clean(r: FaultRule): FaultRule {
  return Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined && v !== '' && !(typeof v === 'number' && Number.isNaN(v)))) as FaultRule;
}
const num = (v: string) => (v === '' ? undefined : Number(v));

function FaultRow({ n, r, peers, peersId, ids, put, remove, sink }: { sink?: 'smtp' | 'twilio'; n: number; r: FaultRule; peers: string[]; peersId: string; ids: string; put: (p: Partial<FaultRule>) => void; remove: () => void }) {
  const k = kindOf(r);
  const bad = problems(r);
  const field = (key: keyof FaultRule, label: string, input: ReactNode) => (
    <div className={`fld${bad[key] ? ' bad' : ''}`}>
      <label className="l" htmlFor={`${ids}-${key}`}>{label}</label>
      {input}
      {bad[key] && <span className="h form-err" id={`${ids}-${key}-e`}>{bad[key]}</span>}
    </div>
  );
  const described = (key: keyof FaultRule) => (bad[key] ? { 'aria-invalid': true, 'aria-describedby': `${ids}-${key}-e` } : {});
  return (
    <li className="fault">
      <div className="fault-h">
        <span className="num faint">{n}</span>
        <b>{faultText(r)}</b>
        <button type="button" className="icon-btn" onClick={remove} aria-label={tr('Quitar el fallo {n}: {faultText}', { n, faultText: faultText(r) })} title={tr('Quitar')}><Trash2 /></button>
      </div>
      <div className="fault-f">
        {k === 'latency' && field('latency', tr('Latencia, ms'), <input id={`${ids}-latency`} type="number" min={1} step={50} inputMode="numeric" value={r.latency ?? ''} onChange={(e) => put({ latency: num(e.target.value) ?? 0 })} {...described('latency')} />)}
        {k === 'status' && field('status', tr('Responde'), <input id={`${ids}-status`} type="number" min={100} max={599} inputMode="numeric" value={r.status ?? ''} onChange={(e) => put({ status: num(e.target.value) ?? 0 })} {...described('status')} />)}
        {k === 'bandwidth' && field('bandwidth', tr('Bytes por segundo'), <input id={`${ids}-bandwidth`} type="number" min={1} step={1024} inputMode="numeric" value={r.bandwidth ?? ''} onChange={(e) => put({ bandwidth: num(e.target.value) ?? 0 })} {...described('bandwidth')} />)}
        {k === 'bandwidth' && field('slowAfter', tr('A partir del byte'), <input id={`${ids}-slowAfter`} type="number" min={0} inputMode="numeric" value={r.slowAfter ?? ''} onChange={(e) => put({ slowAfter: num(e.target.value) })} />)}
        {field('p', 'Probabilidad, %', <input id={`${ids}-p`} type="number" min={0} max={100} inputMode="numeric" value={r.p === undefined ? '' : Math.round(r.p * 100)} placeholder="100" onChange={(e) => put({ p: e.target.value === '' ? undefined : Number(e.target.value) / 100 })} {...described('p')} />)}
        {k === 'code' && field('code', tr('Código del proveedor'), <input id={`${ids}-code`} type="number" min={1} max={99999} inputMode="numeric" value={r.code ?? ''} onChange={(e) => put({ code: num(e.target.value) ?? 0 })} {...described('code')} />)}
        {field('method', sink ? tr('Etapa') : tr('Método'), <input id={`${ids}-method`} className="mono" value={r.method ?? ''} placeholder={tr('Todos')} autoComplete="off" spellCheck={false} onChange={(e) => put({ method: e.target.value.toUpperCase() || undefined })} />)}
        {field('path', sink ? tr('Destinatario, expresión regular') : tr('Ruta, expresión regular'), <input id={`${ids}-path`} className="mono" value={r.path ?? ''} placeholder={tr('Todas')} autoComplete="off" spellCheck={false} onChange={(e) => put({ path: e.target.value || undefined })} {...described('path')} />)}
        {field('from', tr('Desde el servicio'), <input id={`${ids}-from`} className="mono" list={peers.length ? peersId : undefined} value={r.from ?? ''} placeholder={tr('Cualquiera')} autoComplete="off" spellCheck={false} onChange={(e) => put({ from: e.target.value || undefined })} />)}
      </div>
    </li>
  );
}

const time = (t: number) => { const d = new Date(t); return `${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, '0')}`; };

/**
 * What the env's interceptor kept of a dependency: its newest requests whole, and, said as the runs' are, each endpoint
 * of the map they reached (`endpoints`) and apart, by method and path, what reached none (`other`). Only this env's.
 */
interface Traffic { records: TrafficRecord[]; endpoints: Record<string, JournalEndpoint>; other: JournalOther[]; scanned: number; partial?: boolean }
const useTraffic = (env: string, svc: string) => useApi<Traffic>(`/api/mocks/traffic?env=${encodeURIComponent(env)}&service=${encodeURIComponent(svc)}&limit=80`);

/**
 * What the dependency answered in this env, by method and path: how often, with which statuses, how long it usually took.
 * Beside its contracts (`apart`), only what reached none of its endpoints; with no map of it, everything it received.
 */
function Answered({ env, svc, t, apart }: { env: string; svc: string; t: ReturnType<typeof useTraffic>; apart: boolean }) {
  const ops = t.data?.other ?? [];
  if (apart && t.data && !ops.length) return null;
  return (
    <section className="panel block" aria-labelledby="ans-h">
      <header><h3 id="ans-h">{apart ? tr('Lo que no llega a ningún endpoint') : tr('Lo que respondió')}</h3><div className="meta">{t.data ? tr('{plural} grabadas{p1}', { plural: plural(t.data.scanned, tr('petición'), tr('peticiones')), p1: t.data.partial ? tr(', de lo último') : '' }) : ''}</div></header>
      {apart && <p className="api-note">{tr('Peticiones que {svc} recibió en {env} y que no corresponden a ningún endpoint que su código exponga.', { svc, env })}</p>}
      {!t.data ? <div className="body"><Skeleton lines={3} /></div> : !ops.length ? (
        <div className="empty"><span>{tr('Todavía nadie la ha llamado en')}{' '}{env}{tr(': cuando un flujo, el navegador u otro servicio lo haga, aquí sale cada endpoint con lo que respondió.')}</span></div>
      ) : (
        <div className="scroll-x"><table className="t mk-ops">
          <thead><tr><th>{tr('Endpoint')}</th><th className="r">{tr('Veces')}</th><th>{tr('Respuestas')}</th><th className="r">{tr('Típica')}</th><th>{tr('Última')}</th></tr></thead>
          <tbody>{ops.map((o) => (
            <tr key={`${o.method} ${o.path}`}>
              <td className="wrap mono">{o.method ? <><span className={`m-${o.method.toLowerCase()}`}>{o.method}</span> {o.path}</> : <><Kind k={o.kind as TrafficRecord['kind']} /> {o.path}</>}</td>
              <td className="r num">{o.count}</td>
              <td><span className="mk-sts">{Object.entries(o.statuses).sort(([a], [b]) => a.localeCompare(b)).map(([st, n]) => <span key={st} className={`chip${/^[45]|error/.test(st) ? ' err' : /^2/.test(st) ? ' ok' : ''}`}>{st === '—' ? tr('sin estado') : st} × {n}</span>)}</span></td>
              <td className="r num faint">{o.p50 !== undefined ? secs(o.p50) : '—'}</td>
              <td className="num faint">{time(o.lastAt).slice(0, 8)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  );
}

/** One request whole: what was asked and what was answered, as the tap kept them (already masked). */
function Exchange({ r }: { r: TrafficRecord }) {
  const head = (h?: Record<string, string>) => (h ? Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\n') : '');
  return (
    <div className="mk-ex">
      <div><h4>{tr('Petición')}</h4>{r.reqHeaders && <pre className="mono" data-lang="http"><Code text={head(r.reqHeaders)} lang="http" /></pre>}{r.req?.text ? <pre className="mono" data-lang={langOf(r.req.text)}><Code text={r.req.text} lang={langOf(r.req.text)} /></pre> : r.req?.note ? <p className="faint">{r.req.note}</p> : r.req?.bytes ? <p className="faint">{r.req.bytes}{' '}{tr('bytes sin texto')}</p> : <p className="faint">{tr('Sin cuerpo.')}</p>}</div>
      <div><h4>{tr('Respuesta')}{' '}{r.status !== undefined && <HttpStatus n={r.status} />}</h4>{r.resHeaders && <pre className="mono" data-lang="http"><Code text={head(r.resHeaders)} lang="http" /></pre>}{r.res?.text ? <pre className="mono" data-lang={langOf(r.res.text)}><Code text={r.res.text} lang={langOf(r.res.text)} /></pre> : r.res?.note ? <p className="faint">{r.res.note}</p> : r.res?.bytes ? <p className="faint">{r.res.bytes}{' '}{tr('bytes sin texto')}</p> : r.peek ? <pre className="mono">{[r.peek.up, r.peek.down].filter(Boolean).join('\n…\n')}</pre> : <p className="faint">{tr('Sin cuerpo.')}</p>}</div>
    </div>
  );
}

/** The requests it received: the newest the tap kept, then what arrives live on top. A row opens to the whole exchange. */
function Live({ env, svc, peers }: { env: string; svc: string; peers: Record<string, string> }) {
  const kept = useTraffic(env, svc);
  const [items, setItems] = useState<TrafficRecord[]>([]);
  const [paused, setPaused] = useState(false);
  const [said, setSaid] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const hold = useRef(false);
  hold.current = paused;
  useEffect(() => {
    setItems([]);
    const es = new EventSource(apiUrl(`/api/mocks/live?env=${encodeURIComponent(env)}&service=${encodeURIComponent(svc)}`));
    let first = true;
    es.onmessage = (m) => {
      if (hold.current) return;
      let r: TrafficRecord;
      try { r = JSON.parse(m.data) as TrafficRecord; } catch { return; }
      if (first) { first = false; setSaid(tr('Llegan peticiones a {svc}', { svc })); }
      setItems((l) => [r, ...l].slice(0, KEEP));
    };
    return () => es.close();
  }, [env, svc]);
  const live = new Set(items.map((r) => r.id));
  const all = [...items, ...(kept.data?.records ?? []).filter((r) => !live.has(r.id))].slice(0, KEEP);
  return (
    <section className="panel" aria-labelledby="live-h">
      <header>
        <h3 id="live-h">{tr('Peticiones')}</h3>
        <div className="meta">
          <span className="sr-only" aria-live="polite">{said}</span>
          <span className="num">{all.length ? tr('{plural}, las últimas', { plural: plural(all.length, tr('petición'), tr('peticiones')) }) : ''}{items.length ? tr(' · {length} en vivo', { length: items.length }) : ''}</span>
          <button className="btn sm" aria-pressed={paused} onClick={() => { setPaused((p) => !p); setSaid(paused ? tr('Recibiendo de nuevo') : tr('En pausa: lo que llegue ahora no se muestra')); }}>{paused ? <Play /> : <Pause />}{paused ? tr('Seguir') : tr('Pausar')}</button>
        </div>
      </header>
      {!all.length ? (
        <div className="empty"><span><Plug className="inline-ic" aria-hidden="true" /> {paused ? tr('En pausa.') : tr('Nadie ha llamado a {svc} todavía.', { svc })}{' '}{tr('Aparecen en cuanto alguien la llama: un flujo, el navegador u otro servicio.')}</span></div>
      ) : (
        <div className="scroll-x run-list">
          <table className="t mk-req">
            <thead><tr><th>{tr('Hora')}</th><th>{tr('Desde')}</th><th>{tr('Petición')}</th><th>{tr('Respuesta')}</th><th className="r">{tr('Duración')}</th></tr></thead>
            <tbody>
              {all.map((r) => {
                const ok = !r.error && (r.status === undefined || r.status < 500);
                return (
                  <Fragment key={r.id}>
                    <tr className={`clickrow${ok ? '' : ' bad'}`} aria-expanded={open === r.id} tabIndex={0} onClick={() => setOpen(open === r.id ? null : r.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(open === r.id ? null : r.id); } }}>
                      <td className="num faint">{time(r.t0)}</td>
                      <td className="mono">{r.screen ?? peers[r.from] ?? r.from}</td>
                      <td className="wrap mono req">{r.method ? <><span className={`m-${r.method.toLowerCase()}`}>{r.method}</span> {r.path ?? '/'}{r.query ? `?${r.query}` : ''}</> : <><Kind k={r.kind} />{r.kind === 'tcp' ? ` :${r.port}` : ''}</>}</td>
                      <td>
                        {r.error ? <Status state="err">{r.error}</Status> : r.status !== undefined ? (ok ? <HttpStatus n={r.status} /> : <Status state="err"><HttpStatus n={r.status} /></Status>) : <span className="faint">—</span>}
                        {r.fault && <span className="chip run"><Zap />{faultLabel(r.fault)}</span>}
                        {r.mock && <span className="chip">{tr('mock:')}{' '}{r.mock}</span>}
                        {r.msg && <a className="chip accent" href={href('mail', env)} onClick={(e) => e.stopPropagation()}>{r.msg.kind === 'mail' ? tr('correo') : tr('mensaje')}{' '}{tr('a')}{' '}{r.msg.to}</a>}
                        {r.drift?.length ? <span className="chip err" title={r.drift.join('\n')}>{tr('fuera de contrato')}</span> : null}
                      </td>
                      <td className="r num faint">{r.t1 !== undefined ? secs(r.t1 - r.t0) : '—'}</td>
                    </tr>
                    {open === r.id && <tr className="mk-open"><td colSpan={5}><Exchange r={r} /></td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * A dependency's last hour in its journal: twelve bars of five minutes, as tall as the busiest, red where errors went;
 * how many requests and errors, or when the newest came when none came in the hour.
 */
function PulseLine({ p }: { p?: Pulse }) {
  if (!p) return <span className="dep-pulse faint">{tr('sin tráfico')}</span>;
  const max = Math.max(1, ...p.buckets);
  return (
    <span className="dep-pulse" title={tr('Peticiones en la última hora, de cinco en cinco minutos')}>
      <span className="dep-bars" aria-hidden="true">{p.buckets.map((n, i) => <i key={i} className={n ? undefined : 'nil'} style={{ height: `${n ? Math.max(3, Math.round((n / max) * 14)) : 2}px` }} />)}</span>
      <span className={p.n ? undefined : 'faint'}>{p.n ? tr('{n} en la última hora', { n: p.n }) : tr('la última {when}', { when: ago(new Date(p.lastAt).toISOString()) })}</span>
      {p.errors > 0 && <span className="err-ink">{plural(p.errors, tr('error'), tr('errores'))}</span>}
    </span>
  );
}
