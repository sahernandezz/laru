/**
 * The chat on the right of every page (lib/chat.ts): one of the agent CLIs this machine has, run by the service with its
 * own sign-in, with Laru's tools and the page the person is on. It stays open across screens, and the conversation stays
 * in this browser.
 */
import { Bot, RefreshCw, Send, Square, SquarePen, Wrench, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { apiUrl, useApi, WS } from '../api.ts';
import { eventsOf, keepChat, keptChat, viewOf, withEvent, type AgentRow, type ChatState, type Msg } from '../lib/chat.ts';
import { tr, trx } from '../lib/i18n.ts';
import { Markdown } from '../lib/md.tsx';
import { useRoute } from '../lib/route.ts';
import { fromService } from '../lib/service-es.ts';
import { CopyButton, Skeleton } from './ui.tsx';

/** What the person may ask first, written into the box with a click. */
const ASKS = [tr('¿Cómo está este entorno?'), tr('¿Qué flujos fallaron en el último run?'), tr('¿Qué documentación está desactualizada?')];

/** `open`: shown; hidden, it stays mounted, so an answer still coming keeps coming. */
export function Chat({ page, open, onClose }: { page: string; open: boolean; onClose: () => void }) {
  const agents = useApi<AgentRow[]>('/api/chat/agents');
  const [s, setS] = useState<ChatState>(() => keptChat(WS, localStorage, tr('La respuesta se cortó: la página se recargó o se cerró mientras llegaba.')));
  useEffect(() => keepChat(WS, s), [s]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<AbortController>();
  const route = useRoute(), view = viewOf(route, page);
  const found = (agents.data ?? []).filter((a) => a.path);
  // the one chosen last, else one that is signed in
  const agent = found.find((a) => a.id === s.agent) ?? found.find((a) => a.signedIn !== false) ?? found[0];
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [s.messages]);

  const send = async () => {
    const words = text.trim();
    if (!words || !agent || busy) return;
    const ctl = new AbortController(), id = agent.id;
    setText('');
    setBusy(ctl);
    setS((x) => ({ ...x, agent: id, messages: [...x.messages, { who: 'me', text: words }, { who: 'agent', agent: id, parts: [] }] }));
    try {
      const r = await fetch(apiUrl('/api/chat'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: id, text: words, session: s.sessions[id], view }), signal: ctl.signal });
      if (!r.ok || !r.body) throw new Error(fromService(((await r.json().catch(() => ({}))) as { error?: string }).error ?? String(r.status)));
      for await (const e of eventsOf(r.body)) setS((x) => withEvent(x, id, e));
    } catch (e) {
      setS((x) => withEvent(x, id, { t: 'error', text: ctl.signal.aborted ? tr('Lo detuviste.') : (e as Error).message }));
    } finally {
      setS((x) => withEvent(x, id, { t: 'done', code: null }));
      setBusy(undefined);
    }
  };

  return (
    <aside className="chat" aria-label={tr('Chat')} hidden={!open}>
      <header className="chat-head">
        <Bot aria-hidden="true" />
        <h2>{tr('Chat')}</h2>
        {found.length > 1
          ? <select className="chat-pick" aria-label={tr('Agente')} value={agent?.id} disabled={Boolean(busy)} onChange={(e) => setS((x) => ({ ...x, agent: e.target.value }))}>{found.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          : agent && <span className="chat-pick">{agent.name}</span>}
        <span className="grow" />
        <button type="button" className="icon-btn labeled" onClick={() => setS((x) => ({ ...x, sessions: {}, messages: [] }))} disabled={Boolean(busy) || !s.messages.length} title={tr('Empieza una conversación nueva: el agente no recuerda la anterior')}><SquarePen /><span>{tr('Nueva')}</span></button>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Cerrar el chat (⌘J)')} title={tr('Cerrar el chat ⌘J')}><X /></button>
      </header>
      <div className="chat-log" ref={log}>
        {!agents.data ? (agents.error ? <p className="chat-error" role="alert">{agents.error}</p> : <Skeleton lines={3} />)
          : !found.length ? <NoAgents rows={agents.data} reload={agents.reload} />
          : !s.messages.length ? <Hello name={agent.name} ask={setText} />
          : s.messages.map((m, i) => <Message key={i} m={m} rows={agents.data ?? []} live={Boolean(busy) && i === s.messages.length - 1} />)}
      </div>
      {agent?.signedIn === false && (
        <p className="chat-note" role="status">{trx('{name} no tiene la sesión iniciada en esta máquina: inicia sesión en una terminal con {login}', { name: agent.name, login: <code>{agent.login}</code> })} <CopyButton value={agent.login} /></p>
      )}
      {agent && (
        <form className="chat-input" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <textarea value={text} rows={3} placeholder={tr('Pregunta o pide algo sobre lo que ves…')} aria-label={tr('Mensaje para {name}', { name: agent.name })}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
          <div className="chat-foot">
            <span className="chat-sees" title={view.page}>{tr('Ve: {page}', { page: view.page })}</span>
            {busy
              ? <button type="button" className="btn sm" onClick={() => busy.abort()}><Square />{tr('Detener')}</button>
              : <button type="submit" className="btn sm primary" disabled={!text.trim()}><Send />{tr('Enviar')}</button>}
          </div>
        </form>
      )}
    </aside>
  );
}

