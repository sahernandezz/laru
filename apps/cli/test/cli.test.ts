import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { makeFixture } from '../../../packages/core/test/fixture.ts';
import { knowledgeWrite, loadGraph, loadWorkspace, mapFile } from '@laru/core';
import { FFMPEG, listFlows, loadEnvSpec } from '@laru/runtime';
import { run } from '../src/cli.ts';
import { findingsOf, runEnv, writeJoint } from '../src/env-cli.ts';
import { createServer } from '../src/mcp.ts';

const capture = () => {
  const out: string[] = [], err: string[] = [];
  return { io: { log: (s: string) => out.push(s), err: (s: string) => err.push(s) }, out, err };
};

test('`laru open` opens Laru in its desktop app, on this workspace, when the app is installed; --browser is for an address', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws-open');
  assert.equal(await run(['init', root, '--app', 'tienda'], capture().io), 0);
  // the app, as it writes itself down when it starts: here a script that keeps what it was launched with
  const said = join(fx.tmp, 'launched');
  const exec = join(fx.tmp, 'Laru');
  writeFileSync(exec, `#!/bin/sh\necho "$@" > "${said}"\n`, { mode: 0o755 });
  writeFileSync(join(process.env.LARU_HOME!, 'app.json'), JSON.stringify({ exec, version: '1.0.0' }));
  const c = capture();
  assert.equal(await run(['open'], c.io, root), 0);
  assert.match(c.out.join('\n'), /desktop app, on tienda\. The address for a browser: laru open --browser/);
  for (let i = 0; i < 100 && !existsSync(said); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(readFileSync(said, 'utf8').trim(), '--workspace=tienda', 'the app opens on the workspace it was called from');
});

test('`laru videos optimize` encodes again the videos kept before, of finished runs and of evidence/, and every name of them follows', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws-videos');
  assert.equal(await run(['init', root, '--app', 'videos'], capture().io), 0);
  const clip = join(fx.tmp, 'clip.webm');
  execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=25:d=2', '-pix_fmt', 'yuv420p', '-c:v', 'libvpx-vp9', '-b:v', '300k', '-deadline', 'realtime', '-cpu-used', '8', clip]);
  const runs = join(root, '.laru', 'runs'), flow = join(runs, '1', 'flows', 'f'), going = join(runs, '2', 'flows', 'f'), ev = join(root, 'evidence', 'f');
  for (const d of [flow, going, join(ev, 'flows', 'f')]) mkdirSync(d, { recursive: true });
  for (const f of [join(flow, 'video.webm'), join(flow, 'video-luis.webm'), join(flow, 'v2-video.webm'), join(going, 'video.webm'), join(ev, 'flows', 'f', 'video.webm')]) copyFileSync(clip, f);
  writeFileSync(join(flow, 'trace.json'), JSON.stringify({ video: 'video.webm', screens: [{ name: 'luis', video: 'video-luis.webm' }] }));
  writeFileSync(join(flow, 'variants.json'), JSON.stringify([{ video: 'v2-video.webm' }]));
  writeFileSync(join(runs, '1', 'run.json'), JSON.stringify({ id: '1', phase: 'done', status: 'passed', flows: ['f'], results: { f: { status: 'passed', trace: 'flows/f/trace.json', video: 'flows/f/video.webm' } } }, null, 2));
  writeFileSync(join(runs, '2', 'run.json'), JSON.stringify({ id: '2', phase: 'tests', status: 'running', pid: process.pid, flows: ['f'], results: {} }));
  writeFileSync(join(ev, 'flows', 'f', 'trace.json'), JSON.stringify({ video: 'video.webm' }));
  writeFileSync(join(ev, 'evidence.json'), `${JSON.stringify({ run: { results: { f: { status: 'passed', video: 'flows/f/video.webm' } } } }, null, 2)}\n`);

  const dry = capture();
  assert.equal(await run(['videos', 'optimize', '--dry-run'], dry.io, root), 0);
  assert.match(dry.out.at(-1)!, /^4 of 4 videos would be encoded again/, dry.out.join('\n'));
  assert.ok(existsSync(join(flow, 'video.webm')) && !existsSync(join(flow, 'video.mp4')), 'a dry run changes nothing');
  const c = capture();
  assert.equal(await run(['videos', 'optimize'], c.io, root), 0);
  assert.match(c.out.join('\n'), /KB → +\d+ KB {2}\.laru\/runs\/1\/flows\/f\/video\.mp4$/m, 'the bytes before → after of each');
  assert.match(c.out.at(-1)!, /^4 of 4 videos encoded again: .+ → .+ \(\d+ % less\)\.$/);
  assert.deepEqual(readdirSync(flow).sort(), ['trace.json', 'v2-video.mp4', 'variants.json', 'video-luis.mp4', 'video.mp4']);
  assert.deepEqual(JSON.parse(readFileSync(join(flow, 'trace.json'), 'utf8')), { video: 'video.mp4', screens: [{ name: 'luis', video: 'video-luis.mp4' }] });
  assert.deepEqual(JSON.parse(readFileSync(join(flow, 'variants.json'), 'utf8')), [{ video: 'v2-video.mp4' }]);
  assert.equal(JSON.parse(readFileSync(join(runs, '1', 'run.json'), 'utf8')).results.f.video, 'flows/f/video.mp4');
  assert.equal(JSON.parse(readFileSync(join(ev, 'flows', 'f', 'trace.json'), 'utf8')).video, 'video.mp4');
  assert.equal(JSON.parse(readFileSync(join(ev, 'evidence.json'), 'utf8')).run.results.f.video, 'flows/f/video.mp4', 'the shared evidence names its new video too');
  assert.ok(existsSync(join(going, 'video.webm')), 'a run still going is left alone');
  const again = capture();
  assert.equal(await run(['videos', 'optimize'], again.io, root), 0);
  assert.match(again.out.at(-1)!, /^0 of 4 videos encoded again/);
  assert.match(again.out[0], /\(encoded by Laru already\)$/);
});

