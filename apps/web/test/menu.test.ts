/** The side menu is a function of the address: the same route always gives the same menu, with the section open lit up. */
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { Fact, Indexed, KnowledgeData, MapNode } from '../src/api.ts';
import { docsTab, menuOf } from '../src/lib/menu.ts';
import { addsHere, appMenuOf, BUILD, RUN, SEE, TRY } from '../src/lib/pieceMenu.ts';

const piece = (id: string, type: string, parent?: string, title = id) => ({ id, type, parent, title, status: 'active', summary: '', meta: {} });
const k = {
  lang: 'es', issues: [], conventions: {}, containers: [],
  shapes: { guide: { type: 'guide', stage: 'build', livesIn: ['application', 'module'] } },
  pieces: [piece('app:shop', 'application', undefined, 'Shop'), piece('mod:pay', 'module', 'app:shop', 'Pagos'), piece('guide:a', 'guide', 'mod:pay'), piece('guide:b', 'guide', 'app:shop'), piece('flow:buy', 'flow', 'app:shop', 'Comprar')],
} as unknown as KnowledgeData;

test('a piece of the application opens the «Documentación» section, its kinds in its own menu; a module\'s piece keeps the module\'s menu', () => {
  const mods = menuOf(['docs', 'app:shop', 't', 'modules'], { k });
  assert.equal(mods.kind === 'scope' && `${mods.card.title} ${mods.active} ${mods.app}`, 'Documentación modules pieces', 'its modules are in «Documentación» too');
  const d = menuOf(['docs', 'guide:b'], { k });
  assert.equal(d.kind === 'scope' && `${d.card.title} ${d.active} ${d.app} ${d.sections.map((s) => s.key).join(',')}`, 'Documentación p-guide pieces arch,modules,p-guide');
  const m = menuOf(['docs', 'guide:a'], { k });
  assert.equal(m.kind, 'scope');
  assert.equal(m.kind === 'scope' && m.card.title, 'Pagos');
  assert.equal(m.kind === 'scope' && m.active, 'p-guide');
});

test('the flows\', the scenarios\' and the live pages light up «Pruebas», which holds them, with the traceability', () => {
  assert.deepEqual(menuOf(['flows'], {}), { kind: 'main', active: 'tests' });
  assert.deepEqual(menuOf(['scenarios'], { k }), { kind: 'main', active: 'tests' });
  assert.deepEqual(menuOf(['live'], {}), { kind: 'main', active: 'tests' }, 'trying it live is part of «Pruebas»');
  assert.deepEqual(menuOf(['docs', 'app:shop', 't', 'trace'], { k }), { kind: 'main', active: 'tests' }, 'so is the traceability matrix');
  assert.deepEqual(menuOf(['docs', 'app:shop', 't', 'flows'], { k }), { kind: 'main', active: 'tests' }, 'and the application\'s flows');
  const flow = menuOf(['docs', 'flow:buy'], { k });
  assert.deepEqual(flow.kind === 'scope' && [flow.app, flow.back.to], ['tests', '#/tests/flows'], 'a flow opens under «Pruebas», back to its «Flujos»');
  const withAbuse = { ...k, pieces: [...k.pieces, { ...piece('flow:steal', 'flow', 'app:shop', 'Abuso: robar'), kind: 'abuse' }] } as unknown as KnowledgeData;
  const abuse = menuOf(['docs', 'flow:steal'], { k: withAbuse });
  assert.deepEqual(abuse.kind === 'scope' && [abuse.app, abuse.back.to, abuse.card.kind], ['security', '#/security/replay', 'Caso de abuso'], 'an abuse case opens under «Seguridad», back to «Reproducir»');
});

