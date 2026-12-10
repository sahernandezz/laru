import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  addRepo, checkDigest, checkWorkspace, context, coverage, docsTree, freshness, initWorkspace, knowledgeShape, knowledgeWrite, loadGraph, loadKnowledge, parsePiece, specPath, specProgress, stateDir, testPlanContrast, pieceCoverageIn, todoOf,
  E2E_GUIDE, E2E_RULES, Graph, PIECE_TYPES, documentNote, refreshMap, terraformOf, withTerraform, renderPiece, sheetNote, STANDARD, syncRepos, validatePiece, verifyPiece, type FieldValue, type Piece,
} from '../src/index.ts';
import { EXAMPLE_ES } from '../src/knowledge/standard-es.ts';
import { makeFixture } from './fixture.ts';

test('every piece of the standard: its example validates and its Markdown reads back byte for byte', () => {
  assert.equal(PIECE_TYPES.length, 26);
  const examples = PIECE_TYPES.map((t): Piece => {
    const e = STANDARD[t].example;
    return { id: `${STANDARD[t].prefix}:example`, type: t, kind: e.kind, title: e.title, status: e.status, summary: e.summary, anchors: e.anchors, meta: e.meta as Piece['meta'], relations: e.relations as Piece['relations'], fields: e.fields as Record<string, FieldValue> };
  });
  const refs = new Set(['svc:shop-api', 'mod:returns', 'proc:order-to-cash', 'dec:refunds-are-asynchronous', 'flow:return-a-paid-order']);
  for (const p of examples) {
    const issues = validatePiece(p, { exists: (id) => refs.has(id), resolveAnchor: () => ['some/file'] });
    assert.deepEqual(issues, [], `${p.type}: ${JSON.stringify(issues)}`);
    for (const lang of ['en', 'es'] as const) {
      const md = renderPiece(p, lang);
      const back = parsePiece(md);
      assert.deepEqual(back.issues, [], `${p.type}/${lang}`);
      assert.equal(renderPiece(back.piece!, lang), md, `${p.type}/${lang} round trip`);
    }
  }
});

test('the Spanish worked examples and hints: every type has them, they validate and they score 100', () => {
  const refs = new Set(['svc:shop-api', 'mod:returns', 'proc:order-to-cash', 'dec:refunds-are-asynchronous', 'flow:return-a-paid-order']);
  for (const t of PIECE_TYPES) {
    assert.ok(EXAMPLE_ES[t], `${t} has a Spanish example`);
    const e = { ...STANDARD[t].example, ...EXAMPLE_ES[t] };
    const p: Piece = { id: `${STANDARD[t].prefix}:ejemplo`, type: t, kind: e.kind, title: e.title, status: e.status, summary: e.summary, anchors: e.anchors, meta: e.meta as Piece['meta'], relations: e.relations as Piece['relations'], fields: e.fields as Record<string, FieldValue> };
    assert.deepEqual(validatePiece(p, { exists: (id) => refs.has(id), resolveAnchor: () => ['some/file'] }), [], t);
    assert.equal(documentNote(p).score, 100, t);
    assert.deepEqual(Object.keys(EXAMPLE_ES[t].fields).sort(), Object.keys(STANDARD[t].example.fields).sort(), `${t}: the same sections as the English one`);
    for (const f of STANDARD[t].fields) assert.ok(f.hintEs, `${t}.${f.name} has its hint in Spanish`);
    for (const m of STANDARD[t].meta ?? []) assert.ok(m.hintEs, `${t}.meta.${m.name} has its hint in Spanish`);
  }
});

test('the document note: a worked example is 100, an empty required section lowers it and says what is owed', () => {
  for (const t of PIECE_TYPES) {
    const e = STANDARD[t].example;
    const p: Piece = { id: `${STANDARD[t].prefix}:x`, type: t, kind: e.kind, title: e.title, status: e.status, summary: e.summary, relations: e.relations as Piece['relations'], fields: e.fields as Record<string, FieldValue> };
    assert.equal(documentNote(p).score, 100, t);
  }
  const mod: Piece = { id: 'mod:x', type: 'module', kind: 'feature', title: 'X', status: 'active', summary: 'x', fields: { purpose: 'p' } };
  const n = documentNote(mod);
  assert.ok(n.score < 50);
  assert.ok(n.owed.some((o) => o.key === 'diagram-missing' && o.at === 'fields.built'));
  assert.ok(n.owed.some((o) => o.key === 'summary-short'));
});

test('positions in errors, and a field-by-field shape for the AI', () => {
  const p: Piece = { id: 'proc:x', type: 'process', kind: 'process', title: 'X', status: 'active', summary: 'x', fields: { goal: 'g', actors: ['a'], steps: [{ step: 's', actor: 'a', service: 'svc:billing' }, { step: '', actor: 'a' }] } };
  const issues = validatePiece(p, { exists: (id) => id === 'svc:billing-api', suggest: () => ['svc:billing-api'] });
  assert.deepEqual(issues.map((i) => `${i.at}:${i.key}`), ['fields.steps[0].service:unknown-ref', 'fields.steps[1].step:required', 'fields.flow:required']);
  assert.equal(issues.find((i) => i.key === 'fields.flow:required'.split(':')[1] && i.at === 'fields.flow')?.level, 'warning', 'an empty required section warns, it does not block');
  assert.match(issues[0].message, /did you mean svc:billing-api/);
});