test('the CLI from init to context, with exit codes', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  const c = capture();
  assert.equal(await run(['init', root, '--app', 'comercio'], c.io), 0);
  assert.equal(await run(['repo', 'add', fx.billingUrl], c.io, root), 0);
  assert.equal(await run(['repo', 'add', fx.portalUrl, '--role', 'frontend'], c.io, root), 0);
  assert.equal(await run(['map'], c.io, root), 0);
  assert.match(c.out.at(-1)!, /2 services, \d+ endpoints/);

  const ctx = capture();
  assert.equal(await run(['context', 'billing-api'], ctx.io, join(root)), 0);
  assert.match(ctx.out.join('\n'), /# svc:billing-api/);

  const bad = capture();
  assert.equal(await run(['repo', 'add'], bad.io, root), 2, 'a role is the project\'s own word; a missing source is not');
  assert.equal(await run(['bogus'], bad.io, root), 2);
  assert.equal(await run(['status'], bad.io, fx.tmp), 1, 'outside a workspace');
  assert.match(bad.err.at(-1)!, /not inside a Laru workspace/);
});

test('laru sbom gives a service\'s or a project\'s CycloneDX, to stdout or to --out; a target that is neither is an error', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws-sbom');
  const c = capture();
  assert.equal(await run(['init', root, '--app', 'comercio'], c.io), 0);
  assert.equal(await run(['repo', 'add', fx.billingUrl], c.io, root), 0);
  assert.equal(await run(['repo', 'add', fx.portalUrl, '--role', 'frontend'], c.io, root), 0);
  assert.equal(await run(['map'], c.io, root), 0);
  const out = capture();
  assert.equal(await run(['sbom', 'svc:billing-api'], out.io, root), 0);
  const bom = JSON.parse(out.out.join('\n')) as { specVersion: string; metadata: { component: { 'bom-ref': string } }; components: Array<{ purl: string; type: string }> };
  assert.deepEqual([bom.specVersion, bom.metadata.component['bom-ref']], ['1.5', 'svc:billing-api']);
  assert.deepEqual(bom.components.map((x) => [x.type, x.purl]), [['container', 'pkg:docker/eclipse-temurin@21'], ['library', 'pkg:maven/acme/shared-model']], 'its base image, and a library its pom gives no version, listed without one');
  const file = join(fx.tmp, 'portal.cdx.json');
  assert.equal(await run(['sbom', 'repo:portal', '--out', file], out.io, root), 0);
  assert.match(out.out.at(-1)!, /portal\.cdx\.json: CycloneDX 1\.5 of repo:portal, 2 components$/);
  assert.ok((JSON.parse(readFileSync(file, 'utf8')) as typeof bom).components.some((x) => x.purl === 'pkg:npm/shared-model@1.0.0'));
  const bad = capture();
  assert.equal(await run(['sbom'], bad.io, root), 2);
  assert.equal(await run(['sbom', 'ep:nope'], bad.io, root), 1);
  assert.match(bad.err.at(-1)!, /"ep:nope" is not a service or a project of the map/);
});

