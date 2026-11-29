import { strict as assert } from 'node:assert';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'ks-reporter-'));
process.env.KS_EVENTS = join(dir, 'events.jsonl');
const { default: Reporter } = await import('../src/reporter.ts');
after(() => rmSync(dir, { recursive: true, force: true }));

const step = (title: string, extra: Record<string, unknown> = {}) => ({ category: 'pw:api', title, startTime: new Date(1_800_000_000_000), duration: 12, steps: [], titlePath: () => [title], ...extra });
const tc = { id: 't1' } as never;

test('an action is a mark: its kind and target, a named key, a path without query; never the title or the typed value', () => {
  const r = new Reporter();
  r.onStepEnd(tc, {} as never, step('Fill "Passw0rd!x"', { subtitle: "getByPlaceholder('Ingresa tu contraseña')", params: { locator: "getByPlaceholder('Ingresa tu contraseña')", value: 'Passw0rd!x' } }) as never);
  r.onStepEnd(tc, {} as never, step('Press "Enter"', { subtitle: "getByRole('textbox')", params: { key: 'Enter' } }) as never);
  r.onStepEnd(tc, {} as never, step('Press "a"', { subtitle: "getByRole('textbox')", params: { key: 'a' } }) as never);
  r.onStepEnd(tc, {} as never, step('Navigate', { subtitle: 'http://frontend/login?next=%2Ffiles#x' }) as never);
  r.onStepEnd(tc, {} as never, step('Click', {}) as never);
  r.onStepEnd(tc, {} as never, step('Evaluate', { subtitle: "getByRole('main')" }) as never);
  r.onStepEnd(tc, {} as never, step('Screenshot') as never);
  r.onStepEnd(tc, {} as never, step('Click', { category: 'expect', subtitle: 'x' }) as never);
  const text = readFileSync(process.env.KS_EVENTS!, 'utf8');
  assert.ok(!text.includes('Passw0rd!x'), 'the typed value is nowhere in the file');
  const marks = text.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(marks.map(({ t: _t, ...m }) => m), [
    { e: 'action', test: 't1', t0: 1_800_000_000_000, ms: 12, kind: 'fill', target: "getByPlaceholder('Ingresa tu contraseña')" },
    { e: 'action', test: 't1', t0: 1_800_000_000_000, ms: 12, kind: 'press', target: "getByRole('textbox')", key: 'Enter' },
    { e: 'action', test: 't1', t0: 1_800_000_000_000, ms: 12, kind: 'press', target: "getByRole('textbox')" },
    { e: 'action', test: 't1', t0: 1_800_000_000_000, ms: 12, kind: 'navigate', path: '/login' },
    { e: 'action', test: 't1', t0: 1_800_000_000_000, ms: 12, kind: 'click' },
  ]);
});

test('a step\'s end carries what its page measured, kept to its shape: the app\'s page writes it', async () => {
  const { qualityOf } = await import('../src/reporter.ts');
  const body = (q: unknown) => ({ attachments: [], steps: [{ attachments: [{ name: 'ks-quality', contentType: 'application/json', body: Buffer.from(JSON.stringify(q)) }] }] }) as never;
  assert.deepEqual(qualityOf(body({
    a11y: [{ id: 'color-contrast', impact: 'serious', help: 'Elements must meet minimum color contrast ratio thresholds', url: 'https://dequeuniversity.com/rules/axe/4.14/color-contrast', nodes: 7, targets: ['.a', '.b', '.c', '.d', '.e', '.f'], html: '<p>Ana</p>' },
      { id: 'region', impact: 'loud', help: 'x', url: 'javascript:alert(1)', nodes: -1 }, 'not a violation'],
    vitals: { lcp: 2512.6, cls: 0.12345, inp: Infinity, nav: true, extra: 1 },
  })), {
    a11y: [{ id: 'color-contrast', impact: 'serious', help: 'Elements must meet minimum color contrast ratio thresholds', url: 'https://dequeuniversity.com/rules/axe/4.14/color-contrast', nodes: 7, targets: ['.a', '.b', '.c', '.d', '.e'] },
      { id: 'region', impact: 'minor', help: 'x', nodes: 0, targets: [] }],
    vitals: { lcp: 2513, cls: 0.123, nav: true },
  });
  assert.deepEqual(qualityOf(body({ a11y: [], vitals: { cls: 0 } })), { a11y: [], vitals: { cls: 0 } }, 'axe looked and found nothing');
  assert.deepEqual(qualityOf({ attachments: [], steps: [] }), {}, 'nothing measured: a step of a case, a failed one');
  assert.deepEqual(qualityOf({ attachments: [{ name: 'ks-quality', contentType: 'application/json', body: Buffer.from('{oops') }], steps: [] }), {});
});
