/**
 * The chat beside every page: the service finds the agent CLIs on the PATH, runs one turn of the one chosen in the
 * workspace with Laru's MCP server and what the page shows, and streams its answer as JSON lines. The agents here are
 * stand-ins that print what each real CLI prints, and write down how they were started.
 */
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { makeFixture } from '@laru/core/test/fixture';
import { run } from '../src/cli.ts';
import { startDaemon } from '../src/daemon.ts';
import { promptOf, which, type ChatEvent } from '../src/chat.ts';

const CLAUDE = `
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: false })); process.exit(0); }
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
if (input.includes('FAIL')) { out({ type: 'result', is_error: true, result: 'Failed to authenticate' }); console.error('also on stderr'); process.exit(1); }
if (input.includes('HANG')) { writeFileSync(process.env.FAKE_OUT + '.pid', String(process.pid)); out({ type: 'system', subtype: 'init', session_id: 'sess-2' }); setInterval(() => {}, 1000); return; }
// an event cut in two writes is read whole
process.stdout.write('{"type":"system","subtype":');
setTimeout(() => {
  process.stdout.write('"init","session_id":"sess-1"}\\n');
  out({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'Miro ' } } });
  out({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'el entorno.' } } });
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Miro el entorno.' }] } });
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__laru__env_status', input: { env: 'local' } }] } });
  process.stdout.write('not an event\\n');
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Está listo.' }] } });
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Miro el entorno.Está listo.' });
}, 30);
`;
const CODEX = `
if (args[0] === 'login') process.exit(Number(process.env.FAKE_LOGIN ?? 0));
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
if (input.includes('CRASH')) { console.error('line 1\\nthe model is not available'); process.exit(3); }
out({ type: 'thread.started', thread_id: 't-1' });
out({ type: 'item.completed', item: { type: 'error', message: 'a warning of its own' } });
out({ type: 'item.completed', item: { type: 'agent_message', text: 'Uno' } });
out({ type: 'item.started', item: { type: 'mcp_tool_call', server: 'laru', tool: 'flow_run' } });
out({ type: 'item.started', item: { type: 'command_execution', command: 'cat laru.yaml' } });
out({ type: 'item.completed', item: { type: 'agent_message', text: 'Dos' } });
if (input.includes('TURNFAIL')) out({ type: 'turn.failed', error: { message: 'usage limit' } });
out({ type: 'turn.completed' });
`;
const COPILOT = `
process.stdout.write('Hola ');
setTimeout(() => process.stdout.write('mundo'), 20);
`;

/** A stand-in CLI: reads its stdin, writes down its argv, stdin, folder and environment, then does `body`. */
function agent(dir: string, name: string, body: string) {
  const f = join(dir, name);
  writeFileSync(f, `#!/usr/bin/env node
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
let input = '';
const go = () => {
  if (args[0] !== 'auth' && args[0] !== 'login') writeFileSync(process.env.FAKE_OUT + '.${name}', JSON.stringify({ args, input, cwd: process.cwd(), env: Object.keys(process.env) }));
  ${body}
};
if (args[0] === 'auth' || args[0] === 'login') go(); else process.stdin.on('data', (c) => { input += c; }).on('end', go);
`);
  chmodSync(f, 0o755);
}

