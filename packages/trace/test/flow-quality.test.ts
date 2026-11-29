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

test('a story\'s steps carry their vitals, and axe\'s violations only where the page loaded or changed', { skip: noChromium, timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-quality-'));
  const page = `file://${join(dir, 'page.html')}`;
  // a click that works for 120 ms, then 0.7 s later (past the 0.5 s an input excuses) pushes the page down with an image without alt
  writeFileSync(join(dir, 'page.html'), `<!doctype html><html lang="es"><body><h1>Tienda</h1><img id="logo" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40">
<p style="font-size:40px">Devoluciones de la tienda</p><button id="more" onclick="const t = performance.now(); while (performance.now() - t < 120); setTimeout(() => document.body.insertAdjacentHTML('afterbegin', '<img class=banner src=data:image/gif;base64,R0lGODlhAQABAAAAACw= style=display:block;width:100%;height:300px>'), 700)">Más</button></body></html>`);
  // axe as a rule of its own: every img without alt, counting its runs on the page
  writeFileSync(join(dir, 'axe.js'), `window.axe = { run: async (context, o) => { window.axeRuns = (window.axeRuns || 0) + 1; const imgs = [...document.querySelectorAll('img:not([alt])')];
  return { violations: imgs.length && o.iframes === false ? [{ id: 'image-alt', impact: 'critical', help: 'Images must have alternative text', helpUrl: 'https://dequeuniversity.com/rules/axe/4.14/image-alt', nodes: imgs.map((i) => ({ target: [i.id ? '#' + i.id : '.' + i.className] })) }] : [] }; } };`);
  writeFileSync(join(dir, 'quality.spec.ts'), `import { story, step } from '${join(src, 'flow.ts')}';
story('medida', async ({ page }) => {
  await step('Abrir la tienda', async () => { await page.goto('${page}'); });
  await step('Esperar', async () => { await page.waitForTimeout(100); });
  await step('Ver más', async () => { await page.getByRole('button', { name: 'Más' }).click(); await page.waitForTimeout(1200); });
});
`);
  writeFileSync(join(dir, 'pw.config.ts'), `export default {
  testDir: '${dir}', workers: 1, outputDir: '${join(dir, 'out')}', reporter: [['${join(src, 'reporter.ts')}']],
  use: { channel: 'chromium', viewport: { width: 1280, height: 720 }, actionTimeout: 5000 },
  projects: [{ name: 'story', grep: /@story/ }],
};`);
  const events = join(dir, 'events.jsonl');
  const r = spawnSync(process.execPath, [join(root, 'node_modules/@playwright/test/cli.js'), 'test', '-c', join(dir, 'pw.config.ts')], { cwd: root, env: { ...process.env, KS_EVENTS: events, KS_AXE: join(dir, 'axe.js'), KS_STORY_PACE_MS: '0' }, encoding: 'utf8' });
  const ev = readFileSync(events, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>);
  const end = ev.find((e) => e.e === 'test-end')!;
  assert.equal(end.status, 'passed', `${end.error ?? ''}\n${r.stdout}${r.stderr}`);
  const [open, wait, more] = ev.filter((e) => e.e === 'step-end');

  assert.equal(open.vitals.nav, true, 'the first step loaded the page');
  assert.ok(open.vitals.lcp > 0, 'its LCP');
  assert.deepEqual(open.a11y, [{ id: 'image-alt', impact: 'critical', help: 'Images must have alternative text', url: 'https://dequeuniversity.com/rules/axe/4.14/image-alt', nodes: 1, targets: ['#logo'] }]);

  assert.equal(wait.a11y, undefined, 'nothing changed but the caption: axe did not run');
  assert.equal(wait.vitals.nav, undefined);
  assert.equal(wait.vitals.lcp, undefined, 'the page\'s LCP is said once');

  assert.deepEqual(more.a11y?.[0]?.targets, ['.banner', '#logo'], 'the page changed: axe ran again');
  assert.ok(more.vitals.inp >= 100, `the click's 120 ms: ${more.vitals.inp}`);
  assert.ok(more.vitals.cls > 0.1, `the banner shifted the page: ${more.vitals.cls}`);
});