test('the MCP server answers through the real SDK client', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  const c = capture();
  await run(['init', root, '--app', 'comercio'], c.io);
  await run(['repo', 'add', fx.billingUrl], c.io, root);
  await run(['repo', 'add', fx.portalUrl], c.io, root);
  await run(['map'], c.io, root);

  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(root).connect(a);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
  const listed = (await client.listTools()).tools, tools = listed.map((t) => t.name).sort();
  const peek = listed.find((t) => t.name === 'queue_peek')!;
  assert.deepEqual([peek.annotations?.readOnlyHint, /marks each one redelivered/.test(peek.description ?? '')], [false, true], 'a RabbitMQ peek is not a pure read, and says so');
  assert.deepEqual(tools, ['ask', 'behavior_approve', 'behavior_diff', 'check', 'ci_local', 'ci_status', 'code_changes', 'context', 'contract_changes', 'contract_test', 'db_query', 'db_schema', 'db_write', 'deps_audit', 'dora', 'env_down', 'env_list', 'env_logs', 'env_reset', 'env_status', 'env_up', 'fault_set', 'fidelity', 'findings', 'flow_env', 'flow_list', 'flow_run', 'flow_scaffold', 'gate', 'images_audit', 'impact', 'knowledge_delete', 'knowledge_shape', 'knowledge_todo', 'knowledge_verify', 'knowledge_write', 'load_test', 'mail_clear', 'mail_enable', 'mail_list', 'map_refresh', 'mock_list', 'mock_mode', 'path', 'pr_body', 'pr_status', 'queue_peek', 'queue_publish', 'queue_topics', 'redteam_found', 'redteam_start', 'redteam_stop', 'release_notes', 'repo_status', 'repo_sync', 'run_cancel', 'run_evidence', 'run_status', 'sbom', 'scenario_apply', 'scenario_list', 'scenario_synth', 'security_authz', 'security_chaos', 'security_context', 'security_fuzz', 'security_hashes', 'security_infra', 'security_inject', 'security_replay', 'security_session', 'security_supply', 'security_zap', 'service_exec', 'session_events', 'session_mark', 'session_start', 'session_stop', 'session_to_flow', 'session_to_scenario', 'sms', 'spec_for', 'spec_ticket', 'storage_ls', 'tests_coverage', 'tests_diff_coverage', 'tests_mutation', 'tests_run', 'traceability', 'tree', 'vars_list', 'where']);
  // what every session pays before it does anything: no store tools the map has no store for, no SDK boilerplate, no guide twice
  assert.ok(!tools.some((t) => /^(mongo|redis)_/.test(t)), 'no MongoDB or Redis in this application: no tools for them');
  assert.ok(listed.every((t) => !('$schema' in (t.inputSchema as object)) && !('execution' in t)), 'the list carries no schema dialect nor task-support note');
  assert.ok(existsSync(join(root, 'CLAUDE.md')) && (client.getInstructions() ?? '').length < 400, 'with CLAUDE.md and AGENTS.md there, the instructions only point to them');
  // the map gains a MongoDB (a `laru map` from the CLI, say): the next listing offers its tools, and the client was told to list again
  let told = 0;
  client.setNotificationHandler(ToolListChangedNotificationSchema, async () => { told++; });
  const file = mapFile(loadWorkspace(root)), m = JSON.parse(readFileSync(file, 'utf8'));
  m.nodes.push({ id: 'ds:orders-table', type: 'datastore', kind: 'document', name: 'orders-table', attrs: { source: 'terraform', cloud: 'AWS DynamoDB' } });
  writeFileSync(file, JSON.stringify(m));
  utimesSync(file, new Date(), new Date(Date.now() + 2500));
  assert.ok(!(await client.listTools()).tools.some((t) => t.name === 'mongo_find'), 'a store only the Terraform declares runs in no env: no tools for it');
  m.nodes.push({ id: 'ds:catalog', type: 'datastore', kind: 'document', name: 'catalog' });
  writeFileSync(file, JSON.stringify(m));
  utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.ok((await client.listTools()).tools.some((t) => t.name === 'mongo_find'), 'a store the map gained brings its tools back');
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(told > 0, 'the client is told the list changed');
  const text = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })).content as Array<{ text: string }>)[0].text;
  assert.match(await text('tree', {}), /svc:billing-api \(quarkus, api\)/);
  // the shape says each thing once: the hint in the docs language, required only where it is, the example as knowledge_write takes it
  const shape = JSON.parse(await text('knowledge_shape', { type: 'module' }));
  assert.deepEqual([shape.fields.some((f: object) => 'hintEs' in f || ('required' in f && !(f as { required: boolean }).required)), typeof shape.example.fields, shape.example.markdown], [false, 'object', undefined]);
  // a piece the person wants gone goes whole, not marked deprecated
  const write = async (x: Record<string, unknown>) => JSON.parse(await text('knowledge_write', x));
  assert.ok((await write({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } })).ok);
  assert.ok((await write({ type: 'convention', in: 'app:comercio', title: 'Sin System.out', summary: 'Se registra con el logger.', fields: { rule: 'Nada de System.out.', rationale: 'Se pierde.', good: '`log.info(...)`' } })).ok);
  const gone = JSON.parse(await text('knowledge_delete', { id: 'conv:sin-system-out' }));
  assert.deepEqual([gone.ok, gone.removed, existsSync(join(root, gone.path))], [true, ['conv:sin-system-out'], false]);
  assert.match(await text('context', { target: 'ep:billing-api:POST /refunds' }), /is called by svc:portal/);
  assert.match(await text('path', { from: 'portal', to: 'tbl:billing.refunds' }), /maps table/);
  assert.match(await text('contract_test', {}), /^no envs yet/, 'contracts are tested against an env: none, and it says how to make one');
  // what the CLI measures and reports: each tool answers what its own command prints, both streams in order
  const same: Array<[string, Record<string, unknown>, string[]]> = [
    ['gate', {}, ['gate']], ['traceability', {}, ['docs', 'trace']], ['contract_changes', {}, ['docs', 'contract-changes']],
    ['release_notes', { repo: 'portal' }, ['docs', 'release-notes', 'portal']], ['spec_for', {}, ['spec', 'for']],
    ['spec_ticket', { spec: 'sp:nope' }, ['spec', 'ticket', 'sp:nope']], ['pr_body', { repo: 'portal' }, ['pr', 'body', '--repo', 'portal']],
    ['pr_status', { spec: 'sp:nope' }, ['pr', 'status', 'sp:nope']], ['ci_status', {}, ['ci', 'status']], ['ci_local', { repo: 'portal' }, ['ci', 'local', 'portal']],
    ['tests_diff_coverage', { repo: 'portal' }, ['tests', 'diff-coverage', 'portal']], ['tests_coverage', { repo: 'nope' }, ['tests', 'coverage', 'nope']],
    ['tests_mutation', { repo: 'nope' }, ['tests', 'mutation', 'nope']], ['images_audit', {}, ['images', 'audit']], ['load_test', {}, ['test', 'load']], ['dora', { days: 30 }, ['dora', '--days', '30']],
  ];
  const answers = await Promise.all(same.map(([name, args]) => text(name, args)));
  for (const [i, [name, , argv]] of same.entries()) {
    const all: string[] = [];
    await run(argv, { log: (s) => all.push(s), err: (s) => all.push(s) }, root);
    assert.equal(answers[i], all.join('\n').trimEnd(), `${name} answers what laru ${argv.join(' ')} prints`);
  }
  assert.match(answers[0], /check\s+2 pieces, no errors/, 'the gate is the check and the policies');
  assert.match(await text('sbom', { target: 'repo:portal' }), /"bomFormat": "CycloneDX"[\s\S]*pkg:npm\/shared-model@1\.0\.0/);
  // the tools 0.2.0 added, each called through the client: what attacks an env refuses one that is not a flow's own
  for (const n of ['security_authz', 'security_fuzz', 'security_chaos', 'security_zap', 'security_session', 'security_inject']) assert.match(await text(n, { env: 'local' }), /^local is not a flow's env: .*Run (it|them) on a flow's env/, n);
  assert.match(await text('security_hashes', { env: 'local' }), /^local is absent; bring it up first/);
  assert.match(await text('redteam_start', { env: 'f-pago' }), /^f-pago is absent/);
  assert.match(await text('redteam_found', { session: 's-nope', what: 'x', requests: [{ service: 'billing', method: 'GET', path: '/' }] }), /^no red-team round s-nope: redteam_start opens one/);
  assert.match(await text('redteam_stop', { session: 's-nope' }), /^no red-team round s-nope/);
  assert.match(await text('security_context', { part: 'surface' }), /## Attack surface[\s\S]*with no auth in their code/);
  assert.match(await text('security_replay', {}), /^## Vulnerabilities an abuse case can replay: 0/);
  assert.match(await text('security_supply', {}), /^## Supply chain[\s\S]*no-lock svc:portal/);
  assert.match(await text('scenario_synth', { target: 'ds:postgres', rows: 2 }), /^no CREATE TABLE in the repos for billing\.refunds/);
  assert.match(await text('knowledge_todo', {}), /^Documenting the application still owes this[\s\S]*## Projects «Proyectos»\n- repo:billing: knowledge_write type project/, 'the application written, its projects come next');
  await client.close();
});

test('the MCP deps_audit answers what laru deps audit prints: with no map, that there is none, and nothing downloaded', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  await run(['init', root, '--app', 'vacia'], capture().io);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(root).connect(a);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
  const said = (await client.callTool({ name: 'deps_audit', arguments: {} })).content as Array<{ text: string }>;
  assert.equal(said[0].text, 'there is no map yet: run `laru map`');
  await client.close();
});

test('two projects from the CLI: a folder project, a joint env written validated, the env a flow runs on, a flow no env covers', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  const ledger = join(fx.tmp, 'code', 'ledger');
  fx.write(ledger, {
    'docker-compose.yml': 'services:\n  ledger:\n    build: ./api\n    depends_on: [postgres]\n  postgres:\n    image: postgres:16\n',
    'api/package.json': JSON.stringify({ name: 'ledger', dependencies: { express: '^5.0.0' } }),
    'api/server.js': "const app = require('express')();\napp.get('/entries', async (_q, r) => r.json(await (await fetch('http://billing-api:8081/orders/1/payment')).json()));\napp.listen(3000);\n",
  });
  const c = capture();
  assert.equal(await run(['init', root, '--app', 'libro'], c.io), 0);
  assert.equal(await run(['repo', 'add', fx.billingUrl], c.io, root), 0);
  assert.equal(await run(['repo', 'add', ledger, '--name', 'ledger', '--title', 'Libro'], c.io, root), 0);
  assert.equal(await run(['map'], c.io, root), 0);
  const w = loadWorkspace(root);
  assert.deepEqual(w.repos.map((r) => [r.name, r.source]), [['billing', 'git'], ['ledger', 'folder']]);
  const g = loadGraph(w);
  assert.deepEqual(g.map.names?.ledger, { ledger: 'ledger', postgres: 'ledger-postgres' });
  const ok = (r: ReturnType<typeof knowledgeWrite>) => assert.ok(r.ok, JSON.stringify(r.issues));
  ok(knowledgeWrite(w, { type: 'application', title: 'Libro', kind: 'product', status: 'active', summary: 'Cobros y libro.', fields: { purpose: 'Cobrar y asentar.', users: [{ actor: 'Cliente', need: 'Pagar' }], scope: ['Cobros'] } }, g));
  ok(knowledgeWrite(w, { type: 'module', id: 'mod:cobros', in: 'app:libro', title: 'Cobros', summary: 'Cobrar.', kind: 'area', fields: { purpose: 'Cobrar.' } }, g));
  ok(knowledgeWrite(w, { type: 'flow', id: 'flow:cobrar-y-asentar', in: 'mod:cobros', title: 'Cobrar y asentar', summary: 'Un cobro llega al libro.', meta: { needs: ['svc:billing-api', 'svc:ledger', 'ds:ledger-postgres'] },
    fields: { goal: 'El cobro queda asentado.', actors: ['Cliente'], steps: [{ step: 'Cobrar', actor: 'Cliente', service: 'svc:billing-api', expected: 'Cobrado' }] } }, g));
  writeFileSync(join(root, listFlows(w)[0].spec), "import { story } from '@laru/flow';\nstory('Cobrar y asentar', async () => {});\n");

  assert.equal(await run(['env', 'init', 'local', '--from', 'billing:docker-compose.yml'], c.io, root), 0);
  assert.equal(await run(['env', 'init', 'ledger-local', '--from', 'ledger:docker-compose.yml'], c.io, root), 0);
  const gaps = await findingsOf(loadWorkspace(root));
  assert.deepEqual(gaps.filter((f) => f.type === 'flow-env-missing').map((f) => [f.subject, f.message]), [['flow:cobrar-y-asentar', 'flow:cobrar-y-asentar necesita billing y ledger; ningún entorno los tiene']]);

  const bad = capture();
  assert.equal(await run(['env', 'init', 'both', '--join', 'local,ledger-local', '--share', 'ledger-postgres=nope'], bad.io, root), 1);
  assert.match(bad.err.join('\n'), /share\.ledger-postgres: "nope" is not a service of local or ledger-local/);
  assert.ok(!existsSync(join(root, 'envs', 'both.yaml')), 'nothing written when it does not validate');
  assert.equal(await run(['env', 'init', 'both', '--join', 'local,ledger-local'], c.io, root), 0);
  assert.match(readFileSync(join(root, 'envs', 'both.yaml'), 'utf8'), /^join: \[local, ledger-local\]$/m);
  assert.deepEqual((await findingsOf(loadWorkspace(root))).filter((f) => f.type === 'flow-env-missing'), []);
  assert.equal(await runEnv(loadWorkspace(root), ['cobrar-y-asentar']), 'both', 'the only env that runs both projects');

  // an env named that does not run the flow's projects: reported, not played (nothing reaches Docker)
  const t = capture();
  assert.equal(await run(['test', 'cobrar-y-asentar', '--env', 'local', '--json'], t.io, root), 1);
  const r = JSON.parse(t.out.join('\n'));
  assert.equal(r.status, 'error');
  assert.deepEqual(r.results, { 'cobrar-y-asentar': { status: 'error' } });
  assert.match(r.error, /cobrar-y-asentar necesita ledger; local no lo tiene/);

  // «Nuevo entorno conjunto» writes through writeJoint too: names stay in envs/, share ends are checked, and an error
  // leaves the disk as it was, the member env it would have created included
  const envs = () => readdirSync(join(root, 'envs')).sort();
  const before = envs();
  const refuse = (re: RegExp, ...a: Parameters<typeof writeJoint> extends [unknown, ...infer R] ? R : never) => assert.throws(() => writeJoint(loadWorkspace(root), ...a), re);
  refuse(/: name: env names are kebab-case/, '../../outside-joint', ['local', 'ledger-local']);
  refuse(/: name: env names are kebab-case/, 'Joint Bad', ['local', 'ledger-local']);
  refuse(/: create\[0\]\.env: env names are kebab-case/, 'pair', ['local', '../../outside-member'], {}, [{ env: '../../outside-member', from: 'ledger:docker-compose.yml' }]);
  refuse(/share\.nope: "nope" is not a service of local or ledger-local/, 'pair', ['local', 'ledger-local'], { nope: 'also-nope' });
  refuse(/share\.ledger-postgres: "nope" is not a service/, 'pair', ['local', 'ledger-two'], { 'ledger-postgres': 'nope' }, [{ env: 'ledger-two', from: 'ledger:docker-compose.yml' }]);
  refuse(/join\[1\]: env names are kebab-case/, 'pair', ['local', '../x']);
  assert.deepEqual(envs(), before);
  assert.ok(!existsSync(join(fx.tmp, 'outside-joint.yaml')) && !existsSync(join(fx.tmp, 'outside-member.yaml')));
  assert.deepEqual(writeJoint(loadWorkspace(root), 'pair', ['local', 'ledger-two'], { 'ledger-postgres': 'postgres' }, [{ env: 'ledger-two', from: 'ledger:docker-compose.yml' }]), ['envs/ledger-two.yaml', 'envs/pair.yaml']);
  assert.deepEqual(loadEnvSpec(loadWorkspace(root), 'pair').share, { 'ledger-postgres': 'postgres' });
  assert.equal(loadEnvSpec(loadWorkspace(root), 'ledger-two').from?.repo, 'ledger');
  const named = capture();
  assert.equal(await run(['env', 'init', '../escape', '--from', 'ledger:docker-compose.yml'], named.io, root), 1);
  assert.match(named.err.join('\n'), /env names are kebab-case/);
});

