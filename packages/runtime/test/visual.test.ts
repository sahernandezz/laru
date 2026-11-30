/** Approving a behavior keeps its step screenshots as the visual baseline; a later run's are compared with them, and approving it moves the baseline. */
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { computeFindings, context, Graph, initWorkspace, knowledgeWrite, lastVisual, loadKnowledge, visualDiffOf, visualLines } from '@laru/core';
import { decodePng, encodePng } from '@laru/trace';
import { approveBehavior, readVisual, runsDir, visualDrift } from '../src/index.ts';

/** A 100×50 screen, light gray, with the top-left `w`×`h` pixels red, and the boxes of what Laru drew over it. */
const screen = (w = 0, h = 0, drawn?: number[][]) => {
  const data = new Uint8Array(100 * 50 * 4);
  for (let i = 0; i < data.length; i += 4) { const x = (i / 4) % 100, y = Math.floor(i / 400); data.set(x < w && y < h ? [220, 20, 20, 255] : [240, 240, 240, 255], i); }
  return encodePng({ width: 100, height: 50, data, drawn });
};

function fixture() {
  const ws = initWorkspace(join(mkdtempSync(join(tmpdir(), 'ks-visual-')), 'ws'), { app: 'shop', title: 'Shop', docsLanguage: 'es' });
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Shop', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pedidos'], team: [{ part: 'Todo', team: 'Equipo' }] } }).ok);
  assert.ok(knowledgeWrite(ws, { type: 'module', in: 'app:shop', title: 'Pedidos', kind: 'feature', status: 'active', summary: 'Pedidos.', fields: { purpose: 'Pedir.' } }).ok);
  assert.ok(knowledgeWrite(ws, { type: 'flow', in: 'mod:pedidos', title: 'Pedir', status: 'active', summary: 'Se pide.', fields: { goal: 'Pedido.', actors: ['Cliente'], steps: [{ step: 'Pedir', actor: 'Cliente', expected: 'Hecho' }, { step: 'Pagar', actor: 'Cliente', expected: 'Pagado' }] } }).ok);
  const play = (run: string, shots: Buffer[], o: { second?: string; failed?: boolean } = {}) => {
    const dir = join(runsDir(ws), run, 'flows', 'pedir');
    mkdirSync(dir, { recursive: true });
    shots.forEach((png, i) => writeFileSync(join(dir, `s${i + 1}.png`), png));
    writeFileSync(join(dir, 'trace.json'), JSON.stringify({ v: 1, run, flow: 'pedir', test: 'S', env: 'local', t0: 0, durationMs: 9, status: o.failed ? 'failed' : 'passed', story: true, stepsTotal: 2, participants: [], logs: [], exchanges: [],
      steps: [{ n: 1, title: 'Pedir', t0: 0, t1: 10, status: 'passed', screenshot: 's1.png' }, { n: 2, title: o.second ?? 'Pagar', t0: 10, t1: 20, status: o.failed ? 'failed' : 'passed', screenshot: 's2.png' }] }));
    writeFileSync(join(runsDir(ws), run, 'run.json'), JSON.stringify({ id: run, env: 'local', flows: ['pedir'], phase: 'done', status: 'passed', startedAt: new Date().toISOString(), pid: 1, results: {} }));
    writeFileSync(join(runsDir(ws), 'index.jsonl'), JSON.stringify({ run, flow: 'pedir', status: o.failed ? 'failed' : 'passed' }) + '\n', { flag: 'a' });
  };
  const k = loadKnowledge(ws), flow = k.pieces.find((p) => p.type === 'flow')!;
  return { ws, play, id: flow.id, dir: flow.dir, base: join(ws.root, flow.dir, 'visual') };
}

