/** What a project's next version brings, from git and the documentation: its Specs done, its ADRs, its commits by kind. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, commitKind, initWorkspace, knowledgeWrite, loadGraph, loadKnowledge, nextVersion, refreshMap, releaseNotes, releaseNotesMd, syncRepos } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

test('a commit says its kind as Conventional Commits do, and the kinds say the next version', () => {
  assert.deepEqual(['feat(api): x', 'fix: y', 'feat!: z', 'chore: w', 'ci: v', 'Update README'].map((s) => commitKind(s)), ['feat', 'fix', 'breaking', 'build', 'build', 'other']);
  assert.equal(commitKind('refactor: a', 'BREAKING CHANGE: the API moved'), 'breaking');
  assert.deepEqual([nextVersion('v1.2.3', ['fix']), nextVersion('v1.2.3', ['fix', 'feat']), nextVersion('1.2.3', ['breaking']), nextVersion('v0.4.1', ['breaking']), nextVersion('v0.1.0-beta.24', ['feat']), nextVersion('release-7', ['feat']), nextVersion('v1.0.0', [])],
    ['v1.2.4', 'v1.3.0', '2.0.0', 'v0.5.0', 'v0.1.0-beta.25', undefined, undefined]);
});

test('a project\'s notes since its last tag: its ADRs accepted since, and its commits by kind, as Markdown in the docs language', async () => {
  const fx = makeFixture();
  const seed = join(fx.tmp, 'seed', 'billing');
  fx.sh(seed, 'tag', 'v1.2.0');
  for (const [file, msg] of [['a.txt', 'feat(refunds): partial returns'], ['b.txt', 'fix: rounding of refunds'], ['c.txt', 'docs: how to refund']]) {
    fx.write(seed, { [file]: msg });
    fx.sh(seed, 'add', '-A');
    fx.sh(seed, 'commit', '--quiet', '-m', msg);
  }
  fx.sh(seed, 'push', '--quiet', '--tags', fx.billingUrl.replace('file://', ''), 'main');
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio', docsLanguage: 'es' });
  await addRepo(ws, fx.billingUrl);
  await syncRepos(ws);
  await refreshMap(ws);
  assert.ok(knowledgeWrite(ws, { type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.' } }, loadGraph(ws)).ok);
  assert.ok(knowledgeWrite(ws, { type: 'decision', in: 'app:comercio', title: 'Reembolso asíncrono', status: 'accepted', summary: 'Por cola.', fields: { context: 'c', decision: 'd', alternatives: [{ option: 'o', 'why-not': 'w' }], tradeoffs: 't' } }, loadGraph(ws)).ok);
  const n = await releaseNotes(ws, loadKnowledge(ws), 'billing');
  assert.deepEqual([n.since?.tag, n.next, n.commits.map((c) => c.kind)], ['v1.2.0', 'v1.3.0', ['docs', 'fix', 'feat']]);
  assert.deepEqual(n.adrs.map((a) => [a.number, a.title]), [['DEC-0001', 'Reembolso asíncrono']], 'an ADR of the whole application goes in every project\'s notes');
  const md = releaseNotesMd(n, 'es');
  assert.match(md, /^## billing v1\.3\.0 \(desde v1\.2\.0, \d{4}-\d\d-\d\d\)\n\n### ADR aceptados\n- DEC-0001 Reembolso asíncrono \(`dec:reembolso-asincrono`\)\n\n### Features\n- feat\(refunds\): partial returns \(\w+\)\n\n### Correcciones\n- fix: rounding of refunds/);
  assert.equal((await releaseNotes(ws, loadKnowledge(ws), 'billing', 'HEAD')).commits.length, 0, 'since its own commit, nothing');
});
