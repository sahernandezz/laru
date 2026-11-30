import { strict as assert } from 'node:assert';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRepo, checkWorkspace, coverage, evaluateConventions, initWorkspace, knowledgeWrite, loadGraph, loadKnowledge, loadWorkspace, refreshMap, type Loaded } from '../src/index.ts';
import { configStamp, runSemgrep, semgrepConfig, semgrepHits } from '../src/semgrep.ts';
import { makeFixture } from './fixture.ts';

const RESULT = (path: string, line: number) => ({ results: [{ check_id: 'java.lang.security.audit.formatted-sql-string', path, start: { line, col: 5 }, extra: { message: 'SQL built from a string', severity: 'ERROR' } }], errors: [], version: '1.90.0' });

/** A fake semgrep on PATH: it writes its arguments and whether it saw the file, counts its runs, then answers `answer` with `code`. */
function fakeSemgrep(answer: unknown, code = 0) {
  const bin = mkdtempSync(join(tmpdir(), 'laru-semgrep-bin-'));
  const answers = (a: unknown) => writeFileSync(join(bin, 'answer.json'), JSON.stringify(a));
  answers(answer);
  writeFileSync(join(bin, 'semgrep'), `#!/bin/sh\necho "$@" > "${bin}/args"\necho run >> "${bin}/runs"\nls -a > "${bin}/seen"\nfind . -type f >> "${bin}/seen"\ncat "${bin}/answer.json"\nexit ${code}\n`);
  chmodSync(join(bin, 'semgrep'), 0o755);
  return { bin, answers, args: () => readFileSync(join(bin, 'args'), 'utf8'), seen: () => readFileSync(join(bin, 'seen'), 'utf8'), runs: () => readFileSync(join(bin, 'runs'), 'utf8').split('\n').filter(Boolean).length };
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
  // a rules file with dots in its name is the repo's when the repo has it, and never a registry id
  writeFileSync(join(repo, 'owasp.rules.yml'), 'rules: []\n');
  assert.equal(semgrepConfig('owasp.rules.yml', repo), join(repo, 'owasp.rules.yml'));
  assert.equal(semgrepConfig('other.rules.yml', repo), 'other.rules.yml');
  // what keeps a result: a rules file or folder of the repo as it is now; a registry rule, its name alone
  const before = [configStamp(join(repo, 'owasp.rules.yml')), configStamp(join(repo, '.semgrep'))];
  writeFileSync(join(repo, 'owasp.rules.yml'), 'rules: [x]\n');
  writeFileSync(join(repo, '.semgrep', 'rules.yml'), 'rules: [x]\n');
  assert.notEqual(configStamp(join(repo, 'owasp.rules.yml')), before[0]);
  assert.notEqual(configStamp(join(repo, '.semgrep')), before[1]);
  assert.equal(configStamp('p/owasp-top-ten'), '');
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

test('a convention with a rules file of the repo: editing the file checks it again; callers at once share a run, and one that could not run is not run again at once', async () => {
  const fx = makeFixture();
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'comercio', title: 'Comercio' });
  await addRepo(ws, fx.billingUrl);
  await refreshMap(ws);
  const g = loadGraph(ws);
  const w = (x: Parameters<typeof knowledgeWrite>[1]) => { const r = knowledgeWrite(ws, x, g); assert.ok(r.ok, JSON.stringify(r.issues)); };
  w({ type: 'application', title: 'Comercio', kind: 'product', status: 'active', summary: 'Tienda.', fields: { purpose: 'Vender.', users: [{ actor: 'Cliente', need: 'Comprar' }], scope: ['Devoluciones'] } });
  w({ type: 'module', id: 'mod:devoluciones', in: 'app:comercio', title: 'Devoluciones', summary: 'Devolver cobros.', kind: 'area', anchors: ['billing:api/src/main/java/acme/**'], fields: { purpose: 'Devolver.' } });
  w({ type: 'convention', id: 'conv:reglas', in: 'mod:devoluciones', title: 'Reglas de la casa', summary: 'Las reglas Semgrep del repo.', fields: { rule: 'El código pasa las reglas del repo.', rationale: 'Son las nuestras.', good: '`PreparedStatement`', check: ['semgrep: .semgrep/rules.yml'] } });
  const rules = join(loadWorkspace(ws.root).checkouts.billing, '.semgrep', 'rules.yml');
  mkdirSync(join(rules, '..'), { recursive: true });
  writeFileSync(rules, 'rules: [a]\n');
  const fake = fakeSemgrep(RESULT('api/src/main/java/acme/RefundResource.java', 3));
  const evaluate = () => withPath(fake.bin, () => evaluateConventions(loadWorkspace(ws.root), loadKnowledge(ws)));

  const both = await Promise.all([evaluate(), evaluate()]);
  assert.deepEqual(both.map((r) => r.get('conv:reglas')!.violations.length), [1, 1]);
  assert.equal(fake.runs(), 1, 'the knowledge and the findings asked at once: one run');
  assert.match(fake.args(), new RegExp(`--config ${rules.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `), 'the rules file of the checkout');

  fake.answers({ results: [], errors: [] });
  writeFileSync(rules, 'rules: [a, b]\n');
  assert.deepEqual((await evaluate()).get('conv:reglas')!.violations, [], 'the rules file changed: run again');
  assert.equal(fake.runs(), 2);
  await evaluate();
  assert.equal(fake.runs(), 2, 'kept while the code and the rules file stay');

  fake.answers({ results: [], errors: [{ level: 'error', message: 'Invalid rule schema' }] });
  writeFileSync(rules, 'rules: [a, b, c]\n');
  for (let i = 0; i < 2; i++) assert.deepEqual((await evaluate()).get('conv:reglas')!.unchecked, [{ rule: 'semgrep: .semgrep/rules.yml', reason: 'semgrep failed: Invalid rule schema' }]);
  assert.equal(fake.runs(), 3, 'a Semgrep that could not run is not run again on every call');
});
