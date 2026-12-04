import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { repo } from './repo.ts';
import { fileURLToPath } from 'node:url';

// A secret-shaped value is built here, so no scanner takes this file for one that leaked.
const KEY = 'AKIA' + 'Q7'.repeat(8);

const CONSTRAINTS = `# Estándar

## El mínimo

- Ninguna supresión nueva.
- Ningún secreto.

## Con números

| Dimensión | Regla |
|---|---|
| Cobertura | líneas ≥ 91,3 % |
| Tiempo de \`pnpm test\` | 47 s | no sube de 60 s |

## Excepciones

| E1 | a otro paquete | sahernandezz | 2027-02-25 |
`;

const base = {
  'CONSTRAINTS.md': CONSTRAINTS,
  'src/a.ts': 'export const a = 1;\n',
  'test/a.test.ts':
    "import { test } from 'node:test';\nimport assert from 'node:assert';\ntest('a', () => { assert.equal(1, 1); assert.ok(true); });\n",
  'test/gone.test.ts': "test('g', () => {});\n",
  'test/docker.test.ts': "import { dockerUp } from './guard.ts';\n",
  'eslint-suppressions.json': JSON.stringify({ 'src/a.ts': { eqeqeq: { count: 1 } } }),
  '.dependency-cruiser-known-violations.json': JSON.stringify([
    { type: 'dependency', from: 'a', to: 'b', rule: { severity: 'error', name: 'no-cycle' } },
  ]),
};

test('a clean change passes, and a reason makes an eslint-disable fine', (t) => {
  const r = repo(base);
  t.after(r.rm);
  r.write({
    'src/a.ts': 'export const a = 1; // eslint-disable-line eqeqeq -- the value comes from JSON\n',
    'src/b.ts': 'try { x(); } catch { /* not kept */ }\n// TODO(#12) later\n',
    'test/docker.test.ts': "import { dockerUp } from './guard.ts';\ntest('d', { skip: !dockerUp }, () => {});\n",
  });
  assert.deepEqual(r.run('floor-guard.ts'), { code: 0, out: 'floor-guard: clean against origin/main\n' });
});

test('each move that lowers the bar is named with its place, and a secret never printed', (t) => {
  const r = repo(base);
  t.after(r.rm);
  r.write({
    'src/a.ts': [
      '// @ts-' + 'ignore',
      '/* eslint-' + 'disable */',
      `const k = '${KEY}';`,
      "throw new Error('not implemented');",
      'try { f(); } catch (e) {}',
      'p.catch(() => {});',
      '// TO' + 'DO later',
      '',
    ].join('\n'),
    'test/a.test.ts':
      "import { test } from 'node:test';\ntest.skip('a', () => {});\ntest('b', { only: true }, () => {});\ntest('c', { skip: true }, () => {});\n",
    'notes.md': 'Never write `@ts-ignore` nor TODO in code.\n',
    'eslint-suppressions.json': JSON.stringify({ 'src/a.ts': { eqeqeq: { count: 2 } } }),
    '.dependency-cruiser-known-violations.json': JSON.stringify([
      { type: 'dependency', from: 'a', to: 'b', rule: { severity: 'error', name: 'no-cycle' } },
      { type: 'dependency', from: 'c', to: 'd', rule: { severity: 'error', name: 'no-cycle' } },
    ]),
    'CONSTRAINTS.md':
      CONSTRAINTS.replace('- Ningún secreto.\n', '')
        .replace('≥ 91,3', '≥ 90,0')
        .replace('no sube de 60 s', 'no sube de 50 s') + '| E2 | sin secretos | sahernandezz | 2027-02-25 |\n',
  });
  unlinkSync(join(r.dir, 'test/gone.test.ts'));
  const { code, out } = r.run('floor-guard.ts');
  assert.equal(code, 1);
  for (const line of [
    '[silenced-check] src/a.ts:1',
    '[silenced-check] src/a.ts:2',
    '[secret] src/a.ts:3\n',
    '[unfinished-work] src/a.ts:4',
    '[unfinished-work] src/a.ts:5',
    '[unfinished-work] src/a.ts:6',
    '[unfinished-work] src/a.ts:7',
    '[test-skipped] test/a.test.ts:2',
    '[test-skipped] test/a.test.ts:3',
    '[test-skipped] test/a.test.ts:4',
    '[assertion-removed] test/a.test.ts  2 fewer assertion(s)',
    '[test-deleted] test/gone.test.ts',
    '[suppression-added] eslint-suppressions.json: src/a.ts  eqeqeq',
    '[suppression-added] .dependency-cruiser-known-violations.json  no-cycle c -> d',
    '[threshold-lowered] CONSTRAINTS.md:11',
    '[floor-rule-removed] CONSTRAINTS.md',
    '[new-exception] CONSTRAINTS.md:17  E2',
  ])
    assert.ok(out.includes(line), `${line} in:\n${out}`);
  assert.ok(!out.includes(KEY.slice(4)), 'the secret is not printed');
  assert.ok(!out.includes('notes.md'), 'a doc may name what it forbids');
  assert.ok(!out.includes('CONSTRAINTS.md:12'), 'a lower budget is tighter');
});

test('a test made easier on purpose passes when a commit message on the branch names its file', (t) => {
  const r = repo(base);
  t.after(r.rm);
  r.write({ 'test/a.test.ts': "import { test } from 'node:test';\ntest.skip('a', () => {});\n" });
  assert.equal(r.run('floor-guard.ts').code, 1);
  r.git('commit', '-qam', 'test: a.test.ts skips a until the fake clock lands');
  assert.equal(r.run('floor-guard.ts').code, 0);
});

test('it says it could not run (2), never clean, without a merge base or outside a repository', (t) => {
  const r = repo(base);
  t.after(r.rm);
  assert.equal(r.run('floor-guard.ts', '--base', 'origin/nope').code, 2);
  const bare = mkdtempSync(join(tmpdir(), 'laru-no-repo-'));
  t.after(() => rmSync(bare, { recursive: true, force: true }));
  assert.equal(
    spawnSync(process.execPath, [fileURLToPath(new URL('../floor-guard.ts', import.meta.url))], { cwd: bare }).status,
    2,
  );
});
