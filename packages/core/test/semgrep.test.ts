import { strict as assert } from 'node:assert';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, checkWorkspace, coverage, evaluateConventions, initWorkspace, knowledgeWrite, loadGraph, loadKnowledge, loadWorkspace, refreshMap, type Loaded } from '../src/index.ts';
import { runSemgrep, semgrepConfig, semgrepHits } from '../src/semgrep.ts';
import { makeFixture } from './fixture.ts';

const RESULT = (path: string, line: number) => ({ results: [{ check_id: 'java.lang.security.audit.formatted-sql-string', path, start: { line, col: 5 }, extra: { message: 'SQL built from a string', severity: 'ERROR' } }], errors: [], version: '1.90.0' });

/** A fake semgrep on PATH: it writes its arguments and whether it saw the file, then answers `answer` with `code`. */
function fakeSemgrep(answer: unknown, code = 0) {
  const bin = mkdtempSync(join(tmpdir(), 'laru-semgrep-bin-'));
  writeFileSync(join(bin, 'answer.json'), JSON.stringify(answer));
  writeFileSync(join(bin, 'semgrep'), `#!/bin/sh\necho "$@" > "${bin}/args"\nls -a > "${bin}/seen"\nfind . -type f >> "${bin}/seen"\ncat "${bin}/answer.json"\nexit ${code}\n`);
  chmodSync(join(bin, 'semgrep'), 0o755);
  return { bin, args: () => readFileSync(join(bin, 'args'), 'utf8'), seen: () => readFileSync(join(bin, 'seen'), 'utf8') };
}

async function withPath<T>(bin: string, f: () => Promise<T>): Promise<T> {
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try { return await f(); } finally { process.env.PATH = path; }
}

test('a semgrep rule names its config: a registry id, a ruleset, or a rules file of the repo', () => {
  const repo = mkdtempSync(join(tmpdir(), 'laru-semgrep-repo-'));
  mkdirSync(join(repo, '.semgrep'));
  writeFileSync(join(repo, '.semgrep', 'rules.yml'), 'rules: []\n');
  assert.equal(semgrepConfig('java.lang.security.audit.xxe'), 'r/java.lang.security.audit.xxe');
  assert.equal(semgrepConfig('p/owasp-top-ten', repo), 'p/owasp-top-ten');
  assert.equal(semgrepConfig('.semgrep/rules.yml', repo), join(repo, '.semgrep', 'rules.yml'));
  assert.equal(semgrepConfig('.semgrep/missing.yml', repo), '.semgrep/missing.yml');
});

test('semgrep JSON: each result a hit at its line; a fatal error or no JSON is a rule that could not be checked', () => {
  assert.deepEqual(semgrepHits(JSON.stringify(RESULT('./api/Refunds.java', 7))), { hits: [{ file: 'api/Refunds.java', line: 7, rule: 'java.lang.security.audit.formatted-sql-string' }] });
  assert.deepEqual(semgrepHits(JSON.stringify(RESULT('/tmp/x/api/Refunds.java', 7)), '/tmp/x'), { hits: [{ file: 'api/Refunds.java', line: 7, rule: 'java.lang.security.audit.formatted-sql-string' }] }, 'an absolute path, from where it ran');
  assert.deepEqual(semgrepHits(JSON.stringify({ results: [], errors: [{ level: 'warn', message: 'Syntax error at line 3' }] })), { hits: [] }, 'a file it cannot parse is no reason to drop the rest');
  assert.deepEqual(semgrepHits(JSON.stringify({ results: [], errors: [{ level: 'error', message: 'Failed to download configuration from p/nope\nHTTP 404' }] })), { unchecked: 'semgrep failed: Failed to download configuration from p/nope' });
  assert.match((semgrepHits('Traceback: boom') as { unchecked: string }).unchecked, /^semgrep gave no JSON: Traceback: boom/);
});

test('without semgrep the rule is unchecked, never a pass', async () => {
  const r = await runSemgrep(new Map([['a.py', 'eval(x)\n']]), 'p/python', 'laru-no-such-semgrep');
  assert.match((r as { unchecked: string }).unchecked, /^semgrep is not installed/);
  assert.deepEqual(await runSemgrep(new Map(), 'p/python', 'laru-no-such-semgrep'), { hits: [] }, 'no file, nothing to run');
});

