/** Accessibility and Web Vitals of a flow's steps against the workspace's budget: the findings and what the agent reads. */
import { strict as assert } from 'node:assert';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { computeFindings, Graph, initWorkspace, knowledgeWrite, loadKnowledge, loadWorkspace, webBudget, webIssueLine, webIssues, webQualityLines, WEB_BUDGET, worstWebIssues, type QualityStep } from '../src/index.ts';
import { pieceSections } from '../src/knowledge/context.ts';
import { makeFixture } from './fixture.ts';

const contrast = (nodes: number, impact: 'serious' | 'critical' = 'serious') => ({ id: 'color-contrast', impact, help: 'Elements must meet minimum color contrast ratio thresholds', nodes, targets: ['.pay'] });
const region = { id: 'region', impact: 'moderate' as const, help: 'All page content should be contained by landmarks', nodes: 3, targets: ['body > p'] };
const steps: QualityStep[] = [
  { n: 1, title: 'Abrir la tienda', a11y: [contrast(1), region], vitals: { lcp: 3100, cls: 0.02, nav: true } },
  { n: 2, title: 'Elegir', vitals: { cls: 0.15, inp: 80 } },
  { n: 3, title: 'Pagar', a11y: [contrast(4, 'critical')], vitals: { cls: 0.3, inp: 90 } },
  { n: 4, title: 'Recibo', a11y: [], vitals: { lcp: 900, cls: 0.12, nav: true } },
];

test('the budget: nothing serious or critical and the «good» marks, unless laru.yaml says otherwise; a policy that is not one is refused', () => {
  assert.deepEqual(webBudget({}), { a11y: 'moderate', lcp: 2500, cls: 0.1, inp: 200 });
  assert.deepEqual(webBudget({ policies: { a11y: 'none', lcp: 4000 } }), { ...WEB_BUDGET, a11y: 'none', lcp: 4000 });
  const ws = initWorkspace(join(makeFixture().tmp, 'ws'), { app: 'tienda' });
  appendFileSync(join(ws.root, 'laru.yaml'), 'policies:\n  a11y: serious\n  cls: 0.25\n');
  assert.deepEqual(webBudget(loadWorkspace(ws.root)), { ...WEB_BUDGET, a11y: 'serious', cls: 0.25 });
  appendFileSync(join(ws.root, 'laru.yaml'), '  lcp: -1\n');
  assert.throws(() => loadWorkspace(ws.root), /policies\.lcp: a number, 0 or more/);
  const other = initWorkspace(join(makeFixture().tmp, 'ws'), { app: 'tienda' });
  appendFileSync(join(other.root, 'laru.yaml'), 'policies:\n  a11y: loud\n');
  assert.throws(() => loadWorkspace(other.root), /policies\.a11y: the highest impact allowed/);
});

test('what goes past the budget: a rule once at its worst, a vital on the step it crossed it on each page', () => {
  const issues = webIssues(steps, WEB_BUDGET);
  assert.deepEqual(issues, [
    { kind: 'a11y', rule: 'color-contrast', impact: 'critical', help: 'Elements must meet minimum color contrast ratio thresholds', nodes: 4, targets: ['.pay'], step: 1, title: 'Abrir la tienda', steps: [1, 3] },
    { kind: 'lcp', value: 3100, budget: 2500, step: 1, title: 'Abrir la tienda', steps: [1] },
    { kind: 'cls', value: 0.3, budget: 0.1, step: 2, title: 'Elegir', steps: [2, 4] },
  ], 'region is moderate (allowed); CLS crossed once on the first page and again on the receipt, worst 0.3; INP never');
  assert.equal(webIssueLine('flow:pagar', issues[0]), 'flow:pagar, step 1 «Abrir la tienda»: color-contrast (critical), Elements must meet minimum color contrast ratio thresholds; 4 element(s), first .pay; also in steps 3');
  assert.equal(webIssueLine('flow:pagar', issues[1]), 'flow:pagar, step 1 «Abrir la tienda»: LCP 3100 ms, over the budget of 2500 ms (policies.lcp)');
  assert.deepEqual(webIssues(steps, { ...WEB_BUDGET, a11y: 'none', cls: 1 }).map((i) => (i.kind === 'a11y' ? i.rule : i.kind)), ['color-contrast', 'region', 'lcp'], 'with none allowed, a moderate rule counts too');
  assert.deepEqual(webIssues(steps, { a11y: 'critical', lcp: 5000, cls: 1, inp: 1000 }), []);
  assert.deepEqual(webQualityLines(steps, WEB_BUDGET).slice(1, 4), [
    '- step 2 «Elegir»: CLS 0.15 OVER BUDGET · INP 80 ms · axe not run (the page did not change)',
    '- step 3 «Pagar»: CLS 0.3 OVER BUDGET · INP 90 ms · axe: color-contrast (critical, OVER BUDGET) on 4, first .pay',
    '- step 4 «Recibo» (loads a page): LCP 900 ms · CLS 0.12 OVER BUDGET · axe: no violations',
  ]);
});

