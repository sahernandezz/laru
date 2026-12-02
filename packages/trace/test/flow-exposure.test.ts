/**
 * A story's page, watched for what it does with the API's answers: in Chromium, with Laru's reporter, the profile's
 * email is shown, its token sent back, its role kept in localStorage, and its password hash none of them; the test's end carries only those marks.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noChromium } from './guard.ts';

const root = join(import.meta.dirname, '..', '..', '..');
const src = join(import.meta.dirname, '..', 'src');
const PAGE = `<!doctype html><html lang="es"><body><h1>Mi perfil</h1><p id="who"></p><script>
fetch('/api/me').then((r) => r.json()).then((me) => {
  document.getElementById('who').textContent = 'Hola, ' + me.user.email;
  localStorage.setItem('perfil', JSON.stringify({ role: me.user.role }));
  return fetch('/api/orders?owner=' + encodeURIComponent(me.user.email), { headers: { authorization: 'Bearer ' + me.token } });
}).then(() => document.body.insertAdjacentHTML('beforeend', '<p id="done">Listo</p>'));
</script></body></html>`;

test('the runner keeps, per field of the answers, whether the screen showed it or the page sent it back', { skip: noChromium, timeout: 120_000 }, async () => {
  const srv = createServer((req, res) => {
    if (req.url === '/') return void res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
    if (req.url === '/api/me') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ token: 'eyJhbGciOi.tok.sig', user: { email: 'ana@tienda.test', password: '$2a$10$abcdefghijklmnop', role: 'CLIENTE' } }));
    res.writeHead(200, { 'content-type': 'application/json' }).end('[]');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  try {
    const dir = mkdtempSync(join(tmpdir(), 'laru-exposure-'));
    writeFileSync(join(dir, 'exposure.spec.ts'), `import { expect, story, step } from '${join(src, 'flow.ts')}';\nstory('perfil', async ({ page }) => {\n  await step('Ver el perfil', async () => { await page.goto('http://127.0.0.1:${port}/'); await expect(page.locator('#done')).toBeVisible(); });\n});\n`);
    writeFileSync(join(dir, 'pw.config.ts'), `export default { testDir: '${dir}', workers: 1, outputDir: '${join(dir, 'out')}', reporter: [['${join(src, 'reporter.ts')}']], timeout: 30_000, use: { channel: 'chromium', actionTimeout: 5000 }, projects: [{ name: 'story', grep: /@story/ }] };`);
    const events = join(dir, 'events.jsonl');
    // not spawnSync: the server above answers from this process
    const r = await new Promise<{ stdout: string; stderr: string }>((ok) => execFile(process.execPath, [join(root, 'node_modules/@playwright/test/cli.js'), 'test', '-c', join(dir, 'pw.config.ts')], { cwd: root, env: { ...process.env, KS_EVENTS: events, KS_STORY_PACE_MS: '0' }, encoding: 'utf8' }, (_e, stdout, stderr) => ok({ stdout, stderr })));
    const end = readFileSync(events, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>).find((e) => e.e === 'test-end');
    assert.equal(end?.status, 'passed', `${end?.error ?? ''}\n${r.stdout}${r.stderr}`);
    const by = Object.fromEntries((end.exposure as Array<{ path: string; field: string; shown: boolean; sent: boolean }>).filter((x) => x.path === '/api/me').map((x) => [x.field, `${x.shown ? 'shown' : '-'} ${x.sent ? 'sent' : '-'}`]));
    assert.deepEqual(by, { token: '- sent', 'user.email': 'shown sent', 'user.password': '- -', 'user.role': '- sent' });
    assert.ok(!readFileSync(events, 'utf8').includes('abcdefghijklmnop'), 'no value reaches the events');
  } finally {
    srv.close();
  }
});
