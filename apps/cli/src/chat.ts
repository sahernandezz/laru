/**
 * The chat beside every page: the agent CLIs the person already has (Claude Code, Codex, GitHub Copilot), each run by
 * this service as a process with its own sign-in, so Laru never asks for or keeps a key. Each turn gets Laru's MCP server
 * and what the person is looking at, and acts only through that server's tools (their guards included: no agent deletes
 * the data of the person's own env); its answer streams back as JSON lines while the agent works.
 */
import { execFile, spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Workspace } from '@laru/core';

/** What the page shows when the person writes: «this env», «this flow» and «this piece» are these. */
export interface View { page?: string; env?: string; flow?: string; piece?: string; run?: string; node?: string; project?: string }
/** What a turn streams, one JSON object per line. */
export type ChatEvent = { t: 'session'; id: string } | { t: 'text'; text: string } | { t: 'tool'; name: string } | { t: 'error'; text: string } | { t: 'done'; code: number | null };
/** Laru's MCP server as an agent starts it. */
interface Mcp { command: string; args: string[]; env: Record<string, string> }
/** What a turn of one agent keeps across the lines it prints. */
interface Turn { streamed?: boolean; said?: boolean }
interface Agent {
  id: string; name: string; bin: string; install: string; login: string;
  /** a turn's arguments; the prompt goes on stdin as well */
  args: (o: { mcp: Mcp; session?: string; prompt: string }) => string[];
  /** a line it prints as events; none: what it prints is the answer's text */
  parse?: (m: never, turn: Turn) => ChatEvent[];
  /** it resumes the newest session of its folder rather than one by id */
  last?: true;
  /** how to ask whether it is signed in */
  status?: { args: string[]; ok: (out: string) => boolean };
}

const LARU = '../bin/laru.js';
const short = (tool: string) => tool.replace(/^mcp__laru__/, '');

export const AGENTS: Agent[] = [
  {
    id: 'claude', name: 'Claude Code', bin: 'claude', install: 'npm install -g @anthropic-ai/claude-code', login: 'claude auth login',
    // only Laru's tools act (and read-only ones read): no shell nor edit around them, whatever the person's own settings allow
    args: ({ mcp, session }) => ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'default',
      '--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: { laru: mcp } }), '--allowedTools', 'mcp__laru',
      '--disallowedTools', 'Bash', 'Edit', 'Write', 'NotebookEdit', ...(session ? ['--resume', session] : [])],
    parse: (m: { type?: string; subtype?: string; session_id?: string; event?: { delta?: { type?: string; text?: string } }; message?: { content?: Array<{ type: string; text?: string; name?: string }> }; is_error?: boolean; result?: string }, turn) => {
      if (m.type === 'system' && m.subtype === 'init' && m.session_id) return [{ t: 'session', id: m.session_id }];
      if (m.type === 'stream_event' && m.event?.delta?.type === 'text_delta') { turn.streamed = true; return [{ t: 'text', text: m.event.delta.text ?? '' }]; }
      if (m.type === 'result' && m.is_error) return [{ t: 'error', text: m.result ?? 'failed' }];
      if (m.type !== 'assistant') return [];
      // a message's text came already as it was written; one that did not stream is taken whole
      const out = (m.message?.content ?? []).flatMap((c): ChatEvent[] => (c.type === 'tool_use' ? [{ t: 'tool', name: short(c.name ?? '') }] : c.type === 'text' && !turn.streamed ? [{ t: 'text', text: c.text ?? '' }] : []));
      turn.streamed = false;
      return out;
    },
    status: { args: ['auth', 'status'], ok: (out) => /"loggedIn"\s*:\s*true/.test(out) },
  },
  {
    id: 'codex', name: 'Codex', bin: 'codex', install: 'npm install -g @openai/codex', login: 'codex login',
    // a read-only sandbox: what changes anything goes through Laru's tools
    args: ({ mcp, session }) => ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only',
      '-c', `mcp_servers.laru.command=${JSON.stringify(mcp.command)}`, '-c', `mcp_servers.laru.args=${JSON.stringify(mcp.args)}`,
      '-c', `mcp_servers.laru.env={${Object.entries(mcp.env).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(',')}}`,
      ...(session ? ['resume', session] : []), '-'],
    parse: (m: { type?: string; thread_id?: string; item?: { type?: string; tool?: string; text?: string }; error?: { message?: string }; message?: string }, turn) => {
      if (m.type === 'thread.started' && m.thread_id) return [{ t: 'session', id: m.thread_id }];
      if (m.type === 'item.started' && m.item?.type === 'mcp_tool_call') return [{ t: 'tool', name: m.item.tool ?? '' }];
      // its own shell, read-only: what it reads shows as it reads it
      if (m.type === 'item.started' && m.item?.type === 'command_execution') return [{ t: 'tool', name: 'shell' }];
      if (m.type === 'item.completed' && m.item?.type === 'agent_message') { const text = `${turn.said ? '\n\n' : ''}${m.item.text ?? ''}`; turn.said = true; return [{ t: 'text', text }]; }
      if (m.type === 'turn.failed' || m.type === 'error') return [{ t: 'error', text: m.error?.message ?? m.message ?? 'failed' }];
      return [];
    },
    status: { args: ['login', 'status'], ok: () => true },
  },
  {
    id: 'copilot', name: 'GitHub Copilot', bin: 'copilot', install: 'npm install -g @github/copilot', login: 'copilot login',
    args: ({ mcp, session, prompt }) => ['-p', prompt, '-s', '--no-ask-user', '--allow-tool=laru', '--deny-tool=shell', '--deny-tool=write',
      `--additional-mcp-config=${JSON.stringify({ mcpServers: { laru: { type: 'local', ...mcp, tools: ['*'] } } })}`, ...(session ? ['--continue'] : [])],
    last: true,
  },
];