test('laru doctor on a fresh machine checks the machine; a workspace asked for by name that is not there is still an error', async () => {
  const fx = makeFixture();
  const c = capture();
  const code = await run(['doctor'], c.io, fx.tmp);
  assert.ok(c.out.some((l) => /docker/.test(l)), 'the machine is checked with no workspace');
  assert.ok(!c.err.some((l) => /not inside a Laru workspace/.test(l)), String(code));
  const bad = capture();
  assert.notEqual(await run(['doctor', '--ws', 'no-such-ws'], bad.io, fx.tmp), 0);
  assert.match(bad.err.join('\n'), /no-such-ws/, 'it says which workspace it did not find');
});

test('--fix turns systemd on in /etc/wsl.conf inside the [boot] there is, never a second one', async () => {
  const { withSystemd } = await import('../src/env-cli.ts');
  assert.equal(withSystemd(''), '[boot]\nsystemd=true\n');
  assert.equal(withSystemd('[network]\nhostname=x'), '[network]\nhostname=x\n[boot]\nsystemd=true\n');
  assert.equal(withSystemd('[boot]\ncommand=service ssh start\n[user]\ndefault=ana\n'), '[boot]\nsystemd=true\ncommand=service ssh start\n[user]\ndefault=ana\n');
  assert.equal(withSystemd('[boot]\nsystemd=false\n'), '[boot]\nsystemd=true\n');
  const on = '[boot]\nsystemd=true\n';
  assert.equal(withSystemd(on), on, 'already on: nothing to write');
  assert.equal(withSystemd('[user]\nsystemd=true\n'), '[user]\nsystemd=true\n[boot]\nsystemd=true\n', 'a systemd key in another section is not [boot]\'s');
  // a file there but unreadable is never taken for an empty one (which would be written over)
  const { readWslConf } = await import('../src/env-cli.ts');
  const { mkdtempSync, chmodSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'wslconf-'));
  assert.equal(readWslConf(join(dir, 'none.conf')), '');
  const locked = join(dir, 'wsl.conf');
  writeFileSync(locked, '[network]\nhostname=x\n');
  chmodSync(locked, 0o000);
  if (process.getuid?.() !== 0) assert.equal(readWslConf(locked), null);
  chmodSync(locked, 0o600);
  assert.equal(readWslConf(locked), '[network]\nhostname=x\n');
});

