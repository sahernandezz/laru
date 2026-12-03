import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromMermaid, readDiagram, toMermaid } from '@laru/diagrams';
import { add, change, changeEdge, connect, framesFor, moveInto, piecesOf } from '../src/lib/diagramEdit.ts';
import { bestWay, cardOf, factName, fitted, heightFor, logoFinder, playOrder, READABLE, related } from '../src/lib/diagramView.ts';

const scene = readDiagram('flowchart LR\n  subgraph f["Frame"]\n    a[A] -->|one| b[B]\n  end\n  b --> c[C]\n  x[X] --> a', { kind: 'process' }).scene!;
const id = (name: string) => [...scene.nodes, ...scene.groups].find((n) => n.name === name)!.id;

test('a piece lights what it is joined to, a frame what it holds, an arrow its ends', () => {
  assert.deepEqual([...related(scene, id('B'))].filter((x) => ['A', 'B', 'C', 'X'].some((n) => id(n) === x)).sort(), [id('A'), id('B'), id('C')].sort());
  const held = related(scene, id('Frame'));
  assert.ok(held.has(id('A')) && held.has(id('B')) && !held.has(id('C')));
  assert.ok(held.has(scene.edges.find((e) => e.label === 'one')!.id), 'the arrows inside it too');
  const e = scene.edges.find((x) => x.to === id('C'))!;
  assert.deepEqual([...related(scene, e.id)], [e.id, id('B'), id('C')]);
});

test('the arrows are told from where nothing arrives, following them, each once', () => {
  const order = playOrder(scene).map((x) => scene.edges.find((e) => e.id === x)!);
  assert.deepEqual(order.map((e) => `${e.from}>${e.to}`), [`${id('X')}>${id('A')}`, `${id('A')}>${id('B')}`, `${id('B')}>${id('C')}`]);
  const loop = readDiagram('flowchart LR\n  a --> b\n  b --> a', { kind: 'process' }).scene!;
  assert.equal(playOrder(loop).length, 2, 'a cycle is told whole');
  assert.deepEqual(playOrder({ ...scene, order: ['z'] }), ['z'], 'a sequence has its own order');
});

test('a card says what a piece, a frame and an arrow are', () => {
  const b = cardOf(scene, id('B'))!;
  assert.deepEqual([b.kind, b.into.map((l) => [l.name, l.label]), b.from.map((l) => l.name)], ['node', [['A', 'one']], ['C']]);
  assert.deepEqual(cardOf(scene, id('Frame'))!.holds.map((h) => h.name), ['A', 'B']);
  assert.equal(cardOf(scene, scene.edges.find((e) => e.label === 'one')!.id)!.name, 'one');
  assert.equal(cardOf(scene, 'nope'), undefined);
  assert.equal(factName('nothing of ours'), 'nothing of ours');
});

test('a drawing opens whole and in the middle, whatever its shape', () => {
  assert.equal(fitted(400, 200, { width: 800, height: 400 }).s, 1, 'a small one is not blown up: its text stays the size of the page\'s');
  for (const [w, h] of [[1000, 4000], [4000, 500], [4000, 4000], [300, 90]]) {
    const v = fitted(w, h, { width: 800, height: 400 });
    assert.ok(v.x >= 0 && v.y >= 0 && v.x + w * v.s <= 800.001 && v.y + h * v.s <= 400.001, `${w}x${h} is not cut`);
  }
});

test('the page gives a drawing the height it asks for, and more than its limit only while it would not read', () => {
  assert.equal(heightFor({ w: 1000, h: 500 }, 500, 720), 250, 'at the width there is');
  assert.equal(heightFor({ w: 300, h: 90 }, 600, 720), 160, 'a low one keeps room for its tools');
  assert.equal(heightFor({ w: 300, h: 900 }, 600, 720), 720);
  assert.equal(heightFor({ w: 300, h: 2000 }, 600, 720), 2000 * READABLE);
});

test('a drawing that does not read in its frame is turned when that comes out larger', () => {
  const own = { w: 1434, h: 169 }, other = { w: 298, h: 676 };
  assert.equal(bestWay(own, () => other, { w: 560, h: 720 }), other, 'a chain in a column goes down');
  assert.equal(bestWay(own, () => other, { w: 1200, h: 720 }), own, 'with room it stays as written');
  assert.equal(bestWay(own, () => ({ w: 1300, h: 700 }), { w: 560, h: 720 }), own, 'nothing is won by turning it');
  assert.equal(bestWay(own, () => { throw new Error('not yet'); }, { w: 0, h: 0 }), own, 'before its frame is known');
});

test('what a piece runs on finds its logo by the most specific thing it says', () => {
  const find = logoFinder({ LOGOS: { postgresql: { v: '', s: 'pg' }, quarkus: { v: '', s: 'q' }, java: { v: '', s: 'j' } }, ALIASES: { postgresql: 'postgresql', postgres: 'postgresql', quarkus: 'quarkus', java: 'java', web: 'postgresql' } })!;
  assert.deepEqual(['PostgreSQL 16', 'Java 21, Quarkus', 'postgres:16', 'web', 'Cobol'].map((n) => find(n)?.s), ['pg', 'q', 'pg', undefined, undefined]);
  assert.equal(logoFinder(null), undefined);
});

test('the editor adds, joins, frames and changes pieces, and what it writes reads back the same', () => {
  const kind = 'c4-container', pieces = piecesOf(kind), pick = (shape: string) => pieces.find((p) => p.shape === shape)!;
  let m = { kind, title: 'Shop', direction: 'TD', nodes: [], edges: [] } as Parameters<typeof add>[0];
  const frame = add(m, pick('Container_Boundary')); m = frame.model;
  const api = add(m, pick('Container'), frame.id); m = api.model;
  const db = add(m, pick('ContainerDb')); m = db.model;
  m = change(m, api.id, { name: 'API', technology: 'Java' });
  m = moveInto(m, db.id, frame.id);
  m = connect(m, api.id, db.id);
  m = changeEdge(m, m.edges[0].id, { label: 'reads', technology: 'JDBC' });
  assert.equal(connect(m, api.id, api.id), m, 'nothing is joined to itself');
  assert.equal(moveInto(m, frame.id, frame.id), m, 'a frame never goes in itself');
  assert.deepEqual(framesFor(m, api.id).map((f) => f.id), [frame.id]);
  const back = fromMermaid(toMermaid(m), kind)!.model;
  assert.deepEqual(back.nodes.map((n) => [n.name, n.parent ?? '']).sort(), m.nodes.map((n) => [n.name, n.parent ?? '']).sort());
  assert.deepEqual([back.edges[0].label, back.edges[0].technology], ['reads', 'JDBC']);
  // two pieces of one kind have names apart; a class with no frames of its own still offers one
  assert.notEqual(add(m, pick('Container')).model.nodes.at(-1)!.name, add(add(m, pick('Container')).model, pick('Container')).model.nodes.at(-1)!.name);
  for (const k of ['process', 'state', 'data-model', 'deployment', 'domain-map'] as const) assert.ok(piecesOf(k).length, k);
  assert.ok(piecesOf('process').some((p) => p.group));
});