/** A program on the PATH, as the person's terminal finds it. */
// ponytail: an npm `.cmd` shim on Windows is found but not spawned (it needs a shell); a native `.exe` is
export function which(bin: string, path = process.env.PATH ?? ''): string | null {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const dir of path.split(delimiter).filter(Boolean)) {
    for (const e of exts) {
      const f = join(dir, bin + e);
      try { accessSync(f, constants.X_OK); if (statSync(f).isFile()) return f; } catch { /* not in this folder */ }
    }
  }
  return null;
}

/**
 * What the service's environment says to an agent: not the markers of the agent session that may have started this
 * service (`laru open` run by Claude Code), which would make the chat's agent think it runs inside that one.
 */
const agentEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDE_?CODE/.test(k))) as Record<string, string>;

/** Laru's own MCP server on this workspace, with this service's binary (the desktop app's, as Node) and its home. */
export function laruMcp(root: string): Mcp {
  const own = Object.entries(process.env).filter((e): e is [string, string] => /^(LARU|KEELSON)_/.test(e[0]) && e[1] !== undefined); // legacy-name
  return { command: process.execPath, args: [fileURLToPath(new URL(LARU, import.meta.url)), 'mcp', '--ws', root], env: { ELECTRON_RUN_AS_NODE: '1', ...Object.fromEntries(own) } };
}

/** Each agent's sign-in, asked at most every 15 s (each ask starts its CLI). */
const signed = new Map<string, { at: number; ok: Promise<boolean | null> }>();
const signedIn = (a: Agent, path: string): Promise<boolean | null> => {
  const st = a.status, hit = signed.get(path);
  if (!st) return Promise.resolve(null);
  if (hit && Date.now() - hit.at < 15_000) return hit.ok;
  const ok = new Promise<boolean | null>((done) => execFile(path, st.args, { timeout: 10_000, env: agentEnv() }, (e, out) => done(e ? (e.code === 'ETIMEDOUT' || typeof e.code !== 'number' ? null : false) : st.ok(String(out)))));
  signed.set(path, { at: Date.now(), ok });
  return ok;
};

/** The agents this machine has, whether each is signed in (null: it cannot tell), and how to install and sign in to each. */
export async function chatAgents() {
  return Promise.all(AGENTS.map(async (a) => {
    const path = which(a.bin);
    return { id: a.id, name: a.name, path, signedIn: path ? await signedIn(a, path) : null, install: a.install, login: a.login };
  }));
}

