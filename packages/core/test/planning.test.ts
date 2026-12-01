/** A Spec and the work around it, both ways: its ticket, the issue closed when it is done, its pull request; and the Spec of a ticket, a PR or a branch. Never the real gh, glab or jira. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, branchSpec, cli, closeIssue, context, githubOf, initWorkspace, issueState, knowledgeWrite, linkOnly, loadGraph, loadKnowledge, openPr, prBody, prState, refreshMap, remoteOf, specFor, specForPr, specPath, specRepo, specTicket, stateDir, ticketOf, trackerOf, type Cli } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

const GITHUB = { forge: 'github', host: 'github.com', path: 'acme/shop' } as const;

test('a ticket as a Spec writes it: a GitHub or GitLab issue by URL, path#n or #n with the remote; a key; Jira and Linear by URL', () => {
  assert.deepEqual(ticketOf('https://github.com/acme/shop/issues/12'), { ref: 'https://github.com/acme/shop/issues/12', kind: 'github', url: 'https://github.com/acme/shop/issues/12', repo: 'acme/shop', number: 12 });
  assert.deepEqual(ticketOf('acme/shop#7'), { ref: 'acme/shop#7', kind: 'github', url: 'https://github.com/acme/shop/issues/7', repo: 'acme/shop', number: 7 });
  assert.deepEqual(ticketOf('#3', GITHUB), { ref: '#3', kind: 'github', url: 'https://github.com/acme/shop/issues/3', repo: 'acme/shop', number: 3 });
  assert.deepEqual(ticketOf('#3'), { ref: '#3', kind: 'key' }, 'with no remote, #3 says nothing more');
  assert.deepEqual(ticketOf('SHOP-123'), { ref: 'SHOP-123', kind: 'key', key: 'SHOP-123' });
  assert.deepEqual(ticketOf('https://acme.atlassian.net/browse/SHOP-123'), { ref: 'https://acme.atlassian.net/browse/SHOP-123', kind: 'jira', url: 'https://acme.atlassian.net/browse/SHOP-123', key: 'SHOP-123' });
  assert.deepEqual(ticketOf('https://linear.app/acme/issue/sho-4/partial-returns').key, 'SHO-4');
  assert.equal(ticketOf('https://linear.app/acme/issue/SHO-4/partial-returns').kind, 'linear');
  assert.equal(ticketOf('https://tracker.example/t/9').kind, 'link');
  // GitLab: its issue URLs on any host, nested groups, and #n or path#n against a GitLab remote
  assert.deepEqual(ticketOf('https://gitlab.acme.test/shop/back/billing/-/issues/4'), { ref: 'https://gitlab.acme.test/shop/back/billing/-/issues/4', kind: 'gitlab', url: 'https://gitlab.acme.test/shop/back/billing/-/issues/4', host: 'gitlab.acme.test', repo: 'shop/back/billing', number: 4 });
  const gitlab = { forge: 'gitlab', host: 'gitlab.com', path: 'shop/back/billing' } as const;
  assert.deepEqual(ticketOf('#5', gitlab), { ref: '#5', kind: 'gitlab', url: 'https://gitlab.com/shop/back/billing/-/issues/5', host: 'gitlab.com', repo: 'shop/back/billing', number: 5 });
  assert.equal(ticketOf('shop/web#2', gitlab).url, 'https://gitlab.com/shop/web/-/issues/2');
  assert.deepEqual(['git@github.com:Acme/Shop.git', 'https://github.com/acme/shop', 'https://gitlab.com/acme/shop.git', undefined].map(githubOf), ['acme/shop', 'acme/shop', undefined, undefined]);
  assert.deepEqual(
    [remoteOf('git@gitlab.com:shop/back/billing.git'), remoteOf('ssh://git@gitlab.acme.test:2222/shop/api.git'), remoteOf('https://git.acme.test/shop/api.git'), remoteOf('https://git.acme.test/shop/api.git', true), remoteOf('https://bitbucket.org/shop/api')],
    [gitlab, { forge: 'gitlab', host: 'gitlab.acme.test', path: 'shop/api' }, undefined, { forge: 'gitlab', host: 'git.acme.test', path: 'shop/api' }, undefined],
    'a self-hosted GitLab by its pipeline file; the ssh port is not its web address',
  );
});

test('#n is an issue of the Spec\'s own project, on GitHub or GitLab; one that cannot be told reads the workspace\'s only remote', () => {
  const ws = { repos: [{ name: 'billing', source: 'git', url: 'git@gitlab.com:acme/billing.git' }, { name: 'portal', source: 'git', url: 'git@github.com:acme/portal.git' }], checkouts: {} } as never;
  const k = (anchor: string) => ({ byId: new Map([['mod:x', { anchors: [anchor] }]]) }) as never;
  const sp = { meta: { ticket: '#12' }, fields: {}, parent: 'mod:x' } as never;
  assert.equal(specTicket(ws, k('billing:api/**'), sp)?.url, 'https://gitlab.com/acme/billing/-/issues/12', 'never #12 of portal');
  assert.equal(specTicket(ws, k('portal:web/**'), sp)?.url, 'https://github.com/acme/portal/issues/12');
  assert.deepEqual(specTicket(ws, { byId: new Map() } as never, sp), { ref: '#12', kind: 'key' }, 'two remotes and its project cannot be told: it says nothing more');
  const one = { repos: [{ name: 'portal', source: 'git', url: 'git@github.com:acme/portal.git' }, { name: 'docs', source: 'folder', url: '' }], checkouts: {} } as never;
  assert.equal(specTicket(one, { byId: new Map() } as never, sp)?.url, 'https://github.com/acme/portal/issues/12', 'the only remote');
});

test('a branch\'s issue number is one of its own project; an address no Spec names is no branch; a pull request nobody recorded, by its description\'s Spec line or its branch', async () => {
  const ws = { repos: [{ name: 'billing', source: 'git', url: 'git@github.com:acme/billing.git' }, { name: 'portal', source: 'git', url: 'git@github.com:acme/portal.git' }], checkouts: {} } as never;
  const mod = (id: string, anchor: string) => ({ id, type: 'module', anchors: [anchor], fields: {} });
  const spec = (id: string, parent: string, meta: object) => ({ id, type: 'specification', parent, meta, fields: {} });
  const pieces = [mod('mod:pay', 'billing:api/**'), mod('mod:web', 'portal:web/**'), spec('sp:partial-returns', 'mod:pay', { ticket: 'acme/billing#12', pr: 'https://github.com/acme/billing/pull/5' }), spec('sp:login-page', 'mod:web', { ticket: '#12' })];
  const k = { pieces, byId: new Map(pieces.map((p) => [p.id, p])) } as never;
  const forRef = (ref: string, repo?: string) => specFor(ws, k, ref, repo)?.id;
  assert.deepEqual(
    [['12-fix-rounding', 'billing'], ['12-fix-rounding', 'portal'], ['12-fix-rounding'], ['#12', 'billing'], ['#12', 'portal'], ['https://github.com/acme/portal/issues/12'], ['https://github.com/acme/portal/pull/12'], ['https://github.com/other/thing/issues/12'], ['https://gitlab.com/x/y/-/merge_requests/12']].map(([ref, repo]) => forRef(ref, repo)),
    ['sp:partial-returns', 'sp:login-page', undefined, 'sp:partial-returns', 'sp:login-page', 'sp:login-page', undefined, undefined, undefined],
    'issue 12 of billing is not portal\'s; an address no Spec names, never a branch',
  );
  assert.throws(() => forRef('12-x', 'nope'), /^Error: no repo "nope" in laru\.yaml$/);

  const calls: string[][] = [];
  const answer = (j: object): Cli => async (cli, args) => { calls.push([cli, ...args]); return JSON.stringify(j); };
  assert.equal((await specForPr(ws, k, 'https://github.com/acme/portal/pull/40', answer({ body: 'Log in.\n\nSpec: sp:login-page\n\n## Goal', headRefName: 'x' })))?.id, 'sp:login-page');
  assert.deepEqual(calls.pop(), ['gh', 'pr', 'view', 'https://github.com/acme/portal/pull/40', '--json', 'body,headRefName']);
  assert.equal((await specForPr(ws, k, 'https://github.com/acme/billing/pull/41', answer({ body: 'By hand.', headRefName: '12-fix-rounding' })))?.id, 'sp:partial-returns', 'else its branch, in its own project');
  assert.equal(await specForPr(ws, k, 'https://github.com/other/thing/pull/42', answer({ body: 'Spec: sp:nope', headRefName: '12-fix-rounding' })), undefined, 'a project the workspace has not: no branch of its');
  assert.equal((await specForPr(ws, k, 'https://gitlab.com/acme/billing/-/merge_requests/3', answer({ description: 'Spec: sp:partial-returns', source_branch: 'x' })))?.id, 'sp:partial-returns');
  assert.deepEqual(calls.pop(), ['glab', 'mr', 'view', '3', '-R', 'https://gitlab.com/acme/billing', '-F', 'json']);
  calls.length = 0;
  assert.equal(await specForPr(ws, k, 'https://github.com/acme/portal/issues/12', answer({})), undefined);
  assert.equal(calls.length, 0, 'an issue is no pull request: nothing is asked');
});

test('a ticket is read with gh or glab, a Jira key with jira only once its CLI is set up; Linear and any other link only', async (t) => {
  const conf = process.env.JIRA_CONFIG_FILE, path = process.env.PATH, fx = makeFixture();
  t.after(() => { process.env.PATH = path; if (conf === undefined) delete process.env.JIRA_CONFIG_FILE; else process.env.JIRA_CONFIG_FILE = conf; });
  process.env.JIRA_CONFIG_FILE = join(fx.tmp, 'jira.yml');
  assert.deepEqual([ticketOf('acme/shop#1'), ticketOf('https://gitlab.com/a/b/-/issues/1'), ticketOf('SHOP-9'), ticketOf('https://linear.app/a/issue/SHO-4/x'), ticketOf('#3')].map(trackerOf), ['gh', 'glab', undefined, undefined, undefined]);
  assert.deepEqual([ticketOf('SHOP-9'), ticketOf('https://acme.atlassian.net/browse/SHOP-9'), ticketOf('https://linear.app/a/issue/SHO-4/x'), ticketOf('#3'), ticketOf('https://tracker.example/t/9')].map(linkOnly), ['jira-cli', 'jira-cli', 'linear', 'link', 'link']);
  fx.write(join(fx.tmp, 'bin'), { jira: '#!/bin/sh\nexit 1\n' });
  chmodSync(join(fx.tmp, 'bin', 'jira'), 0o755);
  process.env.PATH = `${join(fx.tmp, 'bin')}:${path}`;
  assert.equal(trackerOf(ticketOf('SHOP-9')), undefined, 'installed but not set up: still a link');
  await assert.rejects(cli('jira', ['issue', 'view', 'SHOP-9', '--raw']), /^Error: the command jira issue view failed: /, 'a CLI that fails says which, in words the web says in Spanish');
  writeFileSync(process.env.JIRA_CONFIG_FILE, 'server: https://acme.atlassian.net\n');
  assert.deepEqual([ticketOf('SHOP-9'), ticketOf('https://acme.atlassian.net/browse/SHOP-9'), ticketOf('https://linear.app/a/issue/SHO-4/x')].map(trackerOf), ['jira', 'jira', undefined], 'a Linear key is never Jira\'s');
});

test('a Spec\'s ticket is read and closed with gh, glab or jira only once it is done and with a yes; its pull request is opened from it and kept in its meta; the Spec of a ticket, a PR or a branch', async (t) => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda', title: 'Tienda', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await addRepo(ws, fx.portalUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (input: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, input, g); assert.ok(r.ok, JSON.stringify(r.issues)); };
  w({ type: 'application', title: 'Tienda', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.' } });
  w({ type: 'module', in: 'app:tienda', title: 'Devoluciones', kind: 'feature', status: 'active', summary: 'Devolver un pedido.', anchors: ['billing:api/src/main/java/acme/RefundResource.java'], fields: { purpose: 'El cliente devuelve un pedido.' } });
  w({ type: 'flow', in: 'mod:devoluciones', title: 'Devolver parte', status: 'active', summary: 'Una línea de dos.', fields: { goal: 'Solo vuelve lo devuelto.', actors: ['Cliente'], steps: [{ step: 'Devuelve una línea', actor: 'Cliente', expected: 'Ve su reembolso' }] } });
  w({ type: 'specification', in: 'mod:devoluciones', title: 'Devolución parcial', status: 'active', summary: 'Devolver solo algunas líneas.', meta: { ticket: 'acme/billing#12' }, fields: {
    goal: 'Un cliente recupera solo lo que devuelve.',
    changes: [{ piece: 'mod:devoluciones', change: 'Una devolución nombra sus líneas' }],
    acceptance: [{ criterion: 'Devolver una línea de dos reembolsa solo esa', flow: 'flow:devolver-parte' }],
  } });
  const k = () => loadKnowledge(ws), sp = () => k().byId.get('sp:devolucion-parcial')!;
  assert.equal(specRepo(ws, k(), sp()), 'billing', 'the project its changed pieces are anchored in');
  assert.deepEqual(specTicket(ws, k(), sp()), ticketOf('acme/billing#12'));
  assert.match(context(g, ws, 'sp:devolucion-parcial'), /\nTicket: acme\/billing#12 \(`laru spec ticket sp:devolucion-parcial`/, 'the agent reads it in its context');

  const calls: Array<{ cli: string; args: string[]; cwd?: string; body?: string }> = [];
  const answers: Record<string, string> = {
    'gh issue view': JSON.stringify({ state: 'OPEN', title: 'Partial returns', url: 'https://github.com/acme/billing/issues/12' }),
    'gh pr create': 'https://github.com/acme/billing/pull/5\n',
    'gh pr view': JSON.stringify({ state: 'MERGED', reviewDecision: 'APPROVED', mergedAt: '2026-11-20T10:00:00Z', url: 'https://github.com/acme/billing/pull/5', title: 'Devolución parcial' }),
    'glab issue view': JSON.stringify({ iid: 12, state: 'closed', title: 'Partial returns', web_url: 'https://gitlab.com/acme/billing/-/issues/12' }),
    'glab mr create': 'Creating merge request for feature into main in acme/billing\n\n!3 Devolución parcial (feature)\n https://gitlab.com/acme/billing/-/merge_requests/3\n',
    'glab mr view': JSON.stringify({ iid: 3, state: 'opened', title: 'Devolución parcial', web_url: 'https://gitlab.com/acme/billing/-/merge_requests/3', detailed_merge_status: 'not_approved', merged_at: null }),
    'jira issue view': JSON.stringify({ key: 'SHOP-9', self: 'https://acme.atlassian.net/rest/api/2/issue/10009', fields: { summary: 'Full returns', status: { name: 'En curso', statusCategory: { key: 'indeterminate' } } } }),
  };
  const fake: Cli = async (cli, args, cwd) => {
    const file = args[args.indexOf('--body-file') + 1];
    calls.push({ cli, args, cwd, ...(args.includes('--body-file') ? { body: readFileSync(file, 'utf8') } : {}) });
    return answers[`${cli} ${args[0]} ${args[1]}`] ?? '';
  };
  assert.deepEqual(await issueState(ws, k(), sp(), fake), { state: 'OPEN', title: 'Partial returns', url: 'https://github.com/acme/billing/issues/12', closed: false });
  assert.deepEqual(calls.pop(), { cli: 'gh', args: ['issue', 'view', '12', '--repo', 'acme/billing', '--json', 'state,title,url'], cwd: undefined });
  await assert.rejects(closeIssue(ws, k(), sp(), { yes: true, run: fake }), /sp:devolucion-parcial is not done yet: flow:devolver-parte has no spec/);
  assert.equal(calls.length, 0, 'a Spec not done closes nothing');

  // its flow passes in a run after it: the Spec is done
  writeFileSync(join(ws.root, specPath(k().byId.get('flow:devolver-parte')!)), "test('Devolver parte', async () => {});\n");
  mkdirSync(join(stateDir(ws), 'runs'), { recursive: true });
  writeFileSync(join(stateDir(ws), 'runs', 'index.jsonl'), `${JSON.stringify({ run: '7', flow: 'devolver-parte', status: 'passed', at: new Date(Date.now() + 3_600_000).toISOString() })}\n`); // an hour ahead: newer than every piece this test writes, however slow the machine
  const asked = await closeIssue(ws, k(), sp(), { run: fake });
  assert.equal(asked.closed, false);
  assert.equal(calls.length, 0, 'without a yes it only says what it would do');
  assert.match(asked.comment, /^Hecha en Laru: \*\*Devolución parcial\*\* \(`sp:devolucion-parcial`\)\. Sus criterios de aceptación pasan:\n\n- Devolver una línea de dos reembolsa solo esa — `flow:devolver-parte`: pasó en el run 7, \d{4}-/);
  assert.equal((await closeIssue(ws, k(), sp(), { yes: true, run: fake })).closed, true);
  assert.deepEqual(calls.pop()?.args, ['issue', 'close', '12', '--repo', 'acme/billing', '--comment', asked.comment]);

  // a change in the working copy, and the evidence of its flow shared through the workspace's GitHub remote
  const checkout = ws.checkouts.billing;
  writeFileSync(join(checkout, 'api/src/main/java/acme/RefundResource.java'), readFileSync(join(checkout, 'api/src/main/java/acme/RefundResource.java'), 'utf8').replace('return null;', 'return Response.accepted().build();'));
  mkdirSync(join(ws.root, 'evidence', 'devolver-parte'), { recursive: true });
  writeFileSync(join(ws.root, 'evidence', 'devolver-parte', 'evidence.json'), '{}\n');
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/tienda-docs.git'], { cwd: ws.root });
  const pr = await prBody(ws, k(), g, sp());
  assert.equal(pr.title, 'Devolución parcial');
  assert.equal(pr.repo, 'billing');
  for (const part of [
    'Ticket: [acme/billing#12](https://github.com/acme/billing/issues/12)\n\nSpec: sp:devolucion-parcial\n',
    '## Objetivo\n\nUn cliente recupera solo lo que devuelve.',
    '## Cambios\n\n- `mod:devoluciones`: Una devolución nombra sus líneas',
    '## Criterios de aceptación (hecha)\n\n- [x] Devolver una línea de dos reembolsa solo esa — `flow:devolver-parte`: pasó en el run 7',
    '## Impacto\n\n- Ficheros cambiados: 1\n- Servicios: `svc:billing-api` (1)',
    'Piezas cuyo código cambió: `mod:devoluciones`',
    '## Cobertura de lo que cambió (billing)\n\nNinguna línea cambiada la cuenta un informe de cobertura',
    '## Evidencia\n\n- `flow:devolver-parte`: [evidence/devolver-parte](https://github.com/acme/tienda-docs/tree/HEAD/evidence/devolver-parte)',
  ]) assert.ok(pr.body.includes(part), `${part}\n— not in —\n${pr.body}`);

  const shown = await openPr(ws, k(), g, sp(), { run: fake });
  assert.deepEqual([shown.url, shown.forge], [undefined, 'github']);
  assert.equal(calls.length, 0, 'without a yes no pull request is opened');
  await assert.rejects(prState(ws, k(), sp(), fake), /sp:devolucion-parcial names no pull request yet: `laru pr open sp:devolucion-parcial --yes` writes it in its meta pr/);
  const opened = await openPr(ws, k(), g, sp(), { yes: true, run: fake });
  const call = calls.pop()!;
  assert.deepEqual([call.cli, call.args.slice(0, 4), call.args[4], call.cwd, call.body], ['gh', ['pr', 'create', '--title', 'Devolución parcial'], '--body-file', checkout, pr.body], 'from its checkout, the description through a file');
  assert.ok(call.args[5].startsWith(stateDir(ws)) && !existsSync(call.args[5]), 'the file is in Laru\'s state, never the repo, and goes when it is done');
  assert.deepEqual([opened.url, opened.recorded], ['https://github.com/acme/billing/pull/5', true]);

  // the PR is in the Spec's meta, written through the write path: the document still reads, whole
  const recorded = sp();
  assert.deepEqual([recorded.meta, recorded.fields.goal, recorded.status, k().issues], [{ ticket: 'acme/billing#12', pr: 'https://github.com/acme/billing/pull/5' }, 'Un cliente recupera solo lo que devuelve.', 'active', []]);
  assert.match(context(g, ws, 'sp:devolucion-parcial'), /\nPull request: https:\/\/github\.com\/acme\/billing\/pull\/5 \(`laru pr status sp:devolucion-parcial`/);
  assert.deepEqual(await prState(ws, k(), sp(), fake), { url: 'https://github.com/acme/billing/pull/5', title: 'Devolución parcial', state: 'MERGED', review: 'APPROVED', mergedAt: '2026-11-20T10:00:00Z' });
  assert.deepEqual(calls.pop()?.args, ['pr', 'view', 'https://github.com/acme/billing/pull/5', '--json', 'state,reviewDecision,mergedAt,url,title']);

  // a Jira key: only linked until the person's jira CLI is set up; then read, and moved to Done once the Spec is
  const conf = process.env.JIRA_CONFIG_FILE, path = process.env.PATH;
  t.after(() => { process.env.PATH = path; if (conf === undefined) delete process.env.JIRA_CONFIG_FILE; else process.env.JIRA_CONFIG_FILE = conf; });
  process.env.JIRA_CONFIG_FILE = join(fx.tmp, 'jira.yml');
  w({ type: 'specification', in: 'mod:devoluciones', title: 'Devolución total', status: 'draft', summary: 'Todo el pedido.', meta: { ticket: 'SHOP-9' }, fields: { goal: 'g', changes: [{ piece: 'mod:devoluciones', change: 'c' }], acceptance: [{ criterion: 'c', flow: 'flow:devolver-parte' }] } });
  const total = () => k().byId.get('sp:devolucion-total')!;
  await assert.rejects(issueState(ws, k(), total(), fake), /SHOP-9 is read and moved with your jira CLI \(https:\/\/github\.com\/ankitpokhrel\/jira-cli\), installed and set up with `jira init`: until then Laru only links it/);
  assert.match((await prBody(ws, k(), g, total())).body, /\nTicket: SHOP-9\n\nSpec: sp:devolucion-total\n/);
  fx.write(join(fx.tmp, 'bin'), { jira: '#!/bin/sh\nexit 1\n' });
  chmodSync(join(fx.tmp, 'bin', 'jira'), 0o755);
  process.env.PATH = `${join(fx.tmp, 'bin')}:${path}`;
  writeFileSync(process.env.JIRA_CONFIG_FILE, 'server: https://acme.atlassian.net\n');
  assert.deepEqual(await issueState(ws, k(), total(), fake), { state: 'En curso', title: 'Full returns', url: 'https://acme.atlassian.net/browse/SHOP-9', closed: false });
  assert.deepEqual(calls.pop(), { cli: 'jira', args: ['issue', 'view', 'SHOP-9', '--raw'], cwd: undefined });
  assert.equal((await closeIssue(ws, k(), total(), { run: fake })).status, 'Done');
  assert.equal(calls.length, 0);
  assert.equal((await closeIssue(ws, k(), total(), { yes: true, run: fake, status: 'Hecho' })).closed, true);
  assert.deepEqual(calls.pop()?.args.slice(0, 5), ['issue', 'move', 'SHOP-9', 'Hecho', '--comment']);

  // from a ticket, a pull request or a branch, its Spec; a branch's issue number is one of its project's GitHub remote
  ws.repos.find((r) => r.name === 'billing')!.url = 'git@github.com:acme/billing.git';
  const forRef = (ref: string) => specFor(ws, k(), ref)?.id;
  assert.deepEqual(
    ['acme/billing#12', 'https://github.com/acme/billing/issues/12', 'https://github.com/acme/billing/pull/5/', 'shop-9', 'https://acme.atlassian.net/browse/SHOP-9', 'feature/SHOP-9-total', '12-devolver-una-linea', 'feature/devolucion-parcial-v2', 'sp-devolucion-total', 'main', 'feature/SHOP-91'].map(forRef),
    ['sp:devolucion-parcial', 'sp:devolucion-parcial', 'sp:devolucion-parcial', 'sp:devolucion-total', 'sp:devolucion-total', 'sp:devolucion-total', 'sp:devolucion-parcial', 'sp:devolucion-parcial', 'sp:devolucion-total', undefined, undefined],
  );
  w({ type: 'specification', in: 'mod:devoluciones', title: 'Devolución exprés', status: 'draft', summary: 'Rápida.', meta: { ticket: 'SHOP-9' }, fields: { goal: 'g', changes: [{ piece: 'mod:devoluciones', change: 'c' }], acceptance: [{ criterion: 'c', flow: 'flow:devolver-parte' }] } });
  assert.throws(() => forRef('feature/shop-9'), /: feature\/shop-9 names several Specs: sp:devolucion-expres, sp:devolucion-total; give the one you mean$/);
  execFileSync('git', ['checkout', '-q', '-b', 'feature/12-devolver'], { cwd: checkout });
  const here = await branchSpec(ws, k(), { cwd: join(checkout, 'api') });
  assert.deepEqual([here.repo, here.branch, here.spec?.id], ['billing', 'feature/12-devolver', 'sp:devolucion-parcial'], 'the branch of the checkout it is run in');

  // the same project on GitLab: its issue with glab in its checkout, closed with a note; its merge request with glab mr
  ws.repos.find((r) => r.name === 'billing')!.url = 'git@gitlab.com:acme/billing.git';
  assert.equal(specTicket(ws, k(), sp())?.url, 'https://gitlab.com/acme/billing/-/issues/12');
  assert.deepEqual(await issueState(ws, k(), sp(), fake), { state: 'CLOSED', title: 'Partial returns', url: 'https://gitlab.com/acme/billing/-/issues/12', closed: true });
  assert.deepEqual(calls.pop(), { cli: 'glab', args: ['issue', 'view', '12', '-R', 'https://gitlab.com/acme/billing', '-F', 'json'], cwd: checkout });
  await closeIssue(ws, k(), sp(), { yes: true, run: fake });
  assert.deepEqual(calls.splice(-2).map((c) => [c.cli, ...c.args.filter((a) => a !== asked.comment), c.cwd]), [
    ['glab', 'issue', 'note', '12', '-R', 'https://gitlab.com/acme/billing', '-m', checkout],
    ['glab', 'issue', 'close', '12', '-R', 'https://gitlab.com/acme/billing', checkout],
  ]);
  const mr = await openPr(ws, k(), g, sp(), { yes: true, run: fake });
  const made = calls.pop()!;
  assert.deepEqual([made.cli, made.args.slice(0, 4), made.args[4], made.args.slice(6), made.cwd], ['glab', ['mr', 'create', '--title', 'Devolución parcial'], '--description', ['--yes'], checkout]);
  assert.match(made.args[5], /\nSpec: sp:devolucion-parcial\n/);
  assert.deepEqual([mr.forge, mr.url, mr.recorded, sp().meta?.pr], ['gitlab', 'https://gitlab.com/acme/billing/-/merge_requests/3', true, 'https://gitlab.com/acme/billing/-/merge_requests/3']);
  assert.deepEqual(await prState(ws, k(), sp(), fake), { url: 'https://gitlab.com/acme/billing/-/merge_requests/3', title: 'Devolución parcial', state: 'OPEN', review: 'REVIEW_REQUIRED' });
  assert.deepEqual(calls.pop(), { cli: 'glab', args: ['mr', 'view', '3', '-R', 'https://gitlab.com/acme/billing', '-F', 'json'], cwd: checkout });
});
