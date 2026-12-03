/** A run's evidence on disk and where each flow starts, without Docker: the media moved once, the base URL per project. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { Workspace } from '@laru/core';
import type { Trace } from '@laru/trace';
import { addressesOf, baseUrls, dropRawMedia, envDir, keepEvidence, partsOf, readRun, recordingOn, variantsOf, type EnvState, type FlowSpec } from '../src/index.ts';

test("a run's evidence: each play's video, Playwright trace and screenshots move to flows/<slug>/, a variant's under its prefix; the raw media left in out/ goes, the rest stays", () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-run-'));
  const put = (p: string) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), p); };
  // two variants of one story: the same names (s1.png) in each one's own folder, which their titles do not tell apart
  for (const p of ['pagar-pagar-un-pedido-raiz/video.webm', 'pagar-pagar-un-pedido-raiz/s1.png', 'pagar-pagar-un-pedido-raiz/trace.zip', 'pagar-pagar-un-pedido-tarjeta/video.webm', 'pagar-pagar-un-pedido-tarjeta/s1.png', 'pagar-pagar-un-pedido-tarjeta/s2.png', 'pagar-pagar-un-pedido-tarjeta/error-context.md', 'otro/trace.zip']) put(`out/results/${p}`);
  const story = { test: 'Pagar un pedido · raíz', variant: 'raíz', video: '/ks/out/results/pagar-pagar-un-pedido-raiz/video.webm', pwTrace: '/ks/out/results/pagar-pagar-un-pedido-raiz/trace.zip', steps: [{ n: 1 }, { n: 2 }] } as unknown as Trace;
  const other = { test: 'Pagar un pedido · tarjeta', variant: 'tarjeta', video: '/ks/out/results/pagar-pagar-un-pedido-tarjeta/video.webm', steps: [{ n: 1 }, { n: 2 }] } as unknown as Trace;
  keepEvidence(dir, 'pagar', [story, other], story);
  dropRawMedia(join(dir, 'out', 'results'));
  const flow = join(dir, 'flows', 'pagar');
  assert.deepEqual(readdirSync(flow).sort(), ['s1.png', 'trace.json', 'trace.zip', 'v2-s1.png', 'v2-s2.png', 'v2-video.webm', 'variants.json', 'video.webm']);
  assert.equal(readFileSync(join(flow, 'trace.zip'), 'utf8'), 'out/results/pagar-pagar-un-pedido-raiz/trace.zip', 'Playwright\'s trace moves the same way');
  assert.equal(readFileSync(join(flow, 'video.webm'), 'utf8'), 'out/results/pagar-pagar-un-pedido-raiz/video.webm', 'moved, the one copy');
  assert.equal(readFileSync(join(flow, 'v2-s1.png'), 'utf8'), 'out/results/pagar-pagar-un-pedido-tarjeta/s1.png', 'each variant keeps its own screenshot');
  assert.deepEqual(JSON.parse(readFileSync(join(flow, 'trace.json'), 'utf8')), { test: 'Pagar un pedido · raíz', variant: 'raíz', video: 'video.webm', pwTrace: 'trace.zip', steps: [{ n: 1, screenshot: 's1.png' }, { n: 2 }] }, 'its step 2 passed: the only s2.png is the other variant\'s, never its own');
  assert.deepEqual(JSON.parse(readFileSync(join(flow, 'variants.json'), 'utf8')), [{ test: 'Pagar un pedido · tarjeta', variant: 'tarjeta', video: 'v2-video.webm', steps: [{ n: 1, screenshot: 'v2-s1.png' }, { n: 2, screenshot: 'v2-s2.png' }] }]);
  const left = (readdirSync(join(dir, 'out', 'results'), { recursive: true }) as string[]).filter((p) => /\.\w+$/.test(p)).sort();
  assert.deepEqual(left, ['pagar-pagar-un-pedido-tarjeta/error-context.md'], 'no video, screenshot or zip (raw and unmasked) stays in out/');
  // a story whose video the runner did not leave names none
  const lost = { test: 'historia', video: '/ks/out/results/nada/video.webm', steps: [] } as unknown as Trace;
  keepEvidence(dir, 'sin-video', [lost], lost);
  assert.equal(JSON.parse(readFileSync(join(dir, 'flows', 'sin-video', 'trace.json'), 'utf8')).video, undefined);
  assert.ok(!existsSync(join(dir, 'flows', 'sin-video', 'variants.json')));
});

test('a video Laru encoded keeps its kind in the evidence: video.mp4 and video-<screen>.mp4, a variant\'s as recorded under its prefix', () => {
  const dir = mkdtempSync(join(tmpdir(), 'laru-run-'));
  const put = (p: string) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), p); };
  for (const p of ['a/video.mp4', 'a/video-1.mp4', 'b/video.webm', 'b/video-1.webm']) put(`out/results/${p}`);
  const story = { test: 'historia', video: '/ks/out/results/a/video.mp4', screens: [{ name: 'luis', video: '/ks/out/results/a/video-1.mp4' }, { name: 'ana', video: '/ks/out/results/a/nada.mp4' }], steps: [] } as unknown as Trace;
  const other = { test: 'otra', video: '/ks/out/results/b/video.webm', screens: [{ name: 'luis', video: '/ks/out/results/b/video-1.webm' }], steps: [] } as unknown as Trace;
  keepEvidence(dir, 'f', [story, other], story);
  const flow = join(dir, 'flows', 'f');
  assert.deepEqual(readdirSync(flow).sort(), ['trace.json', 'v2-video-luis.webm', 'v2-video.webm', 'variants.json', 'video-luis.mp4', 'video.mp4']);
  const trace = JSON.parse(readFileSync(join(flow, 'trace.json'), 'utf8'));
  assert.deepEqual([trace.video, trace.screens], ['video.mp4', [{ name: 'luis', video: 'video-luis.mp4' }, { name: 'ana' }]], 'a screen whose video the runner did not leave names none');
  assert.deepEqual(JSON.parse(readFileSync(join(flow, 'variants.json'), 'utf8'))[0].screens, [{ name: 'luis', video: 'v2-video-luis.webm' }]);
});

test('a flow\'s Variantes, as the runner hands them to its spec: each name, and its Datos as keys and values; what it changes and what is expected, to show them', () => {
  assert.deepEqual(variantsOf([
    { variant: 'A la raíz', what: 'sin carpeta', data: 'carpeta: ; nivel=0', expected: ' La deja en la raíz ' },
    { variant: ' Anidada ', what: 'dos niveles', data: 'carpeta: Proyectos/2026; nombre: Año: 2026' },
    { variant: '', what: 'una fila sin nombre no es una variante' },
    { variant: 'Sin datos', what: 'nada cambia' },
  ]), [
    { name: 'A la raíz', data: { carpeta: '', nivel: '0' }, what: 'sin carpeta', expected: 'La deja en la raíz' },
    { name: 'Anidada', data: { carpeta: 'Proyectos/2026', nombre: 'Año: 2026' }, what: 'dos niveles' },
    { name: 'Sin datos', data: {}, what: 'nada cambia' },
  ]);
});

test('a variant names the scenario it starts from, and each one that starts from a scenario plays as a part of its own', () => {
  assert.deepEqual(variantsOf([{ variant: 'Con la papelera llena', what: 'otra cuenta', scenario: 'scn:papelera-llena' }, { variant: 'Escrito a mano', what: '…', scenario: '[[scn:otra]] ' }])
    .map((v) => [v.name, v.scenario]), [['Con la papelera llena', 'scn:papelera-llena'], ['Escrito a mano', 'scn:otra']]);
  const flow = (extra: Partial<FlowSpec>) => ({ slug: 'vaciar', id: 'flow:vaciar', title: 'Vaciar', spec: 'x.spec.ts', dir: 'x', exists: true, steps: [], needs: [], ...extra }) as FlowSpec;
  const v = (name: string, scenario?: string) => ({ name, data: {}, ...(scenario ? { scenario } : {}) });
  const parts = partsOf([
    flow({ scenario: 'scn:cuenta', variants: [v('Una'), v('Llena', 'scn:llena'), v('Dos'), v('Vacía', 'scn:vacia'), v('Otra llena', 'scn:llena')] }),
    flow({ slug: 'solo', variants: [v('A'), v('B', 'scn:b')] }),
    flow({ slug: 'plano' }),
  ]);
  assert.deepEqual(parts.map((x) => [x.slug, x.scenario, x.variants?.map((y) => y.name)]), [
    ['vaciar', 'scn:cuenta', ['Una']],
    ['vaciar', 'scn:llena', ['Llena']],
    ['vaciar', 'scn:cuenta', ['Dos']],
    ['vaciar', 'scn:vacia', ['Vacía']],
    ['vaciar', 'scn:llena', ['Otra llena']],
    ['solo', undefined, ['A']],
    ['solo', 'scn:b', ['B']],
    ['plano', undefined, undefined],
  ], 'a variant with a scenario, its own else the flow\'s, is a part of its own: the next one never starts from what the last changed; those with none play together; a flow with no variants plays whole');
});

test("in a joint env each flow starts on its own project's front: the project of the first service it needs", () => {
  const ws = { root: mkdtempSync(join(tmpdir(), 'laru-base-')) } as Workspace;
  const r = (svc: string, ports: number[], more = {}) => ({ svc, aliases: [svc], ports, upstream: `${svc}-real`, proto: 'http', ...more });
  mkdirSync(join(envDir(ws, 'all'), 'tap'), { recursive: true });
  writeFileSync(join(envDir(ws, 'all'), 'tap', 'routes.json'), JSON.stringify({ routes: [
    // what is not the browser's: a project network's own route, a published host port, a tcp store
    r('audit-web', [8081], { net: 'audit' }), r('audit-web', [18080], { net: 'ks', kind: 'host-port' }), r('postgres', [5432], { net: 'ks', proto: 'tcp' }),
    r('api-gateway', [8080], { net: 'ks' }), r('frontend', [80], { net: 'ks' }), r('audit-api', [3000], { net: 'ks' }), r('audit-web', [80], { net: 'ks' }), r('ledger', [3000], { net: 'ks' }),
  ] }));
  const map = { nodes: [['frontend', 'vaultflow'], ['api-gateway', 'vaultflow'], ['postgres', 'vaultflow'], ['audit-web', 'audit'], ['audit-api', 'audit'], ['ledger', 'ledger']].map(([s, repo]) => ({ id: `svc:${s}`, repo })) };
  const flow = (slug: string, needs: string[]) => ({ slug, needs }) as FlowSpec;
  assert.deepEqual(baseUrls(ws, 'all', undefined, [flow('subir', ['svc:api-gateway']), flow('auditar', ['ds:audit-postgres', 'svc:audit-api', 'svc:frontend']), flow('asentar', ['svc:ledger']), flow('nada', [])], map),
    { subir: 'http://frontend', auditar: 'http://audit-web', asentar: 'http://ledger:3000' });
  assert.deepEqual(baseUrls(ws, 'all', undefined, [flow('subir', ['svc:api-gateway'])], null), {}, 'no map: every flow keeps the env\'s base URL');
});

test('a session that is recording on an env is found, and an env of one flow or one run is never recording for someone else', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-rec-'));
  const ws = { root, app: 'a', title: 'A', repos: [] } as unknown as Workspace;
  const put = (id: string, r: object) => { mkdirSync(join(root, '.laru', 'runs', id), { recursive: true }); writeFileSync(join(root, '.laru', 'runs', id, 'run.json'), JSON.stringify({ id, flows: [], ephemeral: false, results: {}, startedAt: new Date().toISOString(), ...r })); };
  put('1', { kind: 'session', env: 'local', phase: 'tests', status: 'running', pid: process.pid });
  put('2', { kind: 'session', env: 'other', phase: 'done', status: 'passed', pid: process.pid });
  put('3', { kind: 'session', env: 'third', phase: 'tests', status: 'running', pid: 2 ** 22 + 7 });
  assert.equal(recordingOn(ws, 'local')?.id, '1');
  assert.equal(recordingOn(ws, 'other'), undefined, 'a saved session records nothing');
  assert.equal(recordingOn(ws, 'third'), undefined, 'a session whose service is gone records nothing');
  assert.equal(recordingOn(ws, 'f-compartir'), undefined, 'a flow\'s own env is not shared');
});

test('a saved session names the video it kept, as a flow does, so its card shows a frame of it; one saved before did not and still does', () => {
  const root = mkdtempSync(join(tmpdir(), 'laru-ses-'));
  const ws = { root, app: 'a', title: 'A', repos: [] } as unknown as Workspace;
  const dir = join(root, '.laru', 'runs', '7');
  mkdirSync(join(dir, 'flows', 'session'), { recursive: true });
  writeFileSync(join(dir, 'run.json'), JSON.stringify({ id: '7', kind: 'session', env: 'local', phase: 'done', status: 'passed', flows: [], startedAt: new Date().toISOString(), results: { session: { status: 'passed', ms: 3316, steps: 0, trace: 'flows/session/trace.json' } } }));
  assert.equal(readRun(ws, '7')!.results.session.video, undefined, 'no video kept: none named');
  writeFileSync(join(dir, 'flows', 'session', 'video.webm'), '');
  assert.equal(readRun(ws, '7')!.results.session.video, 'flows/session/video.webm');
});

test('an address on 127.0.0.1 says the port of the service it stands for: five ports of one SMTP mock are told apart', () => {
  const state = { entrance: 4180, ports: { 'smtp.gmail.com': { 25: 10025, 587: 10587 }, db: { 5432: 15432 } } } as unknown as EnvState;
  const got = addressesOf('shop', { routes: [{ svc: 'web', ports: [3000], proto: 'http' }, { svc: 'smtp.gmail.com', ports: [25, 587], proto: 'tcp' }, { svc: 'db', ports: [5432], proto: 'pg' }] }, state);
  assert.deepEqual(got, [
    { service: 'web', kind: 'http', url: 'http://web.shop.localhost:4180' },
    { service: 'smtp.gmail.com', kind: 'tcp', url: '127.0.0.1:10025', port: 25 }, { service: 'smtp.gmail.com', kind: 'tcp', url: '127.0.0.1:10587', port: 587 },
    { service: 'db', kind: 'store', url: '127.0.0.1:15432', port: 5432 },
  ]);
});
