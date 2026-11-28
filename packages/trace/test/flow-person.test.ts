/** A recorded story plays as a person does: a cursor glides to what each action touches and a fill is typed key by key. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noChromium } from './guard.ts';

const root = join(import.meta.dirname, '..', '..', '..');
const src = join(import.meta.dirname, '..', 'src');

test('a story glides its cursor and types its fills, keeping what the keys leave; a case keeps machine speed; a failed action still names the spec\'s line', { skip: noChromium, timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-person-'));
  const page = `file://${join(dir, 'page.html')}`;
  writeFileSync(join(dir, 'page.html'), `<!doctype html><body><label>Nombre <input value="viejo"></label><label>Fecha <input type="date"></label><label>Colores <input oninput="this.value = this.value.replace(/,/g, '').trimEnd()"></label>
<div style="height:900px"></div><button onclick="out.textContent = document.querySelector('input').value + '|' + document.querySelector('[type=date]').value">Enviar</button><p id="out"></p>
<script>window.keys = 0; addEventListener('keydown', () => keys++, true);</script></body>`);
  writeFileSync(join(dir, 'person.spec.ts'), `import { story, step, test, expect } from '${join(src, 'flow.ts')}';
story('humano', async ({ page }) => {
  await step('Rellenar', async () => {
    await page.goto('${page}');
    await page.getByLabel('Nombre').fill('Ana Pérez');
    await page.getByLabel('Fecha').fill('2026-01-02');
    await page.getByLabel('Colores').fill('Verde, Arena');
    await page.getByRole('button', { name: 'Enviar' }).click();
  });
  // a field that eats the comma and the space after it as each key lands: the story keeps what a person gets
  await expect(page.getByLabel('Colores')).toHaveValue('VerdeArena');
  await expect(page.locator('#out')).toHaveText('Ana Pérez|2026-01-02');
  // a key per letter; the é arrives as text, with no key
  expect(await page.evaluate(() => (window as any).keys)).toBe(8 + 'Verde, Arena'.length);
  const b = (await page.getByRole('button', { name: 'Enviar' }).boundingBox())!;
  const at = (await page.locator('#ks-cursor').evaluate((e) => (e as HTMLElement).style.transform)).match(/[\\d.-]+/g)!.map(Number);
  expect(Math.abs(at[0] + 5.8 - (b.x + b.width / 2))).toBeLessThan(4);
  expect(Math.abs(at[1] + 3.5 - (b.y + b.height / 2))).toBeLessThan(4);
});
story('falla', async ({ page }) => {
  await step('Pulsar lo que no está', async () => {
    await page.goto('${page}');
    await page.getByRole('button', { name: 'No existe' }).click({ timeout: 1000 }); // app: no lo tiene
  });
});
test('caso', async ({ page }) => {
  await page.goto('${page}');
  await page.getByLabel('Nombre').fill('rápido');
  expect(await page.evaluate(() => (window as any).keys)).toBe(0);
  expect(await page.locator('#ks-cursor').count()).toBe(0);
});
`);
  writeFileSync(join(dir, 'pw.config.ts'), `export default {
  testDir: '${dir}', workers: 1, outputDir: '${join(dir, 'out')}', reporter: [['${join(src, 'reporter.ts')}']],
  use: { channel: 'chromium', viewport: { width: 1280, height: 720 }, actionTimeout: 5000 },
  projects: [{ name: 'story', grep: /@story/, use: { launchOptions: { slowMo: 50 } } }, { name: 'case', grepInvert: /@story/ }],
};`);
  const events = join(dir, 'events.jsonl');
  spawnSync(process.execPath, [join(root, 'node_modules/@playwright/test/cli.js'), 'test', '-c', join(dir, 'pw.config.ts')], { cwd: root, env: { ...process.env, KS_EVENTS: events }, encoding: 'utf8' });
  const ev = readFileSync(events, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>);
  const titled = new Map(ev.filter((e) => e.e === 'test-begin').map((e) => [e.test, e.title]));
  const end = (title: string) => ev.find((e) => e.e === 'test-end' && titled.get(e.test) === title)!;

  assert.equal(end('humano').status, 'passed', end('humano').error);
  assert.equal(end('caso').status, 'passed', end('caso').error);
  const acts = ev.filter((e) => e.e === 'action' && titled.get(e.test) === 'humano').map((e) => `${e.kind} ${e.target ?? ''}`.trim());
  assert.deepEqual(acts, ['navigate', "type getByLabel('Nombre')", "fill getByLabel('Fecha')", "type getByLabel('Colores')", "click getByRole('button', { name: 'Enviar' })"], 'the name and the colours are typed, the date keeps its fill');
  const failed = ev.find((e) => e.e === 'step-end' && titled.get(e.test) === 'falla')!;
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /^TimeoutError: locator\.click:/);
  assert.equal(failed.known, true, 'the failure is on the spec\'s `// app:` line');
});