test('laru test contracts goes to an env that runs: one that is not up is said, and it exits 1', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws-ctr');
  assert.equal(await run(['init', root, '--app', 'comercio'], capture().io), 0);
  mkdirSync(join(root, 'envs'));
  writeFileSync(join(root, 'envs', 'local.yaml'), 'persistent: false\n');
  const c = capture();
  assert.equal(await run(['test', 'contracts'], c.io, root), 1);
  assert.deepEqual(c.err, ['local is absent; bring it up first: laru up local']);
  // --contract takes its value: the env stays the env, and the contract is the one asked for
  for (const argv of [['test', 'contracts', 'local', '--contract', 'ctr:x'], ['test', 'contracts', '--contract', 'ctr:x']]) {
    const d = capture();
    assert.equal(await run(argv, d.io, root), 1);
    assert.deepEqual(d.err, ['contract: no such contract'], argv.join(' '));
  }
});

test('docs write names each warning with where it is, not just how many', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  const c = capture();
  assert.equal(await run(['init', root, '--app', 'comercio'], c.io), 0);
  const file = join(fx.tmp, 'app.json');
  writeFileSync(file, JSON.stringify({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Una tienda que vende y devuelve pedidos pagados.', fields: { purpose: 'Probablemente vende cosas, etc.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }));
  const w = capture();
  assert.equal(await run(['docs', 'write', file], w.io, root), 0);
  assert.match(w.out[0], /wrote app:comercio .*\(\d+ warnings\)/);
  assert.ok(w.out.some((l) => /^ {2}fields\.purpose: .*probablemente/i.test(l)), w.out.join('\n'));
});

