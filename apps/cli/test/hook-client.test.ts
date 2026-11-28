/**
 * `laru hook`: asked of Laru's service when one of this version answers (with the cookie of ~/.laru/session, the event
 * and where it runs), and the same answer worked out here when none does. The service's answer is the CLI's.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, initWorkspace, knowledgeWrite, laruHome, loadGraph, refreshMap, type WriteInput } from '@laru/core';
import { makeFixture } from '../../../packages/core/test/fixture.ts';
import { hookAnswer } from '../src/env-cli.ts';
import { sessionSecret, startDaemon, writeDaemonFile } from '../src/daemon.ts';
import { VERSION } from '../src/version.ts';

const bin = join(import.meta.dirname, '..', 'bin', 'laru.js');
const hook = (event: string, input: object, cwd: string) =>
  new Promise<{ out: string; err: string; code: number | null }>((ok) => {
    const p = spawn(process.execPath, [bin, 'hook', event], { cwd });
    let out = '',
      err = '';
    p.stdout.on('data', (c: Buffer) => {
      out += c;
    });
    p.stderr.on('data', (c: Buffer) => {
      err += c;
    });
    p.on('close', (code) => ok({ out, err, code }));
    p.stdin.end(JSON.stringify(input));
  });

async function shop() {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  await addRepo(ws, fx.billingUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (x: WriteInput) => assert.ok(knowledgeWrite(ws, x, g).ok);
  w({
    type: 'application',
    title: 'Comercio',
    kind: 'product',
    status: 'active',
    summary: 'Tienda.',
    fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] },
  });
  w({
    type: 'module',
    id: 'mod:devoluciones',
    in: 'app:comercio',
    title: 'Devoluciones',
    summary: 'Devolver pedidos.',
    kind: 'area',
    anchors: ['billing:api/src/main/java/acme/**'],
    fields: { purpose: 'Devolver.' },
  });
  w({
    type: 'convention',
    in: 'mod:devoluciones',
    title: 'Sin System.out',
    summary: 'Se registra con el logger.',
    fields: {
      rule: 'Nada de System.out.',
      rationale: 'Se pierde.',
      good: '`log.info(...)`',
      check: ['forbid: System\\.out\\.print'],
    },
  });
  let n = 0;
  const edit = () => ({
    session_id: `s${n++}`,
    tool_name: 'Edit',
    tool_input: { file_path: join(ws.checkouts.billing, 'api/src/main/java/acme/RefundResource.java') },
  });
  return { ws, edit };
}

test('with no service answering, laru hook works the answer out itself', async () => {
  const { ws, edit } = await shop();
  const r = await hook('pre-edit', edit(), ws.root);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, `${await hookAnswer('pre-edit', edit(), ws.root)}\n`);
  assert.match(r.out, /Sin System\.out/);
});

test("the version laru hook compares with the service's is the one the service says", () => {
  assert.equal(
    (JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as { version: string }).version,
    VERSION,
  );
});

test('laru hook asks the service of its version, with the session cookie, and prints its answer; another version or a refusal is worked out here', async () => {
  const { ws, edit } = await shop();
  const seen: Array<{ cookie?: string; body: { event: string; input: { session_id: string }; cwd: string } }> = [];
  let reply = { status: 200, body: JSON.stringify({ out: '{"from":"service"}' }) };
  const server = createServer((req, res) => {
    let body = '';
    req
      .on('data', (c: Buffer) => {
        body += c;
      })
      .on('end', () => {
        seen.push({ cookie: req.headers.cookie, body: JSON.parse(body) });
        res.writeHead(reply.status, { 'content-type': 'application/json' }).end(reply.body);
      });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  mkdirSync(laruHome(), { recursive: true });
  writeFileSync(join(laruHome(), 'session'), 'the-session');
  const file = (version: string) =>
    writeFileSync(join(laruHome(), 'daemon.json'), JSON.stringify({ pid: process.pid, port, version }));
  try {
    file(VERSION);
    const input = edit();
    assert.equal((await hook('pre-edit', input, ws.root)).out, '{"from":"service"}\n');
    assert.deepEqual(seen.at(-1), {
      cookie: `laru_${port}=the-session`,
      body: { event: 'pre-edit', input, cwd: ws.root },
    });
    reply = { status: 200, body: JSON.stringify({ out: null }) };
    assert.equal((await hook('pre-edit', edit(), ws.root)).out, '', 'silence, said by the service');
    reply = { status: 404, body: JSON.stringify({ error: 'Not found' }) }; // a service from before /api/hook
    assert.match((await hook('pre-edit', edit(), ws.root)).out, /Sin System\.out/, 'worked out here');
    const asked = seen.length;
    file('0.0.1');
    assert.match((await hook('pre-edit', edit(), ws.root)).out, /Sin System\.out/);
    assert.equal(seen.length, asked, 'a service of another version is not asked');
  } finally {
    server.close();
  }
});

test('the service answers a hook as the CLI does', async () => {
  const { ws, edit } = await shop();
  const fx = { dist: join(ws.root, '..', 'dist') };
  mkdirSync(fx.dist, { recursive: true });
  writeFileSync(join(fx.dist, 'index.html'), '<!doctype html><title>Laru</title>');
  const d = await startDaemon(0, fx.dist, { token: true, session: sessionSecret() });
  writeDaemonFile(d);
  try {
    const r = await hook('pre-edit', edit(), ws.root);
    assert.equal(r.out, `${await hookAnswer('pre-edit', edit(), ws.root)}\n`);
    const unauthed = await fetch(`http://127.0.0.1:${d.port}/api/hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'pre-edit', input: edit(), cwd: ws.root }),
    });
    assert.equal(unauthed.status, 401, 'no cookie, no answer');
  } finally {
    await d.close();
  }
});