test('approving keeps the story\'s step screenshots; a later run is compared step by step, the drift kept as PNGs and a finding', async () => {
  const { ws, play, id, dir, base } = fixture();
  play('1', [screen(), screen()]);
  assert.equal(visualDrift(ws, '1', id), null, 'nothing approved yet: nothing to compare with');
  const a = approveBehavior(ws, id, { run: '1' });
  assert.equal(a.shots, 2);
  assert.ok(readFileSync(join(base, 's2.png')).equals(screen()), 'the baseline is the approved run\'s own screenshot, beside behavior.yaml');

  // step 2 now shows a red block of 10×5 pixels: 1 % of the screen, over the 0.5 % of the policy
  play('2', [screen(), screen(10, 5)], { second: 'Pagar el pedido' });
  const d = visualDrift(ws, '2', id)!;
  assert.deepEqual(d.steps, [{ n: 1, step: 'Pedir', pct: 0 }, { n: 2, step: 'Pagar el pedido', pct: 1, drift: true, was: 's2-was.png', diff: 's2-diff.png' }], 'a retitled step is found by its place');
  assert.equal(d.threshold, 0.5);
  const out = join(runsDir(ws), '2', 'flows', 'pedir');
  assert.ok(readFileSync(join(out, 's2-was.png')).equals(screen()), 'the run keeps what it was compared with');
  const diff = decodePng(readFileSync(join(out, 's2-diff.png')));
  assert.deepEqual([...diff.data.subarray(0, 4)], [230, 30, 50, 255], 'the diff marks what changed');
  assert.deepEqual(readVisual(ws, '2', id), { approvedRun: '1', shots: 2, diff: JSON.parse(readFileSync(join(out, 'visual-diff.json'), 'utf8')) });
  assert.match(visualLines(d).join('\n'), /1 of 2 step\(s\) look different[\s\S]*«Pagar el pedido» \(step 2\): 1% of its pixels changed; flows\/pedir\/s2-diff.png in run 2/);

  assert.match(context(new Graph({ nodes: [], facts: [], repos: [] } as never), ws, id), /## Visual regression[^\n]*\n- run 2 against the screenshots approved in run 1/, 'the agent reads it in the flow\'s context');
  const f = (await computeFindings(ws, null, loadKnowledge(ws))).find((x) => x.type === 'visual-drift');
  assert.equal(f?.message, `${id}: 1 step(s) look different from the screenshots approved in run 1, in run 2; first, step «Pagar el pedido»: 1% of its pixels`);

  // a looser policy lets it through
  ws.policies = { visual: 2 };
  assert.deepEqual(visualDrift(ws, '2', id)!.steps.map((s) => s.drift ?? false), [false, false]);
  assert.ok(!existsSync(join(out, 's2-diff.png')), 'a comparison again leaves nothing of the one before');
  ws.policies = undefined;
  visualDrift(ws, '2', id);

  // approving the run that drifted moves the baseline: that run looks as approved, and the finding is gone
  assert.equal(approveBehavior(ws, id, { run: '2' }).shots, 2);
  assert.ok(readFileSync(join(base, 's2.png')).equals(screen(10, 5)));
  assert.deepEqual(readVisual(ws, '2', id).diff!.steps.filter((s) => s.drift), []);
  assert.equal(lastVisual(ws, dir, 'pedir')!.approvedRun, '2');
  assert.equal((await computeFindings(ws, null, loadKnowledge(ws))).find((x) => x.type === 'visual-drift'), undefined);
});

test('a failed step, a missing screenshot and an unreadable one are said, not compared; another screen size is a drift with no diff', () => {
  const { ws, play, id } = fixture();
  play('1', [screen(), screen()]);
  approveBehavior(ws, id, { run: '1' });
  play('2', [screen()], { failed: true });
  assert.deepEqual(visualDrift(ws, '2', id)!.steps.map((s) => s.skip ?? s.pct), [0, 'failed']);
  play('3', [Buffer.from('not a png')]);
  assert.deepEqual(visualDrift(ws, '3', id)!.steps.map((s) => s.skip), ['unreadable', 'no-shot']);
  const wide = encodePng({ width: 120, height: 50, data: new Uint8Array(120 * 50 * 4) });
  play('4', [screen(), wide]);
  assert.deepEqual(visualDrift(ws, '4', id)!.steps[1], { n: 2, step: 'Pagar', pct: 100, drift: true, was: 's2-was.png', size: true });
});

test('a step screenshot the trace names out of its folder is never copied into the baseline', () => {
  const { ws, play, id, base } = fixture();
  play('1', [screen(), screen()]);
  const t = join(runsDir(ws), '1', 'flows', 'pedir', 'trace.json'), trace = JSON.parse(readFileSync(t, 'utf8'));
  trace.steps[0].screenshot = '../../run.json';
  writeFileSync(t, JSON.stringify(trace));
  assert.equal(approveBehavior(ws, id, { run: '1' }).shots, 1);
  assert.ok(!existsSync(join(base, 's1.png')));
});

test('a title the story repeats compares each of its steps with its own approved screen; what Laru drew over one is left out', () => {
  const { ws, play, id } = fixture();
  play('1', [screen(), screen(10, 5)], { second: 'Pedir' });
  approveBehavior(ws, id, { run: '1' });
  play('2', [screen(), screen(10, 5)], { second: 'Pedir' });
  assert.deepEqual(visualDrift(ws, '2', id)!.steps, [{ n: 1, step: 'Pedir', pct: 0 }, { n: 2, step: 'Pedir', pct: 0 }]);
  play('3', [screen(10, 5, [[0, 0, 10, 5]]), screen(10, 5)], { second: 'Pedir' });
  assert.deepEqual(visualDrift(ws, '3', id)!.steps.map((s) => s.pct), [0, 0], 'the red block is the cursor it drew, not the app');
});

test('a run imported under another id is named by its own; a comparison with screenshots approved before is made again against the ones approved now', async () => {
  const { ws, play, id, dir } = fixture();
  play('1', [screen(), screen()]);
  approveBehavior(ws, id, { run: '1' });
  play('2', [screen(), screen(10, 5)]);
  visualDrift(ws, '2', id);
  // shared evidence imported on another machine: run 2's folder as that machine's run 9
  cpSync(join(runsDir(ws), '2'), join(runsDir(ws), '9'), { recursive: true });
  writeFileSync(join(runsDir(ws), 'index.jsonl'), JSON.stringify({ run: '9', flow: 'pedir', status: 'passed' }) + '\n', { flag: 'a' });
  assert.equal(lastVisual(ws, dir, 'pedir')!.run, '9');
  const f = (await computeFindings(ws, null, loadKnowledge(ws))).find((x) => x.type === 'visual-drift');
  assert.equal(f?.evidence, '9');
  assert.match(f.message, /approved in run 1, in run 9;/);

  // run 3 looks as run 2 and was compared with run 1; then run 2 is approved
  play('3', [screen(), screen(10, 5)]);
  visualDrift(ws, '3', id);
  approveBehavior(ws, id, { run: '2' });
  assert.equal(visualDiffOf(ws, '3', 'pedir')!.approvedRun, '1');
  assert.equal(lastVisual(ws, dir, 'pedir'), null, 'the findings never hold it to the baseline before');
  const now = readVisual(ws, '3', id).diff!;
  assert.deepEqual([now.approvedRun, now.steps.filter((s) => s.drift).length], ['2', 0], 'behavior diff, the agent and the Run screen read it against the baseline approved now');
  assert.equal(lastVisual(ws, dir, 'pedir')!.approvedRun, '2');
});