test('the documentation model over a real workspace', async (t) => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await addRepo(ws, fx.portalUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (input: Parameters<typeof knowledgeWrite>[1]) => knowledgeWrite(ws, input, g);

  await t.test('the folder is the containment, and headings follow the docs language', () => {
    assert.ok(w({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }).ok);
    const area = w({ type: 'module', in: 'app:comercio', title: 'Pagos', kind: 'area', status: 'active', summary: 'Cobros y devoluciones.', fields: { purpose: 'Todo lo que mueve dinero.' } });
    assert.ok(area.ok, JSON.stringify(area.issues));
    const feat = w({ type: 'module', in: 'mod:pagos', title: 'Devoluciones', kind: 'feature', status: 'active', summary: 'Devolver un pedido pagado.', anchors: ['billing:api/src/main/java/acme/RefundResource.java'], fields: { purpose: 'El cliente devuelve un pedido.' } });
    assert.equal(feat.path, 'docs/modules/pagos/modules/devoluciones/module.md');
    const md = readFileSync(join(ws.root, feat.path!), 'utf8');
    assert.match(md, /## Qué hace/);
    assert.match(md, /verified:\n {2}fingerprint: [0-9a-f]{12}/);
    const k = loadKnowledge(ws);
    assert.equal(k.byId.get('mod:devoluciones')!.parent, 'mod:pagos');
    assert.deepEqual(k.issues, []);
  });

  await t.test("Laru's e2e standard: the application's first write brings its guide, and the tester reads the rules", () => {
    const guide = loadKnowledge(ws).byId.get(E2E_GUIDE.id)!;
    assert.equal(guide.path, 'docs/guides/flujos-e2e.md');
    assert.deepEqual(guide.fields.steps, E2E_RULES);
    assert.match(readFileSync(join(ws.root, guide.path), 'utf8'), /## Cuando falla/);
    assert.ok(readFileSync(join(ws.root, '.claude', 'agents', 'tester.md'), 'utf8').includes(`- ${E2E_RULES[0]}`));
    assert.deepEqual(knowledgeShape(ws, 'flow')!.standard, { guide: E2E_GUIDE.id, rules: E2E_RULES });
  });

  await t.test('a broken write never reaches disk; what only departs from the standard is a warning', () => {
    const before = readdirSync(join(ws.root, 'docs', 'modules', 'pagos', 'modules', 'devoluciones'));
    const r = w({ type: 'contract', in: 'mod:devoluciones', title: 'API', summary: '', fields: { purpose: 'p', operations: [{ method: 'FETCH', path: '/refunds', service: 'svc:nope' }] } });
    assert.equal(r.ok, false);
    assert.deepEqual(r.issues.filter((i) => i.level === 'error').map((i) => i.at), ['summary'], 'an empty summary breaks it');
    assert.deepEqual(r.issues.filter((i) => i.level === 'warning' && i.at.startsWith('fields.operations')).map((i) => i.at), ['fields.operations[0].method', 'fields.operations[0].service', 'fields.operations[0].summary', 'fields.operations[0].request', 'fields.operations[0].response'], 'an unknown method or service, and what an operation does not say, is said, not refused');
    assert.deepEqual(readdirSync(join(ws.root, 'docs', 'modules', 'pagos', 'modules', 'devoluciones')), before);
    const said = (x: ReturnType<typeof w>) => x.issues.filter((i) => i.level === 'warning').map((i) => i.key);
    assert.ok(said(w({ type: 'infrastructure', in: 'mod:devoluciones', title: 'R', summary: '', fields: { envs: [{ env: 'local', purpose: 'p' }] } })).includes('wrong-parent'));
    assert.ok(said(w({ type: 'convention', in: 'mod:pagos', title: 'N', summary: '', anchors: ['billing:nothing/here/**'], fields: {} })).includes('anchor-empty'), 'code not on the reference branch yet');
  });

  await t.test('a contract is contrasted with the extracted endpoints, in both directions', () => {
    const r = w({ type: 'contract', in: 'mod:devoluciones', title: 'API de devoluciones', summary: 'Lo que llama el portal.', fields: { purpose: 'Pedir devoluciones.', operations: [{ method: 'POST', path: '/refunds', service: 'svc:billing-api' }, { method: 'GET', path: '/refunds/{id}', service: 'svc:billing-api' }] } });
    assert.ok(r.ok, JSON.stringify(r.issues));
    const k = loadKnowledge(ws);
    const design = coverage(ws, k, g, k.byId.get('mod:devoluciones')!).find((c) => c.stage === 'design')!;
    assert.equal(design.state, 'part');
    assert.deepEqual(design.reasons.map((x) => x.key), ['contract-missing-in-code']);
    assert.equal(design.reasons[0].params?.op, 'GET /refunds/{id}');
  });

  await t.test('an accepted decision is not edited', () => {
    const d = { type: 'decision' as const, in: 'mod:pagos', title: 'Reembolso asíncrono', status: 'accepted', summary: 'Por cola.', fields: { context: 'c', decision: 'd', alternatives: [{ option: 'o', 'why-not': 'w' }], tradeoffs: 't' } };
    assert.ok(w(d).ok);
    assert.equal(w({ ...d, fields: { ...d.fields, decision: 'otra' } }).issues.find((i) => i.level === 'error')?.key, 'immutable');
  });

  await t.test('decisions are numbered in order, never reused, and the number survives a rewrite', () => {
    const d = { type: 'decision' as const, in: 'mod:pagos', title: 'Segunda', status: 'proposed', summary: 'Otra.', fields: { context: 'c', decision: 'd', alternatives: [{ option: 'o', 'why-not': 'w' }], tradeoffs: 't' } };
    const num = (id: string) => loadKnowledge(ws).byId.get(id)?.meta?.number;
    assert.equal(num('dec:reembolso-asincrono'), 'DEC-0001');
    const r1 = w(d);
    assert.ok(r1.ok, JSON.stringify(r1.issues));
    assert.equal(num('dec:segunda'), 'DEC-0002');
    assert.ok(w({ ...d, summary: 'Otra, reescrita.' }).ok);
    assert.equal(num('dec:segunda'), 'DEC-0002');
    assert.equal(w({ ...d, title: 'Tercera', meta: { number: 'DEC-0001' } }).issues.find((i) => i.level === 'error')?.key, 'duplicate-number');
  });

  await t.test('an accepted decision keeps what it decided, keeps up with where it stands, and a new one supersedes it in one write', () => {
    const id = 'dec:reembolso-asincrono';
    const d = { type: 'decision' as const, id, title: 'Reembolso asíncrono', summary: 'Por cola.', fields: { context: 'c', decision: 'd', alternatives: [{ option: 'o', 'why-not': 'w' }], tradeoffs: 't' } };
    const wrong = (r: ReturnType<typeof w>) => r.issues.filter((i) => i.level === 'error').map((i) => `${i.at}:${i.key}`);
    const now = (x: string) => loadKnowledge(ws).byId.get(x)!;
    // where it stands today changes: its compliance, relations and owner; the status, left out, stays
    assert.deepEqual(wrong(w({ ...d, owner: 'pagos', relations: { relates_to: ['mod:devoluciones'] }, fields: { ...d.fields, compliance: 'Lo cumple RefundResource.' } })), []);
    assert.deepEqual([now(id).status, now(id).fields.compliance], ['accepted', 'Lo cumple RefundResource.']);
    assert.deepEqual(wrong(knowledgeWrite(ws, { ...d, fields: { ...d.fields, decision: ' d\n', alternatives: [{ 'why-not': 'w', option: 'o ' }] } }, g, { dryRun: true })), [], 'spacing and column order are not a change');
    // what it decided does not change, nor does it go back
    assert.deepEqual(wrong(w({ ...d, fields: { ...d.fields, decision: 'otra' } })), ['fields.decision:immutable']);
    assert.deepEqual(wrong(w({ ...d, title: 'Reembolso en línea' })), ['title:immutable']);
    assert.deepEqual(wrong(w({ ...d, status: 'rejected' })), ['status:immutable']);
    // reopened, it changes; accepted again, it keeps what it decided now
    const fixed = { ...now(id).fields, tradeoffs: 't, corregido' };
    assert.deepEqual(wrong(w({ ...d, status: 'proposed', fields: fixed })), []);
    assert.deepEqual(wrong(w({ ...d, status: 'accepted', fields: fixed })), []);
    assert.deepEqual(wrong(w({ ...d, fields: { ...fixed, tradeoffs: 't' } })), ['fields.tradeoffs:immutable']);
    // a section it left empty is filled, once
    const sin = { type: 'decision' as const, in: 'mod:pagos', title: 'Cobros idempotentes', status: 'accepted', summary: 'Una clave por cobro.', fields: { context: 'c', decision: 'd', alternatives: [{ option: 'o', 'why-not': 'w' }] } };
    assert.deepEqual(wrong(w(sin)), []);
    assert.deepEqual(wrong(w({ ...sin, fields: { ...sin.fields, tradeoffs: 'Guardar las claves.' } })), []);
    assert.deepEqual(wrong(w({ ...sin, fields: { ...sin.fields, tradeoffs: 'Otra cosa.' } })), ['fields.tradeoffs:immutable']);
    // the one that supersedes it: proposed, the old one still rules; accepted, the old one is superseded, as it was
    const nueva = { type: 'decision' as const, in: 'mod:pagos', title: 'Reembolso en línea', status: 'proposed', summary: 'Sin cola.', meta: { supersedes: id }, fields: { context: 'c2', decision: 'd2', alternatives: [{ option: 'o', 'why-not': 'w' }], tradeoffs: 't2' } };
    assert.equal(w(nueva).superseded, undefined);
    assert.equal(now(id).status, 'accepted');
    const r = w({ ...nueva, status: 'accepted' });
    assert.deepEqual([wrong(r), r.superseded], [[], [id]]);
    assert.deepEqual([now(id).status, now(id).fields.decision, now(id).fields.compliance, now(id).meta?.number], ['superseded', 'd', 'Lo cumple RefundResource.', 'DEC-0001']);
  });

  await t.test('conventions are inherited and checked against the code they rule', async () => {
    assert.ok(w({ type: 'convention', in: 'app:comercio', title: 'Sin System.out', summary: 'Se registra con el logger.', fields: { rule: 'Nada de System.out.', rationale: 'Se pierde.', good: '`log.info(...)`', check: ['forbid: System\\.out\\.print'] } }).ok);
    const check = await checkWorkspace(ws, g);
    assert.ok(!check.issues.some((i) => i.level === 'error'), JSON.stringify(check.issues.filter((i) => i.level === 'error')));
    assert.ok(!check.issues.some((i) => i.key === 'convention-violated'));
  });

  await t.test('a specification says where it stands from what proves it: not started, being built, done', () => {
    const sp = w({ type: 'specification', in: 'mod:devoluciones', title: 'Devolución parcial', status: 'active', summary: 'Devolver solo algunas líneas de un pedido pagado.', fields: {
      goal: 'Un cliente devuelve parte de un pedido y recupera solo lo que devuelve.',
      changes: [{ piece: 'mod:devoluciones', change: 'Una devolución nombra las líneas que se lleva' }, { piece: 'flow:devolver-parte', change: 'El recorrido nuevo' }],
      acceptance: [{ criterion: 'Devolver una línea de dos reembolsa solo esa', flow: 'flow:devolver-parte' }],
    } });
    assert.ok(sp.ok, JSON.stringify(sp.issues));
    assert.ok(sp.issues.some((i) => i.key === 'unknown-ref' && i.level === 'warning'), 'a piece still to write is a warning: the specification is written first');
    const at = () => { const k = loadKnowledge(ws); return specProgress(ws, k, k.byId.get('sp:devolucion-parcial')!); };
    const keys = () => at().reasons.map((r) => r.key);
    assert.equal(at().state, 'pending');
    assert.deepEqual(keys(), ['flow-missing', 'piece-missing']);

    const fl = w({ type: 'flow', in: 'mod:devoluciones', title: 'Devolver parte', status: 'active', summary: 'Un cliente devuelve una línea de dos.', fields: { goal: 'Solo vuelve el dinero de lo devuelto.', actors: ['Cliente'], steps: [{ step: 'Devuelve una línea', actor: 'Cliente', expected: 'Ve el reembolso de esa línea' }] } });
    assert.ok(fl.ok, JSON.stringify(fl.issues));
    assert.equal(at().state, 'pending', 'a flow with no spec proves nothing yet');
    assert.deepEqual(keys(), ['flow-no-spec']);
    const flow = loadKnowledge(ws).byId.get('flow:devolver-parte')!;
    writeFileSync(join(ws.root, specPath(flow)), "test('Devolver parte', async () => {});\n");
    assert.equal(at().state, 'building');
    assert.deepEqual(keys(), ['flow-not-run']);

    const runs = join(stateDir(ws), 'runs');
    mkdirSync(runs, { recursive: true });
    const ran = (status: string, when: Date) => writeFileSync(join(runs, 'index.jsonl'), `${JSON.stringify({ run: '7', flow: 'devolver-parte', status, at: when.toISOString() })}\n`);
    ran('failed', new Date());
    assert.deepEqual(keys(), ['flow-failed']);
    ran('passed', new Date(Date.now() - 3_600_000));
    assert.deepEqual(keys(), ['flow-passed-before'], 'a pass from before the specification or its flow last changed proves nothing of it');
    ran('passed', new Date());
    assert.equal(at().state, 'done');
    assert.deepEqual(keys(), ['spec-done']);
    assert.match(context(g, ws, 'sp:devolucion-parcial'), /- done — Its criterion is proven by a flow that passed/);
    assert.match(context(g, ws, 'mod:devoluciones'), /sp:devolucion-parcial \[specification, active, done\]/, 'its module lists it with where it stands');
  });

  await t.test('changing anchored code marks the piece stale in under five seconds', async () => {
    const seed = join(fx.tmp, 'seed', 'billing');
    const t0 = performance.now();
    fx.write(seed, { 'api/src/main/java/acme/RefundResource.java': '@Path("/refunds")\npublic class RefundResource {\n  @POST public Response create(RefundRequest r) { System.out.println(r); return null; }\n}' });
    fx.sh(seed, 'commit', '--quiet', '-am', 'print');
    fx.sh(seed, 'push', '--quiet', fx.billingUrl.replace('file://', ''), 'main');
    await syncRepos(ws);
    await refreshMap(ws);
    const k = loadKnowledge(ws);
    assert.equal(freshness(ws, k.byId.get('mod:devoluciones')!), 'stale');
    const ms = performance.now() - t0;
    assert.ok(ms < 5000, `${ms} ms`);
    const check = await checkWorkspace(ws, loadGraph(ws));
    assert.deepEqual(check.stale, ['mod:devoluciones']);
    const progress = specProgress(ws, k, k.byId.get('sp:devolucion-parcial')!);
    assert.deepEqual([progress.state, progress.reasons.map((r) => r.key)], ['building', ['piece-stale']], 'its flow passed, and the module it changes no longer says what the code does');
    assert.ok(check.issues.some((i) => i.key === 'convention-violated' && /RefundResource\.java:3/.test(i.message)), 'the new System.out breaks the inherited convention');
    assert.ok(verifyPiece(ws, 'mod:devoluciones').ok);
    assert.equal(freshness(ws, loadKnowledge(ws).byId.get('mod:devoluciones')!), 'fresh');
  });

  await t.test('a file typed by hand in the wrong place is reported, not dropped', async () => {
    writeFileSync(join(ws.root, 'docs', 'modules', 'pagos', 'stray.md'), '# hola');
    const check = await checkWorkspace(ws, g);
    assert.ok(check.issues.some((i) => i.key === 'misplaced' && i.path.endsWith('stray.md')));
    assert.ok(existsSync(join(ws.root, 'docs', 'modules', 'pagos', 'stray.md')));
  });

  await t.test('the shape the AI reads has the docs-language headings and a worked example', () => {
    const shape = knowledgeShape(ws, 'flow')!;
    assert.equal(shape.fields.find((f) => f.name === 'steps')!.heading, 'Pasos');
    assert.match(shape.example!.markdown, /\| Tipo \|[\s\S]*\| validation \|/, 'a validation is a step of the story');
    assert.equal(shape.folder, 'flows/<slug>/flow.md');
  });

  await t.test('a contract says of each operation what it is for, takes and answers, and its write names the endpoints its services still owe', async () => {
    const now = loadGraph(ws);
    const op = { method: 'POST', path: '/refunds', service: 'svc:billing-api', summary: 'Pedir el reembolso de un pedido pagado', request: 'Cuerpo `RefundRequest`: `{ orderId, amount }`', response: '200 con el reembolso pendiente' };
    const input = { type: 'contract' as const, in: 'mod:devoluciones', title: 'API de reembolsos', summary: 'Lo que llama el portal para reembolsar un pedido pagado.', fields: { purpose: 'El portal pide el reembolso de un pedido.', auth: 'El token del cliente.', operations: [op], errors: [{ status: '409', when: 'El pedido ya se reembolsó', operation: 'POST /refunds' }] } };
    const r = knowledgeWrite(ws, input, now);
    assert.ok(r.ok, JSON.stringify(r.issues));
    assert.equal(r.note!.items.find((i) => i.key === 'operation-detail')?.ok, true);
    const owed = r.issues.find((i) => i.key === 'service-endpoints-uncovered');
    assert.deepEqual([owed?.level, owed?.params?.service, owed?.params?.endpoints], ['warning', 'svc:billing-api', 'GET /orders/{id}/payment'], 'the other endpoint of its service, still in no contract');
    // an operation that does not say what it takes is a name, not a contract: the note says which
    const bare = documentNote({ id: 'ctr:x', status: 'active', ...input, fields: { ...input.fields, operations: [{ ...op, request: ' ' }] } });
    assert.deepEqual(bare.owed.filter((i) => i.key === 'operation-detail').map((i) => i.params?.operations), ['POST /refunds']);
    // nor is an event that does not say what it is for
    const mute = documentNote({ id: 'ctr:x', status: 'active', ...input, fields: { ...input.fields, events: [{ topic: 'refunds', direction: 'publishes', service: 'svc:billing-api', payload: '`RefundIssued`' }] } });
    assert.deepEqual(mute.owed.filter((i) => i.key === 'event-detail').map((i) => i.params?.events), ['refunds']);
    // check says it per service, and the service's sheet owes it
    const check = await checkWorkspace(ws, now);
    const billing = check.issues.find((i) => i.key === 'endpoint-without-contract' && i.id === 'svc:billing-api');
    assert.equal(billing?.params?.endpoints, 'GET /orders/{id}/payment');
    assert.equal(billing?.block, 'contrast');
    assert.ok(knowledgeWrite(ws, { type: 'service', in: 'app:comercio', id: 'svc:billing-api', title: 'billing-api', summary: 'Cobra los pedidos y devuelve el dinero de las devoluciones.', fields: { responsibility: 'Los cobros.' } }, now).ok);
    const item = sheetNote(ws, loadKnowledge(ws), now, loadKnowledge(ws).byId.get('svc:billing-api')!).items.find((i) => i.key === 'endpoint-contracts');
    assert.deepEqual([item?.ok, item?.params?.missing, item?.params?.endpoints], [false, 1, 2]);
  });

  await t.test('every project, service, store and external system of the map is a piece to write: check and the tree say which are left', async () => {
    const now = loadGraph(ws);
    const owed = async () => (await checkWorkspace(ws, now)).issues.filter((i) => i.key === 'undocumented');
    const before = await owed();
    const billing = before.find((i) => i.id === 'repo:billing');
    assert.deepEqual([billing?.level, billing?.params?.type, billing?.block], ['warning', 'project', 'contrast'], JSON.stringify(before));
    assert.ok(!before.some((i) => i.id === 'svc:billing-api'), 'a service with its piece owes nothing');
    assert.match(docsTree(ws, now), /Not documented yet[^\n]*\n(.*\n)*  repo:billing \(project\)/);
    // the agent's list of what documenting the application still owes, by section of Laru
    const todo = todoOf(await checkWorkspace(ws, now), now, loadKnowledge(ws));
    assert.match(todo, /## Projects «Proyectos»\n- repo:billing: knowledge_write type project, id repo:billing/);
    assert.match(todo, /## Contracts «Interfaces»\n- svc:billing-api: /, 'what check owes as a warning is on it too');
    assert.match(todo, /Done only when this says nothing is left/);
    assert.ok(knowledgeWrite(ws, { type: 'project', in: 'app:comercio', id: 'repo:billing', title: 'billing', summary: 'El código de los cobros.', fields: { responsibility: 'Cobrar y devolver.' } }, now).ok);
    assert.ok(!(await owed()).some((i) => i.id === 'repo:billing'), 'written, it is no longer owed');
    assert.doesNotMatch(todoOf(await checkWorkspace(ws, now), now, loadKnowledge(ws)), /repo:billing/);
  });

  await t.test('the infrastructure piece lives beside what the repos say: what their Terraform deploys and where their pipelines deliver', async () => {
    const repo = ws.checkouts.billing;
    mkdirSync(join(repo, 'infra'), { recursive: true });
    writeFileSync(join(repo, 'infra', 'main.tf'), 'resource "aws_db_instance" "billing" {\n  engine = "postgres"\n}\n');
    mkdirSync(join(repo, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(repo, '.github', 'workflows', 'deploy.yml'), 'on: push\njobs:\n  ship:\n    environment: staging\n    runs-on: ubuntu-latest\n    steps:\n      - run: helm upgrade billing ./chart\n');
    const r = w({ type: 'infrastructure', in: 'app:comercio', title: 'Producción', summary: 'Dónde corre el cobro en producción.', fields: { envs: [{ env: 'prod', purpose: 'Clientes' }], observability: 'Logs en CloudWatch.' } });
    assert.ok(r.ok, JSON.stringify(r.issues));
    const said = context(g, ws, 'infra:produccion');
    assert.match(said, /## Deployed, as the Terraform of the repos declares it \(diagram: deployment\) \(1\)\n- aws_db_instance\.billing \(RDS, postgres\) in billing:infra\/main\.tf:1\n/);
    // read into the map, each resource says the node it is
    assert.match(context(new Graph(withTerraform(structuredClone(g.map), terraformOf(ws))), ws, 'infra:produccion'), /- aws_db_instance\.billing \(RDS, postgres\) in billing:infra\/main\.tf:1 → ds:\S+\n/);
    assert.match(said, /- billing:\.github\/workflows\/deploy\.yml \(github, on push\): ship \[deploy\] → staging/);
    assert.match(said, /- A pipeline deploys to staging, and this piece does not name it/);
    assert.match(said, /- prod is among its environments and no pipeline of the repos deploys it/);
    const warned = (await checkWorkspace(ws, loadGraph(ws))).issues.filter((i) => i.key === 'pipeline-env-undocumented');
    assert.deepEqual(warned.map((i) => [i.id, i.params?.env, i.block]), [['infra:produccion', 'staging', 'contrast']]);
  });

  await t.test('a test plan is set against what proves it: the tests of its target, its flows and its coverage against its minimum', async () => {
    const jacoco = join(ws.checkouts.billing, 'api', 'target', 'site', 'jacoco');
    mkdirSync(jacoco, { recursive: true });
    writeFileSync(join(jacoco, 'jacoco.xml'), '<report><package name="acme"><sourcefile name="RefundResource.java"><line nr="3" mi="0" ci="2"/><line nr="4" mi="3" ci="0"/><counter type="LINE" missed="1" covered="1"/></sourcefile></package></report>');
    const r = w({ type: 'test-plan', in: 'mod:devoluciones', title: 'Pruebas de devoluciones', summary: 'Qué se prueba de las devoluciones y a qué nivel.', fields: { strategy: 'El flujo carga con el peso.', environments: 'Local.', criteria: 'Todo pasa.', scope: [{ target: 'mod:devoluciones', levels: 'unitaria, integración, contrato y e2e', minimum: '80 %' }, { target: 'mod:nada', levels: 'e2e' }] } });
    assert.ok(r.ok, JSON.stringify(r.issues));
    const k = loadKnowledge(ws), [row, unknown] = testPlanContrast(ws, k, g, k.byId.get('tp:pruebas-de-devoluciones')!);
    assert.deepEqual([row.levels, row.found, row.missing], [['unit', 'integration', 'contract', 'e2e'], { unit: 0, integration: 2, contract: 0, e2e: 1 }, ['unit', 'contract']], 'its @QuarkusTest is integration, its flow is e2e');
    assert.deepEqual([row.coverage, row.minimum, row.below], [{ covered: 1, total: 2 }, 80, true], 'the lines of its anchored code its tests run, from JaCoCo');
    assert.deepEqual(pieceCoverageIn(ws, k, g, k.byId.get('mod:devoluciones')!).measured, ['api'], 'the folder of its code a report counts');
    assert.equal(unknown.unknown, true);
    const said = (await checkWorkspace(ws, loadGraph(ws))).issues.filter((i) => i.id === 'tp:pruebas-de-devoluciones' && /^test-plan-/.test(i.key)).map((i) => `${i.key} ${i.params?.level ?? `${i.params?.got}<${i.params?.want}`}`);
    assert.deepEqual(said, ['test-plan-level-missing unit', 'test-plan-level-missing contract', 'test-plan-below-minimum 50<80']);
    assert.match(context(g, ws, 'tp:pruebas-de-devoluciones'), /- mod:devoluciones: asks unit, integration, contract, e2e; has 0 unit, 2 integration, 0 contract cases and 1 e2e .*MISSING unit, contract; coverage 50% of 2 lines \(minimum 80%, UNDER IT\)/);
    assert.match(context(g, ws, 'mod:devoluciones'), /## Coverage of its code \(1\)\n- 50% of 2 lines its tests run/);
  });

  await t.test('the infrastructure\'s SLOs are measured against what the last runs saw, and check warns of the one breached', async () => {
    const runs = join(stateDir(ws), 'runs'), flow = join(runs, '8', 'flows', 'devolver-pedido');
    mkdirSync(flow, { recursive: true });
    writeFileSync(join(flow, 'trace.json'), readFileSync(join(import.meta.dirname, 'fixtures', 'slo-refund.trace.json'), 'utf8'));
    writeFileSync(join(runs, 'index.jsonl'), `${readFileSync(join(runs, 'index.jsonl'), 'utf8')}${JSON.stringify({ run: '8', flow: 'devolver-pedido', status: 'passed', at: new Date().toISOString() })}\n`);
    const r = w({ type: 'infrastructure', in: 'app:comercio', title: 'Producción', summary: 'Dónde corre el cobro en producción.', fields: { envs: [{ env: 'prod', purpose: 'Clientes' }], observability: 'Logs en CloudWatch.', slo: [{ target: 'svc:shop-api', p95: '1000', errors: '1' }, { target: 'svc:payments', p95: '200', errors: '5', availability: '99' }] } });
    assert.ok(r.ok, JSON.stringify(r.issues));
    // and a load test of one of its operations (a test plan's «Carga», `laru test load`), over its p95; its 10 % failed
    // is k6's (a 4xx counts), not set against the SLO's error rate
    const plan = w({ type: 'test-plan', in: 'mod:devoluciones', title: 'Carga de pagos', summary: 'Cuánto aguanta el reembolso.', fields: { strategy: 'Carga.', environments: 'Local.', criteria: 'Aguanta.', load: [{ target: 'POST /charges/{id}/refund', service: 'svc:payments', load: '5 VU', duration: '10s' }] } });
    assert.ok(plan.ok, JSON.stringify(plan.issues));
    mkdirSync(join(stateDir(ws), 'load'), { recursive: true });
    writeFileSync(join(stateDir(ws), 'load', 'carga-de-pagos.json'), JSON.stringify({ 'POST /charges/{id}/refund|svc:payments|5 VU|10s': { at: '2027-01-15T10:00:00.000Z', env: 'local', p95: 300, errorRate: 10, rps: 20, requests: 200 } }));
    const warned = (await checkWorkspace(ws, loadGraph(ws))).issues.filter((i) => i.key === 'slo-breached');
    assert.deepEqual(warned.map((i) => [i.id, i.params?.target, i.params?.aspect, i.params?.got, i.params?.want, i.params?.load, i.block]), [['infra:produccion', 'svc:payments', 'errors', 50, 5, undefined, 'contrast'], ['infra:produccion', 'svc:payments', 'availability', 0, 99, undefined, 'contrast'], ['infra:produccion', 'svc:payments', 'p95', 300, 200, 'POST /charges/{id}/refund', 'contrast']]);
    assert.match(context(g, ws, 'infra:produccion'), /## SLO, against what the last runs measured \(2\)\n- svc:shop-api: p95 ≤ 1000 ms → 900 ms; errors ≤ 1% → 0% \(3 requests in 1 runs\)\n- svc:payments: p95 ≤ 200 ms → 80 ms; errors ≤ 5% → 50% BREACHED; availability ≥ 99% → 0% BREACHED/);
  });
});

test('an application with flows and no front in its map is told to declare the one people open: its map would start at a backend', () => {
  const clean = { issues: [], pieces: 2, stale: [] };
  const g = (kind: string) => ({ nodes: new Map([['svc:shop', { id: 'svc:shop', type: 'service', name: 'shop', kind }], ['svc:api', { id: 'svc:api', type: 'service', name: 'api', kind: 'docker' }]]) }) as never;
  const k = { pieces: [{ type: 'application' }, { type: 'flow' }] } as never;
  assert.match(todoOf(clean, g('docker'), k), /## The map «Mapa y estado»\n- No front in the map[^\n]*`kind: web`/);
  assert.match(todoOf(clean, g('web'), k), /^Nothing left to document/, 'a web front is there: nothing to say');
  assert.match(todoOf(clean, g('docker'), { pieces: [{ type: 'application' }] } as never), /^Nothing left to document/, 'no flows, no reason to think it has a front');
});

test('check and the docs tree keep their size whatever the workspace: errors first, and what was left out counted', () => {
  const issue = (level: 'error' | 'warning', key: string) => ({ level, key, at: 'x', message: 'm', path: 'p', block: 'structure' as const });
  const r = { pieces: 3, stale: ['a', 'b', 'c'], issues: [issue('warning', 'required'), issue('warning', 'required'), issue('error', 'broken'), issue('warning', 'stale')] };
  const d = checkDigest(r, 2);
  assert.deepEqual(d.issues.map((i) => i.key), ['broken', 'required'], 'errors first, then in order');
  assert.deepEqual([d.errors, d.warnings, d.stale], [1, 3, ['a', 'b']]);
  assert.deepEqual(d.omitted, { issues: 2, kinds: { required: 1, stale: 1 }, stale: 1, whole: 'laru check --json' });
  assert.equal(checkDigest(r).omitted, undefined, 'nothing left out, nothing said');

  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }).ok);
  for (const m of ['pagos', 'envios', 'cuentas']) assert.ok(knowledgeWrite(ws, { type: 'module', id: `mod:${m}`, in: 'app:comercio', title: m, summary: 'Una parte de la tienda.', kind: 'area', fields: { purpose: 'Vender.' } }).ok);
  const whole = docsTree(ws, null).split('\n'), cut = docsTree(ws, null, 40).split('\n');
  assert.equal(whole.length, 5, 'the marks, the application and its three modules');
  assert.ok(cut.length < whole.length);
  assert.match(cut.at(-1)!, new RegExp(`^… ${whole.length - cut.length + 1} more containers: \`laru docs tree --budget 160\``));
});

test('a flow\'s timeout is a duration: a bad one is an error that names the field', () => {
  const flow = (timeout: string | undefined): Piece => ({ id: 'flow:x', type: 'flow', kind: 'flow', title: 'X', status: 'active', summary: 'x', meta: timeout === undefined ? {} : { timeout }, fields: { goal: 'g', actors: ['a'], steps: [{ step: 's', actor: 'a', expected: 'e' }] } });
  const keys = (t: string | undefined) => validatePiece(flow(t), { exists: () => true }).filter((i) => i.at === 'timeout').map((i) => i.key);
  assert.deepEqual(keys('30s'), []);
  assert.deepEqual(keys(undefined), []);
  for (const bad of ['soon', '0s', '3h', '30']) assert.deepEqual(keys(bad), ['bad-timeout'], bad);
});

test('versioning, architecture, data stores and infrastructure owe their diagram, like modules and processes', () => {
  const owed = (type: Piece['type'], fields: Record<string, FieldValue>) =>
    documentNote({ id: `${STANDARD[type].prefix}:x`, type, title: 'X', status: 'active', summary: 'x', fields }).owed.filter((o) => o.key === 'diagram-missing').map((o) => o.at);
  assert.deepEqual(owed('versioning', { branches: [{ pattern: 'main', purpose: 'p' }] }), ['fields.graph']);
  assert.deepEqual(owed('architecture', { components: [{ component: 'a', role: 'r' }] }), ['fields.views']);
  assert.deepEqual(owed('datastore', { ownership: 'o' }), ['fields.dataflow']);
  assert.deepEqual(owed('infrastructure', { network: 'Solo el ingress es público.' }), ['fields.topology', 'fields.network']);
});

test('a section or a column the standard does not have is kept as written and read back the same', async () => {
  const { renderPiece, parsePiece } = await import('../src/knowledge/piece.ts');
  const p = { id: 'ctr:pagos', type: 'contract' as const, title: 'Pagos', status: 'draft', summary: 's', fields: {
    purpose: 'Cobrar.', operations: [{ method: 'POST', path: '/cobros', service: 'svc:pagos', idempotencia: 'clave del cliente' }],
    'Riesgos': 'Un cobro doble.', 'Contactos': ['equipo pagos'],
  } };
  const back = parsePiece(renderPiece(p, 'es'));
  assert.deepEqual(back.issues, []);
  assert.deepEqual(back.piece?.fields, p.fields);
});
