import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, carries, codeReview, reviewText, initWorkspace, knowledgeWrite, loadExtraction, loadGraph, loadKnowledge, parsePatch, refreshMap, syncRepos, stateDir, ticketKeys, ticketWorktrees, verifyPiece, worktreesText } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

test('a piece\'s changed code reads as a pull request: its anchored files only, both line numbers, the work as it is', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  // the person's own clone, where the work is; the portal by URL, Laru's own clone
  const mine = join(fx.tmp, 'mine');
  fx.sh(fx.tmp, 'clone', '--quiet', fx.billingUrl, mine);
  await addRepo(ws, mine, { name: 'billing' });
  await addRepo(ws, fx.portalUrl, { role: 'frontend' });
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x, g); assert.ok(r.ok, JSON.stringify(r.issues)); };
  w({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } });
  w({ type: 'module', id: 'mod:devoluciones', in: 'app:comercio', title: 'Devoluciones', summary: 'Devolver pedidos.', kind: 'area', anchors: ['billing:api/src/main/java/acme/RefundResource.java', 'billing:api/src/main/java/acme/new/**'], fields: { purpose: 'Devolver el dinero de un pedido.' } });
  w({ type: 'module', id: 'mod:portal', in: 'app:comercio', title: 'Portal', summary: 'Lo que ve el cliente.', kind: 'area', anchors: ['portal:src/**'], fields: { purpose: 'Comprar desde el navegador.' } });
  const piece = (id: string) => loadKnowledge(ws).byId.get(id)!;
  const billing = loadExtraction(ws, 'billing')!.commit.slice(0, 7);

  assert.deepEqual(await codeReview(ws, piece('mod:devoluciones')), { sides: [{ repo: 'billing', base: billing, since: 'verified', to: 'work' }], files: [], problems: [] });

  // a change in the anchored file, a new file and a secrets file under the anchor, and one outside it
  writeFileSync(join(mine, 'api/src/main/java/acme/RefundResource.java'), `@Path("/refunds")
public class RefundResource {
  @ConfigProperty(name = "stripe.secret") String secret;
  @Inject @Channel("refunds-out") Emitter<Refund> out;
  @POST public Response create(RefundRequest r) { return null; }

  @GET public Response all() { return null; }
}`);
  mkdirSync(join(mine, 'api/src/main/java/acme/new'), { recursive: true });
  writeFileSync(join(mine, 'api/src/main/java/acme/new/Audit.java'), 'class Audit {\n  String u = System.getenv("AUDIT_URL");\n}\n');
  writeFileSync(join(mine, 'api/src/main/java/acme/new/.env'), 'AUDIT_TOKEN=s3cr3t\n');
  writeFileSync(join(mine, 'api/src/main/java/acme/PaymentResource.java'), 'class PaymentResource {}\n');
  const said = (r: Awaited<ReturnType<typeof codeReview>>) => r.files.map((f) => `${f.status} ${f.path} +${f.added} -${f.removed}${f.secret ? ' secret' : ''}`);
  const want = ['M api/src/main/java/acme/RefundResource.java +3 -1', 'A api/src/main/java/acme/new/.env +0 -0 secret', 'A api/src/main/java/acme/new/Audit.java +3 -0'];
  const r = await codeReview(ws, piece('mod:devoluciones'));
  assert.deepEqual(said(r), want);
  const [hunk] = r.files[0].hunks;
  assert.equal(hunk.at, '@@ -1,6 +1,8 @@');
  assert.deepEqual(hunk.lines.filter((l) => l.t !== ' ').map((l) => `${l.t}${l.a ?? ''}/${l.b ?? ''} ${l.s.trim()}`), [
    '-3/ @ConfigProperty(name = "stripe.webhook-secret") String secret;', '+/3 @ConfigProperty(name = "stripe.secret") String secret;', '+/6 ', '+/7 @GET public Response all() { return null; }',
  ]);
  assert.deepEqual(hunk.lines.at(-1), { t: ' ', a: 6, b: 8, s: '}' });
  assert.deepEqual(r.files[1].hunks, [], 'what a secrets file holds is never sent');
  assert.ok(!JSON.stringify(r).includes('s3cr3t'));
  // an untracked link is not followed: what it points to, out of the project (a key), is never read
  const key = join(mkdtempSync(join(tmpdir(), 'laru-out-')), 'id_rsa');
  writeFileSync(key, 'PRIVATE-KEY-OUT-OF-THE-PROJECT\n');
  const link = join(mine, 'api/src/main/java/acme/new/Keys.java');
  symlinkSync(key, link);
  const linked = await codeReview(ws, piece('mod:devoluciones'));
  assert.ok(!JSON.stringify(linked).includes('PRIVATE-KEY-OUT-OF-THE-PROJECT'));
  assert.equal(linked.files.find((f) => f.path.endsWith('Keys.java'))?.binary, true);
  unlinkSync(link);

  // committed on a branch of its own, the work is the same pull request: from where it left the verified commit
  fx.sh(mine, 'checkout', '--quiet', '-b', 'feature');
  fx.sh(mine, 'add', '-A');
  fx.sh(mine, 'commit', '--quiet', '-m', 'work');
  assert.deepEqual(said(await codeReview(ws, piece('mod:devoluciones'))), want);

  // Laru's own clone, untouched: nothing changed since the verification
  const portal = loadExtraction(ws, 'portal')!.commit.slice(0, 7);
  assert.deepEqual(await codeReview(ws, piece('mod:portal')), { sides: [{ repo: 'portal', base: portal, since: 'verified', to: 'map', head: portal }], files: [], problems: [] });
  // main moves on: Laru fetches it and the map reads it, while its clone's tree stays behind, never checked out; that tree
  // is not compared (it would read as main's work undone), what the map read since the verification is
  const other = join(fx.tmp, 'other');
  fx.sh(fx.tmp, 'clone', '--quiet', fx.portalUrl, other);
  writeFileSync(join(other, 'src/server.ts'), `${'import express from \'express\';\n'}const app = express();\napp.listen(process.env.PORT);\n`);
  fx.sh(other, 'commit', '--quiet', '-am', 'smaller');
  fx.sh(other, 'push', '--quiet', 'origin', 'main');
  await syncRepos(ws);
  await refreshMap(ws);
  const moved = await codeReview(ws, piece('mod:portal'));
  assert.deepEqual(moved.sides, [{ repo: 'portal', base: portal, since: 'verified', to: 'map', head: loadExtraction(ws, 'portal')!.commit.slice(0, 7) }]);
  assert.deepEqual(said(moved), ['M src/server.ts +1 -4']);
  // someone works in Laru's clone, as in a workspace with no clone of the person's own: its tree is the work
  writeFileSync(join(ws.checkouts.portal, 'src/server.ts'), 'edited\n');
  const worked = await codeReview(ws, piece('mod:portal'));
  assert.deepEqual(worked.sides, [{ repo: 'portal', base: portal, since: 'verified', to: 'work', laru: true }]);
  assert.deepEqual(said(worked), ['M src/server.ts +1 -6']);

  // main moves on and the piece is verified there, while the branch left main before: what main did since is not shown
  // undone; the comparison starts where the branch left it, and says so
  const ahead = join(fx.tmp, 'ahead');
  fx.sh(fx.tmp, 'clone', '--quiet', fx.billingUrl, ahead);
  writeFileSync(join(ahead, 'api/src/main/java/acme/RefundResource.java'), '@Path("/refunds")\npublic class RefundResource {}\n');
  fx.sh(ahead, 'commit', '--quiet', '-am', 'main moves on');
  fx.sh(ahead, 'push', '--quiet', 'origin', 'main');
  await syncRepos(ws);
  await refreshMap(ws);
  assert.ok(verifyPiece(ws, 'mod:devoluciones').ok);
  const left = await codeReview(ws, piece('mod:devoluciones'));
  assert.deepEqual(left.sides, [{ repo: 'billing', base: billing, since: 'verified', to: 'work', from: loadExtraction(ws, 'billing')!.commit.slice(0, 7) }]);
  assert.deepEqual(said(left), want);
});