test('a flow\'s data are its last run\'s recording, in the flow\'s menu; its environment\'s live data keep the environment\'s menu', () => {
  const doc = menuOf(['docs', 'flow:buy', 't', 'live'], { k });
  assert.equal(doc.kind === 'scope' && doc.card.title, 'Comprar');
  assert.equal(doc.kind === 'scope' && doc.active, 'live');
  assert.deepEqual(doc.kind === 'scope' && doc.sections.filter((x) => x.group).map((x) => x.to), ['#/flowdata/buy/data', '#/flowdata/buy/queues', '#/flowdata/buy/storage', '#/flowdata/buy/mail', '#/flowdata/buy/vars']);
  const recorded = menuOf(['flowdata', 'buy', 'queues'], {});
  assert.equal(recorded.kind === 'scope' && recorded.card.title, 'buy', 'the slug from the address while nothing is loaded');
  assert.equal(recorded.kind === 'scope' && recorded.active, 'queues');
  const live = menuOf(['queues', 'f-buy'], {});
  assert.equal(live.kind === 'scope' && live.card.title, 'f-buy');
  // the same screen on a run's recording of the flow (`?run=…&flujo=buy`) keeps the flow's menu
  const onRecording = menuOf(['data', 'local'], { recording: 'buy' });
  assert.equal(onRecording.kind === 'scope' && onRecording.card.title, 'buy');
  assert.equal(onRecording.kind === 'scope' && onRecording.active, 'data');
  const env = menuOf(['data', 'local'], {});
  assert.equal(env.kind === 'scope' && env.card.title, 'local');
});

test('old tabs land where they live now; anything else is the main menu with its screen', () => {
  assert.equal(docsTab({ type: 'module' }, 'data'), 'p-data-model');
  assert.equal(docsTab({ type: 'flow' }, 'env'), 'live');
  assert.equal(docsTab({ type: 'application' }, 'gov'), undefined);
  assert.deepEqual(menuOf(['runs', '9'], { k }), { kind: 'main', active: 'runs' });
  assert.deepEqual(menuOf([], {}), { kind: 'main', active: 'overview' });
});

test('a live session keeps its environment\'s menu when it is past the runs list', () => {
  const m = menuOf(['live', '7'], { runs: [], session: { id: '7', env: 'local' } });
  assert.equal(m.kind === 'scope' && m.card.title, 'local');
  assert.equal(m.kind === 'scope' && m.active, 'live');
});

test('the application\'s sections go into the group of what the person comes to do: see, try, build, operate', () => {
  const app = {
    ...k,
    shapes: { ...k.shapes, decision: { type: 'decision', stage: 'design', livesIn: ['application', 'module'] }, glossary: { type: 'glossary', stage: 'plan', livesIn: ['application', 'module'] } },
    pieces: [...k.pieces, piece('decision:a', 'decision', 'app:shop'), piece('glossary:a', 'glossary', 'app:shop')],
  } as unknown as KnowledgeData;
  const groups = appMenuOf(app)!.sections.map((x) => `${x.group} ${x.key}`);
  assert.deepEqual(groups, ['Ver pieces', 'Ver summary'], 'its diagrams, modules and pieces are one entry, «Documentación», first of «Ver»; «Flujos» and «Trazabilidad» are «Pruebas»\'; «Entornos» is the main menu\'s');
  const docs = menuOf(['docs', 'app:shop', 't', 'p-decision'], { k: app });
  assert.deepEqual(docs.kind === 'scope' && docs.sections.map((x) => `${x.group} ${x.key}`), ['Ver arch', 'Construir modules', 'Construir p-glossary', 'Construir p-decision', 'Operar p-guide'], 'kinds written while building first, by stage; the ones that keep it running after');
  assert.deepEqual([SEE, TRY, BUILD, RUN], ['Ver', 'Probar', 'Construir', 'Operar']);
  // a module's own tabs go in the same groups (its summary under «Ver», its flows under «Probar», its code under «Construir»); its kinds keep theirs
  const mod = menuOf(['docs', 'mod:pay'], { k: app });
  assert.deepEqual(mod.kind === 'scope' && mod.sections.map((x) => x.group ?? '-'), ['Ver', 'Probar', 'Construir', 'Operar']);
});

