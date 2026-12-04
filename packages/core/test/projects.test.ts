/**
 * Several projects in one workspace: a git repo first, then a plain folder that talks to it. Names an earlier project
 * holds stay bare; hosts resolve as the projects reach each other side by side; the folder is read, never written.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  addRepo, changesFromWorktrees, checkWorkspace, context, coverage, evaluateConventions, freshness, initWorkspace, knowledgeWrite, linkRepo, loadGraph, loadKnowledge, loadWorkspace, preEdit, refreshMap, repoStatus, scanFolder, shareFolder, verify, WorkspaceError, writeAgentFiles,
} from '../src/index.ts';
import { locate } from '../src/hooks.ts';
import { STANDARD } from '../src/knowledge/standard.ts';
import { BILLING, makeFixture, snapshotOf } from './fixture.ts';

const SHOP = {
  'docker-compose.yml': 'services:\n  postgres:\n    image: postgres:16\n  frontend:\n    build: ./frontend\n    ports: ["4200:80"]\n  api:\n    build: ./api\n    ports: ["18080:8080"]\n    depends_on: [postgres]\n',
  'frontend/Dockerfile': 'FROM nginx:alpine\n',
  'api/pom.xml': '<project><artifactId>shop-api</artifactId><build><plugins><plugin><artifactId>quarkus-maven-plugin</artifactId></plugin></plugins></build></project>',
  'api/src/main/resources/application.properties': 'quarkus.http.port=8080\nquarkus.datasource.jdbc.url=jdbc:postgresql://postgres:5432/shop\n',
  'api/src/main/java/shop/OrderResource.java': '@Path("/orders")\npublic class OrderResource {\n  @GET @Path("/{id}") public Order get(@PathParam("id") String id) { return null; }\n}\n',
};

const AUDIT = {
  'docker-compose.yml': 'services:\n  postgres:\n    image: postgres:16\n  frontend:\n    build: ./web\n    ports: ["4300:80"]\n  audit-api:\n    build: ./api\n    depends_on: [postgres]\n',
  'web/Dockerfile': 'FROM nginx:alpine\n',
  'api/pom.xml': '<project><artifactId>audit-api</artifactId><build><plugins><plugin><artifactId>quarkus-maven-plugin</artifactId></plugin></plugins></build></project>',
  'api/src/main/resources/application.properties': [
    'quarkus.http.port=8090',
    'quarkus.datasource.jdbc.url=jdbc:postgresql://postgres:5432/audit',
    'shop.orders.url=http://api:8080/orders',
    'shop.health.url=http://host.docker.internal:18080/health',
  ].join('\n') + '\n',
  'api/src/main/java/audit/AuditResource.java': '@Path("/audit")\npublic class AuditResource {\n  @GET public List<Entry> list() { return null; }\n}\n',
  '.env': 'AUDIT_TOKEN=s3cr3t-value\n',
  '.env.example': 'AUDIT_TOKEN=\n',
  'node_modules/left-pad/index.js': 'module.exports = 1;\n',
};


test('a git project and a folder project: names, hosts across projects, anchors and impact on the folder', async (t) => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  // the shop as a git remote, the audit as a plain folder (no git)
  const shopWork = join(fx.tmp, 'seed', 'shop');
  fx.write(shopWork, SHOP);
  for (const a of [['init', '--quiet', '-b', 'main'], ['add', '-A'], ['commit', '--quiet', '-m', 'first'], ['remote', 'add', 'origin', 'https://example.test/shop.git']]) fx.sh(shopWork, ...a);
  const audit = join(fx.tmp, 'code', 'vaultflow-audit');
  fx.write(audit, AUDIT);
  const before = snapshotOf(audit);

  await t.test('a folder without git is added as a folder project; laru.yaml has no url or branch for it', async () => {
    await addRepo(ws, shopWork);
    const r = await addRepo(ws, audit, { name: 'audit', title: 'Auditoría', ignore: ['data/'] });
    assert.deepEqual({ source: r.source, url: r.url, branch: r.branch }, { source: 'folder', url: '', branch: '' });
    const w = loadWorkspace(ws.root);
    assert.deepEqual(w.repos.map((x) => `${x.name}:${x.source}`), ['shop:git', 'audit:folder']);
    assert.deepEqual(w.repos[1].ignore, ['data/']);
    assert.equal(w.repos[1].title, 'Auditoría');
  });

  await t.test('overlapping folders are refused, naming both paths', async () => {
    mkdirSync(join(audit, 'tools'), { recursive: true });
    await assert.rejects(addRepo(ws, join(audit, 'tools'), { name: 'tools' }), (e: WorkspaceError) => e.message.includes(join(audit, 'tools')) && e.message.includes('audit'));
    await assert.rejects(addRepo(ws, join(fx.tmp, 'code')), /overlaps audit/);
    await assert.rejects(addRepo(ws, ws.root), /overlap/);
    await assert.rejects(linkRepo(ws, 'audit', fx.tmp), /overlap/);
    rmSync(join(audit, 'tools'), { recursive: true });
  });

  let g: ReturnType<typeof loadGraph>;
  await t.test('the earlier project keeps bare names; the later one gets its repo as prefix, and the map says so', async () => {
    const { map } = await refreshMap(ws);
    g = loadGraph(ws);
    const ids = new Set(map.nodes.map((n) => n.id));
    for (const id of ['svc:frontend', 'svc:api', 'ds:postgres', 'svc:audit-frontend', 'svc:audit-api', 'ds:audit-postgres']) assert.ok(ids.has(id), `missing ${id}`);
    assert.deepEqual(map.names?.shop, { postgres: 'postgres', frontend: 'frontend', api: 'api' });
    assert.deepEqual(map.names?.audit, { postgres: 'audit-postgres', frontend: 'audit-frontend', 'audit-api': 'audit-api' });
    assert.equal(map.nodes.find((n) => n.id === 'ds:audit-postgres')?.repo, 'audit');
    assert.equal(map.repos.find((r) => r.name === 'audit')?.ref, 'carpeta');
    assert.equal(map.nodes.find((n) => n.id === 'repo:audit')?.attrs?.source, 'folder');
    assert.deepEqual(snapshotOf(audit), before, 'reading it changed nothing in the folder');
    assert.ok(!existsSync(join(audit, '.git')));
  });

  await t.test('a host resolves in its own project first, then across, then by published host port', () => {
    const fact = (s: string, o: string) => g.map.facts.find((f) => f.s === s && f.o === o);
    assert.ok(fact('svc:audit-api', 'ds:audit-postgres'), 'postgres in audit is audit\'s own');
    assert.ok(!fact('svc:audit-api', 'ds:postgres'));
    assert.ok(fact('svc:api', 'ds:postgres'), 'and the shop keeps its own');
    const byName = g.map.facts.find((f) => f.s === 'svc:audit-api' && f.o === 'svc:api' && /shop\.orders\.url/.test(f.note ?? ''));
    assert.ok(byName, 'api is only the shop\'s: audit reaches it by name');
    assert.match(byName!.note!, /across projects/);
    assert.equal(byName!.origin, 'extracted');
    const byPort = g.map.facts.find((f) => f.s === 'svc:audit-api' && f.o === 'svc:api' && /shop\.health\.url/.test(f.note ?? ''));
    assert.ok(byPort, 'host.docker.internal:18080 is what the shop\'s api publishes');
    assert.match(byPort!.note!, /across projects/);
    assert.ok(!g.map.facts.some((f) => f.s === 'svc:audit-api' && f.o === 'ds:audit-postgres' && /across/.test(f.note ?? '')));
  });

  await t.test('what Laru reads of the folder leaves out .env, node_modules and the ignored paths', () => {
    const ex = JSON.parse(readFileSync(join(ws.root, '.laru', 'extract', 'audit.json'), 'utf8'));
    const files = Object.keys(ex.tree);
    assert.ok(files.includes('.env.example') && files.includes('docker-compose.yml'));
    assert.ok(!files.includes('.env') && !files.some((f) => f.startsWith('node_modules/')));
  });

  await t.test('the map leaves a copy of the folder in projects/, without what it leaves out; a teammate with no link reads it', async () => {
    const copy = join(ws.root, 'projects', 'audit');
    assert.equal(readFileSync(join(copy, 'docker-compose.yml'), 'utf8'), AUDIT['docker-compose.yml']);
    assert.ok(existsSync(join(copy, '.env.example')) && !existsSync(join(copy, '.env')) && !existsSync(join(copy, 'node_modules')));
    const theirs = join(fx.tmp, 'theirs');
    mkdirSync(theirs);
    for (const f of ['laru.yaml', 'projects']) cpSync(join(ws.root, f), join(theirs, f), { recursive: true });
    const home = process.env.LARU_HOME;
    process.env.LARU_HOME = join(fx.tmp, 'their-home');
    try {
      const w = loadWorkspace(theirs);
      assert.equal(w.checkouts.audit, join(realpathSync(theirs), 'projects', 'audit'));
      assert.equal(w.checkouts.shop, undefined, 'a git project is cloned by laru sync, never carried');
      const { tree } = await scanFolder(w, 'audit');
      assert.equal(await shareFolder(w, 'audit', tree), false, 'the copy is never written over itself');
      // the author's folder emptied: the map still runs and the team's copy stays
      const empty = join(fx.tmp, 'code', 'emptied');
      mkdirSync(empty);
      await linkRepo(ws, 'audit', empty);
      assert.equal(await shareFolder(ws, 'audit', (await scanFolder(ws, 'audit')).tree), false);
      assert.ok(existsSync(join(copy, 'docker-compose.yml')));
      await linkRepo(ws, 'audit', audit);
    } finally { process.env.LARU_HOME = home; }
  });

  await t.test('a piece anchored in the folder goes stale after an edit and a map; impact sees M, A and D', async () => {
    const w = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x, g); assert.ok(r.ok, JSON.stringify(r.issues)); };
    w({ type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Auditoría'] } });
    w({ type: 'module', id: 'mod:auditoria', in: 'app:tienda', title: 'Auditoría', summary: 'Registro.', kind: 'area', anchors: ['audit:api/src/main/java/audit/**'], fields: { purpose: 'Auditar.' } });
    w({ type: 'convention', in: 'mod:auditoria', title: 'Sin System.out', summary: 'Logger.', fields: { rule: 'Nada de System.out.', rationale: 'Se pierde.', good: '`log.info(...)`', check: ['forbid: System\\.out\\.print'] } });
    assert.equal(freshness(ws, loadKnowledge(ws).byId.get('mod:auditoria')!), 'fresh');
    const file = join(audit, 'api/src/main/java/audit/AuditResource.java');
    writeFileSync(file, '@Path("/audit")\npublic class AuditResource {\n  @GET public List<Entry> list() { System.out.println("x"); return null; }\n}\n');
    writeFileSync(join(audit, 'api/src/main/java/audit/Entry.java'), 'public class Entry {}\n');
    rmSync(join(audit, 'web/Dockerfile'));
    const changes = await changesFromWorktrees(ws, ['audit']);
    assert.deepEqual(changes.map((c) => `${c.status} ${c.path}`).sort(), ['A api/src/main/java/audit/Entry.java', 'D web/Dockerfile', 'M api/src/main/java/audit/AuditResource.java']);
    assert.match(changes.find((c) => c.status === 'M')!.content!, /System\.out/, 'content is read from the folder');
    const st = await repoStatus(ws, ws.repos[1]);
    assert.equal(st.changed, 3);
    assert.equal(st.sinceVerified, null, 'never verified');
    await refreshMap(ws);
    assert.equal(freshness(ws, loadKnowledge(ws).byId.get('mod:auditoria')!), 'stale');
    const conv = [...(await evaluateConventions(ws, loadKnowledge(ws))).values()].flatMap((r) => r.violations);
    assert.deepEqual(conv.map((v) => `${v.file}:${v.line}`), ['audit:api/src/main/java/audit/AuditResource.java:3']);
    await verify(ws, loadGraph(ws).map);
    assert.equal((await repoStatus(ws, ws.repos[1])).sinceVerified, 0);
    writeFileSync(join(audit, 'api/src/main/java/audit/Entry.java'), 'public class Entry { int n; }\n');
    assert.equal((await repoStatus(ws, ws.repos[1])).sinceVerified, 1);
  });

  await t.test('a piece\'s context gives what it declares first, and the code only where code is written', () => {
    const g2 = loadGraph(ws);
    const mod = context(g2, ws, 'mod:auditoria', 20000);
    assert.ok(mod.indexOf('## Declared') < mod.indexOf('## Endpoints in the code and in no contract') && mod.includes('- GET /audit'), mod);
    assert.match(mod, /## Facets[^#]*conv:/, 'its own convention, among its facets');
    const conv = context(g2, ws, (loadKnowledge(ws).pieces.find((p) => p.type === 'convention'))!.id, 20000);
    assert.match(conv, /## Declared/);
    assert.doesNotMatch(conv, /Endpoints|Conventions inherited|Tests of its code/, 'a convention is not where code is written');
  });

  await t.test('hooks find the longest checkout holding a file', () => {
    const k = loadKnowledge(ws);
    assert.ok(k.byId.get('mod:auditoria'));
    const out = preEdit(ws, { session_id: 'p', tool_name: 'Edit', tool_input: { file_path: join(ws.checkouts.audit, 'api/src/main/java/audit/AuditResource.java') } }) as { hookSpecificOutput: { additionalContext: string } } | null;
    assert.match(out!.hookSpecificOutput.additionalContext, /Sin System\.out/);
    // checkouts never nest (add refuses it), but an older checkouts.yaml might: the longest wins
    const nested = { ...ws, checkouts: { outer: '/x', inner: '/x/y' } };
    assert.deepEqual(locate(nested, '/x/y/z.ts'), { repo: 'inner', path: 'z.ts' });
    assert.deepEqual(locate(nested, '/x/z.ts'), { repo: 'outer', path: 'z.ts' });
  });

  await t.test('the folder was never written: no .git, and only the files the test edited changed', () => {
    assert.ok(!existsSync(join(audit, '.git')));
    const edited = /^(api\/src\/main\/java\/audit|web)(\/|@)/;
    assert.deepEqual(snapshotOf(audit).filter((l) => !edited.test(l)), before.filter((l) => !edited.test(l)));
  });
});

test('a folder that is itself a git repo without a remote: its own .git is never read or written', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'solo', title: 'Solo' });
  const dir = join(fx.tmp, 'code', 'tool');
  fx.write(dir, { 'a.txt': 'a\n', 'b/c.txt': 'c\n' });
  fx.sh(dir, 'init', '--quiet', '-b', 'main');
  const marker = Date.now() / 1000 - 3600;
  utimesSync(join(dir, '.git', 'HEAD'), marker, marker);
  const r = await addRepo(ws, dir);
  assert.equal(r.source, 'folder', 'a work tree without origin is a folder project');
  assert.equal(r.name, 'tool');
  await refreshMap(ws);
  assert.ok(!existsSync(join(dir, '.git', 'index')), 'its index was never created');
  assert.equal(Math.round(statSync(join(dir, '.git', 'HEAD')).mtimeMs / 1000), Math.round(marker));
  const ex = loadGraph(ws).map.repos[0];
  assert.equal(ex.ref, 'carpeta');
});

test('two workspaces with one app id share checkouts.yaml: each sees only the projects its laru.yaml names', async () => {
  const fx = makeFixture();
  const a = initWorkspace(join(fx.tmp, 'a'), { app: 'shop', title: 'A' });
  const b = initWorkspace(join(fx.tmp, 'b'), { app: 'shop', title: 'B' });
  const tool = join(fx.tmp, 'code', 'tool'), audit = join(fx.tmp, 'code', 'audit');
  fx.write(tool, { 'a.txt': 'a\n' });
  fx.write(audit, { 'a.txt': 'a\n' });
  await addRepo(a, tool);
  await addRepo(b, audit);
  writeAgentFiles(loadWorkspace(a.root));
  assert.deepEqual(Object.keys(loadWorkspace(a.root).checkouts), ['tool']);
  assert.deepEqual(Object.keys(loadWorkspace(b.root).checkouts), ['audit']);
  const dirs = JSON.parse(readFileSync(join(a.root, '.claude', 'settings.local.json'), 'utf8')).permissions.additionalDirectories;
  assert.ok(!dirs.includes(realpathSync(audit)), 'the other workspace\'s folder is not granted to this one\'s agents');
  await linkRepo(loadWorkspace(a.root), 'tool', tool); // a save from A keeps B's entry
  assert.deepEqual(Object.keys(loadWorkspace(b.root).checkouts), ['audit']);
});

test('a single-project map is the one main built, plus the identity names table', async () => {
  // billing-map.main.json: main (1ceaa3a) mapping this same repo, with fixed commit dates so the hashes match.
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-single-')));
  process.env.LARU_HOME = join(tmp, 'home');
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  const work = join(tmp, 'seed', 'billing');
  for (const [p, c] of Object.entries(BILLING)) { mkdirSync(dirname(join(work, p)), { recursive: true }); writeFileSync(join(work, p), c); }
  for (const a of [['init', '-q', '-b', 'main'], ['add', '-A'], ['commit', '-q', '-m', 'first']]) execFileSync('git', a, { cwd: work, stdio: 'pipe', env });
  execFileSync('git', ['clone', '-q', '--bare', work, join(tmp, 'remotes', 'billing.git')], { stdio: 'pipe', env });
  const ws = initWorkspace(join(tmp, 'ws'), { app: 'acme', title: 'Acme' });
  await addRepo(ws, `file://${join(tmp, 'remotes', 'billing.git')}`, { name: 'billing' });
  await refreshMap(ws);
  const { builtAt: _b, names, ...now } = JSON.parse(readFileSync(join(ws.root, '.laru', 'map.json'), 'utf8').replaceAll(tmp, '<tmp>'));
  assert.deepEqual(now, JSON.parse(readFileSync(new URL('./fixtures/billing-map.main.json', import.meta.url), 'utf8')));
  assert.deepEqual(names, { billing: { 'billing-api': 'billing-api', kafka: 'kafka', postgres: 'postgres' } });
});

test('a base URL read from a variable its compose sets resolves like any host: by name across projects, by published port', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  const shopWork = join(fx.tmp, 'seed', 'shop');
  fx.write(shopWork, SHOP);
  for (const a of [['init', '--quiet', '-b', 'main'], ['add', '-A'], ['commit', '--quiet', '-m', 'first'], ['remote', 'add', 'origin', 'https://example.test/shop.git']]) fx.sh(shopWork, ...a);
  const ledger = join(fx.tmp, 'code', 'ledger');
  fx.write(ledger, {
    'docker-compose.yml': 'services:\n  ledger:\n    build: ./svc\n    environment:\n      ORDERS_URL: http://api:8080\n      HEALTH_URL: http://host.docker.internal:18080/q/health\n      STOCK_URL: ${STOCK_URL}\n',
    'svc/Dockerfile': 'FROM node:24-alpine\nCOPY . /srv\nCMD ["node", "/srv/server.js"]\n',
    'svc/package.json': JSON.stringify({ name: 'ledger', dependencies: { pg: '8.13.1' } }),
    'svc/server.js': [
      "const ORDERS = process.env.ORDERS_URL ?? 'http://localhost:8080';",
      "const HEALTH = process.env.HEALTH_URL ?? 'http://localhost:18080/q/health';",
      "const STOCK = process.env.STOCK_URL;",
      'async function sync(id) { await fetch(`${ORDERS}/orders/${id}`); await fetch(HEALTH); await fetch(`${STOCK}/items/${id}`); }',
    ].join('\n'),
  });
  await addRepo(ws, shopWork);
  await addRepo(ws, ledger, { name: 'ledger' });
  const { map } = await refreshMap(ws);
  const calls = map.facts.filter((f) => f.s === 'svc:ledger' && (f.p === 'calls' || f.p === 'uses')).map((f) => `${f.o} ${f.note}`);
  assert.ok(calls.some((c) => /^ep:api:GET \/orders\/\{id\} .*base URL from ORDERS_URL, across projects$/.test(c)), calls.join('\n'));
  assert.ok(calls.some((c) => /^svc:api .*base URL from HEALTH_URL, across projects$/.test(c)), 'host.docker.internal:18080 is what the shop publishes for api');
  assert.ok(calls.some((c) => /^ext:stock .*base URL from STOCK_URL$/.test(c)), 'a value its compose interpolates is no address: the name decides, as before');
});

test('a front is where people go, never a call of a service; a local port is the one its compose publishes, before any container’s own', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  const code = join(fx.tmp, 'code', 'shop');
  fx.write(code, {
    'docker-compose.yml': 'services:\n  postgres-master:\n    image: postgres:16\n    ports: ["5432:5432"]\n  postgres-replica:\n    build: ./replica\n    ports: ["5433:5432"]\n  backend:\n    build: ./back\n    ports: ["8080:8080"]\n  frontend:\n    build: ./front\n    ports: ["3000:3000"]\n',
    'replica/Dockerfile': 'FROM postgres:16\n',
    'back/pom.xml': '<project><artifactId>backend</artifactId><build><plugins><plugin><artifactId>quarkus-maven-plugin</artifactId></plugin></plugins></build></project>',
    'back/src/main/resources/application.properties': [
      'quarkus.http.port=8080',
      'quarkus.datasource.jdbc.url=jdbc:postgresql://localhost:5432/shop',
      'quarkus.datasource.read.jdbc.url=jdbc:postgresql://localhost:5433/shop',
      // the address the mails it sends link to: a person opens it, the backend never calls it
      'auth.email.url=http://frontend:3000',
    ].join('\n'),
    'front/package.json': JSON.stringify({ name: 'front', dependencies: { next: '16.1.1', react: '19', 'react-dom': '19' }, scripts: { build: 'next build', start: 'next start' } }),
  });
  await addRepo(ws, code, { name: 'shop' });
  const { map } = await refreshMap(ws);
  const out = map.facts.filter((f) => f.s === 'svc:backend' && (f.p === 'calls' || f.p === 'uses')).map((f) => `${f.p} ${f.o} ${f.note}`);
  assert.equal(map.nodes.find((n) => n.id === 'svc:frontend')?.kind, 'web');
  assert.ok(!out.some((c) => c.includes('svc:frontend')), out.join('\n'));
  assert.ok(out.some((c) => /^uses ds:postgres-master config quarkus\.datasource\.jdbc\.url$/.test(c)), `localhost:5432 is the master's published port: ${out.join(' | ')}`);
  assert.ok(out.some((c) => /^uses ds:postgres-replica config quarkus\.datasource\.read\.jdbc\.url$/.test(c)), 'and 5433 the replica\'s');
  // a folder whose Dockerfile only builds FROM postgres is a store like its master, never a service of its own
  assert.equal(map.nodes.find((n) => n.id === 'ds:postgres-replica')?.kind, 'relational');
  assert.ok(!map.nodes.some((n) => n.id === 'svc:postgres-replica'));
});

test('a documented compose service the map reads as a store now keeps its documentation, its runbook and its links', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  const code = join(fx.tmp, 'code', 'shop');
  fx.write(code, { 'docker-compose.yml': 'services:\n  postgres-master:\n    image: postgres:16\n  postgres-replica:\n    build: ./replica\n', 'replica/Dockerfile': 'FROM postgres:16\n' });
  await addRepo(ws, code, { name: 'shop' });
  // written while the map read it as a service
  const e = STANDARD.application.example;
  const ok = (r: { ok: boolean }) => assert.ok(r.ok, JSON.stringify(r));
  ok(knowledgeWrite(ws, { type: 'application', title: e.title, kind: e.kind, status: e.status, summary: e.summary, fields: e.fields as never }));
  ok(knowledgeWrite(ws, { type: 'service', in: 'app:tienda', id: 'svc:postgres-replica', title: 'postgres-replica', status: 'active', summary: 'Copia de solo lectura del maestro.', fields: {} }));
  ok(knowledgeWrite(ws, { type: 'guide', in: 'app:tienda', title: 'Levantar en local', status: 'active', summary: 'Cómo levantar la tienda.', fields: { goal: 'Tener [[ds:postgres-master]] y [[svc:postgres-replica]] arriba.', steps: ['laru up local'] } }));
  await refreshMap(ws);
  const g = loadGraph(ws), k = loadKnowledge(ws);
  assert.ok(g.nodes.has('ds:postgres-replica') && !g.nodes.has('svc:postgres-replica'));
  // the runbook that names it by its old id still covers it
  const operate = coverage(ws, k, g, k.byId.get('app:tienda')!).find((c) => c.stage === 'operate')!;
  assert.equal(operate.state, 'full', JSON.stringify(operate.reasons));
  // the check says what to do with its id, and owes no documentation of the store
  const issues = (await checkWorkspace(ws, g)).issues;
  assert.ok(issues.some((i) => i.key === 'moved-on-map' && i.id === 'svc:postgres-replica' && i.params?.to === 'ds:postgres-replica' && i.params?.type === 'datastore'), JSON.stringify(issues.map((i) => i.key)));
  assert.ok(!issues.some((i) => i.key === 'undocumented' && i.id === 'ds:postgres-replica'));
  // its context is the store's, with its piece's sections
  const said = context(g, ws, 'svc:postgres-replica');
  assert.match(said, /^# ds:postgres-replica/);
  assert.match(said, /\(docs\/services\/postgres-replica\/service\.md\)/);
});

test('a store or an external system the map has no node for says how to put it there, and once laru.yaml declares it the map has it', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  const code = join(fx.tmp, 'code', 'shop');
  fx.write(code, { 'docker-compose.yml': 'services:\n  postgres-master:\n    image: postgres:16\n' });
  await addRepo(ws, code, { name: 'shop' });
  const e = STANDARD.application.example;
  const ok = (r: { ok: boolean }) => assert.ok(r.ok, JSON.stringify(r));
  ok(knowledgeWrite(ws, { type: 'application', title: e.title, kind: e.kind, status: e.status, summary: e.summary, fields: e.fields as never }));
  // a supplier's catalogue fetched by hand and a folder of files: nothing in the code makes either a node
  ok(knowledgeWrite(ws, { type: 'external', in: 'app:tienda', id: 'ext:proveedor', title: 'Proveedor', kind: 'partner', status: 'active', summary: 'El catálogo del proveedor, bajado a mano.', fields: { purpose: 'Trae el catálogo del proveedor.' } }));
  ok(knowledgeWrite(ws, { type: 'datastore', in: 'app:tienda', id: 'ds:archivo', title: 'Archivo', kind: 'file', status: 'active', summary: 'Las descargas, tal como llegaron.', fields: { ownership: 'La escribe el extractor.', dataflow: 'Del proveedor al archivo.' } }));
  await refreshMap(ws);
  const off = (await checkWorkspace(ws, loadGraph(ws))).issues.filter((i) => i.key === 'off-map').map((i) => [i.id, i.params?.entry, i.block]);
  assert.deepEqual(off.sort(), [['ds:archivo', 'stores: archivo', 'contrast'], ['ext:proveedor', 'stores: proveedor, external: true', 'contrast']]);
  writeFileSync(join(ws.root, 'laru.yaml'), `${readFileSync(join(ws.root, 'laru.yaml'), 'utf8')}stores:\n  proveedor: { external: true, kind: partner }\n  archivo: { kind: file }\n`);
  const again = loadWorkspace(ws.root);
  await refreshMap(again);
  const g = loadGraph(again);
  assert.ok(g.nodes.has('ext:proveedor') && g.nodes.has('ds:archivo'), 'each declared one is a node of the map, where its page is');
  assert.deepEqual((await checkWorkspace(again, g)).issues.filter((i) => i.key === 'off-map'), []);
});

test('a project’s group (the application it belongs to) is read, kept when the project is added again, reaches the map, and is refused empty', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  const audit = join(fx.tmp, 'code', 'audit');
  fx.write(audit, AUDIT);
  await addRepo(ws, audit, { name: 'audit' });
  const file = join(ws.root, 'laru.yaml');
  writeFileSync(file, readFileSync(file, 'utf8').replace('    source: folder\n', '    source: folder\n    group: Auditoría\n'));
  assert.equal(loadWorkspace(ws.root).repos[0].group, 'Auditoría');
  await addRepo(loadWorkspace(ws.root), audit, { name: 'audit', title: 'Registro' });
  const w = loadWorkspace(ws.root);
  assert.deepEqual([w.repos[0].group, w.repos[0].title], ['Auditoría', 'Registro'], 'adding the project again keeps its group');
  assert.equal((await refreshMap(w)).map.repos[0].group, 'Auditoría');
  writeFileSync(file, readFileSync(file, 'utf8').replace('group: Auditoría', 'group: "  "'));
  assert.throws(() => loadWorkspace(ws.root), (e: WorkspaceError) => e.at === 'repos.audit.group');
});

test('services laru.yaml declares: a Lambda folder with its routes, a gateway the compose runs from an image, and who calls whom', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'portal', title: 'Portal' });
  const portal = join(fx.tmp, 'code', 'portal');
  fx.write(portal, {
    'docker-compose.yml': [
      'services:',
      '  api-gateway:', '    image: kong:3.6', '    ports: ["8000:8000"]',
      '  usuarios:', '    image: public.ecr.aws/lambda/nodejs:20', '    volumes: ["./lambdas/usuarios:/var/task"]',
      '  postgres:', '    image: postgres:16',
    ].join('\n'),
    'lambdas/usuarios/package.json': JSON.stringify({ name: 'usuarios', dependencies: { pg: '8' } }),
    'lambdas/usuarios/index.js': "const routes = { 'GET /usuarios': list };\nexports.handler = async (event) => routes[`${event.httpMethod} ${event.path}`](event);",
    'lambdas/pagos/package.json': JSON.stringify({ name: 'pagos' }),
  });
  await addRepo(ws, portal, { name: 'portal' });
  const file = join(ws.root, 'laru.yaml');
  writeFileSync(file, readFileSync(file, 'utf8') + [
    'services:',
    '  api-gateway:', '    repo: portal', '    kind: gateway', '    endpoints: ["/usuarios/**", GET /usuarios]', '    calls: ["usuarios GET /usuarios/{id}", pagos]',
    '  usuarios:', '    repo: portal', '    dir: lambdas/usuarios', '    kind: lambda', '    endpoints: [GET /usuarios, "/usuarios/{id}"]', '    calls: [postgres, api.vendor.example]',
    '  pagos:', '    repo: portal', '    dir: lambdas/pagos', '    kind: lambda',
  ].join('\n') + '\n');
  const { map } = await refreshMap(loadWorkspace(ws.root));
  const svc = map.nodes.filter((n) => n.type === 'service').map((n) => `${n.name} ${n.kind}`).sort();
  assert.deepEqual(svc, ['api-gateway gateway', 'pagos lambda', 'usuarios lambda']);
  assert.ok(!map.nodes.some((n) => n.id === 'ext:api-gateway' || n.id === 'ext:usuarios'), 'a container the workspace declares a service is no longer infrastructure');
  assert.deepEqual(map.nodes.filter((n) => n.type === 'endpoint').map((n) => n.id).sort(), ['ep:api-gateway:ANY /usuarios/**', 'ep:api-gateway:GET /usuarios', 'ep:usuarios:ANY /usuarios/{id}', 'ep:usuarios:GET /usuarios']);
  const facts = map.facts.filter((f) => f.origin === 'declared' && f.s.startsWith('svc:') && f.p !== 'exposes').map((f) => `${f.s} ${f.p} ${f.o}`).sort();
  assert.deepEqual(facts, ['svc:api-gateway calls ep:usuarios:ANY /usuarios/{id}', 'svc:api-gateway calls svc:pagos', 'svc:usuarios uses ds:postgres', 'svc:usuarios uses ext:api.vendor.example']);
  assert.equal(map.names?.portal?.['api-gateway'], 'api-gateway', 'its compose name still runs it');
  assert.ok(map.facts.some((f) => f.s === 'ep:api-gateway:ANY /usuarios/**' && f.p === 'forwards-to' && f.o === 'ep:usuarios:GET /usuarios'), 'a declared gateway forwards to what its declared calls reach');
  assert.deepEqual(map.facts.filter((f) => f.s === 'ep:api-gateway:GET /usuarios' && f.p === 'forwards-to').map((f) => f.o), ['ep:usuarios:GET /usuarios'], 'its exact route passes the call on to the same route of the service it calls');
});

test('laru.yaml says what an image does not: stores of any kind, topics, a service’s own application, and pieces no project holds', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'portal', title: 'Portal' });
  const portal = join(fx.tmp, 'code', 'portal');
  fx.write(portal, {
    'docker-compose.yml': ['services:', '  colas:', '    image: softwaremill/elasticmq:1.5', '  rara:', '    image: acme/tool:1'].join('\n'),
    'lambdas/usuarios/package.json': JSON.stringify({ name: 'usuarios' }),
    'lambdas/pagos/package.json': JSON.stringify({ name: 'pagos' }),
  });
  await addRepo(ws, portal, { name: 'portal' });
  const file = join(ws.root, 'laru.yaml');
  writeFileSync(file, readFileSync(file, 'utf8') + [
    'stores:',
    '  colas: { repo: portal, kind: queue }',
    '  ledger: { kind: event-store }',
    '  stripe: { kind: payments, external: true }',
    'services:',
    '  usuarios: { repo: portal, dir: lambdas/usuarios, group: Usuarios, publishes: [usuario-creado], calls: [ledger, colas] }',
    '  pagos: { repo: portal, dir: lambdas/pagos, group: Pagos, consumes: [usuario-creado], calls: [stripe] }',
    '  apigw: { kind: aws-api-gateway, group: Usuarios, calls: [usuarios] }',
  ].join('\n') + '\n');
  const { map } = await refreshMap(loadWorkspace(ws.root));
  const node = (id: string) => map.nodes.find((n) => n.id === id);
  assert.deepEqual([node('ds:colas')?.kind, node('ds:ledger')?.kind, node('ext:stripe')?.kind, node('ext:rara')?.kind], ['queue', 'event-store', 'payments', 'infra'], 'what is said wins; an image nobody named stays infrastructure');
  assert.deepEqual([node('svc:usuarios')?.attrs?.group, node('svc:pagos')?.attrs?.group, node('svc:apigw')?.attrs?.group], ['Usuarios', 'Pagos', 'Usuarios']);
  assert.equal(node('svc:apigw')?.repo, undefined, 'a service no project holds belongs to the application');
  const facts = map.facts.filter((f) => f.origin === 'declared' && f.s.startsWith('svc:') && f.p !== 'exposes').map((f) => `${f.s} ${f.p} ${f.o}`).sort();
  assert.deepEqual(facts, ['svc:apigw calls svc:usuarios', 'svc:pagos consumes topic:usuario-creado', 'svc:pagos uses ext:stripe', 'svc:usuarios publishes topic:usuario-creado', 'svc:usuarios uses ds:colas', 'svc:usuarios uses ds:ledger']);
});

test('a folder that looks as its last scan saw it is not hashed again; whatever git would hash that changes is seen, and its copy in projects/ is written again only when it differs', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda' });
  const dir = join(fx.tmp, 'code', 'audit');
  fx.write(dir, { ...AUDIT, 'api/run.sh': 'echo run\n' });
  await addRepo(ws, dir, { name: 'audit' });
  const w = loadWorkspace(ws.root);
  const state = join(process.env.LARU_HOME!, 'tienda', 'shadow', 'audit.git', 'laru-scan.json');
  const at = () => statSync(state, { bigint: true }).mtimeNs;
  const tree = async () => (await scanFolder(w, 'audit')).tree;

  // a tree no ref keeps could be taken by gc: scanned again, not trusted
  const first = await tree();
  let was = at();
  assert.equal(await tree(), first);
  assert.notEqual(at(), was, 'not kept by a ref yet: hashed again');
  await refreshMap(w); // the map keeps it
  was = at();
  assert.equal(await tree(), first);
  assert.equal(at(), was, 'kept and looking the same: the last scan is the answer');

  // each change git would hash is a new tree
  const seen = new Set([first]);
  const changed = async (why: string) => { const t = await tree(); assert.ok(!seen.has(t), why); seen.add(t); };
  const f = join(dir, 'docker-compose.yml'), old = statSync(f);
  writeFileSync(f, readFileSync(f, 'utf8').replace('postgres:16', 'postgres:17'));
  await changed('the same size, other content');
  writeFileSync(f, readFileSync(f, 'utf8').replace('postgres:17', 'postgres:18'));
  utimesSync(f, old.atime, old.mtime);
  await changed('and with its old dates put back');
  execFileSync('chmod', ['+x', join(dir, 'api/run.sh')]);
  await changed('made executable');
  writeFileSync(join(dir, 'api/new.txt'), 'x\n');
  await changed('a new file');
  rmSync(join(dir, 'api/new.txt'));
  writeFileSync(join(dir, '.gitignore'), 'web/\n');
  await changed('a folder its .gitignore now leaves out');

  // the copy in projects/: written once per tree, and again when someone touched it
  await refreshMap(w);
  const copy = join(ws.root, 'projects', 'audit', 'docker-compose.yml');
  assert.equal(await shareFolder(w, 'audit', await tree()), false, 'the copy is that tree already');
  writeFileSync(copy, 'edited by hand\n');
  assert.equal(await shareFolder(w, 'audit', await tree()), true, 'touched: written again');
  assert.equal(readFileSync(copy, 'utf8'), readFileSync(f, 'utf8'));
  rmSync(join(ws.root, 'projects', 'audit'), { recursive: true });
  assert.equal(await shareFolder(w, 'audit', await tree()), true, 'gone: written again');
});
