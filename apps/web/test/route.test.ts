import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addRouteFix, findingHome, href, idOf, keyAddress, keyMasked, keyOf, leaveFor, moved, partsOf, SCREENS, splitStop, stopIn, whereFailed, withStop } from '../src/lib/route.ts';
import { fileURLToPath } from 'node:url';

test('the route map: every address written in the web opens a screen App draws, and App draws every screen SCREENS lists', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const named = new Map<string, string>();
  for (const f of (readdirSync(src, { recursive: true }) as string[]).filter((x) => /\.tsx?$/.test(x))) {
    const text = readFileSync(join(src, f), 'utf8');
    for (const m of text.matchAll(/\b(?:href|recordedHref|envDataHref)\(\s*['"]([a-z-]+)['"]|['"`]#\/([a-z-]+)|\broute: '([a-z-]+)'/g)) named.set(m[1] ?? m[2] ?? m[3], f);
  }
  const drawn = new Set([...readFileSync(join(src, 'App.tsx'), 'utf8').matchAll(/screen === '([a-z-]+)'/g)].map((m) => m[1]));
  assert.deepEqual([...drawn].sort(), [...SCREENS].sort(), 'App draws the screens SCREENS lists, no more and no fewer');
  assert.ok(named.size >= 20, `the addresses were found (${named.size})`);
  // an old screen a link still names is sent to its new home before anything is drawn
  for (const [screen, f] of named) assert.ok((SCREENS as readonly string[]).includes(screen) || moved([screen]) !== null, `${f} opens «${screen}», a screen App does not draw`);
});

test('a section of a sheet is a step of its own, on the map, in «Proyectos» and in the documentation; none of them moves', () => {
  assert.equal(href('repos', 'vault flow', 't', 'code'), '#/repos/vault%20flow/t/code', 'a project name is written whole, a space too');
  for (const parts of [['repos', 'vaultflow', 't', 'features'], ['map', 'svc:x', 't', 'tests'], ['docs', 'dec:x', 't', 'facets']]) assert.equal(moved(parts), null, parts.join('/'));
});

test('closing goes back when it was opened from the step before, so Back does not walk into it again; else forward to its place', () => {
  const g = globalThis as Record<string, unknown>, page = { origin: 'http://127.0.0.1:4100', pathname: '/w/x/', search: '', hash: '#/studio/4/f' };
  const at = (hash: string) => ({ url: `${page.origin}${page.pathname}${hash}` });
  let backs = 0;
  try {
    Object.assign(g, { location: page, history: { back: () => { backs++; } }, navigation: { currentEntry: { index: 1 }, entries: () => [at('#/runs/4/f'), at('#/studio/4/f')] } });
    leaveFor('#/runs/4/f');
    assert.deepEqual([backs, page.hash], [1, '#/studio/4/f'], 'the run it was opened from is the step before: back to it');
    leaveFor('#/runs/4');
    assert.deepEqual([backs, page.hash], [1, '#/runs/4'], 'another place: a step forward');
    Object.assign(g, { navigation: { currentEntry: { index: 0 }, entries: () => [at('#/studio/4/f')] } });
    leaveFor('#/runs/4/f');
    assert.deepEqual([backs, page.hash], [1, '#/runs/4/f'], 'opened first (a link from outside): a step forward');
    delete g.navigation;
    leaveFor('#/map');
    assert.deepEqual([backs, page.hash], [1, '#/map'], 'without the Navigation API: a step forward');
  } finally { for (const k of ['location', 'history', 'navigation']) delete g[k]; }
});

test('old addresses land on their new home; the rest stay', () => {
  assert.equal(moved(['services']), '#/map', 'and from there, the home');
  assert.equal(moved(['map']), '#/overview', 'the map and the state are one view: the map with nothing selected is the home');
  assert.equal(moved(['services', 'file-service']), '#/map/svc%3Afile-service');
  assert.equal(moved(['flows']), null, 'the flows have their own screen');
  assert.equal(moved(['flows', 'x']), '#/docs');
  assert.equal(moved(['docs', 'svc:x']), '#/map/svc%3Ax');
  assert.equal(moved(['docs', 'ds:postgres']), '#/map/ds%3Apostgres');
  assert.equal(moved(['docs', 'svc:x', 'edit']), null, 'the edit form stays in docs');
  assert.equal(moved(['docs', 'new', 'service', 'app:a', 'svc:x']), null);
  assert.equal(moved(['docs', 'mod:a']), null);
  assert.equal(moved(['map', 'svc:x']), null);
  assert.equal(moved(['map', 'svc:x', 't', 'endpoints']), '#/map/svc%3Ax/t/contracts', 'a service\'s endpoints and events are its contracts');
  assert.equal(moved(['map', 'svc:x', 't', 'events']), '#/map/svc%3Ax/t/contracts');
  assert.equal(moved(['map', 'svc:x', 't', 'contracts']), null);
  assert.equal(moved([]), null);
});

test('«Ver dónde falló» says in its address which play failed: the story, or the variant that did', () => {
  type Last = Parameters<typeof whereFailed>[0]['last'];
  const at = (last: Last) => whereFailed({ id: 'flow:x', last });
  assert.equal(at({ status: 'failed', failure: {}, variants: [] }), '#/docs/flow%3Ax/map');
  assert.equal(at({ status: 'failed', failure: { variant: 'Con tarjeta' }, variants: [{ name: 'Con tarjeta', status: 'failed' }] }), '#/docs/flow%3Ax/map/Con%20tarjeta');
  assert.equal(at({ status: 'failed', variants: [{ name: 'Raíz', status: 'passed' }, { name: 'Anidada', status: 'failed' }] }), '#/docs/flow%3Ax/map/Anidada');
  assert.equal(at({ status: 'passed', variants: [] }), undefined);
  assert.equal(at(null), undefined);
});

test('a MongoDB _id keeps its type in its address whenever the bare form would read as another', () => {
  const hex = '507f1f77bcf86cd799439011';
  assert.deepEqual([idOf({ $oid: hex }), idOf(hex)], [hex, `"${hex}"`], 'an ObjectId and a string of its hex');
  assert.deepEqual([idOf(5), idOf('5')], ['5', '"5"'], 'a number and a string of its digits');
  assert.deepEqual([idOf('bea'), idOf('true'), idOf('{"a":1}'), idOf({ $numberLong: '9' }), idOf(undefined)], ['bea', '"true"', '"{\\"a\\":1}"', '{"$numberLong":"9"}', undefined]);
});

test('an empty name has an address that opens it: an empty part is no part of a route', () => {
  assert.equal(idOf(''), '""', 'an empty _id is quoted, and /api/mongo/doc reads "" back as the empty string');
  assert.equal(keyAddress(''), '""');
  for (const k of ['', 'user:1', '"x"', '"', '""x', 'a/b#c?d%25e', 'clé…abcd', '"a"b"']) assert.equal(keyOf(keyAddress(k)), k, JSON.stringify(k));
  assert.equal(keyAddress('user:1'), 'user:1', 'a plain name is its own address');
  assert.ok(keyAddress('').length > 0 && keyAddress('"x"') !== '"x"');
});

test('a Redis name the back end flagged as masked stays masked when another list leaves it out; a name no list has is unknown', () => {
  const seen = new Set<string>(), name = 'session:…ipmJ';
  assert.equal(keyMasked(name, [{ key: name, masked: true }, { key: 'json:1' }], seen), true);
  assert.equal(keyMasked(name, [{ key: 'json:1' }], seen), true, 'searching json:* does not make it readable by its masked name');
  assert.equal(keyMasked(name, [], seen), true, 'nor does a list that failed');
  assert.equal(keyMasked('json:1', [{ key: 'json:1' }], seen), false, 'listed and not flagged: read by its name');
  assert.equal(keyMasked('user:9', [{ key: 'json:1' }], seen), undefined, 'not listed: unknown, not readable by name for sure');
  assert.equal(keyMasked(name, [{ key: 'json:1' }], new Set()), undefined, 'past the cap on a fresh page: unknown');
});

test('«Paso a paso» writes its stop after a flow’s address, on the flow page and in Runs, and reads it back from the end', () => {
  const bases = [
    href('docs', 'flow:subir-fichero-limpio', 'seq'), href('docs', 'flow:subir-fichero-limpio', 'seq', 'Subir sin sesión'),
    href('runs', '42', 'subir-fichero-limpio'), href('runs', '42', 'subir-fichero-limpio', 'Subir sin sesión'),
  ];
  const stops = ['accion-941f3bc1', 'accion-m3', 'preparacion', 'sql:postgres:1792658483493:63', '96b4eb56.2', '96b4eb56/respuesta', 'kafka:file.clean:0:7>file-service', 'fallo'];
  for (const base of bases) {
    assert.equal(stopIn(base), undefined, base);
    for (const stop of stops) {
      const at = withStop(base, stop);
      assert.equal(stopIn(at), stop, at);
      assert.deepEqual(splitStop(partsOf(at))[0], partsOf(base), `${at}: the screen’s own parts are left as they were`);
    }
  }
  assert.equal(withStop(bases[0]), bases[0], 'no stop, no suffix');
});

test('a test titled «paso a paso» is a test, not a stop', () => {
  for (const at of [href('runs', '42', 'x', 'paso a paso'), href('runs', '42', 'x', 'Paso-a-paso de la subida'), href('docs', 'flow:x', 'seq', 'paso a paso')]) {
    assert.equal(stopIn(at), undefined, at);
    assert.deepEqual(splitStop(partsOf(at))[0], partsOf(at));
  }
  assert.equal(stopIn(withStop(href('runs', '42', 'x', 'paso a paso'), 'fallo')), 'fallo');
});

test('an address with a stray % (a link written by hand) is read as written, never breaking the page', async () => {
  const { partsOf, wsOf } = await import('../src/lib/route.ts');
  assert.deepEqual(partsOf('#/docs/%zz'), ['docs', '%zz']);
  assert.deepEqual(partsOf('#/docs/mod%3Apagos'), ['docs', 'mod:pagos']);
  assert.equal(wsOf('/w/%E0%A4%A/'), '%E0%A4%A');
});

test('a chip of findings opens the sheet that lists them: one service\'s DAST panel or contracts, else the screen of its type', () => {
  const has = (id: string) => ['svc:frontend', 'svc:backend', 'svc:api'].includes(id);
  assert.equal(findingHome('dast-csp', ['svc:frontend'], has), href('map', 'svc:frontend'));
  assert.equal(findingHome('untested-endpoint', ['ep:backend:GET /api/v1/profile', 'ep:backend:PUT /api/v1/profile'], has), href('map', 'svc:backend', 't', 'contracts'));
  assert.equal(findingHome('contract-drift', ['backend'], has), `${href('map', 'svc:backend', 't', 'contracts')}?diff=1`, 'a bare service name is its service, its contracts opened on their differences');
  assert.equal(findingHome('untested-endpoint', ['ep:backend:GET /a', 'ep:api:GET /b'], has), href('map'), 'two services: the map');
  assert.equal(findingHome('dast-hsts', ['env:qa'], has), href('map'));
  assert.equal(findingHome('fidelity-gap', ['env:local'], has), href('envs'));
  assert.equal(findingHome('stale-fact', ['mod:x'], has), href('docs'));
  const pieces = [{ id: 'app:shop', type: 'application' }, { id: 'sec:secretos', type: 'secrets' }];
  assert.equal(findingHome('secret-in-code', ['shop:api/Keys.java'], has, pieces), href('docs', 'sec:secretos'), 'a secret written in the code: the Secrets piece that lists them');
  assert.equal(findingHome('secret-in-code', ['shop:api/Keys.java'], has, pieces.slice(0, 1)), href('docs'), 'with no Secrets piece, the documentation');
  assert.equal(findingHome('stale-fact', ['mod:x'], has, pieces), href('docs'), 'only a secret goes to the Secrets piece');
});

test('an address that moved keeps its way of showing: the map in its security layer is the home in it', () => {
  const g = globalThis as Record<string, unknown>, page = { pathname: '/w/x/', search: '', hash: '#/map?capa=seguridad' };
  const wrote: string[] = [];
  try {
    Object.assign(g, { location: page, history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => { wrote.push(url); page.hash = url.slice(url.indexOf('#')); } } });
    addRouteFix(() => null)();
    assert.deepEqual(wrote, ['/w/x/#/overview?capa=seguridad']);
    page.hash = '#/services';
    addRouteFix(() => null)();
    assert.equal(page.hash, '#/overview', 'services → map → home, inside the passes of one fix');
  } finally { for (const k of ['location', 'history']) delete g[k]; }
});