test('a ticket\'s module reads its own branch, wherever the linked copy is: its worktree, the branch or the remote\'s, two tickets of one project side by side', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  // the person's own clone, linked once and left on main; each ticket has its worktree, as a team that works a branch per ticket
  const mine = join(fx.tmp, 'mine');
  fx.sh(fx.tmp, 'clone', '--quiet', fx.billingUrl, mine);
  await addRepo(ws, mine, { name: 'billing' });
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x, g); assert.ok(r.ok, JSON.stringify(r.issues)); };
  const refund = 'billing:api/src/main/java/acme/RefundResource.java', file = 'api/src/main/java/acme/RefundResource.java';
  w({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } });
  const story = (id: string, title: string, o: { in?: string; meta?: Record<string, string[]> } = {}) => w({ type: 'module', id, in: o.in ?? 'app:comercio', title, summary: `${title}.`, kind: 'story', anchors: [refund], ...(o.meta ? { meta: o.meta } : {}), fields: { purpose: `${title}.` } });
  story('mod:shop-1107-reembolsos', 'SHOP-1107 Reembolsos parciales');
  story('mod:auditoria', 'SHOP-1108 Auditoría');
  story('mod:pantalla', 'Pantalla de reembolsos', { in: 'mod:shop-1107-reembolsos' });
  story('mod:pagos', 'Pagos', { meta: { branch: ['billing:pagos-nuevos'] } });
  story('mod:shop-1110-sin-rama', 'SHOP-1110 Sin rama');
  const review = (id: string) => { const k = loadKnowledge(ws); return codeReview(ws, k.byId.get(id)!, k.byId); };
  const said = (r: Awaited<ReturnType<typeof codeReview>>) => r.files.map((f) => `${f.status} ${f.path} +${f.added} -${f.removed}`);
  const main = fx.sh(mine, 'rev-parse', '--short=7', 'HEAD').trim();

  const t1107 = join(fx.tmp, 'mine-1107'), t1108 = join(fx.tmp, 'mine-1108');
  fx.sh(mine, 'worktree', 'add', '--quiet', '-b', 'SHOP-1107-reembolsos-parciales', t1107);
  writeFileSync(join(t1107, file), '@Path("/refunds")\npublic class RefundResource {\n  // partial\n}\n'); // not committed: the work as it is
  fx.sh(mine, 'worktree', 'add', '--quiet', '-b', 'feature/shop-1108-auditoria', t1108);
  writeFileSync(join(t1108, file), '@Path("/refunds")\n@Audited\npublic class RefundResource {}\n');
  fx.sh(t1108, 'commit', '--quiet', '-am', 'audit');

  const a = await review('mod:shop-1107-reembolsos'), b = await review('mod:auditoria');
  assert.deepEqual(a.sides, [{ repo: 'billing', base: main, since: 'branch', to: 'work', branch: 'SHOP-1107-reembolsos-parciales', at: realpathSync(t1107), key: 'SHOP-1107', ref: 'origin/main' }]);
  assert.deepEqual(said(a), [`M ${file} +2 -4`]);
  assert.deepEqual(b.sides, [{ repo: 'billing', base: main, since: 'branch', to: 'work', branch: 'feature/shop-1108-auditoria', at: realpathSync(t1108), key: 'SHOP-1108', ref: 'origin/main' }]);
  assert.deepEqual(said(b), [`M ${file} +2 -5`]);
  assert.equal(fx.sh(mine, 'branch', '--show-current').trim(), 'main', 'the link never moves');
  // a piece of the ticket's (a screen of the story) reads its branch too
  assert.equal((await review('mod:pantalla')).sides[0].branch, 'SHOP-1107-reembolsos-parciales');

  // the branch its meta names, only on the remote: the branch itself, from where it left main
  const other = join(fx.tmp, 'other');
  fx.sh(fx.tmp, 'clone', '--quiet', fx.billingUrl, other);
  fx.sh(other, 'checkout', '--quiet', '-b', 'pagos-nuevos');
  writeFileSync(join(other, file), 'class RefundResource {}\n');
  fx.sh(other, 'commit', '--quiet', '-am', 'pagos');
  fx.sh(other, 'push', '--quiet', 'origin', 'pagos-nuevos');
  await syncRepos(ws);
  const named = await review('mod:pagos');
  assert.deepEqual(named.sides, [{ repo: 'billing', base: main, since: 'branch', to: 'branch', head: fx.sh(other, 'rev-parse', '--short=7', 'HEAD').trim(), branch: 'origin/pagos-nuevos', ref: 'origin/main' }]);
  assert.deepEqual(said(named), [`M ${file} +1 -6`]);

  // a ticket no branch carries: the linked copy is compared, and says where it is and how to bring the ticket's
  const none = await review('mod:shop-1110-sin-rama');
  assert.deepEqual(none.sides.map((s) => [s.to, s.missing, s.on, s.ref, s.checkout]), [['work', 'SHOP-1110', 'main', 'origin/main', realpathSync(mine)]]);
  assert.match(reviewText(none), new RegExp(`No branch on this machine carries SHOP-1110.* git -C "${realpathSync(mine)}" worktree add "${realpathSync(mine)}-1110" -b SHOP-1110 origin/main`));
  // on another ticket's branch, the copy says what it shows is that ticket's work
  fx.sh(mine, 'checkout', '--quiet', '-b', 'SHOP-1109-otro');
  assert.equal((await review('mod:shop-1110-sin-rama')).sides[0].other, true);
  fx.sh(mine, 'checkout', '--quiet', 'main');

  // a branch the meta names that this machine lacks: nothing compared, and the way to bring it
  story('mod:pagos', 'Pagos', { meta: { branch: ['billing:no-esta'] } });
  const missing = await review('mod:pagos');
  const at = realpathSync(mine);
  assert.deepEqual(missing.sides, [{ repo: 'billing', base: '', since: 'branch', to: 'branch', branch: 'no-esta', missing: 'no-esta', on: 'main', ref: 'origin/main', checkout: at, fix: [`git -C "${at}" fetch origin no-esta`, `git -C "${at}" worktree add "${at}-no-esta" no-esta`] }]);
  assert.deepEqual(none.sides[0].fix, [`git -C "${at}" fetch origin`, `git -C "${at}" worktree add "${at}-1110" -b SHOP-1110 origin/main`]);
  assert.deepEqual(missing.files, []);
  assert.match(reviewText(missing), /its branch no-esta is not on this machine .*: nothing compared\. code_worktree on this piece makes its worktree; by hand: git -C ".*" fetch origin no-esta ; git -C ".*" worktree add ".*-no-esta" no-esta/);
});

