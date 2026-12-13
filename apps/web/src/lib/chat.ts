/**
 * The chat beside every page, as the page keeps it: the conversation of this workspace in this browser, what the agent's
 * answer adds to it as it streams (`POST /api/chat`, one JSON event per line), and what the page shows when the person
 * writes, so the agent knows what «this env» or «this flow» is.
 */

/** An agent CLI the service found (or not) on this machine. */
export interface AgentRow { id: string; name: string; path: string | null; signedIn: boolean | null; install: string; login: string }
/** What the service streams for a turn (apps/cli/src/chat.ts). */
export type ChatEvent = { t: 'session'; id: string } | { t: 'text'; text: string } | { t: 'tool'; name: string } | { t: 'error'; text: string } | { t: 'done'; code: number | null };
/** A part of an answer: what it said, or a Laru tool it called. */
export type Part = { text: string } | { tool: string };
export type Msg = { who: 'me'; text: string } | { who: 'agent'; agent: string; parts: Part[]; error?: string; done?: boolean };
/** `sessions`: each agent's conversation to resume, by agent. */
export interface ChatState { agent?: string; sessions: Record<string, string>; messages: Msg[] }
export interface View { page?: string; env?: string; flow?: string; piece?: string; run?: string; node?: string; project?: string }

/** Screens whose first part is an env. */
const ENV_SCREENS = new Set(['envs', 'data', 'queues', 'storage', 'mail', 'vars', 'mocks']);
/** What the address and the page's title say the person is looking at. */
export function viewOf([screen = 'overview', a]: string[], page: string): View {
  const v: View = { page: page.replace(/ — Laru$/, '') };
  if (!a) return v;
  if (ENV_SCREENS.has(screen)) v.env = a;
  else if (screen === 'docs' && a.includes(':')) { v.piece = a; if (a.startsWith('flow:')) v.flow = a; }
  else if (screen === 'flowdata') v.flow = `flow:${a}`;
  else if (screen === 'runs' || screen === 'live') v.run = a;
  else if (screen === 'map') v.node = a;
  else if (screen === 'repos') v.project = a;
  return v;
}

/** The conversation with what one event of the agent's answer adds to its last message. */
export function withEvent(s: ChatState, agent: string, e: ChatEvent): ChatState {
  if (e.t === 'session') return { ...s, sessions: { ...s.sessions, [agent]: e.id } };
  const last = s.messages.at(-1);
  if (last?.who !== 'agent') return s;
  const parts = last.parts, tail = parts.at(-1);
  const next: Msg = e.t === 'text' ? { ...last, parts: tail && 'text' in tail ? [...parts.slice(0, -1), { text: tail.text + e.text }] : [...parts, { text: e.text }] }
    : e.t === 'tool' ? { ...last, parts: [...parts, { tool: e.name }] }
    : e.t === 'error' ? { ...last, error: last.error ? `${last.error}\n${e.text}` : e.text }
    : { ...last, done: true };
  return { ...s, messages: [...s.messages.slice(0, -1), next] };
}

/** The events of a streamed answer, as its lines arrive; a line that is not one is skipped. */
export async function* eventsOf(body: ReadableStream<Uint8Array>): AsyncGenerator<ChatEvent> {
  const reader = body.getReader(), utf8 = new TextDecoder();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    const lines = (rest + utf8.decode(value, { stream: !done })).split('\n');
    rest = done ? '' : lines.pop() ?? '';
    for (const l of lines.filter((x) => x.trim())) {
      let e: ChatEvent | undefined;
      try { e = JSON.parse(l) as ChatEvent; } catch { /* a cut line: not an event */ }
      if (e) yield e;
    }
    if (done) return;
  }
}

/** The newest messages a browser keeps of a conversation. */
const KEEP = 100;
const keyOf = (ws: string | undefined) => `laru.chat.${ws ?? ''}`;
/**
 * The conversation of this workspace as this browser kept it. An answer that was still coming when the page went away
 * was cut with it (its agent ended too): it says so.
 */
export function keptChat(ws: string | undefined, store: Pick<Storage, 'getItem'> = localStorage, cut = 'cut'): ChatState {
  let s: Partial<ChatState> = {};
  try { s = JSON.parse(store.getItem(keyOf(ws)) ?? '{}') as Partial<ChatState>; } catch { /* nothing kept */ }
  const messages = (Array.isArray(s.messages) ? s.messages : []).map((m): Msg => (m.who === 'agent' && !m.done && !m.error ? { ...m, error: cut, done: true } : m));
  return { agent: s.agent, sessions: s.sessions ?? {}, messages };
}
export function keepChat(ws: string | undefined, s: ChatState, store: Pick<Storage, 'setItem'> = localStorage): void {
  try { store.setItem(keyOf(ws), JSON.stringify({ ...s, messages: s.messages.slice(-KEEP) })); } catch { /* a full or private storage keeps none */ }
}