const one = (s: unknown, max = 200) => (typeof s === 'string' && s.trim() ? s.replace(/\s+/g, ' ').trim().slice(0, max) : undefined);
/** What a turn tells the agent before the person's words: where it is, how it acts, and what the person is looking at. */
export function promptOf(w: Pick<Workspace, 'root' | 'app' | 'title'>, view: View, text: string): string {
  const seen = (['env', 'flow', 'piece', 'run', 'node', 'project'] as const).flatMap((k) => (view[k] ? [`${k} \`${view[k]}\``] : []));
  return [
    `[Laru] You are the chat inside Laru, on the workspace "${w.title}" (${w.app}, at ${w.root}). Laru's MCP server \`laru\` is connected: act through its tools. They keep the person's data safe, so a refusal of theirs is final: say it, never work around it.`,
    `The person is looking at ${view.page ? `"${view.page}"` : 'Laru'}${seen.length ? `: ${seen.join(', ')}` : ''}. "This env", "this flow", "this piece" and the like mean those. Answer in the person's language, briefly.`,
    '',
    text,
  ].join('\n');
}

/** A turn's ask, checked: a known agent, the person's words, the session it goes on and the page. */
function asked(b: unknown) {
  const x = (b ?? {}) as { agent?: unknown; text?: unknown; session?: unknown; view?: Record<string, unknown> };
  const agent = AGENTS.find((a) => a.id === x.agent);
  if (!agent) throw new Error(`agent: one of ${AGENTS.map((a) => a.id).join(', ')}`);
  if (typeof x.text !== 'string' || !x.text.trim() || x.text.length > 20_000) throw new Error('text: what the person says, up to 20000 characters');
  // a session id goes on an argv: never something that reads as an option
  if (x.session !== undefined && (typeof x.session !== 'string' || !/^[\w][\w.-]{0,99}$/.test(x.session))) throw new Error('session: the id an earlier turn gave');
  const v = x.view ?? {}, view: View = {};
  for (const k of ['page', 'env', 'flow', 'piece', 'run', 'node', 'project'] as const) { const s = one(v[k]); if (s) view[k] = s; }
  return { agent, text: x.text.trim(), session: x.session, view };
}

/**
 * One turn: the agent started in the workspace with Laru's MCP server, its answer sent as it comes. The person going away
 * (the page closed, «Detener») ends the agent. An error before it starts throws, and the service answers it with a 400.
 */
export function chatTurn(w: Pick<Workspace, 'root' | 'app' | 'title'>, body: unknown, res: ServerResponse): void {
  const { agent: a, text, session, view } = asked(body);
  const bin = which(a.bin);
  if (!bin) throw new Error(`${a.name} is not installed on this machine: ${a.install}, then ${a.login}`);
  const prompt = promptOf(w, view, text);
  const child = spawn(bin, a.args({ mcp: laruMcp(w.root), session, prompt }), { cwd: w.root, env: agentEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
  let failed = false, ended = false, rest = '', err = '';
  const turn: Turn = {};
  const send = (e: ChatEvent) => { if (ended) return; if (e.t === 'error') failed = true; res.write(`${JSON.stringify(e)}\n`); };
  const end = (code: number | null) => { if (ended) return; send({ t: 'done', code }); ended = true; res.end(); };
  if (a.last) send({ t: 'session', id: 'last' });
  child.stdin.on('error', () => undefined); // an agent that never reads its stdin
  child.stdin.end(prompt);
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (c: string) => {
    if (!a.parse) { send({ t: 'text', text: c }); return; }
    const lines = (rest + c).split('\n');
    rest = lines.pop() ?? '';
    for (const l of lines.filter((x) => x.trim())) { try { a.parse(JSON.parse(l) as never, turn).forEach(send); } catch { /* a line that is not one of its events */ } }
  });
  child.stderr.on('data', (c: string) => { err = (err + c).slice(-4000); });
  child.on('error', (e) => { send({ t: 'error', text: e.message }); end(null); });
  child.on('close', (code) => {
    if (code && !failed) send({ t: 'error', text: err.trim().split('\n').slice(-6).join('\n') || `${a.name} ended with ${code}` });
    end(code);
  });
  res.on('close', () => { if (!ended) child.kill(); });
}