test('the application\'s «Documentación» lists every kind written anywhere in it, those that live on the map and in a service too', () => {
  const shapes = {
    ...k.shapes,
    service: { type: 'service', stage: 'design', livesIn: ['application'] },
    datastore: { type: 'datastore', stage: 'design', livesIn: ['application'] },
    project: { type: 'project', stage: 'build', livesIn: ['application'] },
    contract: { type: 'contract', stage: 'design', livesIn: ['module', 'service', 'external'] },
    process: { type: 'process', stage: 'plan', livesIn: ['application', 'process'] },
    'data-model': { type: 'data-model', stage: 'design', livesIn: ['application', 'module', 'datastore'] },
  };
  const all = {
    ...k, shapes,
    pieces: [...k.pieces, piece('svc:api', 'service', 'app:shop'), piece('ctr:orders', 'contract', 'svc:api'), piece('ds:files', 'datastore', 'app:shop'), piece('dm:raw', 'data-model', 'ds:files'), piece('repo:shop', 'project', 'app:shop'), piece('proc:sync', 'process', 'app:shop')],
  } as unknown as KnowledgeData;
  const docs = menuOf(['docs', 'app:shop', 't', 'p-guide'], { k: all });
  const keys = docs.kind === 'scope' ? docs.sections.map((x) => x.key) : [];
  for (const kind of ['p-service', 'p-datastore', 'p-project', 'p-contract', 'p-data-model', 'p-guide']) assert.ok(keys.includes(kind), `${kind} in ${keys.join(',')}`);
  assert.ok(keys.includes('processes') && !keys.includes('p-process'), 'a process is in «Procesos», its own section, once');
  assert.ok(!keys.includes('p-module'), 'and a module in «Módulos»');
  // a module still lists what lives in it: no contract of a service, no store
  const mod = menuOf(['docs', 'mod:pay'], { k: all });
  assert.ok(mod.kind === 'scope' && !mod.sections.some((x) => x.key === 'p-contract' || x.key === 'p-datastore'));
  // a list creates only what lives where it is: a guide in the application; a contract, a store or a project elsewhere
  assert.deepEqual(['guide', 'contract', 'datastore', 'project'].map((t) => addsHere(all, { type: 'application' }, t)), [true, false, false, false]);
});

test('a service\'s menu: its documentation, then what it does, how it is tested and what it depends on', () => {
  const nodes = [{ id: 'svc:a', type: 'service', name: 'a' }, { id: 'svc:b', type: 'service', name: 'b' }] as MapNode[];
  const facts = [{ s: 'svc:a', p: 'calls', o: 'svc:b' }, { s: 'svc:a', p: 'reads-flag', o: 'flag:x' }] as Fact[];
  const g: Indexed = { map: { nodes, facts } as unknown as Indexed['map'], nodes: new Map(nodes.map((n) => [n.id, n])), out: (id) => facts.filter((f) => f.s === id), in: (id) => facts.filter((f) => f.o === id) };
  const m = menuOf(['map', 'svc:a'], { g });
  assert.deepEqual(m.kind === 'scope' && m.sections.map((x) => `${x.group ?? '-'} ${x.key}`), [
    '- docs', 'Qué hace contracts', 'Qué hace links', 'Qué hace data', 'Cómo se prueba tests', 'Cómo se prueba flows', 'De qué depende vars', 'De qué depende flags', 'De qué depende libs',
  ]);
  assert.equal(m.kind === 'scope' && m.active, 'docs', 'the documentation is what opens');
  // a store's few tabs are not grouped
  const s = menuOf(['map', 'svc:b'], { g: { ...g, nodes: new Map([...g.nodes, ['svc:b', { ...nodes[1], type: 'datastore' }]]) } });
  assert.deepEqual(s.kind === 'scope' && s.sections.map((x) => x.group ?? '-'), ['-', '-', '-', '-']);
});
