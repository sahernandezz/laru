/** The chat beside every page, as the page keeps it: what the person is looking at, the answer as it streams, what stays. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventsOf, keepChat, keptChat, viewOf, withEvent, type ChatEvent, type ChatState } from '../src/lib/chat.ts';

test('what the person is looking at, from the address and the tab\'s title', () => {
  const page = 'local · Entornos · Comercio — Laru';
  assert.deepEqual(viewOf(['envs', 'local'], page), { page: 'local · Entornos · Comercio', env: 'local' });
  assert.deepEqual(viewOf(['data', 'local', 'postgres', 'public', 'orders'], 'x'), { page: 'x', env: 'local' });
  assert.deepEqual(viewOf(['docs', 'flow:checkout', 't', 'live'], 'x'), { page: 'x', piece: 'flow:checkout', flow: 'flow:checkout' });
  assert.deepEqual(viewOf(['docs', 'mod:orders'], 'x'), { page: 'x', piece: 'mod:orders' });
  assert.deepEqual(viewOf(['docs', 'new', 'flow'], 'x'), { page: 'x' }, 'a new piece is no piece yet');
  assert.deepEqual(viewOf(['flowdata', 'checkout', 'mail'], 'x'), { page: 'x', flow: 'flow:checkout' });
  assert.deepEqual(viewOf(['runs', '21'], 'x'), { page: 'x', run: '21' });
  assert.deepEqual(viewOf(['live', '22'], 'x'), { page: 'x', run: '22' });
  assert.deepEqual(viewOf(['map', 'svc:orders'], 'x'), { page: 'x', node: 'svc:orders' });
  assert.deepEqual(viewOf(['repos', 'shop-api'], 'x'), { page: 'x', project: 'shop-api' });
  assert.deepEqual(viewOf(['security', 'threats'], 'x'), { page: 'x' });
  assert.deepEqual(viewOf([], 'Comercio — Laru'), { page: 'Comercio' });
});

test('an answer as it streams: its text joined, each tool where it was called, its error, its end; its session kept by agent', () => {
  let s: ChatState = { sessions: { codex: 't-1' }, messages: [{ who: 'me', text: 'hola' }, { who: 'agent', agent: 'claude', parts: [] }] };
  const events: ChatEvent[] = [{ t: 'session', id: 's-1' }, { t: 'text', text: 'Miro ' }, { t: 'text', text: 'el entorno.' }, { t: 'tool', name: 'env_status' }, { t: 'text', text: 'Listo.' }, { t: 'error', text: 'uno' }, { t: 'error', text: 'dos' }, { t: 'done', code: 0 }];
  for (const e of events) s = withEvent(s, 'claude', e);
  assert.deepEqual(s.sessions, { codex: 't-1', claude: 's-1' });
  assert.deepEqual(s.messages[1], { who: 'agent', agent: 'claude', parts: [{ text: 'Miro el entorno.' }, { tool: 'env_status' }, { text: 'Listo.' }], error: 'uno\ndos', done: true });
  const mine: ChatState = { sessions: {}, messages: [{ who: 'me', text: 'hola' }] };
  assert.equal(withEvent(mine, 'claude', { t: 'text', text: 'x' }), mine, 'no answer to add to');
});

test('the events of a streamed answer, whatever the chunks cut', async () => {
  const bytes = new TextEncoder().encode('{"t":"text","text":"añ"}\n\nnot json\n{"t":"done","code":0}');
  // cut inside the ñ (two bytes) and inside a line
  const cuts = [0, 20, 21, 30, bytes.length];
  const body = new ReadableStream<Uint8Array>({ start(c) { for (let i = 1; i < cuts.length; i++) c.enqueue(bytes.slice(cuts[i - 1], cuts[i])); c.close(); } });
  const got: ChatEvent[] = [];
  for await (const e of eventsOf(body)) got.push(e);
  assert.deepEqual(got, [{ t: 'text', text: 'añ' }, { t: 'done', code: 0 }]);
});

test('the conversation stays in this browser by workspace, its newest messages, and an answer cut by a reload says so', () => {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
  assert.deepEqual(keptChat('shop', store), { agent: undefined, sessions: {}, messages: [] });
  const messages = Array.from({ length: 120 }, (_, i) => ({ who: 'me' as const, text: String(i) }));
  keepChat('shop', { agent: 'codex', sessions: { codex: 't-1' }, messages: [...messages, { who: 'agent', agent: 'codex', parts: [{ text: 'a medias' }] }] }, store);
  const back = keptChat('shop', store, 'cortada');
  assert.equal(back.messages.length, 100);
  assert.equal(back.agent, 'codex');
  assert.deepEqual(back.sessions, { codex: 't-1' });
  assert.deepEqual(back.messages.at(-1), { who: 'agent', agent: 'codex', parts: [{ text: 'a medias' }], error: 'cortada', done: true });
  assert.deepEqual(keptChat('other', store).messages, [], 'another workspace keeps its own');
  kept.set('laru.chat.bad', '{');
  assert.deepEqual(keptChat('bad', store), { agent: undefined, sessions: {}, messages: [] });
  keepChat('shop', { sessions: {}, messages: [] }, { setItem: () => { throw new Error('full'); } });
});