test('laru docs trace lists each criterion and use case with what proves it, and --json gives the rows', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  assert.equal(await run(['init', root, '--app', 'comercio'], capture().io), 0);
  const ws = loadWorkspace(root);
  const none = capture();
  assert.equal(await run(['docs', 'trace'], none.io, root), 0);
  assert.match(none.out.join('\n'), /No acceptance criterion nor use case/);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Una tienda que vende y devuelve pedidos pagados.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }).ok);
  assert.ok(knowledgeWrite(ws, { type: 'module', in: 'app:comercio', title: 'Devoluciones', kind: 'feature', status: 'active', summary: 'Devolver un pedido pagado.', fields: { purpose: 'El cliente devuelve un pedido.', usecases: [{ case: 'Pide una devolución', actor: 'Cliente' }] } }).ok);
  const text = capture();
  assert.equal(await run(['docs', 'trace'], text.io, root), 0);
  assert.deepEqual(text.out, ['- no-flow mod:devoluciones «Pide una devolución»: "Pide una devolución" names no flow that proves it', '\n1 criterion or use case: 1 with no flow.']);
  const json = capture();
  assert.equal(await run(['docs', 'trace', '--json'], json.io, root), 0);
  assert.deepEqual(JSON.parse(json.out[0]).map((r: { piece: string; status: string }) => [r.piece, r.status]), [['mod:devoluciones', 'no-flow']]);
});

