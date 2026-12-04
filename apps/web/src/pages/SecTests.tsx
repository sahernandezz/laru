/** «Seguridad»: the parts about testing the running app — the code and what the runs showed, and reproducing what was found. */
import { FileWarning, KeyRound, Play, Plus, Radar, ShieldCheck, Shuffle, Syringe, Timer, Workflow } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api, type Indexed, type SecurityContext } from '../api.ts';
import { ActionButton, Explain, Lead, Skeleton } from '../components/ui.tsx';
import { askFirst } from '../lib/ask.ts';
import { ago, FINDING, findingText, plural } from '../lib/es.ts';
import { href, pageOf } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';
import { Inline } from '../lib/md.tsx';
import { STRIDE_NAME } from './Docs.tsx';
import { nameOf, type Sec } from './secShared.ts';
import { Cut, inScope } from '../components/Scope.tsx';
import { Piece, Pill } from './secUi.tsx';

/**
 * Código y ejecución: what Laru checks in the code and against the app running, each check a card that says how it
 * stands and leads to its list: secrets written in the code, what the browser received (passive DAST), endpoints that
 * ask for nobody, injection guided by the traces, sessions and tokens, invalid inputs (fuzzing), and ZAP.
 */
export function CodeAndRun({ g, x }: { g: Indexed | null; x: Sec }) {
  const c = x.ctx;
  if (!c) return <Skeleton lines={8} />;
  // what belongs to the project and service chosen in the menu
  const mine = (id?: string) => inScope(g, x.scope, id);
  const secrets = x.secrets.filter((f) => mine(f.subject)), dast = x.dast.filter((f) => mine(f.subject)), auth = x.auth.filter((a) => mine(a.id));
  const injection = { ...c.injection, reach: c.injection.reach.filter((r) => mine(r.service)) };
  const fuzz = c.fuzz && { ...c.fuzz, hits: c.fuzz.hits.filter((h) => mine(h.service)) };
  const zapRun = c.zap && { ...c.zap, alerts: c.zap.alerts.filter((a) => mine(a.at[0]?.service)) };
  const authN = auth.reduce((n, a) => n + a.n, 0), hits = (c.injection.tested?.tries ?? []).filter((t) => t.hit && mine(t.service)).length;
  // the session tests are of one service: another one chosen has none
  const sessions = c.sessions && (!c.sessions.service || mine(c.sessions.service)) ? c.sessions : undefined;
  const weak = (sessions?.results ?? []).filter((r) => r.result === 'weak').length, zap = c.zap?.error ? undefined : c.zap;
  const checks: Array<{ id: string; icon: typeof KeyRound; name: string; n: number; ran: boolean; at?: string }> = [
    { id: 'sec-secrets', icon: KeyRound, name: tr('Secretos en el código'), n: secrets.length, ran: true },
    { id: 'sec-dast', icon: FileWarning, name: tr('En el navegador (DAST pasivo)'), n: dast.length, ran: (c.traced ?? 0) > 0 },
    { id: 'sec-auth', icon: Workflow, name: tr('Endpoints sin autenticación'), n: authN, ran: true },
    { id: 'sec-inject', icon: Syringe, name: tr('Inyección'), n: hits, ran: Boolean(c.injection.tested), at: c.injection.tested?.at },
    { id: 'sec-session', icon: Timer, name: tr('Sesiones y tokens'), n: weak, ran: Boolean(sessions), at: sessions?.at },
    { id: 'sec-fuzz', icon: Shuffle, name: tr('Entradas inválidas (fuzzing)'), n: fuzz?.hits.length ?? 0, ran: Boolean(c.fuzz), at: c.fuzz?.at },
    { id: 'sec-zap', icon: Radar, name: tr('DAST activo (ZAP)'), n: (zap?.alerts ?? []).filter((a) => (a.risk === 'High' || a.risk === 'Medium') && mine(a.at[0]?.service)).length, ran: Boolean(zap), at: zap?.at },
  ];
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <>
      <div className="head"><div><h1>{tr('Código y ejecución')}</h1><Lead short={tr('Se arregla en tu código')}>{tr('Lo que Laru encuentra en tu código (secretos escritos, endpoints que no piden autenticación) y lo que vio o probó contra la app en marcha: cabeceras que faltan, inyecciones, sesiones débiles, entradas que la rompen y lo que levantó ZAP.')}</Lead></div></div>
      <div className="check-grid">{checks.map((k) => (
        <button key={k.id} type="button" className={`check-card ${!k.ran ? 't-idle' : k.n ? 't-err' : 't-ok'}`} onClick={() => go(k.id)}>
          <k.icon aria-hidden="true" /><span className="check-n">{k.name}</span>
          <span className="check-v">{!k.ran ? tr('sin probar') : k.n ? <><b className="num">{k.n}</b> {tr('por arreglar')}</> : tr('sin problemas')}</span>
          {k.at && <span className="check-at faint">{ago(k.at)}</span>}
        </button>
      ))}</div>
      <section id="sec-secrets" className="panel sec-block">
        <header><h3>{tr('Secretos en el código')}</h3><div className="meta faint">{secrets.length}</div></header>
        {secrets.length ? <Cut><div className="scroll-x"><table className="t sec-t">
          <thead><tr><th style={{ width: '38%' }}>{tr('Fichero')}</th><th style={{ width: '16%' }}>{tr('Proyecto')}</th><th>{tr('Qué tiene')}</th></tr></thead>
          <tbody>{secrets.map((f) => { const [repo, ...file] = f.subject.split(':'); return (
            <tr key={f.key}><td className="two"><code>{file.join(':') || f.subject}</code></td><td className="two">{file.length ? repo : '—'}</td><td className="two">{findingText(f)}</td></tr>
          ); })}</tbody>
        </table></div></Cut> : <div className="body"><p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Ninguna clave ni contraseña escrita en el código.')}</p></div>}
      </section>
      <section id="sec-dast" className="panel sec-block">
        <header><h3>{tr('En el navegador (DAST pasivo)')}</h3><div className="meta faint">{tr('lo que recibió el navegador en los runs')}</div></header>
        {dast.length ? <Cut><div className="scroll-x"><table className="t sec-t">
          <thead><tr><th style={{ width: '24%' }}>{tr('Hallazgo')}</th><th style={{ width: '20%' }}>{tr('Servicio')}</th><th>{tr('Qué vio')}</th></tr></thead>
          <tbody>{dast.map((f) => (
            <tr key={f.key}><td className="two"><Pill tone={f.severity === 'error' ? 'err' : 'warn'}>{FINDING[f.type] ?? f.type}</Pill></td><td className="two"><Piece g={g} id={f.subject} /></td><td className="two">{findingText(f)}</td></tr>
          ))}</tbody>
        </table></div></Cut> : <div className="body"><p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Los runs no vieron cabeceras que falten, cookies inseguras, errores que enseñen el código ni datos sensibles donde no deben estar.')}</p></div>}
      </section>
      <section id="sec-auth" className="panel sec-block">
        <header><h3>{tr('Endpoints sin autenticación')}</h3><div className="meta faint">{authN}</div></header>
        {auth.length ? <Cut><div className="scroll-x"><table className="t sec-t">
          <thead><tr><th style={{ width: '30%' }}>{tr('Servicio')}</th><th>{tr('Sin autenticación')}</th><th className="r" style={{ width: '18%' }} /></tr></thead>
          <tbody>{auth.map((a) => (
            <tr key={a.id}><td className="two"><Piece g={g} id={a.id} /></td><td className="two">{tr('{n} de {all} endpoints sin autenticación en el código ni declarados públicos', { n: a.n, all: a.all })}</td><td className="two r"><a className="rowlink" href={href('security', 'authz')}>{tr('Ver en Autorización')}</a></td></tr>
          ))}</tbody>
        </table></div></Cut> : <div className="body"><p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Cada endpoint pide autenticación o está declarado público.')}</p></div>}
      </section>
      <Injection g={g} i={injection} />
      <Sessions g={g} r={sessions} />
      <Fuzz g={g} r={fuzz} />
      <Zap g={g} r={zapRun} />
    </>
  );
}

/** Sesiones y tokens: what an attacker tries with a session, check by check, as the newest tests saw it. */
function Sessions({ g, r }: { g: Indexed | null; r?: SecurityContext['sessions'] }) {
  return (
    <section id="sec-session" className="panel sec-block">
      <header><h3>{tr('Sesiones y tokens')}</h3><div className="meta faint">{r ? tr('{svc}, probadas en {env}, {ago}', { svc: r.service ? nameOf(g, r.service) : tr('el aplicativo'), env: r.env, ago: ago(r.at) }) : tr('sin probar: laru security session f-…')}</div></header>
      {!r ? <div className="body"><p className="faint">{tr('Prueba tokens falsificados, caducados o tras cerrar sesión, si la clave que los firma está en el código, y si se pueden adivinar contraseñas y códigos.')}</p></div>
        : <Cut><div className="scroll-x"><table className="t sec-t">
          <thead><tr><th style={{ width: '26%' }}>{tr('Comprobación')}</th><th style={{ width: '12%' }}>{tr('Resultado')}</th><th>{tr('Qué intenta')}</th></tr></thead>
          <tbody>{r.results.map((x) => (
            <tr key={x.check}>
              <td className="two">{CHECK[x.check] ?? x.check}</td>
              <td className="two"><Pill tone={x.result === 'weak' ? 'err' : x.result === 'ok' ? 'ok' : 'idle'}>{RESULT[x.result]}</Pill></td>
              <td className="two">{TRIED[x.check]}{x.check === 'key-in-code' && x.result === 'weak' && <span className="sub">{tr('Está en {where}.', { where: /written in (\S+?):?(?: |$)/.exec(x.detail)?.[1] ?? '' })}</span>}{x.result === 'skipped' && <span className="sub">{tr('No se pudo probar: {why}.', { why: SKIP[x.detail] ?? x.detail })}</span>}</td>
            </tr>
          ))}</tbody>
        </table></div></Cut>}
    </section>
  );
}

/** Entradas inválidas: each input the app did not hold when fuzzing, with what came back. */
function Fuzz({ g, r }: { g: Indexed | null; r?: SecurityContext['fuzz'] }) {
  return (
    <section id="sec-fuzz" className="panel sec-block">
      <header><h3>{tr('Entradas inválidas (fuzzing)')}</h3><div className="meta faint">{r ? tr('{ops} operaciones y {n} peticiones en {env}, {ago}', { ops: r.ops, n: r.sent, env: r.env, ago: ago(r.at) }) : tr('sin probar: laru security fuzz f-…')}</div></header>
      {!r ? <div className="body"><p className="faint">{tr('Envía cada operación de los contratos cambiando una entrada cada vez: el tipo equivocado, null, un texto enorme, un número extremo o un campo de más.')}</p></div>
        : !r.hits.length ? <div className="body"><p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('Ninguna entrada inválida dio un error del servidor, enseñó sus tripas o se dio por buena.')}</p></div>
        : <Cut><div className="scroll-x"><table className="t sec-t">
          <thead><tr><th style={{ width: '24%' }}>{tr('Entrada')}</th><th style={{ width: '18%' }}>{tr('Servicio')}</th><th style={{ width: '20%' }}>{tr('Con qué')}</th><th>{tr('Qué respondió')}</th></tr></thead>
          <tbody>{r.hits.map((h) => (
            <tr key={`${h.op}|${h.field}|${h.kind}`}>
              <td className="two"><code>{h.field}</code><span className="sub mono">{h.op}</span></td>
              <td className="two"><Piece g={g} id={h.service} /></td>
              <td className="two">{FUZZ_WHAT[h.what] ?? h.what}</td>
              <td className="two"><Pill tone={h.kind === 'slips' ? 'warn' : 'err'}>{FUZZ_KIND[h.kind]}</Pill> <span className="faint num">{h.status}</span><span className="sub mono">{h.evidence.slice(0, 200)}</span></td>
            </tr>
          ))}</tbody>
        </table></div></Cut>}
    </section>
  );
}

/** DAST activo con ZAP: its alerts, the gravest first, each where it saw it and what it sent. */
function Zap({ g, r }: { g: Indexed | null; r?: SecurityContext['zap'] }) {
  const code = r?.error && /\(exit (\d+)\)/.exec(r.error)?.[1];
  return (
    <section id="sec-zap" className="panel sec-block">
      <header><h3>{tr('DAST activo (ZAP)')}</h3><div className="meta faint">{r ? tr('{ops} operaciones en {env}, {who}, {ago}', { ops: r.ops, env: r.env, who: r.as ? tr('con la sesión de {as}', { as: r.as }) : tr('sin sesión'), ago: ago(r.at) }) : tr('sin probar: laru security zap f-…')}</div></header>
      {!r ? <div className="body"><p className="faint">{tr('OWASP ZAP, en un contenedor fijado en la red del entorno, envía cada operación de los contratos, lee sus respuestas y ataca cada entrada: inyecciones, recorrido de rutas, ejecución de órdenes…')}</p></div>
        : r.error ? <div className="body"><p className="t-err">{code ? tr('ZAP no devolvió su informe (salida {code}).', { code }) : r.error}</p></div>
        : !r.alerts.length ? <div className="body"><p className="sec-ok"><ShieldCheck aria-hidden="true" />{tr('ZAP no levantó ninguna alerta.')}</p></div>
        : <Cut><div className="scroll-x"><table className="t sec-t">
          <thead><tr><th style={{ width: '26%' }}>{tr('Alerta')}</th><th style={{ width: '10%' }}>{tr('Riesgo')}</th><th style={{ width: '18%' }}>{tr('Servicio')}</th><th>{tr('Dónde y con qué')}</th><th className="r" style={{ width: '7%' }}>{tr('Veces')}</th></tr></thead>
          <tbody>{r.alerts.map((a) => (
            <tr key={a.ref}>
              <td className="two">{a.name}{(a.cwe || a.confidence === 'Low') && <span className="sub">{[a.cwe ? `CWE-${a.cwe}` : '', a.confidence === 'Low' ? tr('confianza baja') : ''].filter(Boolean).join(' · ')}</span>}</td>
              <td className="two"><Pill tone={a.risk === 'High' ? 'err' : a.risk === 'Medium' ? 'warn' : 'idle'}>{RISK[a.risk] ?? a.risk}</Pill></td>
              <td className="two">{a.at[0] ? <Piece g={g} id={a.at[0].service} /> : '—'}</td>
              <td className="two">{a.at.slice(0, 3).map((p, n) => <span key={n} className={n ? 'sub mono' : 'mono'}>{p.op ?? `${p.method} ${p.path}`}{p.param ? ` · ${p.param}` : ''}{p.attack ? ` · ${p.attack}` : ''}</span>)}</td>
              <td className="two r num">{a.count}</td>
            </tr>
          ))}</tbody>
        </table></div></Cut>}
    </section>
  );
}

/**
 * Inyección: the parameters the traces show reaching a query, an outgoing URL or the answer, the only ones tried with
 * injection payloads, and what the newest tests got for each.
 */
function Injection({ g, i }: { g: Indexed | null; i: SecurityContext['injection'] }) {
  const t = i.tested, of = (r: { op: string; field: string }) => (t?.tries ?? []).filter((x) => x.op === r.op && x.field === r.field);
  const skipped = (r: { op: string; field: string }) => t?.skipped.find((x) => x.op === r.op && x.field === r.field);
  return (
    <section id="sec-inject" className="panel sec-block">
      <header><h3>{tr('Inyección')}</h3><div className="meta faint">{t ? tr('probada en {env}, {ago}', { env: t.env, ago: ago(t.at) }) : tr('sin probar: laru security inject f-…')}</div></header>
      {!i.reach.length ? <div className="body"><p className="faint">{tr('Los últimos runs no muestran ningún parámetro que llegue a una consulta, a una URL saliente o a la respuesta.')}</p></div> : <>
        <div className="body" style={{ paddingBottom: 0 }}><p className="faint sec-lede">{tr('Solo se prueban los parámetros que, según las trazas, llegan a una consulta, a una URL saliente o vuelven en la respuesta: {n}.', { n: i.reach.length })}</p></div>
        <Cut><div className="scroll-x"><table className="t sec-t">
          <thead><tr><th style={{ width: '26%' }}>{tr('Parámetro')}</th><th style={{ width: '18%' }}>{tr('Servicio')}</th><th style={{ width: '20%' }}>{tr('Llega a')}</th><th>{tr('Resultado')}</th></tr></thead>
          <tbody>{i.reach.map((r) => {
            const tries = of(r), hit = tries.find((x) => x.hit), skip = skipped(r);
            return (
              <tr key={`${r.op}|${r.field}`}>
                <td className="two"><code>{r.field}</code><span className="sub mono">{r.op}</span></td>
                <td className="two"><Piece g={g} id={r.service} /></td>
                <td className="two">{r.sinks.map((x) => SINK[x.kind]).join(', ')}</td>
                <td className="two"><Pill tone={hit ? 'err' : tries.length ? 'ok' : 'idle'}>{hit ? tr('tomó la carga como código') : tries.length ? tr('la trata como dato') : tr('sin probar')}</Pill>{hit && <span className="sub">{tr('Con «{p}»: {e}', { p: hit.payload, e: hit.evidence ?? '' })}</span>}{!tries.length && skip && <span className="sub">{skip.why}</span>}</td>
              </tr>
            );
          })}</tbody>
        </table></div></Cut>
      </>}
    </section>
  );
}

const CHECK: Record<string, string> = {
  'alg-none': tr('Token con alg «none»'), 'bad-signature': tr('Token con otra firma'), 'key-in-code': tr('Clave de firma en el código'), expired: tr('Token caducado'),
  logout: tr('Token tras cerrar sesión'), 'brute-login': tr('Contraseñas a ciegas'), 'brute-code': tr('Códigos a ciegas'),
};
const RESULT: Record<string, string> = { weak: tr('débil'), ok: tr('resiste'), skipped: tr('sin probar') };
/** What each check tries, in a sentence. */
const TRIED: Record<string, string> = {
  'alg-none': tr('Un token con alg «none» y sin firma.'), 'bad-signature': tr('Un token firmado con otra clave.'), 'key-in-code': tr('Si la clave que firma los tokens está entre los secretos escritos en el código.'),
  expired: tr('Un token que caducó hace una hora, firmado con su clave.'), logout: tr('El mismo token después de cerrar sesión en el servidor.'),
  'brute-login': tr('Doce contraseñas erróneas seguidas contra el inicio de sesión.'), 'brute-code': tr('Doce códigos erróneos seguidos contra un código de recuperación o de un solo uso.'),
};
/** Why a check could not be tried, as core says it. */
const SKIP: Record<string, string> = {
  'no identity could sign in': tr('ninguna identidad pudo iniciar sesión'), 'no request of the flows answers otherwise without its session': tr('ninguna petición de los flujos responde distinto sin su sesión'),
  'the session is not a JWT': tr('la sesión no es un JWT'), 'needs the signing key to make an expired token': tr('hace falta la clave de firma para hacer un token caducado'),
  'no flow signs out against the server: a token lives until it expires': tr('ningún flujo cierra sesión en el servidor: un token vale hasta que caduca'),
  'no flow signs in with an email and a password': tr('ningún flujo inicia sesión con correo y contraseña'), 'no identity to try': tr('no hay identidad con la que probar'),
  'no flow sends a recovery or one-time code': tr('ningún flujo envía un código de recuperación o de un solo uso'),
};
/** Sesiones y tokens: what an attacker tries with a session, check by check, as the newest tests saw it. */
/** What fuzzing sent, as core words it. */
const FUZZ_WHAT: Record<string, string> = {
  'a number where it takes text': tr('un número donde va texto'), null: tr('null'), 'a text of 10 000 characters': tr('un texto de 10 000 caracteres'), 'quotes, brackets and a NUL byte': tr('comillas, corchetes y un byte NUL'),
  'a text where it takes a number': tr('texto donde va un número'), 'a number past 64 bits': tr('un número de más de 64 bits'), 'a negative number': tr('un número negativo'),
  'a text where it takes true or false': tr('texto donde va verdadero o falso'), 'a field it does not declare': tr('un campo que no declara'),
};
const FUZZ_KIND: Record<string, string> = { 'server-error': tr('error del servidor'), internals: tr('enseña sus tripas'), slips: tr('lo da por bueno') };
/** Entradas inválidas: each input the app did not hold when fuzzing, with what came back. */
const RISK: Record<string, string> = { High: tr('alto'), Medium: tr('medio'), Low: tr('bajo'), Informational: tr('informativo') };
/** DAST activo con ZAP: its alerts, the gravest first, each where it saw it and what it sent. */
const SINK: Record<string, string> = { sql: tr('una consulta SQL'), url: tr('una URL saliente'), reflected: tr('la respuesta') };
/**
 * Inyección: the parameters the traces show reaching a query, an outgoing URL or the answer, the only ones tried with
 * injection payloads, and what the newest tests got for each.
 */
const SOURCE: Record<string, string> = { authz: tr('Autorización'), injection: tr('Inyección'), fuzz: tr('Fuzzing'), zap: tr('ZAP'), session: tr('Sesiones y tokens'), redteam: tr('Equipo rojo'), threat: tr('Amenazas sin caso de abuso') };
const SINK_HIT: Record<string, string> = { sql: tr('inyección SQL'), url: tr('llama a la dirección que se le manda (SSRF)'), reflected: tr('una plantilla evalúa lo que se le manda') };
const BROKE: Record<string, string> = { 'server-error': tr('falla en el servidor'), internals: tr('muestra su interior'), slips: tr('acepta un dato que no debe') };
const SESSION: Record<string, string> = { 'alg-none': tr('acepta un token con alg «none» y sin firma'), 'bad-signature': tr('acepta un token firmado con otra clave'), 'key-in-code': tr('la clave que firma los tokens está escrita en el código'), expired: tr('acepta un token caducado'), logout: tr('el token sigue valiendo después de cerrar sesión'), 'brute-login': tr('deja probar contraseñas sin límite'), 'brute-code': tr('deja probar códigos sin límite') };
type ReplayRow = SecurityContext['replays'][number];
/** What a vulnerability is, in the words of the screen. */
function replayText(r: ReplayRow): ReactNode {
  if (r.source === 'authz') return tr('{op} deja entrar a {who} y su «Auth» no lo permite', { op: r.op ?? '', who: r.who === 'anon' ? tr('quien no tiene sesión') : r.who ?? '' });
  if (r.source === 'injection') return `${r.op} · ${r.field}: ${SINK_HIT[r.kind ?? ''] ?? r.kind}`;
  if (r.source === 'fuzz') return tr('{op} · {field} con {what}: {broke}', { op: r.op ?? '', field: r.field ?? '', what: FUZZ_WHAT[r.detail ?? ''] ?? r.detail ?? '', broke: BROKE[r.kind ?? ''] ?? r.kind ?? '' });
  if (r.source === 'zap') return tr('{name} en {op}', { name: r.name ?? '', op: `${r.op}${r.field ? ` · ${r.field}` : ''}` });
  if (r.source === 'session') return SESSION[r.kind ?? ''] ?? r.kind;
  if (r.source === 'threat' && r.threat) return <><b>{STRIDE_NAME[r.threat.stride] ?? r.threat.stride}</b> · <code>{r.threat.element}</code> · <Inline text={r.threat.text} /></>;
  return r.detail;
}
/** How a vulnerability's abuse case stands: none yet, not run, the app still falls for it, or the app refuses it. */
function replayState(r: ReplayRow): { tone: string; word: string } {
  if (!r.flow) return { tone: 't-warn', word: tr('sin flujo') };
  if (r.last === 'passed') return { tone: 't-ok', word: tr('la app lo rechaza') };
  if (r.last === 'failed') return { tone: 't-err', word: r.attack.requests.length ? tr('se reproduce') : tr('falla: por escribir o se reproduce') };
  return { tone: 't-warn', word: tr('sin ejecutar') };
}
const runFlows = (flows: string[]) => askFirst((confirm) => api<{ id: string }>('/api/runs/start', { method: 'POST', body: { flows: flows.map((f) => f.replace(/^flow:/, '')), confirm, pwTrace: true } }).then((r) => { location.hash = href('runs', r.id); }), tr('Ejecutar'));

/**
 * Reproducir: every vulnerability Laru found turned into an abuse case, a flow that replays the attack by the API and
 * fails while the app falls for it: what the security tests, the red team and the threat model found, each with its
 * case or a button that writes it in «Seguridad» (docs/security/, apart from the modules' journeys), plays it and says
 * whether the app still falls for it. The abuse cases written by hand follow.
 */
export function Replays({ g, x }: { g: Indexed | null; x: Sec }) {
  const c = x.ctx, [made, setMade] = useState<Record<string, string>>({});
  if (!c) return <Skeleton lines={8} />;
  const pieceOf = (r: ReplayRow) => r.threat?.element ?? (r.attack.requests[0] ? `svc:${r.attack.requests[0].service}` : undefined);
  const rs = c.replays.filter((r) => inScope(g, x.scope, pieceOf(r))).map((r) => (made[r.key] && !r.flow ? { ...r, flow: made[r.key] } : r));
  const none = rs.filter((r) => !r.flow), still = rs.filter((r) => r.flow && r.last === 'failed'), held = rs.filter((r) => r.last === 'passed');
  const replayed = new Set(rs.flatMap((r) => (r.flow ? [r.flow] : []))), hand = c.abuse.cases.filter((a) => !replayed.has(a.id));
  const cases = [...replayed, ...hand.map((a) => a.id)];
  const write = (r: ReplayRow) => api<{ id: string }>('/api/security/replay', { method: 'POST', body: { key: r.key } }).then((w) => { setMade((m) => ({ ...m, [r.key]: w.id })); dispatchEvent(new Event('laru:changed')); return w; });
  return (
    <>
      <div className="head"><div><h1>{tr('Reproducir vulnerabilidades')}</h1><Lead short={tr('Cada vulnerabilidad, un flujo que la repite')}>{tr('Lo que encontraron las pruebas de seguridad, el equipo rojo y el modelo de amenazas, convertido en un caso de abuso: un flujo que repite el ataque por el API, como quien lo hizo. Falla mientras la app lo deja pasar y pasa cuando lo rechaza: así la corrección queda probada y no vuelve. Viven aquí, en Seguridad (docs/security/), aparte de los flujos de los módulos.')}</Lead></div>
        {cases.length > 0 && <div className="actions"><ActionButton icon={Play} run={() => runFlows(cases)}>{tr('Ejecutar los {n} casos', { n: cases.length })}</ActionButton></div>}</div>
      <div className="fh-band sec-band">
        <div className={`fh-card sec-card${none.length ? ' warn' : ''}`}><span className="k">{tr('Sin flujo')}</span><span className="v"><b className="num">{none.length}</b><span className="faint">{tr('de {n}', { n: rs.length })}</span></span><span className="s">{none.length ? tr('crea su flujo con un clic') : tr('cada una tiene el suyo')}</span></div>
        <div className={`fh-card sec-card${still.length ? ' bad' : ''}`}><span className="k">{tr('Se reproducen')}</span><span className="v"><b className="num">{still.length}</b></span><span className="s">{still.length ? tr('la app aún cae: corrige el código') : tr('ninguna en su última ejecución')}</span></div>
        <div className="fh-card sec-card"><span className="k">{tr('La app las rechaza')}</span><span className="v"><b className="num">{held.length}</b></span><span className="s">{held.length ? tr('su flujo lo prueba en cada ejecución') : tr('ninguna probada todavía')}</span></div>
      </div>
      {!rs.length && !hand.length && <section className="panel"><div className="empty">{tr('Nada que reproducir todavía: ejecuta las pruebas de seguridad (autorización, inyección, fuzzing, ZAP, sesiones) o una ronda de equipo rojo, o escribe el modelo de amenazas.')}</div></section>}
      {Object.keys(SOURCE).map((src) => ({ src, list: rs.filter((r) => r.source === src) })).filter((grp) => grp.list.length).map(({ src, list }) => (
        <section key={src} className="panel sec-block">
          <header><h3>{SOURCE[src]}</h3><div className="meta faint">{list.length}</div></header>
          <Cut><div className="scroll-x"><table className="t sec-t">
            <thead><tr><th>{tr('Vulnerabilidad')}</th><th style={{ width: '17%' }}>{tr('Servicio')}</th><th style={{ width: '22%' }}>{tr('El ataque')}</th><th style={{ width: '13%' }}>{tr('Su flujo')}</th><th className="r" style={{ width: '19%' }}>{tr('Acciones')}</th></tr></thead>
            <tbody>{list.map((r) => {
              const st = replayState(r), q = r.attack.requests[0], piece = pieceOf(r);
              return (
                <tr key={r.key}>
                  <td className="two">{replayText(r)}{r.env && <span className="sub">{tr('encontrada en {env}', { env: r.env })}</span>}</td>
                  <td className="two">{piece ? <Piece g={g} id={piece} /> : '—'}</td>
                  <td className="two">{q ? <><span className="mono">{q.method} {q.path.length > 48 ? `${q.path.slice(0, 48)}…` : q.path}</span><span className="sub">{q.as ? tr('como {who}', { who: q.as }) : tr('sin sesión')}{r.attack.requests.length > 1 ? ` · ${plural(r.attack.requests.length, tr('petición'), tr('peticiones'))}` : ''}</span></> : <span className="faint">{tr('se escribe a mano: el flujo lo deja marcado')}</span>}</td>
                  <td className="two"><Pill tone={st.tone === 't-ok' ? 'ok' : st.tone === 't-err' ? 'err' : 'warn'}>{st.word}</Pill></td>
                  <td className="two r"><span className="row-actions" style={{ justifyContent: 'flex-end' }}>{r.flow ? <><a className="btn sm" href={pageOf(r.flow)}>{tr('Abrir')}</a><ActionButton sm icon={Play} run={() => runFlows([r.flow!])}>{tr('Ejecutar')}</ActionButton></>
                    : <ActionButton sm primary icon={Plus} run={() => write(r)} done={() => tr('Flujo creado')}>{tr('Crear el flujo')}</ActionButton>}</span></td>
                </tr>
              );
            })}</tbody>
          </table></div></Cut>
        </section>
      ))}
      {hand.length > 0 && (
        <section className="panel sec-block">
          <header><h3>{tr('Casos de abuso escritos a mano')}</h3><Explain as="div" className="meta faint">{tr('el ataque jugado como un flujo: pasa si la app lo rechaza')}</Explain></header>
          <div className="body"><ul className="sec-items">{hand.map((a) => (
            <li key={a.id} className={a.last === 'passed' ? 't-ok' : a.last === 'failed' ? 't-err' : 't-warn'}>
              <a className="rowlink grow" href={pageOf(a.id)}>{a.title}</a>
              <span className="faint">{a.last === 'passed' ? tr('la app lo rechaza') : a.last === 'failed' ? tr('la app no lo rechazó') : tr('sin ejecutar')}</span>
              <ActionButton sm icon={Play} run={() => runFlows([a.id])}>{tr('Ejecutar')}</ActionButton>
              <span className="sec-text faint">{a.threats.length ? tr('Evidencia de: {t}', { t: a.threats.map((t) => `${STRIDE_NAME[t.stride] ?? t.stride} · ${t.element}`).join('; ') }) : tr('Ninguna amenaza lo nombra en su «Evidencia».')}</span>
            </li>
          ))}</ul></div>
        </section>
      )}
    </>
  );
}
