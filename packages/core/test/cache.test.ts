/** The indexes of `.laru/index`: what they give is what a run without them finds, and a change to what it came from is never served stale. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import {
  checkWorkspace,
  initWorkspace,
  keepKnowledge,
  knowledgeFor,
  knowledgeWrite,
  loadKnowledge,
  scaffoldSpec,
  specPath,
  type WriteInput,
} from '../src/index.ts';
import { makeFixture } from './fixture.ts';

function shop() {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  const w = (x: WriteInput) => {
    const r = knowledgeWrite(ws, x);
    assert.ok(r.ok, JSON.stringify(r.issues));
  };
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
    id: 'mod:pagos',
    in: 'app:comercio',
    title: 'Pagos',
    summary: 'Cobrar pedidos.',
    kind: 'area',
    fields: { purpose: 'Cobrar.' },
  });
  w({
    type: 'decision',
    id: 'dec:por-cola',
    in: 'app:comercio',
    title: 'Cobro por cola',
    status: 'proposed',
    summary: 'Por cola.',
    fields: { context: 'c', decision: 'd', alternatives: [{ option: 'o', 'why-not': 'w' }], tradeoffs: 't' },
    relations: { relates_to: ['mod:pagos'] },
  });
  w({
    type: 'flow',
    id: 'flow:pagar',
    in: 'mod:pagos',
    title: 'Pagar',
    status: 'active',
    summary: 'Se paga.',
    fields: { goal: 'Pagado.', actors: ['Cliente'], steps: [{ step: 'Pagar', actor: 'Cliente', expected: 'Pagado' }] },
  });
  const flow = loadKnowledge(ws).byId.get('flow:pagar')!;
  writeFileSync(join(ws.root, specPath(flow)), scaffoldSpec(flow));
  return ws;
}
const keys = (r: Awaited<ReturnType<typeof checkWorkspace>>, id: string) =>
  r.issues.filter((i) => i.id === id).map((i) => i.key);

test('pieces: only what changed on disk is read again, and the index gives the same pieces, their text included', () => {
  const ws = shop();
  const first = loadKnowledge(ws),
    again = loadKnowledge(ws);
  assert.deepEqual(again.pieces, first.pieces);
  const mod = join(ws.root, first.byId.get('mod:pagos')!.path);
  writeFileSync(mod, readFileSync(mod, 'utf8').replace('Cobrar pedidos.', 'Cobrar pedidas.'));
  assert.equal(
    loadKnowledge(ws).byId.get('mod:pagos')!.summary,
    'Cobrar pedidas.',
    'an edit of the same size is read again',
  );
  rmSync(join(ws.root, first.byId.get('dec:por-cola')!.path));
  assert.equal(loadKnowledge(ws).byId.has('dec:por-cola'), false);
  assert.doesNotMatch(
    readFileSync(join(ws.root, '.laru', 'index', 'pieces.jsonl'), 'utf8'),
    /por-cola/,
    'and leaves the index',
  );
});

test('check: what it keeps is what it found, and each thing a finding depends on brings it back changed', async () => {
  const ws = shop();
  const cold = await checkWorkspace(ws, null);
  assert.deepEqual(await checkWorkspace(ws, null), cold, 'kept, the same findings');
  // the mail of the flow's last run: its spec never reads it
  mkdirSync(join(ws.root, '.laru', 'runs'), { recursive: true });
  writeFileSync(
    join(ws.root, '.laru', 'runs', 'index.jsonl'),
    `${JSON.stringify({ flow: 'pagar', run: 'r1', status: 'passed', msg: 2 })}\n`,
  );
  assert.ok(keys(await checkWorkspace(ws, null), 'flow:pagar').includes('flow-message-unchecked'));
  // its spec, gone
  rmSync(join(ws.root, specPath(loadKnowledge(ws).byId.get('flow:pagar')!)));
  assert.ok(keys(await checkWorkspace(ws, null), 'flow:pagar').includes('flow-spec-missing'));
  // the module the decision relates to, gone: the decision's file is the same, what it names is not
  assert.ok(!keys(await checkWorkspace(ws, null), 'dec:por-cola').includes('unknown-ref'));
  rmSync(join(ws.root, loadKnowledge(ws).byId.get('mod:pagos')!.dir), { recursive: true });
  assert.ok(keys(await checkWorkspace(ws, null), 'dec:por-cola').includes('unknown-ref'));
});

test('a new process reads the indexes and finds the same; one that does not read is computed again', async () => {
  const ws = shop();
  const here = JSON.stringify({
    k: loadKnowledge(ws).pieces.map((p) => ({ ...p })),
    c: await checkWorkspace(ws, null),
  });
  const core = pathToFileURL(join(import.meta.dirname, '..', 'src', 'index.ts')).href;
  const there = () =>
    spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const c = await import(${JSON.stringify(core)}); const ws = c.loadWorkspace(${JSON.stringify(ws.root)}); process.stdout.write(JSON.stringify({ k: c.loadKnowledge(ws).pieces.map((p) => ({ ...p })), c: await c.checkWorkspace(ws, null) }));`,
      ],
      { encoding: 'utf8' },
    );
  const read = there();
  assert.equal(read.status, 0, read.stderr);
  assert.equal(read.stdout, here);
  for (const f of ['pieces', 'check', 'check-flows'])
    writeFileSync(join(ws.root, '.laru', 'index', `${f}.jsonl`), 'not an index\n{');
  assert.equal(there().stdout, here);
});

test('a process that keeps the documentation still ends on its own: its watch of docs/ holds it on no system', () => {
  const ws = shop();
  const core = pathToFileURL(join(import.meta.dirname, '..', 'src', 'index.ts')).href;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `const c = await import(${JSON.stringify(core)}); c.keepKnowledge(); c.knowledgeFor(c.loadWorkspace(${JSON.stringify(ws.root)}));`], { encoding: 'utf8', timeout: 20_000 });
  assert.deepEqual([run.status, run.signal], [0, null], run.stderr);
});

// last in this file: keepKnowledge turns the process into one that keeps the documentation, as Laru's service is
test('the service keeps the documentation in memory, and reads it again once docs/ or the agreement changes', async () => {
  const ws = shop();
  keepKnowledge();
  const settle = () => new Promise((ok) => setTimeout(ok, 300));
  knowledgeFor(ws);
  await settle(); // what was written before the watch began, reported late
  const kept = knowledgeFor(ws);
  assert.equal(knowledgeFor(ws), kept, 'nothing changed: the same, not read again');
  assert.ok(
    knowledgeWrite(ws, {
      type: 'module',
      id: 'mod:envios',
      in: 'app:comercio',
      title: 'Envíos',
      summary: 'Enviar pedidos.',
      kind: 'area',
      fields: { purpose: 'Enviar.' },
    }).ok,
  );
  for (let i = 0; i < 100 && !knowledgeFor(ws).byId.has('mod:envios'); i++)
    await new Promise((ok) => setTimeout(ok, 20));
  assert.ok(knowledgeFor(ws).byId.has('mod:envios'), 'a piece written in docs/ is there once the watch says so');
  assert.ok(
    knowledgeWrite(ws, {
      type: 'agreement',
      in: 'app:comercio',
      title: 'Mi forma',
      status: 'active',
      summary: 'Cómo trabajo aquí.',
      fields: { purpose: 'Probar.' },
    }).ok,
  );
  assert.ok(
    knowledgeFor(ws).pieces.some((p) => p.type === 'agreement'),
    'the agreement, outside docs/, at once',
  );
});
