/**
 * A story's step leaves what its page measured: the Web Vitals always, axe-core's violations when the step loaded or
 * changed the page (Laru's own caption and cursor do not count), on the step's end for the trace.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noChromium } from './guard.ts';

const root = join(import.meta.dirname, '..', '..', '..');
const src = join(import.meta.dirname, '..', 'src');
/** 1×1 gif */
const GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

/** Plays one story (`body`, its steps) in Chromium with Laru's reporter: its step ends, and how it ended. */
function play(dir: string, body: string, env: Record<string, string> = {}) {
  writeFileSync(join(dir, 'quality.spec.ts'), `import { story, step } from '${join(src, 'flow.ts')}';\nstory('medida', async ({ page }) => {\n${body}\n});\n`);
  writeFileSync(join(dir, 'pw.config.ts'), `export default {
  testDir: '${dir}', workers: 1, outputDir: '${join(dir, 'out')}', reporter: [['${join(src, 'reporter.ts')}']], timeout: 20_000,
  use: { channel: 'chromium', viewport: { width: 1280, height: 720 }, actionTimeout: 5000 },
  projects: [{ name: 'story', grep: /@story/ }],
};`);
  const events = join(dir, 'events.jsonl');
  const r = spawnSync(process.execPath, [join(root, 'node_modules/@playwright/test/cli.js'), 'test', '-c', join(dir, 'pw.config.ts')], { cwd: root, env: { ...process.env, KS_EVENTS: events, KS_STORY_PACE_MS: '0', ...env }, encoding: 'utf8' });
  const ev = readFileSync(events, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>);
  const end = ev.find((e) => e.e === 'test-end')!;
  assert.equal(end.status, 'passed', `${end.error ?? ''}\n${r.stdout}${r.stderr}`);
  return { steps: ev.filter((e) => e.e === 'step-end'), end };
}

test('a story\'s steps carry their vitals, and axe\'s violations only where the page loaded or changed', { skip: noChromium, timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-quality-'));
  const page = `file://${join(dir, 'page.html')}`;
  // a click that works for 120 ms, then 0.7 s later (past the 0.5 s an input excuses) pushes the page down with an image without alt
  writeFileSync(join(dir, 'page.html'), `<!doctype html><html lang="es"><body><h1>Tienda</h1><img id="logo" src="${GIF}" width="40" height="40">
<p style="font-size:40px">Devoluciones de la tienda</p><button id="more" onclick="const t = performance.now(); while (performance.now() - t < 120); setTimeout(() => document.body.insertAdjacentHTML('afterbegin', '<img class=banner src=${GIF} style=display:block;width:100%;height:300px>'), 700)">Más</button></body></html>`);
  // axe as a rule of its own: every img without alt, counting its runs on the page
  writeFileSync(join(dir, 'axe.js'), `window.axe = { run: async (context, o) => { window.axeRuns = (window.axeRuns || 0) + 1; const imgs = [...document.querySelectorAll('img:not([alt])')];
  return { violations: imgs.length && o.iframes === false ? [{ id: 'image-alt', impact: 'critical', help: 'Images must have alternative text', helpUrl: 'https://dequeuniversity.com/rules/axe/4.14/image-alt', nodes: imgs.map((i) => ({ target: [i.id ? '#' + i.id : '.' + i.className] })) }] : [] }; } };`);
  const { steps: [open, wait, more] } = play(dir, `
  await step('Abrir la tienda', async () => { await page.goto('${page}'); });
  await step('Esperar', async () => { await page.waitForTimeout(100); });
  await step('Ver más', async () => { await page.getByRole('button', { name: 'Más' }).click(); await page.waitForTimeout(1200); });`, { KS_AXE: join(dir, 'axe.js') });

  assert.equal(open.vitals.nav, true, 'the first step loaded the page');
  assert.ok(open.vitals.lcp > 0, 'its LCP');
  assert.deepEqual(open.a11y, [{ id: 'image-alt', impact: 'critical', help: 'Images must have alternative text', url: 'https://dequeuniversity.com/rules/axe/4.14/image-alt', nodes: 1, targets: ['#logo'] }]);

  assert.equal(wait.a11y, undefined, 'nothing changed but the caption: axe did not run');
  assert.equal(wait.vitals.nav, undefined);
  assert.equal(wait.vitals.lcp, undefined, 'the page\'s LCP did not change: it is not said again');

  assert.deepEqual(more.a11y?.[0]?.targets, ['.banner', '#logo'], 'the page changed: axe ran again');
  assert.ok(more.vitals.inp >= 100, `the click's 120 ms: ${more.vitals.inp}`);
  assert.ok(more.vitals.cls > 0.1, `the banner shifted the page: ${more.vitals.cls}`);
});

test('a page whose largest content comes after its load has that LCP, on the step it shows on', { skip: noChromium, timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-quality-'));
  // a shop that fetches its data: its big heading renders 1.5 s after the load
  writeFileSync(join(dir, 'page.html'), `<!doctype html><html lang="es"><body><p>Cargando</p><script>setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<h1 style="font-size:120px">Devoluciones de la tienda</h1>'), 1500)</script></body></html>`);
  const { steps: [open, wait, after] } = play(dir, `
  await step('Abrir la tienda', async () => { await page.goto('file://${join(dir, 'page.html')}'); });
  await step('Esperar los datos', async () => { await page.waitForTimeout(2500); });
  await step('Seguir', async () => { await page.waitForTimeout(100); });`);
  assert.ok(open.vitals.lcp < 1500, `before the heading: ${open.vitals.lcp}`);
  assert.ok(wait.vitals.lcp >= 1500, `the heading's paint: ${wait.vitals.lcp}`);
  assert.equal(wait.vitals.nav, undefined, 'the same page');
  assert.equal(after.vitals.lcp, undefined, 'it did not grow again');
});

test('a story that pauses the page\'s clock still plays, and a page it loads under that clock is a new page', { skip: noChromium, timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-quality-'));
  writeFileSync(join(dir, 'page.html'), `<!doctype html><html lang="es"><body><h1>Tienda</h1></body></html>`);
  writeFileSync(join(dir, 'recibo.html'), `<!doctype html><html lang="es"><body><h1>Recibo</h1></body></html>`);
  const t0 = Date.now();
  const { steps } = play(dir, `
  await page.clock.install({ time: new Date('2026-11-20T10:00:00') });
  await step('Abrir', async () => { await page.goto('file://${join(dir, 'page.html')}'); await page.clock.pauseAt(new Date('2026-11-20T10:00:05')); });
  await step('Avanzar', async () => { await page.clock.runFor(2000); });
  await step('Recibo', async () => { await page.goto('file://${join(dir, 'recibo.html')}'); });
  await step('Colgar', async () => { await page.evaluate(() => { (window as any).__ksVitals.read = () => new Promise(() => {}); }); });`);
  assert.ok(Date.now() - t0 < 15_000, `no step waits on the paused clock: ${Date.now() - t0} ms`);
  assert.deepEqual(steps.map((s) => s.status), ['passed', 'passed', 'passed', 'passed']);
  assert.ok(steps[0].vitals && steps[1].vitals, 'measured on the paused clock too');
  assert.equal(steps[2].vitals?.nav, true, 'the receipt is another page, though the fake clock gives both one time origin');
  assert.ok(!steps[3].vitals && steps[3].t - steps[3].t0 < 5000, 'a page whose read never answers costs the step 1.5 s and no measure');
});