test('laru rules prints the person\'s instructions: all, those about a moment, those about a task', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  assert.equal(await run(['init', root, '--app', 'comercio'], capture().io), 0);
  const ws = loadWorkspace(root);
  const none = capture();
  assert.equal(await run(['rules'], none.io, root), 0);
  assert.match(none.out.join('\n'), /No instructions yet/);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Una tienda que vende y devuelve pedidos pagados.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } }).ok);
  assert.ok(knowledgeWrite(ws, { type: 'agreement', in: 'app:comercio', title: 'Mi forma', status: 'active', summary: 'Cómo quiero que trabaje el agente aquí.', fields: { never: ['Publicar sin preguntar'], notes: '## PR\nTítulo con la HU.\n\n## Pruebas\nLos flujos afectados antes de entregar.' } }).ok);
  const pr = capture();
  assert.equal(await run(['rules', 'pr'], pr.io, root), 0);
  assert.match(pr.out.join('\n'), /^### PR\nTítulo con la HU\.$/);
  const task = capture();
  assert.equal(await run(['rules', '--for', 'corre las pruebas'], task.io, root), 0);
  assert.match(task.out.join('\n'), /### Pruebas/);
  assert.equal(await run(['rules', 'deploy'], capture().io, root), 2);
});

test('laru start gives an agent with no hooks the view a session starts with', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  assert.equal(await run(['init', root, '--app', 'comercio'], capture().io), 0);
  const c = capture();
  assert.equal(await run(['start'], c.io, root), 0);
  assert.match(c.out.join('\n'), /Laru workspace «[^»]*» \(comercio\)[\s\S]*How things are done here, with Laru/);
});