async function setup() {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws'), bin = join(fx.tmp, 'bin');
  await run(['init', root, '--app', 'comercio'], { log: () => {}, err: () => {} });
  mkdirSync(bin);
  agent(bin, 'claude', CLAUDE);
  agent(bin, 'codex', CODEX);
  const d = await startDaemon(0, join(fx.tmp, 'no-dist'));
  const base = new URL(d.url).origin;
  const cookie = String((await fetch(d.url, { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
  const was = { PATH: process.env.PATH, FAKE_OUT: process.env.FAKE_OUT, CLAUDECODE: process.env.CLAUDECODE };
  // only the stand-ins and Node: the machine's own agents are never found here
  process.env.PATH = [bin, dirname(process.execPath)].join(delimiter);
  process.env.FAKE_OUT = join(fx.tmp, 'out');
  const chat = (body: unknown, signal?: AbortSignal) => fetch(`${base}/api/w/comercio/chat`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  const events = async (body: unknown) => {
    const r = await chat(body);
    assert.equal(r.status, 200, await r.clone().text());
    assert.equal(r.headers.get('content-type'), 'application/x-ndjson');
    return (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l) as ChatEvent);
  };
  const started = (name: string) => JSON.parse(readFileSync(`${process.env.FAKE_OUT}.${name}`, 'utf8')) as { args: string[]; input: string; cwd: string; env: string[] };
  const close = async () => { await d.close(); for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  return { root, bin, base, cookie, chat, events, started, close };
}

test('GET /api/chat/agents lists the agent CLIs of the PATH, whether each is signed in, and how to install and sign in to each', async () => {
  const s = await setup();
  try {
    const r = await fetch(`${s.base}/api/w/comercio/chat/agents`, { headers: { cookie: s.cookie } });
    assert.equal(r.status, 200);
    const rows = (await r.json()) as Array<{ id: string; path: string | null; signedIn: boolean | null; install: string; login: string }>;
    assert.deepEqual(rows.map((a) => [a.id, a.path, a.signedIn]), [['claude', join(s.bin, 'claude'), false], ['codex', join(s.bin, 'codex'), true], ['copilot', null, null]]);
    assert.deepEqual(rows.find((a) => a.id === 'copilot'), { id: 'copilot', name: 'GitHub Copilot', path: null, signedIn: null, install: 'npm install -g @github/copilot', login: 'copilot login' });
    assert.equal(rows[0].login, 'claude auth login');
  } finally { await s.close(); }
});

test('a turn of Claude Code streams its text as written and the Laru tools it calls, in the workspace, with Laru\'s MCP server and the page', async () => {
  const s = await setup();
  process.env.CLAUDECODE = '1';
  try {
    const view = { page: 'local · Entornos · Comercio', env: 'local', flow: 'flow:checkout', other: 'not asked' };
    assert.deepEqual(await s.events({ agent: 'claude', text: '¿Cómo está este entorno?', view }), [
      { t: 'session', id: 'sess-1' }, { t: 'text', text: 'Miro ' }, { t: 'text', text: 'el entorno.' },
      { t: 'tool', name: 'env_status' }, { t: 'text', text: 'Está listo.' }, { t: 'done', code: 0 },
    ]);
    const c = s.started('claude');
    assert.equal(c.cwd, s.root);
    assert.match(c.input, /^\[Laru\] .*workspace "comercio" \(comercio, at /);
    assert.match(c.input, /looking at "local · Entornos · Comercio": env `local`, flow `flow:checkout`\./);
    assert.ok(c.input.endsWith('\n\n¿Cómo está este entorno?'), c.input);
    assert.ok(!c.input.includes('not asked'));
    assert.ok(!c.env.includes('CLAUDECODE'), 'the session that started the service is not the chat\'s');
    const mcp = JSON.parse(c.args[c.args.indexOf('--mcp-config') + 1]) as { mcpServers: { laru: { command: string; args: string[]; env: Record<string, string> } } };
    assert.equal(mcp.mcpServers.laru.command, process.execPath);
    assert.deepEqual(mcp.mcpServers.laru.args.slice(1), ['mcp', '--ws', s.root]);
    assert.ok(existsSync(mcp.mcpServers.laru.args[0]), 'Laru\'s own CLI');
    assert.equal(mcp.mcpServers.laru.env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(mcp.mcpServers.laru.env.LARU_HOME, process.env.LARU_HOME, 'the same home as the service');
    for (const x of ['--strict-mcp-config', 'mcp__laru', 'Bash', 'Edit', 'Write']) assert.ok(c.args.includes(x), x);
    assert.ok(!c.args.includes('--resume'));
    await s.events({ agent: 'claude', text: 'otra vez', session: 'sess-1' });
    assert.deepEqual(s.started('claude').args.slice(-2), ['--resume', 'sess-1']);
  } finally { await s.close(); }
});

test('a turn that fails says why once, from the agent or from its last lines', async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.events({ agent: 'claude', text: 'FAIL' }), [{ t: 'error', text: 'Failed to authenticate' }, { t: 'done', code: 1 }]);
    assert.deepEqual(await s.events({ agent: 'codex', text: 'CRASH' }), [{ t: 'error', text: 'line 1\nthe model is not available' }, { t: 'done', code: 3 }]);
    assert.deepEqual((await s.events({ agent: 'codex', text: 'TURNFAIL' })).filter((e) => e.t === 'error'), [{ t: 'error', text: 'usage limit' }]);
  } finally { await s.close(); }
});

test('a turn of Codex: its messages, its Laru tools, a read-only sandbox, and the thread it resumes', async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.events({ agent: 'codex', text: 'hola', session: 't-1' }), [
      { t: 'session', id: 't-1' }, { t: 'text', text: 'Uno' }, { t: 'tool', name: 'flow_run' }, { t: 'tool', name: 'shell' }, { t: 'text', text: '\n\nDos' }, { t: 'done', code: 0 },
    ]);
    const c = s.started('codex');
    assert.deepEqual(c.args.slice(0, 5), ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only']);
    assert.deepEqual(c.args.slice(-3), ['resume', 't-1', '-'], 'the prompt is read from stdin');
    const laruArgs = JSON.parse(c.args.find((a) => a.startsWith('mcp_servers.laru.args='))!.slice(22)) as string[];
    assert.deepEqual(laruArgs.slice(1), ['mcp', '--ws', s.root]);
    assert.ok(c.args.includes(`mcp_servers.laru.command=${JSON.stringify(process.execPath)}`));
    assert.ok(c.args.some((a) => /^mcp_servers\.laru\.env=\{ELECTRON_RUN_AS_NODE="1",(.+,)?LARU_HOME="[^"]+"(,.+)?\}$/.test(a)), c.args.join(' '));
    assert.match(c.input, /\n\nhola$/);
  } finally { await s.close(); }
});

test('GitHub Copilot: its plain answer as it comes, the prompt as its -p, and its newest session resumed', async () => {
  const s = await setup();
  agent(s.bin, 'copilot', COPILOT);
  try {
    const ev = await s.events({ agent: 'copilot', text: 'hola', session: 'last' });
    assert.deepEqual(ev[0], { t: 'session', id: 'last' });
    assert.equal(ev.filter((e) => e.t === 'text').map((e) => (e as { text: string }).text).join(''), 'Hola mundo');
    assert.deepEqual(ev.at(-1), { t: 'done', code: 0 });
    const c = s.started('copilot');
    assert.equal(c.args[0], '-p');
    assert.match(c.args[1], /^\[Laru\] [\s\S]*\n\nhola$/);
    for (const x of ['--allow-tool=laru', '--deny-tool=shell', '--deny-tool=write', '--continue']) assert.ok(c.args.includes(x), x);
    const cfg = JSON.parse(c.args.find((a) => a.startsWith('--additional-mcp-config='))!.slice(24)) as { mcpServers: { laru: { type: string; tools: string[]; args: string[] } } };
    assert.equal(cfg.mcpServers.laru.type, 'local');
    assert.deepEqual(cfg.mcpServers.laru.tools, ['*']);
  } finally { await s.close(); }
});

test('a turn the person leaves (the page closed, «Detener») ends its agent', async () => {
  const s = await setup();
  try {
    const ctl = new AbortController();
    const r = await s.chat({ agent: 'claude', text: 'HANG' }, ctl.signal);
    const reader = r.body!.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value), /"sess-2"/);
    const pid = Number(readFileSync(`${process.env.FAKE_OUT}.pid`, 'utf8'));
    ctl.abort();
    const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (let i = 0; i < 50 && alive(); i++) await new Promise((ok) => setTimeout(ok, 50));
    assert.ok(!alive(), 'the agent was ended');
  } finally { await s.close(); }
});

test('a turn is refused before anything starts: an unknown agent, no words, a session that reads as an option, an agent not installed', async () => {
  const s = await setup();
  try {
    const refused = async (body: unknown) => { const r = await s.chat(body); assert.equal(r.status, 400); return ((await r.json()) as { error: string }).error; };
    assert.match(await refused({ agent: 'other', text: 'hola' }), /^agent: one of claude, codex, copilot/);
    assert.match(await refused({ agent: 'claude', text: '  ' }), /^text:/);
    assert.match(await refused({ agent: 'claude', text: 'x'.repeat(20_001) }), /^text:/);
    assert.match(await refused({ agent: 'claude', text: 'hola', session: '--dangerously-skip-permissions' }), /^session:/);
    assert.equal(await refused({ agent: 'copilot', text: 'hola' }), 'GitHub Copilot is not installed on this machine: npm install -g @github/copilot, then copilot login');
    const bad = await fetch(`${s.base}/api/w/comercio/chat`, { method: 'POST', headers: { cookie: s.cookie, 'content-type': 'application/json' }, body: '{' });
    assert.equal(bad.status, 400);
    assert.ok(!existsSync(`${process.env.FAKE_OUT}.claude`), 'no agent started');
  } finally { await s.close(); }
});

test('which finds a program on the PATH, and only a file that runs', () => {
  const fx = makeFixture();
  const a = join(fx.tmp, 'a'), b = join(fx.tmp, 'b');
  mkdirSync(a); mkdirSync(b); mkdirSync(join(a, 'tool'));
  writeFileSync(join(b, 'tool'), '');
  assert.equal(which('tool', [a, b].join(delimiter)), null, 'a folder and a file that does not run');
  chmodSync(join(b, 'tool'), 0o755);
  assert.equal(which('tool', ['', a, b].join(delimiter)), join(b, 'tool'));
});

test('the prompt says where the chat is, what the page shows, and the person\'s words last', () => {
  const p = promptOf({ root: '/w', app: 'shop', title: 'Shop' }, {}, 'hola');
  assert.match(p, /looking at Laru\. "This env"/);
  assert.match(p, /a refusal of theirs is final/);
  assert.ok(p.endsWith('\n\nhola'));
});