/** A message: the person's words, or the agent's answer with the Laru tools it called where it called them. */
function Message({ m, rows, live }: { m: Msg; rows: AgentRow[]; live: boolean }) {
  if (m.who === 'me') return <p className="chat-me">{m.text}</p>;
  return (
    <div className="chat-ans">
      <span className="chat-who">{rows.find((a) => a.id === m.agent)?.name ?? m.agent}</span>
      {m.parts.map((p, i) => ('tool' in p
        ? <span key={i} className="chat-tool"><Wrench aria-hidden="true" />{p.tool}</span>
        : <Markdown key={i} text={p.text} />))}
      {live && !m.done && <span className="chat-wait" role="status"><span className="spin" aria-hidden="true" />{m.parts.length ? tr('Trabajando…') : tr('Pensando…')}</span>}
      {m.error && <p className="chat-error" role="alert">{m.error}</p>}
    </div>
  );
}

/** An empty conversation: what the agent can do here, and a first question to start from. */
function Hello({ name, ask }: { name: string; ask: (t: string) => void }) {
  return (
    <div className="chat-hello">
      <p>{tr('Pregúntale a {name} por lo que estás viendo: sabe en qué workspace, entorno, flujo o pieza estás.', { name })}</p>
      <p className="faint">{tr('Actúa con las herramientas de Laru y sus mismas guardas: no puede borrar los datos de tu entorno.')}</p>
      <div className="chat-asks">{ASKS.map((q) => <button key={q} type="button" className="btn sm" onClick={() => ask(q)}>{q}</button>)}</div>
    </div>
  );
}

/** No agent CLI on this machine: which to install, and how to sign in to it. */
function NoAgents({ rows, reload }: { rows: AgentRow[]; reload: () => void }) {
  return (
    <div className="chat-none">
      <p><b>{tr('No hay ningún agente instalado en esta máquina.')}</b></p>
      <p className="faint">{tr('El chat usa el CLI de un agente con tu propia sesión: Laru no pide ni guarda claves. Instala uno en una terminal, inicia sesión y busca otra vez.')}</p>
      <ul>
        {rows.map((a) => (
          <li key={a.id}>
            <b>{a.name}</b>
            <span className="faint">{tr('Instalar')}</span><span><code>{a.install}</code><CopyButton value={a.install} /></span>
            <span className="faint">{tr('Iniciar sesión')}</span><span><code>{a.login}</code><CopyButton value={a.login} /></span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn sm" onClick={reload}><RefreshCw />{tr('Buscar otra vez')}</button>
    </div>
  );
}
