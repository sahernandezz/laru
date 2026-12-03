/** `laru hook start`: the session begins knowing the workspace, where Laru reaches Docker, its envs and flows, and the agreement. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, agentRoot, initWorkspace, knowledgeWrite, loadWorkspace, register, touch } from '@laru/core';
import { makeFixture } from '../../../packages/core/test/fixture.ts';
import { sessionStart } from '../src/env-cli.ts';
import { createServer } from '../src/mcp.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

test('a new workspace starts every agent session with Laru\'s view of it, Docker and the one-flow-one-env rule included', async () => {
  const fx = makeFixture();
  const w = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  const hooks = JSON.parse(readFileSync(join(w.root, '.claude', 'settings.json'), 'utf8')).hooks;
  assert.deepEqual(hooks.SessionStart.flatMap((h: { hooks: Array<{ command: string }> }) => h.hooks.map((x) => x.command)), ['laru hook start']);
  const text = await sessionStart(w);
  assert.match(text, /«Tienda» \(tienda\)/);
  assert.match(text, /Docker, as Laru reaches it \(Laru runs on \w+/);
  assert.match(text, /never conclude there is none from `docker` in your shell/);
  assert.match(text, /own env f-<flow>/);
  assert.match(text, /No working agreement yet/);
  assert.match(readFileSync(join(w.root, 'CLAUDE.md'), 'utf8'), /Docker is Laru's to reach.*One flow, its own env/s, 'the guide says both');
});

test('a session opened in Laru\'s own folder starts on the workspace opened last, told it is outside and where its guide is', async () => {
  const fx = makeFixture();
  const old = initWorkspace(join(fx.tmp, 'old'), { app: 'vieja', title: 'Vieja' });
  const w = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  await register(old.root); await register(w.root); await touch(w.root);
  const laru = join(fx.tmp, 'laru-install');
  mkdirSync(laru);
  const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'bin', 'laru.js'), 'hook', 'start'], { cwd: laru, input: JSON.stringify({ cwd: laru }), env: { ...process.env, LARU_WORKSPACE: '' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string;
  assert.match(text, /opened outside any workspace, in Laru's own folder/);
  assert.match(text, new RegExp(`«Tienda» \\(tienda\\) at ${w.root}`));
  assert.match(text, /Never edit Laru's own code here/);
  assert.ok(text.includes(`Its guide, whole, is ${join(w.root, 'CLAUDE.md')}`), 'pointed to its guide, which no hook can carry whole');
  assert.ok(text.length <= 10_000, 'within what Claude Code reads of a hook');
});

test('the one opened last never replaces the workspace that is named or whose project holds the agent', async () => {
  const fx = makeFixture();
  const shop = initWorkspace(join(fx.tmp, 'shop'), { app: 'tienda', title: 'Tienda' });
  fx.write(join(fx.tmp, 'code', 'app'), { 'package.json': '{"name":"app"}' });
  await addRepo(shop, join(fx.tmp, 'code', 'app'), { name: 'app' });
  const other = initWorkspace(join(fx.tmp, 'other'), { app: 'otra', title: 'Otra' });
  await register(loadWorkspace(shop.root).root); await register(other.root); await touch(other.root);
  const laru = join(fx.tmp, 'laru-install');
  mkdirSync(laru);
  assert.deepEqual(agentRoot({ cwd: join(fx.tmp, 'code', 'app') }), { root: shop.root, inside: false, last: false }, 'in a project of tienda: tienda, not the one opened last');
  assert.deepEqual(agentRoot({ cwd: laru, env: 'tienda' }), { root: shop.root, inside: false, last: false }, 'LARU_WORKSPACE names it');
  assert.deepEqual(agentRoot({ cwd: laru }), { root: other.root, inside: false, last: true }, 'nowhere: the one opened last');
  assert.deepEqual(agentRoot({ cwd: shop.root }), { root: shop.root, inside: true, last: false });
  const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'bin', 'laru.js'), 'hook', 'start'], { cwd: laru, input: JSON.stringify({ cwd: laru }), env: { ...process.env, LARU_WORKSPACE: 'tienda' }, encoding: 'utf8' });
  const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string;
  assert.match(text, /outside the workspace's folder.*«Tienda»/s, 'the hook goes by LARU_WORKSPACE too');
  assert.doesNotMatch(text, /opened last/);
});

test('a session starts knowing the application (its modules as a tree, with their summaries) and how each thing is done with Laru, read from the workspace now', async () => {
  const { knowledgeWrite } = await import('@laru/core');
  const fx = makeFixture();
  const w = initWorkspace(join(fx.tmp, 'ws-app'), { app: 'tienda', title: 'Tienda' });
  const write = (x: Parameters<typeof knowledgeWrite>[1]) => assert.ok(knowledgeWrite(w, x).ok);
  write({ type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'La tienda que vende y devuelve pedidos pagados.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } });
  write({ type: 'module', in: 'app:tienda', title: 'Pagos', kind: 'area', status: 'active', summary: 'Cobrar los pedidos y devolver lo cobrado.', fields: { purpose: 'Cobrar.' } });
  write({ type: 'module', in: 'mod:pagos', title: 'Devoluciones', kind: 'feature', status: 'active', summary: 'Devolver un pedido pagado.', fields: { purpose: 'Devolver.' } });
  const text = await sessionStart(w);
  assert.match(text, /The application, «Tienda»: La tienda que vende y devuelve pedidos pagados\./);
  assert.match(text, /- mod:pagos «Pagos»: Cobrar los pedidos y devolver lo cobrado\.\n {2}- mod:devoluciones «Devoluciones»: Devolver un pedido pagado\./, 'a tree: the submodule under its module');
  assert.match(text, /Docker and the envs are Laru's, never your shell's[\s\S]*laru exec <service> -- <command>/);
  assert.match(text, /flow_env up for its own env/);
});

/** A workspace as big as a team's: sixty modules and a long working agreement. */
function bigWorkspace() {
  const fx = makeFixture();
  const w = initWorkspace(join(fx.tmp, 'grande'), { app: 'grande', title: 'Grande' });
  const write = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(w, x); assert.ok(r.ok, JSON.stringify(r.issues)); };
  write({ type: 'application', title: 'Grande', kind: 'product', status: 'active', summary: 'Una plataforma de muchos proyectos.', fields: { purpose: 'Operar.', users: [{ actor: 'Cliente', need: 'Operar' }], scope: ['Todo'] } });
  for (let i = 1; i <= 60; i++) write({ type: 'module', in: 'app:grande', title: `Módulo ${i}`, kind: 'feature', status: 'active', summary: `Lo que hace el módulo ${i}, con el detalle que un equipo escribe de verdad en su documentación.`, fields: { purpose: 'Hacer.' } });
  write({ type: 'agreement', in: 'app:grande', title: 'Mi forma de trabajo', status: 'active', summary: 'Cómo trabaja el agente aquí.', fields: { purpose: 'Tickets del sprint.', never: Array.from({ length: 80 }, (_, i) => `Regla ${i} que el equipo acordó y el agente respeta siempre`) } });
  return w;
}