test('a rule of a rules file is named as its file says, not after the folder it is in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-semgrep-rules-'));
  writeFileSync(join(dir, 'rules.yml'), 'rules: []\n');
  const prefix = `${dir.replace(/^\/+/, '').split('/').join('.')}.`;
  const fake = fakeSemgrep({ results: [{ check_id: `${prefix}no-eval`, path: 'app/x.py', start: { line: 2 } }], errors: [] });
  assert.deepEqual(await runSemgrep(new Map([['app/x.py', 'x = 1\neval(x)\n']]), join(dir, 'rules.yml'), join(fake.bin, 'semgrep')), { hits: [{ file: 'app/x.py', line: 2, rule: 'no-eval' }] });
});

test('a convention with a semgrep check: its results are violations; when semgrep fails, check and coverage say it was not checked', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  await addRepo(ws, fx.billingUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x, g); assert.ok(r.ok, JSON.stringify(r.issues)); };
  w({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Devoluciones'] } });
  w({ type: 'module', id: 'mod:devoluciones', in: 'app:comercio', title: 'Devoluciones', summary: 'Devolver cobros.', kind: 'area', anchors: ['billing:api/src/main/java/acme/**'], fields: { purpose: 'Devolver.' } });
  w({ type: 'convention', id: 'conv:owasp', in: 'mod:devoluciones', title: 'OWASP Top Ten', summary: 'Sin las vulnerabilidades del Top Ten.', fields: { rule: 'El código pasa el ruleset OWASP de Semgrep.', rationale: 'Lo más común primero.', good: '`PreparedStatement`', check: ['semgrep: p/owasp-top-ten'] } });

  const ok = fakeSemgrep(RESULT('api/src/main/java/acme/RefundResource.java', 3));
  const r = await withPath(ok.bin, () => evaluateConventions(loadWorkspace(ws.root), loadKnowledge(ws)));
  assert.deepEqual(r.get('conv:owasp')!.violations, [{ file: 'billing:api/src/main/java/acme/RefundResource.java', line: 3, rule: 'semgrep: p/owasp-top-ten (java.lang.security.audit.formatted-sql-string)' }]);
  assert.equal(r.get('conv:owasp')!.unchecked, undefined);
  assert.match(ok.args(), /^scan --config p\/owasp-top-ten --json --metrics=off --disable-version-check --quiet \.$/m, 'metrics off: nothing of the code is sent');
  assert.match(ok.seen(), /\.semgrepignore/);
  assert.match(ok.seen(), /api\/src\/main\/java\/acme\/RefundResource\.java/, 'the files are where the repo has them');

  // another convention, so the one above stays cached; this one fails to run
  w({ type: 'convention', id: 'conv:secretos', in: 'mod:devoluciones', title: 'Sin secretos', summary: 'Sin secretos escritos.', fields: { rule: 'Ningún secreto escrito.', rationale: 'Se filtran.', good: '`@ConfigProperty`', check: ['semgrep: p/secrets', 'forbid: webhook-secret'] } });
  const bad = fakeSemgrep({ results: [], errors: [{ level: 'error', message: 'Failed to download configuration from p/secrets' }] }, 7);
  const k = loadKnowledge(ws);
  const r2 = await withPath(bad.bin, () => evaluateConventions(loadWorkspace(ws.root), k));
  assert.equal(r2.get('conv:owasp')!.violations.length, 1, 'kept by its blobs: not run again');
  assert.deepEqual(r2.get('conv:secretos')!.unchecked, [{ rule: 'semgrep: p/secrets', reason: 'semgrep failed: Failed to download configuration from p/secrets' }]);
  const build = coverage(ws, k, g, k.byId.get('mod:devoluciones') as Loaded, r2).find((s) => s.stage === 'build')!;
  assert.equal(build.state, 'part');
  assert.ok(build.reasons.some((x) => x.key === 'convention-unchecked' && x.params?.id === 'conv:secretos'), JSON.stringify(build.reasons));
  const issues = (await withPath(bad.bin, () => checkWorkspace(loadWorkspace(ws.root), g))).issues.filter((i) => i.key === 'convention-unchecked');
  assert.deepEqual(issues.map((i) => `${i.id} ${i.params?.rule}`), ['conv:secretos semgrep: p/secrets']);

  // an unchecked result is not kept: with semgrep working, the next check runs it
  const r3 = await withPath(fakeSemgrep({ results: [], errors: [] }).bin, () => evaluateConventions(loadWorkspace(ws.root), loadKnowledge(ws)));
  assert.equal(r3.get('conv:secretos')!.unchecked, undefined);
});