test('`laru tests mutation` mutates what changed since the map read it, and says what a build lacks to be mutated', async () => {
  const fx = makeFixture();
  const root = join(fx.tmp, 'ws');
  const c = capture();
  await run(['init', root, '--app', 'comercio'], c.io);
  await run(['repo', 'add', fx.portalUrl, '--role', 'frontend'], c.io, root);
  await run(['map'], c.io, root);
  const t = capture();
  assert.equal(await run(['tests', 'mutation'], t.io, root), 2);
  assert.equal(await run(['tests', 'mutation', 'portal'], t.io, root), 0);
  assert.match(t.out.at(-1)!, /^No code of portal changed since [0-9a-f]{7}: nothing to mutate$/);
  writeFileSync(join(loadWorkspace(root).checkouts.portal, 'src/server.ts'), 'export {};\n');
  assert.equal(await run(['tests', 'mutation', 'portal'], t.io, root), 1, 'a build Laru cannot mutate fails the command');
  assert.match(t.err.at(-1)!, /^portal:\.: Stryker mutates JavaScript and TypeScript, and the project does not have @stryker-mutator\/core/);
  // another build mutated by its tool (here a gremlins that writes its report) does not make up for it
  const bin = join(fx.tmp, 'bin'), path = process.env.PATH;
  mkdirSync(bin);
  writeFileSync(join(bin, 'gremlins'), `#!/bin/sh\nfor a; do case "$a" in --output=*) out="\${a#--output=}";; esac; done\nprintf '%s' '{"files":[{"file_name":"price.go","mutations":[{"type":"ARITHMETIC_BASE","status":"KILLED","line":3}]}]}' > "$out"\n`, { mode: 0o755 });
  const checkout = loadWorkspace(root).checkouts.portal;
  mkdirSync(join(checkout, 'svc'));
  writeFileSync(join(checkout, 'svc/go.mod'), 'module acme.example/svc\n');
  writeFileSync(join(checkout, 'svc/price.go'), 'package svc\n');
  writeFileSync(join(checkout, 'tool.py'), 'x = 1\n');
  process.env.PATH = `${bin}${delimiter}${path}`;
  const m = capture();
  try { assert.equal(await run(['tests', 'mutation', 'portal'], m.io, root), 1, 'the skipped build still fails it'); } finally { process.env.PATH = path; }
  assert.match(m.out.join('\n'), /^100% of 1 mutants killed\n- svc: 100% of 1 mutants killed \(gremlins, /);
  assert.ok(m.err.includes('Not mutated: tool.py: no build of portal in a language Laru mutates holds it'), m.err.join('\n'));
});

test('`laru docs contract-changes` lists what changed in the contracts since their last tag, and exits 1 on a breaking one', async () => {
  const fx = makeFixture();
  const seed = join(fx.tmp, 'seed', 'billing');
  const api = (paths: string) => `openapi: 3.0.0\ninfo: { title: Billing, version: '1' }\npaths:\n${paths}`;
  const commit = (paths: string) => { fx.write(seed, { 'openapi.yaml': api(paths) }); fx.sh(seed, 'add', '-A'); fx.sh(seed, 'commit', '--quiet', '-m', 'docs: api'); };
  commit("  /refunds:\n    get: { responses: { '200': { description: ok } } }\n    delete: { responses: { '204': { description: gone } } }\n");
  fx.sh(seed, 'tag', 'v1.0.0');
  commit("  /refunds:\n    get: { responses: { '200': { description: ok } } }\n");
  fx.sh(seed, 'push', '--quiet', '--tags', fx.billingUrl.replace('file://', ''), 'main');
  const root = join(fx.tmp, 'ws'), c = capture();
  await run(['init', root, '--app', 'comercio'], c.io);
  await run(['repo', 'add', fx.billingUrl], c.io, root);
  await run(['map'], c.io, root);
  const said = capture();
  assert.equal(await run(['docs', 'contract-changes'], said.io, root), 1);
  assert.deepEqual(said.out, ['repo:billing (since v1.0.0)\n  BREAKING: DELETE /refunds was removed']);
  // --since is a ref of the workspace's git, for its contract pieces: each project still counts from its own last tag
  const typo = capture();
  assert.equal(await run(['docs', 'contract-changes', '--since', 'v1.0.0'], typo.io, root), 1);
  assert.deepEqual(typo.err, ['v1.0.0 is not a commit of the workspace\'s git']);
});