test('across a flow\'s plays, each issue from the play it is worst in: a rule by its impact, then its elements; a vital by its value', () => {
  const story = { variant: 'tarjeta', steps: [{ n: 1, title: 'Abrir', a11y: [contrast(2)], vitals: { lcp: 2600, nav: true as const } }] };
  const cash = { variant: 'efectivo', steps: [{ n: 2, title: 'Pagar', a11y: [contrast(1, 'critical')], vitals: { lcp: 9000, nav: true as const } }] };
  const more = { variant: 'bizum', steps: [{ n: 1, title: 'Abrir', a11y: [contrast(5)] }] };
  assert.deepEqual(worstWebIssues([story, cash, more], WEB_BUDGET).map(({ issue, play }) => [issue.kind, issue.kind === 'a11y' ? issue.impact : issue.value, issue.step, play.variant]), [
    ['a11y', 'critical', 2, 'efectivo'],
    ['lcp', 9000, 2, 'efectivo'],
  ]);
  assert.deepEqual(worstWebIssues([story, more], WEB_BUDGET).map(({ issue, play }) => [issue.kind === 'a11y' && issue.nodes, play.variant]), [[5, 'bizum'], [false, 'tarjeta']], 'the same impact: the one with more elements');
});

test('a story\'s steps are findings of its flow, and its context says each step', async () => {
  const ws = initWorkspace(join(makeFixture().tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  const w = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x); assert.ok(r.ok, JSON.stringify(r.issues)); };
  w({ type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } });
  w({ type: 'module', in: 'app:tienda', title: 'Pagos', kind: 'feature', status: 'active', summary: 'Pagos.', fields: { purpose: 'Cobrar.' } });
  w({ type: 'flow', id: 'flow:pagar', in: 'mod:pagos', title: 'Pagar', status: 'active', summary: 'Se paga.', fields: { goal: 'Pagado.', actors: ['Cliente'], steps: steps.map((s) => ({ step: s.title, actor: 'Cliente', expected: 'Sigue' })) } });
  const sd = join(ws.root, '.laru', 'runs');
  mkdirSync(join(sd, '4', 'flows', 'pagar'), { recursive: true });
  writeFileSync(join(sd, 'index.jsonl'), JSON.stringify({ run: '4', flow: 'pagar', status: 'passed', at: '2026-11-20' }) + '\n');
  // a flow with Variantes, as a run keeps it: its first variant's play in trace.json, the others in variants.json
  writeFileSync(join(sd, '4', 'flows', 'pagar', 'trace.json'), JSON.stringify({ flow: 'pagar', test: 'Pagar · tarjeta', variant: 'tarjeta', status: 'passed', story: true, steps, exchanges: [] }));
  // the same page in another variant, its LCP worse: one finding each, not two, with the worst play's value
  const cash = steps.map((s) => (s.n === 1 ? { ...s, vitals: { ...s.vitals, lcp: 9000 } } : s));
  writeFileSync(join(sd, '4', 'flows', 'pagar', 'variants.json'), JSON.stringify([{ flow: 'pagar', test: 'Pagar · efectivo', variant: 'efectivo', status: 'passed', steps: cash, exchanges: [] }]));

  const f = (await computeFindings(ws, new Graph({ nodes: [], facts: [], repos: [] } as never), loadKnowledge(ws))).filter((x) => x.type === 'a11y-violation' || x.type === 'web-vital-over-budget');
  assert.deepEqual(f.map((x) => [x.key, x.severity, x.evidence]), [
    ['a11y-violation:flow:pagar:color-contrast', 'error', 'run 4 · tarjeta'],
    ['web-vital-over-budget:flow:pagar:lcp', 'warning', 'run 4 · efectivo'],
    ['web-vital-over-budget:flow:pagar:cls', 'warning', 'run 4 · tarjeta'],
  ]);
  assert.match(f[1].message, /LCP 9000 ms/);

  const k = loadKnowledge(ws);
  const web = pieceSections(ws, k, null, k.byId.get('flow:pagar')!).sections.find((s) => s.title.startsWith('Accessibility'))!;
  assert.equal(web.lines[0], '- run 4. Budget (policies in laru.yaml): axe-core impact up to moderate, LCP 2500 ms, CLS 0.1, INP 200 ms.');
  assert.match(web.lines[1], /^- step 1 «Abrir la tienda» \(loads a page\): LCP 3100 ms OVER BUDGET · CLS 0\.02 · axe: color-contrast \(serious, OVER BUDGET\) on 1, first \.pay; region \(moderate\) on 3/);
  assert.equal(web.lines.length, 5);
});