test('a big workspace still fits what an agent reads of a hook: how to work and the envs first, then where the rest is', async () => {
  const w = bigWorkspace();
  const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'bin', 'laru.js'), 'hook', 'start'], { cwd: w.root, input: JSON.stringify({ cwd: w.root }), env: { ...process.env, LARU_WORKSPACE: '' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext as string;
  // above 10,000 characters Claude Code hands the agent a 2,000-character preview and a file it is not told to read
  assert.ok(text.length <= 10_000, `${text.length} characters`);
  assert.ok(text.indexOf('How things are done here') < 2_000 && text.indexOf('Envs: ') < 2_000, 'how to work and the envs come first');
  assert.match(text, /Working agreement of this workspace/, 'the agreement begins');
  assert.match(text, /`laru start` prints all of it, the working agreement whole\.$/, 'and says where the rest is');
  assert.ok((await sessionStart(w)).length > text.length, '`laru start` says it all');
});

test('the MCP server\'s instructions fit what a client reads of them, the agreement cut with where to read it whole', async () => {
  const w = bigWorkspace();
  for (const outside of [false, true]) {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer(w.root, { outside }).connect(a);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(b);
    const ins = client.getInstructions() ?? '';
    // Claude Code keeps 4,096 characters of a server's instructions and cuts the rest
    assert.ok(ins.length <= 4_096, `${ins.length} characters`);
    assert.match(ins, /Working agreement of this workspace/);
    assert.match(ins, /the working agreement goes on in .*agreement.*: read it whole\.$/s);
    if (outside) assert.ok(ins.includes(join(w.root, 'CLAUDE.md')), 'outside, where the guide is');
    await client.close();
  }
});