test("code_worktree: a ticket's code gets its worktree where «Código» reads it, made once from the reference (or from its branch, local or the remote's), never switching the linked copy", async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  const mine = join(fx.tmp, 'mine');
  fx.sh(fx.tmp, 'clone', '--quiet', fx.billingUrl, mine);
  await addRepo(ws, mine, { name: 'billing' });
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x, g); assert.ok(r.ok, JSON.stringify(r.issues)); };
  const refund = 'billing:api/src/main/java/acme/RefundResource.java', file = 'api/src/main/java/acme/RefundResource.java';
  w({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda en línea.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Pagos'] } });
  const story = (id: string, title: string, o: { in?: string; meta?: Record<string, string[]> } = {}) => w({ type: 'module', id, in: o.in ?? 'app:comercio', title, summary: `${title}.`, kind: 'story', anchors: [refund], ...(o.meta ? { meta: o.meta } : {}), fields: { purpose: `${title}.` } });
  story('mod:envios', 'SHOP-1201 Envíos');
  story('mod:pantalla', 'Pantalla de envíos', { in: 'mod:envios' });
  story('mod:cupones', 'SHOP-1202 Cupones');
  story('mod:pagos', 'Pagos', { meta: { branch: ['billing:pagos-nuevos'] } });
  story('mod:typo', 'Arreglar un texto');
  story('mod:facturas', 'SHOP-1203 Facturas');
  const piece = (id: string) => { const k = loadKnowledge(ws); return [k.byId.get(id)!, k.byId] as const; };
  const trees = (id: string, o?: { branch?: string; make?: boolean }) => ticketWorktrees(ws, ...piece(id), o);
  const copy = realpathSync(mine), on = (dir: string) => fx.sh(dir, 'branch', '--show-current').trim();

  // a ticket no branch carries: a branch named by its key, from origin's main fetched, beside the copy as «Código» expects
  const made = await trees('mod:envios');
  assert.deepEqual(made, [{ repo: 'billing', dir: `${copy}-1201`, branch: 'SHOP-1201', made: 'reference', from: 'origin/main' }]);
  assert.equal(on(`${copy}-1201`), 'SHOP-1201');
  assert.equal(on(mine), 'main', 'the linked copy is never switched');
  // worked in there, «Código» reads it as a pull request; a piece of the ticket's finds the same folder, made once
  writeFileSync(join(`${copy}-1201`, file), '@Path("/refunds")\npublic class RefundResource {\n  // shipping\n}\n');
  const k = loadKnowledge(ws), pr = await codeReview(ws, k.byId.get('mod:envios')!, k.byId);
  assert.deepEqual([pr.sides[0].branch, pr.sides[0].at, pr.files.map((f) => f.path)], ['SHOP-1201', `${copy}-1201`, [file]]);
  assert.deepEqual(await trees('mod:pantalla'), [{ repo: 'billing', dir: `${copy}-1201`, branch: 'SHOP-1201' }]);
  assert.deepEqual(await trees('mod:envios'), [{ repo: 'billing', dir: `${copy}-1201`, branch: 'SHOP-1201' }]);
  assert.match(worktreesText('mod:envios', made), /billing: .*-1201 \(branch SHOP-1201, made now from origin\/main\)[\s\S]*Edit only in these folders.*code_changes mod:envios/);

  // the ticket's branch this machine has (not out anywhere): its worktree, the branch as it is
  fx.sh(mine, 'branch', 'SHOP-1202-cupones');
  assert.deepEqual(await trees('mod:cupones'), [{ repo: 'billing', dir: `${copy}-1202`, branch: 'SHOP-1202-cupones', made: 'branch' }]);
  // the branch the meta names, only on the remote: a local branch that tracks it
  const other = join(fx.tmp, 'other');
  fx.sh(fx.tmp, 'clone', '--quiet', fx.billingUrl, other);
  fx.sh(other, 'checkout', '--quiet', '-b', 'pagos-nuevos');
  fx.sh(other, 'commit', '--quiet', '--allow-empty', '-m', 'pagos');
  fx.sh(other, 'push', '--quiet', 'origin', 'pagos-nuevos');
  fx.sh(mine, 'fetch', '--quiet');
  assert.deepEqual(await trees('mod:pagos'), [{ repo: 'billing', dir: `${copy}-pagos-nuevos`, branch: 'pagos-nuevos', made: 'branch' }]);
  assert.equal(fx.sh(`${copy}-pagos-nuevos`, 'rev-parse', '--abbrev-ref', '@{u}').trim(), 'origin/pagos-nuevos');

  // no ticket and no branch: it asks for one; given, it is made like a ticket's
  assert.match((await trees('mod:typo'))[0].problem!, /no ticket key .* give the branch/);
  assert.deepEqual(await trees('mod:typo', { branch: 'arreglo-texto' }), [{ repo: 'billing', dir: `${copy}-arreglo-texto`, branch: 'arreglo-texto', made: 'reference', from: 'origin/main' }]);
  // nothing in the piece would find that branch: Laru keeps it in its state (never in the documentation), and «Código» reads it
  writeFileSync(join(`${copy}-arreglo-texto`, file), 'class RefundResource {}\n');
  const kt = loadKnowledge(ws), typo = await codeReview(ws, kt.byId.get('mod:typo')!, kt.byId);
  assert.deepEqual([typo.sides[0].branch, typo.sides[0].at, typo.files.map((f) => f.path)], ['arreglo-texto', `${copy}-arreglo-texto`, [file]]);
  assert.deepEqual(JSON.parse(readFileSync(join(stateDir(ws), 'worktrees.json'), 'utf8')), { 'mod:typo': { billing: 'arreglo-texto' } });
  assert.doesNotMatch(readFileSync(join(ws.root, kt.byId.get('mod:typo')!.path), 'utf8'), /arreglo-texto/, 'the piece is not written: a write would verify it');
  assert.deepEqual(await trees('mod:typo'), [{ repo: 'billing', dir: `${copy}-arreglo-texto`, branch: 'arreglo-texto' }], 'asked again, its own');
  // the reference branch, or one the working agreement keeps, is never handed out for the work
  assert.match((await trees('mod:typo', { branch: 'main' }))[0].problem!, /main is the project's reference branch/);
  w({ type: 'agreement', in: 'app:comercio', title: 'Tickets', summary: 'Una rama por ticket.', fields: { purpose: 'Desarrollar.', protected: ['release/*'] } });
  assert.match((await trees('mod:typo', { branch: 'release/2.0' }))[0].problem!, /release\/2\.0 is a branch the working agreement keeps/);
  // only finding: nothing is made
  assert.match((await trees('mod:facturas', { make: false }))[0].problem!, /no branch on this machine is its ticket's yet/);
  assert.equal(fx.sh(mine, 'worktree', 'list').includes('-1203'), false);
});

test('a ticket\'s key is read from a title or the start of an id, and a branch carries it whole', () => {
  assert.deepEqual(ticketKeys({ id: 'mod:x', title: 'SHOP-1107 Ajustar cartTotals' }), ['SHOP-1107']);
  assert.deepEqual(ticketKeys({ id: 'mod:shop-1107-ajustar', title: 'Ajustar' }), ['SHOP-1107']);
  assert.deepEqual(ticketKeys({ id: 'mod:login-v2-3', title: 'Login v2-3 en OAUTH' }), [], 'a version is no ticket');
  assert.ok(carries('SHOP-1107-fix', 'SHOP-1107') && carries('feature/shop-1107', 'SHOP-1107'));
  assert.ok(!carries('SHOP-11070-x', 'SHOP-1107') && !carries('XSHOP-1107', 'SHOP-1107'));
});

test('a patch whose last line is a blank one keeps it, and a long one says it was cut', () => {
  const p = parsePatch('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n a\n-b\n+c\n \n');
  assert.deepEqual(p.hunks[0].lines.at(-1), { t: ' ', a: 3, b: 3, s: '' });
  const long = parsePatch(['@@ -0,0 +1,3001 @@', ...Array.from({ length: 3001 }, (_, i) => `+${i}`)].join('\n'));
  assert.deepEqual([long.added, long.hunks[0].lines.length, long.cut], [3001, 3000, true]);
  assert.ok(parsePatch('diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n').binary);
});

test('the review as an agent reads it: both ends, each file with its hunks and line numbers, a secret never shown, a budget that counts what it leaves', () => {
  const r = {
    sides: [{ repo: 'billing', base: 'a1b2c3d', since: 'verified' as const, to: 'work' as const }],
    files: [
      { repo: 'billing', path: 'api/Refund.java', status: 'M' as const, added: 1, removed: 1, hunks: [{ at: '@@ -3,2 +3,2 @@', lines: [{ t: ' ' as const, a: 3, b: 3, s: 'class Refund {' }, { t: '-' as const, a: 4, s: '  int max = 5;' }, { t: '+' as const, b: 4, s: '  int max = 10;' }] }] },
      { repo: 'billing', path: 'api/.env', status: 'A' as const, added: 0, removed: 0, hunks: [], secret: true },
    ],
    problems: ['portal: not cloned on this machine'],
  };
  assert.equal(reviewText(r), [
    'billing: from a1b2c3d (its verification) to the working copy',
    'M billing:api/Refund.java +1 -1', '@@ -3,2 +3,2 @@', ' 3\tclass Refund {', '-4\t  int max = 5;', '+4\t  int max = 10;',
    'A billing:api/.env +0 -0 (a secrets file: it changed, what it holds is not shown)',
    '! portal: not cloned on this machine',
  ].join('\n'));
  const short = reviewText(r, 90).split('\n');
  assert.equal(short.at(-2), '… 4 more lines and 1 more file not shown: a larger budget shows them', 'what is left is counted, its hunk header a line too');
  assert.equal(reviewText({ sides: [], files: [], problems: [] }), 'It anchors no code a project here has.');
});
