import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, checkWorkspace, context, initWorkspace, isRunbook, knowledgeWrite, loadGraph, loadKnowledge, postmortemActions, refreshMap, runbookCheck, specPath, stateDir } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

test('a runbook is verified against the map and Laru, and a postmortem against what became of its actions', async (t) => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await addRepo(ws, fx.portalUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (input: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, input, g); assert.ok(r.ok, JSON.stringify(r.issues)); return r; };
  mkdirSync(join(ws.root, 'envs'), { recursive: true });
  writeFileSync(join(ws.root, 'envs', 'local.yaml'), 'from: billing:docker-compose.yml\n');
  w({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } });

  await t.test('every name a runbook gives is checked: links, laru commands, envs, services, variables, topics and tables', async () => {
    w({ type: 'guide', in: 'app:comercio', title: 'Runbook de billing-api', status: 'active', summary: 'Qué hacer cuando billing-api deja de devolver el dinero.', fields: {
      goal: 'Dejar [[svc:billing-api]] funcionando otra vez. Si no arranca:\n\n```sh\nlaru up qa --services billing-api,postgres\nlaru docs fix\n```',
      steps: [
        'Levanta el entorno: `laru up local`, y mira `laru logs billing-api -f`',
        'Comprueba la variable `BILLING_API_URL`, el tema `refund.requested` y la tabla `refunds`',
        'Reinicia con `laru restart billing-api`',
        'Sigue [[guide:reembolsos]] y revisa `$STRIPE_KEY_OLD`',
        'Revisa el servicio `pagos` en el entorno `staging`',
      ],
      troubleshooting: [{ symptom: 'Docker no responde', fix: 'Ejecuta `laru doctor`' }],
    } });
    const k = loadKnowledge(ws), rb = k.byId.get('guide:runbook-de-billing-api')!;
    assert.ok(isRunbook(rb), 'a guide that names a service is its runbook');
    const r = runbookCheck(ws, k, g, rb);
    assert.deepEqual(r.operates, ['svc:billing-api']);
    assert.deepEqual(r.items.filter((i) => i.ok).map((i) => `${i.kind} ${i.name}`), [
      'link svc:billing-api', 'command laru up', 'service billing-api', 'service postgres', 'env local', 'command laru logs', 'variable BILLING_API_URL', 'topic refund.requested', 'table refunds', 'command laru doctor',
    ], 'a table by its name without its schema, a store as a command\'s service');
    assert.deepEqual(r.missing.map((i) => `${i.kind} ${i.name} ${i.at}`), [
      'env qa fields.goal', 'command laru docs fix fields.goal', 'command laru restart fields.steps[2]', 'link guide:reembolsos fields.steps[3]', 'variable STRIPE_KEY_OLD fields.steps[3]',
      'service pagos fields.steps[4]', 'env staging fields.steps[4]',
    ]);
    const stale = (await checkWorkspace(ws, g)).issues.filter((i) => i.key === 'runbook-stale');
    assert.deepEqual(stale.map((i) => [i.id, i.params?.list, i.block]), [['guide:runbook-de-billing-api', 'qa, laru docs fix, laru restart, guide:reembolsos, STRIPE_KEY_OLD, pagos, staging', 'contrast']]);
    assert.match(context(g, ws, 'guide:runbook-de-billing-api'), /## Verified against the map \(runbook\) \(7\)\n- NO LONGER EXISTS: qa \(env, fields\.goal\)\n- NO LONGER EXISTS: laru docs fix/);
  });

  await t.test('an env of production the infrastructure piece names is one, in prose; a laru command acts only on Laru\'s', () => {
    w({ type: 'infrastructure', in: 'app:comercio', title: 'Producción', status: 'active', summary: 'Dónde corre la tienda en producción.', fields: { envs: [{ env: 'staging' }, { env: 'qa' }] } });
    const k = loadKnowledge(ws), r = runbookCheck(ws, k, g, k.byId.get('guide:runbook-de-billing-api')!);
    assert.ok(r.items.some((i) => i.kind === 'env' && i.name === 'staging' && i.ok));
    assert.ok(r.missing.some((i) => i.kind === 'env' && i.name === 'qa'), '`laru up qa` needs envs/qa.yaml');
  });

  await t.test('a guide that names no service or store is no runbook, and a verified one says so', async () => {
    w({ type: 'guide', in: 'app:comercio', title: 'Añadir un endpoint', status: 'active', summary: 'Los pasos para añadir un endpoint con su contrato.', fields: { goal: 'Un endpoint nuevo.', steps: ['`laru nada`'] } });
    w({ type: 'guide', in: 'app:comercio', title: 'Runbook de kafka', status: 'active', summary: 'Qué hacer cuando kafka deja de entregar mensajes.', fields: { goal: 'Dejar [[ds:kafka]] entregando otra vez.', steps: ['`laru queue peek refund.requested`', '`laru down local`'] } });
    const k = loadKnowledge(ws);
    assert.ok(!isRunbook(k.byId.get('guide:anadir-un-endpoint')!));
    assert.deepEqual(runbookCheck(ws, k, g, k.byId.get('guide:runbook-de-kafka')!).missing, []);
    const ids = (await checkWorkspace(ws, g)).issues.filter((i) => i.key === 'runbook-stale').map((i) => i.id);
    assert.deepEqual(ids, ['guide:runbook-de-billing-api']);
    assert.match(context(g, ws, 'guide:runbook-de-kafka'), /- every name it gives exists: ds:kafka, laru queue peek, laru down, local/);
  });

  await t.test('a postmortem warns of an action past its date and not done, and of one whose Spec is not done', async () => {
    w({ type: 'module', in: 'app:comercio', title: 'Devoluciones', kind: 'feature', status: 'active', summary: 'Devolver un pedido pagado.', anchors: ['billing:api/src/main/java/acme/RefundResource.java'], fields: { purpose: 'El cliente devuelve un pedido.' } });
    w({ type: 'service', in: 'app:comercio', title: 'billing-api', status: 'active', summary: 'Devuelve el dinero de los pedidos devueltos.', fields: { responsibility: 'Los reembolsos.' } });
    w({ type: 'postmortem', in: 'svc:billing-api', title: 'Reembolsos atascados', status: 'active', summary: 'Los reembolsos quedaron pendientes dos horas por reintentos sin espera.', fields: {
      overview: 'Dos horas sin reembolsos.', timeline: [{ time: '09:12', event: 'Stripe responde 429' }], 'root-cause': 'Reintentos sin espera.', lessons: 'La cola no perdió nada.',
      actions: [
        { action: 'Alertar la cola', owner: 'Plataforma', due: '2026-01-10', done: 'no', link: 'SHOP-1' },
        { action: 'Reintentar con espera', owner: 'Comercio', due: '2099-01-01', link: 'sp:reintentos' },
        { action: 'Revisar el límite', owner: 'Comercio', due: '2026-01-10', done: 'yes' },
        { action: 'Documentar el límite', owner: 'Comercio', due: '2026-01-10', done: 'yes', link: 'sp:reintentos' },
        { action: 'Probar el límite', owner: 'Comercio', due: '2099-01-01', done: 'yes', link: '[[sp:reintentos]]' },
      ],
    } });
    const said = async () => (await checkWorkspace(ws, g)).issues.filter((i) => i.key.startsWith('postmortem-action')).map((i) => `${i.key} ${i.params?.action}${i.params?.state ? ` ${i.params.state}` : ''}`);
    assert.deepEqual(await said(), ['postmortem-action-overdue Alertar la cola', 'postmortem-action-spec Reintentar con espera missing', 'postmortem-action-overdue Documentar el límite missing', 'postmortem-action-spec Probar el límite missing'], 'a Spec carries an action: its Done column says nothing');

    w({ type: 'specification', in: 'mod:devoluciones', title: 'Reintentos', status: 'active', summary: 'El worker reintenta contra Stripe con espera exponencial.', fields: {
      goal: 'Un 429 de Stripe no deja reembolsos atascados.', changes: [{ piece: 'mod:devoluciones', change: 'Reintenta con espera' }], acceptance: [{ criterion: 'Un 429 se reintenta con espera', flow: 'flow:reintentar' }],
    } });
    assert.deepEqual(await said(), ['postmortem-action-overdue Alertar la cola', 'postmortem-action-spec Reintentar con espera pending', 'postmortem-action-overdue Documentar el límite pending', 'postmortem-action-spec Probar el límite pending'], 'a Spec as a link, [[sp:…]], too');

    w({ type: 'flow', in: 'mod:devoluciones', title: 'Reintentar', status: 'active', summary: 'Un reembolso pasa aunque Stripe responda 429 una vez.', fields: { goal: 'El reembolso llega.', actors: ['Cliente'], steps: [{ step: 'Pide el reembolso', actor: 'Cliente', expected: 'Lo ve reembolsado' }] } });
    writeFileSync(join(ws.root, specPath(loadKnowledge(ws).byId.get('flow:reintentar')!)), "test('Reintentar', async () => {});\n");
    mkdirSync(join(stateDir(ws), 'runs'), { recursive: true });
    writeFileSync(join(stateDir(ws), 'runs', 'index.jsonl'), `${JSON.stringify({ run: '3', flow: 'reintentar', status: 'passed', at: new Date(Date.now() + 1000).toISOString() })}\n`);
    assert.deepEqual(await said(), ['postmortem-action-overdue Alertar la cola'], 'its Spec is done, so are the actions it carries');

    // what it leaves so it cannot come back unseen: a flow that replays it, named by the threat it proves
    const replay = async () => (await checkWorkspace(ws, g)).issues.filter((i) => i.key === 'postmortem-no-regression' || i.key === 'postmortem-regression-unlinked').map((i) => `${i.key}${i.params?.flow ? ` ${i.params.flow}` : ''}`);
    assert.deepEqual(await replay(), ['postmortem-no-regression']);
    const pm = loadKnowledge(ws).byId.get('pm:reembolsos-atascados')!;
    w({ type: 'postmortem', id: pm.id, in: 'svc:billing-api', title: pm.title, status: 'active', summary: pm.summary, fields: { ...pm.fields, regression: ['flow:reintentar'] } });
    assert.deepEqual(await replay(), ['postmortem-regression-unlinked flow:reintentar'], 'no threat names it as its evidence');

    const k = loadKnowledge(ws), actions = postmortemActions(ws, k, k.byId.get('pm:reembolsos-atascados')!, '2026-06-01');
    assert.deepEqual(actions.map((a) => [a.action, a.done, a.overdue, a.spec]), [['Alertar la cola', false, true, undefined], ['Reintentar con espera', true, false, 'done'], ['Revisar el límite', true, false, undefined], ['Documentar el límite', true, false, 'done'], ['Probar el límite', true, false, 'done']]);
    assert.equal(actions[4].link, 'sp:reintentos');
    assert.match(context(g, ws, 'pm:reembolsos-atascados'), /- "Alertar la cola" \(Plataforma, due 2026-01-10\): OVERDUE; SHOP-1\n- "Reintentar con espera" \(Comercio, due 2099-01-01\): done; sp:reintentos is done/);
  });

  await t.test('an env variable is a variable, a mock of an env a service, a value no variable, and a name is missing where any use of it fails', () => {
    writeFileSync(join(ws.root, 'envs', 'local.yaml'), 'from: billing:docker-compose.yml\nmocks:\n  stripe: { mode: simulate }\n');
    w({ type: 'guide', in: 'app:comercio', title: 'Runbook de pagos', status: 'active', summary: 'Qué hacer cuando Stripe deja de cobrar.', fields: {
      goal: 'Dejar [[ext:api.stripe.com]] cobrando otra vez.',
      steps: [
        'Revisa la variable de entorno `STRIPE_API_URL` and set the `BILLING_API_URL` env var',
        'Si un pedido queda en `PENDING_REFUND` o Stripe da `CARD_DECLINED`, imita Stripe: `laru mock stripe simulate`',
        'Mira `laru repo list` y `laru vars list`',
        'Producción corre en el entorno `staging`',
        '`laru up staging`',
      ],
    } });
    const k = loadKnowledge(ws), r = runbookCheck(ws, k, g, k.byId.get('guide:runbook-de-pagos')!);
    assert.deepEqual(r.items.filter((i) => i.ok).map((i) => `${i.kind} ${i.name}`), [
      'link ext:api.stripe.com', 'variable STRIPE_API_URL', 'variable BILLING_API_URL', 'command laru mock', 'service stripe', 'command laru repo list', 'command laru vars list', 'command laru up',
    ], 'PENDING_REFUND and CARD_DECLINED are values, not variables');
    assert.deepEqual(r.missing.map((i) => `${i.kind} ${i.name} ${i.at}`), ['env staging fields.steps[4]'], 'prose names staging well before `laru up staging` needs envs/staging.yaml');
  });
});
