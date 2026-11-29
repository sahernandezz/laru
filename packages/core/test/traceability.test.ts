import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, checkWorkspace, context, initWorkspace, knowledgeWrite, loadGraph, loadKnowledge, refreshMap, specPath, stateDir, traceability } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

test('the traceability matrix: each criterion and use case, the flow and the code tests that prove it, and how they last went', async () => {
  const fx = makeFixture();
  // tests that name what they prove, in Java (a method's name, a @DisplayName, with digits and acronyms), JavaScript (an `it`)
  // and Python (a function)
  const push = (name: string, url: string, files: Record<string, string>) => {
    const seed = join(fx.tmp, 'seed', name);
    fx.write(seed, files);
    fx.sh(seed, 'add', '-A');
    fx.sh(seed, 'commit', '--quiet', '-m', 'tests');
    fx.sh(seed, 'push', '--quiet', url.replace('file://', ''), 'main');
  };
  push('billing', fx.billingUrl, { 'api/src/test/java/acme/RefundLinesTest.java': 'class RefundLinesTest {\n  @Test @DisplayName("Devolver una línea de dos reembolsa solo esa") void oneLine() {}\n  @Test void rechazaUnaDevolucionDeUnPedidoSinPagar() {}\n  @Test void responde404CuandoElPedidoNoExiste() {}\n  @Test void avisaPorSMSAlCliente() {}\n}\n' });
  push('portal', fx.portalUrl, { 'test/refunds.test.ts': "it('pide una devolución desde el portal', () => {});\n", 'tests/test_refunds.py': 'def test_consultar_el_estado():\n    pass\n' });
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await addRepo(ws, fx.portalUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (input: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, input, g); assert.ok(r.ok, JSON.stringify(r.issues)); };
  const flow = (title: string, spec: boolean) => {
    w({ type: 'flow', in: 'mod:devoluciones', title, status: 'active', summary: `${title}, de punta a punta.`, fields: { goal: 'g', actors: ['Cliente'], steps: [{ step: 's', actor: 'Cliente', expected: 'e' }] } });
    if (spec) { const f = loadKnowledge(ws).pieces.find((p) => p.title === title)!; writeFileSync(join(ws.root, specPath(f)), `test('${title}', async () => {});\n`); }
  };
  w({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } });
  w({ type: 'module', in: 'app:comercio', title: 'Devoluciones', kind: 'feature', status: 'active', summary: 'Devolver un pedido pagado.', anchors: ['billing:api/src/main/java/acme/**', 'portal:src/**'], fields: {
    purpose: 'El cliente devuelve un pedido.',
    usecases: [{ case: 'Pide una devolución', actor: 'Cliente', flow: 'flow:pedir-devolucion' }, { case: 'Rechaza una devolución de un pedido sin pagar', actor: 'Soporte' }, { case: 'Consultar el estado', actor: 'Cliente' },
      { case: 'Pagar', actor: 'Cliente' }, { case: 'Responde 404 cuando el pedido no existe', actor: 'Cliente' }, { case: 'Avisa por SMS al cliente', actor: 'Soporte' }],
    acceptance: ['Un reembolso nunca supera lo pagado'],
  } });
  flow('Pedir devolución', true);
  flow('Devolver parte', true);
  flow('Ver reembolso', false);
  const spec = (title: string, status: string, criterion: string, flowId: string) => w({ type: 'specification', in: 'mod:devoluciones', title, status, summary: `${title}, en una Spec.`, fields: { goal: 'g', changes: [{ piece: 'mod:devoluciones', change: 'c' }], acceptance: [{ criterion, flow: flowId }] } });
  spec('Devolución parcial', 'active', 'Devolver una línea de dos reembolsa solo esa', 'flow:devolver-parte');
  spec('Ver lo devuelto', 'active', 'El cliente ve lo que se le devuelve', 'flow:ver-reembolso');
  spec('Devolución en tienda', 'draft', 'Se devuelve en la tienda', 'flow:devolver-parte');

  // the code tests' newest report: the Java ones by Maven's surefire, beside the code
  const reports = join(ws.checkouts.billing, 'api', 'target', 'surefire-reports');
  mkdirSync(reports, { recursive: true });
  writeFileSync(join(reports, 'TEST-acme.RefundLinesTest.xml'), '<testsuite name="acme.RefundLinesTest"><testcase classname="acme.RefundLinesTest" name="oneLine"/><testcase classname="acme.RefundLinesTest" name="rechazaUnaDevolucionDeUnPedidoSinPagar"><failure message="expected 409"/></testcase><testcase classname="acme.RefundLinesTest" name="responde404CuandoElPedidoNoExiste"/><testcase classname="acme.RefundLinesTest" name="avisaPorSMSAlCliente"/></testsuite>');
  const runs = join(stateDir(ws), 'runs');
  mkdirSync(runs, { recursive: true });
  const ran = (...lines: Array<[string, string]>) => writeFileSync(join(runs, 'index.jsonl'), lines.map(([f, status], i) => `${JSON.stringify({ run: String(i + 1), flow: f, status, at: new Date().toISOString() })}\n`).join(''));
  ran(['pedir-devolucion', 'passed']);

  const rows = () => traceability(ws, loadKnowledge(ws));
  const of = (criterion: string) => rows().find((r) => r.criterion === criterion)!;
  assert.deepEqual(rows().map((r) => [r.piece, r.from, r.status]), [
    ['mod:devoluciones', 'acceptance', 'no-flow'],
    ['mod:devoluciones', 'usecases', 'proven'],
    ['mod:devoluciones', 'usecases', 'failing'],
    ['mod:devoluciones', 'usecases', 'not-run'],
    ['mod:devoluciones', 'usecases', 'no-flow'],
    ['mod:devoluciones', 'usecases', 'proven'],
    ['mod:devoluciones', 'usecases', 'proven'],
    ['sp:devolucion-en-tienda', 'acceptance', 'not-run'],
    ['sp:devolucion-parcial', 'acceptance', 'not-run'],
    ['sp:ver-lo-devuelto', 'acceptance', 'no-spec'],
  ]);
  assert.deepEqual([of('Pide una devolución').run, of('Pide una devolución').tests?.map((t) => [t.file, t.status])], ['1', [['portal:test/refunds.test.ts', 'not-run']]], 'proven by its flow, and the JavaScript test that names it has no report');
  assert.deepEqual(of('Rechaza una devolución de un pedido sin pagar').tests?.map((t) => [t.name, t.status]), [['rechazaUnaDevolucionDeUnPedidoSinPagar', 'failed']], 'no flow, and the Java method that names it fails');
  assert.deepEqual(of('Consultar el estado').tests?.map((t) => t.file), ['portal:tests/test_refunds.py'], 'a Python test names it and has not run');
  assert.equal(of('Pagar').tests, undefined, 'a test that only has its word inside (…SinPagar) is about something else');
  assert.deepEqual([of('Responde 404 cuando el pedido no existe'), of('Avisa por SMS al cliente')].map((r) => r.tests?.map((t) => [t.name, t.status])), [[['responde404CuandoElPedidoNoExiste', 'passed']], [['avisaPorSMSAlCliente', 'passed']]], 'a name with digits and acronyms names it too');
  assert.equal(of('Un reembolso nunca supera lo pagado').reason?.key, 'criterion-no-flow');
  const parcial = of('Devolver una línea de dos reembolsa solo esa');
  assert.deepEqual([parcial.reason?.key, parcial.tests?.map((t) => [t.name, t.status])], ['flow-not-run', [['Devolver una línea de dos reembolsa solo esa', 'passed']]], 'a Spec is proven by its flow: a test that names it and passes does not do it alone');

  // check warns of an active Spec's criterion its flow does not prove yet, and of nothing it already says
  const unproven = async () => (await checkWorkspace(ws, g)).issues.filter((i) => i.key === 'criterion-unproven').map((i) => [i.id, i.params?.why]);
  assert.deepEqual(await unproven(), [['sp:devolucion-parcial', 'flow-not-run']], 'not the draft one, nor the one whose flow has no spec (flow-spec-missing says it)');
  ran(['pedir-devolucion', 'passed'], ['devolver-parte', 'failed']);
  assert.equal(of('Devolver una línea de dos reembolsa solo esa').status, 'failing');
  assert.deepEqual(await unproven(), [['sp:devolucion-parcial', 'flow-failed']]);
  ran(['pedir-devolucion', 'passed'], ['devolver-parte', 'passed']);
  assert.equal(of('Devolver una línea de dos reembolsa solo esa').status, 'proven');
  assert.deepEqual(await unproven(), []);

  // the application's context says it, budgeted: how many of each, then what is not proven, failing first
  const app = context(loadGraph(ws), ws, 'app:comercio');
  assert.match(app, /- 10 criteria and use cases: 1 failing, 1 not run, 1 whose flow has no spec, 2 with no flow, 5 proven/);
  assert.ok(app.indexOf('- failing mod:devoluciones «Rechaza') < app.indexOf('- not-run mod:devoluciones «Consultar el estado»'), app);
});
