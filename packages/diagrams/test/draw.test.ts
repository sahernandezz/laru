import assert from 'node:assert/strict';
import { test } from 'node:test';
import { board, draw, DIAGRAM_STANDARDS, drawMermaid, readDiagram, sceneOf, wire, type DiagramKind, type Scene } from '../src/index.ts';

const FLOW = '---\ntitle: Order\n---\nflowchart TD\n  subgraph a["Customer"]\n    p[Place the order]\n  end\n  subgraph b["Platform"]\n    c[Charge the card]\n  end\n  p --> c';
const err = (code: string) => drawMermaid(code).error ?? '';

test('a written diagram is drawn as an SVG that stands on its own, its labels escaped', () => {
  const r = drawMermaid(FLOW);
  assert.ok(r.svg?.startsWith('<svg'), r.error);
  assert.match(r.svg!, /Place the order/);
  const evil = drawMermaid(FLOW.replace('Place the order', '<img src=x onerror=alert(1)>'));
  assert.ok(evil.svg && !evil.svg.includes('<img'), 'markup in a label never reaches the page as markup');
  assert.ok(!/href=|<script|url\(http/.test(r.svg!), 'nothing of another place is asked for');
});

test('what cannot be drawn says why instead of throwing', () => {
  assert.match(err('gantt\n  title x'), /no tasks/);
  assert.match(err('flowchart LR'), /no pieces/);
  assert.ok(err(''));
});

type Rect = { x: number; y: number; w: number; h: number };
const hit = (a: Rect, b: Rect, m = 0) => a.x < b.x + b.w - m && b.x < a.x + a.w - m && a.y < b.y + b.h - m && b.y < a.y + a.h - m;
/** What makes a drawing unreadable: pieces on one another, outside their frame, or an arrow through a third one. */
function faults(s: Scene): string[] {
  const out: string[] = [], frames = new Map(s.groups.map((g) => [g.id, g]));
  s.nodes.forEach((a, i) => s.nodes.slice(i + 1).forEach((b) => { if (hit(a, b, 1)) out.push(`${a.name} is on ${b.name}`); }));
  for (const x of [...s.nodes, ...s.groups]) { const g = x.parent ? frames.get(x.parent) : undefined; if (g && (x.x < g.x || x.y < g.y || x.x + x.w > g.x + g.w || x.y + x.h > g.y + g.h)) out.push(`${x.name} is out of ${g.name}`); }
  s.groups.forEach((a, i) => s.groups.slice(i + 1).forEach((b) => { if (a.parent === b.parent && hit(a, b, 1)) out.push(`the frame ${a.name} is on ${b.name}`); }));
  for (const e of s.edges) {
    if (e.points.some((p) => !Number.isFinite(p.x + p.y))) out.push(`${e.id} goes nowhere`);
    for (let i = 1; i < e.points.length; i++) {
      const [p, q] = [e.points[i - 1], e.points[i]], seg = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x) || 1, h: Math.abs(p.y - q.y) || 1 };
      for (const n of s.nodes) if (n.id !== e.from && n.id !== e.to && hit(seg, n, 2)) out.push(`${e.from} → ${e.to} goes through ${n.name}`);
    }
  }
  return out;
}

test('the template of every class is drawn so it reads: nothing on anything, and no arrow through a third piece', () => {
  const kinds = Object.keys(DIAGRAM_STANDARDS) as DiagramKind[];
  assert.equal(kinds.length, 27);
  for (const kind of kinds) {
    const r = readDiagram(DIAGRAM_STANDARDS[kind].template, { kind });
    assert.equal(r.error, undefined, kind);
    assert.ok(r.scene!.nodes.length > 1, kind);
    assert.ok(r.scene!.w > 0 && r.scene!.h > 0, kind);
    if (kind !== 'sequence' && kind !== 'versioning') assert.deepEqual(faults(r.scene!), [], kind);
    for (const n of r.scene!.nodes) assert.ok(draw(r.scene!).includes(`data-id="${n.id}"`), `${kind}: ${n.id} can be lit`);
    if (r.model) {
      for (const dir of ['TB', 'LR'] as const) {
        const s = sceneOf(r.model, { dir });
        assert.deepEqual(faults(s), [], `${kind} turned ${dir}`);
        assert.deepEqual([...wire(s, dir)], [], `${kind} turned ${dir}: every label has a place of its own`);
      }
      const iso = sceneOf(r.model, { iso: true });
      assert.match(draw(iso, { iso: true }), /class="dg dg-iso/, `${kind} from a corner`);
      assert.deepEqual(faults(iso), [], `${kind} from a corner`);
    }
  }
});

test('a drawing with cycles, long arrows, an arrow to itself and one to a frame is still laid out', () => {
  const r = readDiagram('flowchart LR\n  subgraph f["Frame"]\n    a[A] --> b[B]\n    b --> c[C]\n  end\n  c --> a\n  a --> a\n  x[X] --> f\n  a -->|the long way| d[D]\n  c --> d\n  d --> x', { kind: 'process' });
  assert.equal(r.error, undefined);
  assert.deepEqual(faults(r.scene!), []);
  assert.equal(r.scene!.edges.length, 8);
  assert.ok(r.scene!.edges.every((e) => e.points.length > 1), 'every arrow has a way');
});

test('a roadmap draws its tasks by their dates, its sections and what waits for what', () => {
  const s = readDiagram(['gantt', '    title Hoja', '    dateFormat YYYY-MM-DD', '    section Bases', '        Catálogo  :milestone, m1, 2026-01-15, 0d', '        Contratos :active, m2, 2026-03-01, 30d', '    section Después', '        Pagos :after m2, 2w'].join('\n'), { now: Date.parse('2026-03-10') }).scene!;
  assert.deepEqual(s.groups.map((g) => g.name), ['Bases', 'Después']);
  const by = (name: string) => s.nodes.find((n) => n.name === name)!;
  assert.equal(by('Catálogo').form, 'dot');
  assert.equal(by('Contratos').form, 'bar');
  assert.ok(by('Contratos').x > by('Catálogo').x, 'later is further right');
  assert.deepEqual(s.edges.map((e) => [e.from, e.to]), [['m2', by('Pagos').id]]);
  assert.ok(s.over!.some((m) => m.cls === 'today'), 'today is marked when it is in the plan');
  // an end date is an end, not a second start; a task that ends the day it starts is one day
  const g = readDiagram('gantt\n    section A\n        Obra :o1, 2026-01-01, 2026-01-31\n        Fin :milestone, f1, after o1, 0d').scene!, obra = g.nodes[0], fin = g.nodes[1];
  assert.ok(Math.abs(obra.x + obra.w - (fin.x + fin.w / 2)) < 2, 'the milestone stands where the work ends');
  assert.ok(!/NaN/.test(drawMermaid('gantt\n    section A\n        T :t1, 2026-03-01, 2026-03-01').svg ?? 'NaN'));
});

test('the branches and releases of a repository draw a lane per branch and the tag of a release', () => {
  const s = readDiagram(['gitGraph', '    commit id: "start"', '    branch develop', '    commit', '    checkout main', '    merge develop tag: "v1.0.0"'].join('\n')).scene!;
  assert.deepEqual(s.nodes.filter((n) => n.form === 'pill').map((n) => n.name), ['main', 'develop']);
  assert.equal(s.nodes.find((n) => n.badge)?.badge?.text, 'v1.0.0');
  const merge = s.nodes.find((n) => n.badge)!;
  assert.equal(s.edges.filter((e) => e.to === merge.id).length, 2, 'a merge has two parents');
  // a trunk that is not called main is named as Mermaid names it, in its init or in its front matter
  const master = ['gitGraph', '    commit', '    branch feature/x', '    commit', '    checkout master', '    merge feature/x'].join('\n');
  assert.match(err(master), /checkout of master, a branch that does not exist.*mainBranchName/);
  for (const named of [`%%{init: {"gitGraph": {"mainBranchName": "master"}}}%%\n${master}`, `---\nconfig:\n  gitGraph:\n    mainBranchName: master\n---\n${master}`]) assert.match(drawMermaid(named).svg ?? '', />master</);
});

test('a commit reads by its short hash and message, and no two labels of a repository overlap', () => {
  const ids = ['a7c4867 estructura inicial', 'ecd9194 casos de uso de catálogo', 'c1e6a1e0f2 casos de uso de usuarios y pedidos', '18e3298 manejador de errores GraphQL'];
  const s = readDiagram(['gitGraph', ...ids.map((id) => `    commit id: "${id}"`), '    branch feature/test', '    commit id: "6fce955 configuración de Vitest"', '    checkout main', '    merge feature/test id: "80de4bb pull request 2"'].join('\n')).scene!;
  const commits = s.nodes.filter((n) => n.form === 'dot');
  assert.equal(commits[2].lines[0].startsWith('c1e6a1e '), true, 'a long hash is cut to seven');
  commits.forEach((a, i) => commits.slice(i + 1).forEach((b) => assert.ok(!hit(a, b), `«${a.name}» and «${b.name}» overlap`)));
  assert.equal(commits.at(-1)!.name, '80de4bb pull request 2');
});

test('the classes of some code draw their members, what relates them and its cardinality', () => {
  const s = readDiagram(['classDiagram', '    class Order {', '        <<entity>>', '        +string id', '    }', '    class Line {', '        +int amount', '    }', '    Order "1" --> "0..*" Line : has', '    Order *-- Line', '    Animal <|-- Order', '    Order ..|> Payable', '    Order o-- Line'].join('\n')).scene!;
  const order = s.nodes.find((n) => n.name === 'Order')!;
  assert.deepEqual(order.rows!.map((r) => r.name), ['«entity»', '+string id']);
  assert.deepEqual(s.edges.map((e) => [e.head, e.tail ?? '', Boolean(e.dashed)]), [['open', '', false], ['none', 'diamond', false], ['none', 'triangle', false], ['triangle', '', true], ['none', 'hollow', false]]);
  assert.match(draw(s), />0\.\.\*</);
  const c = drawMermaid('classDiagram\n    direction LR\n    class Order\n    Order : +string id\n    Order : +int total\n    Order --> Line');
  assert.match(c.svg ?? '', /\+string id[\s\S]*\+int total/);
});

test('a sequence draws who talks, each message a step down, who is busy, and its blocks and notes', () => {
  const s = readDiagram('sequenceDiagram\n  title Pay\n  actor c as Customer\n  participant api as API\n  participant db as Database\n  c->>api: POST /pay\n  api->>db: insert\n  db-->>api: ok\n  alt has funds\n    api-->>c: 201\n  else no funds\n    api-->>c: 402\n  end\n  Note over api,db: one transaction\n  api->>api: log').scene!;
  assert.deepEqual(s.nodes.map((n) => n.name), ['Customer', 'API', 'Database']);
  assert.deepEqual(s.order, s.edges.map((e) => e.id), 'it is told in its order');
  const y = s.edges.map((e) => e.points[0].y);
  assert.deepEqual([...y].sort((a, b) => a - b), y, 'each message is further down');
  assert.deepEqual(s.edges.map((e) => Boolean(e.dashed)), [false, false, true, true, true, false], 'an answer is dashed');
  const svg = draw(s);
  for (const x of ['[has funds]', '[no funds]', 'one transaction', '>alt<']) assert.ok(svg.includes(x), x);
  assert.equal(s.under!.filter((m) => m.cls === 'act').length >= 2, true, 'who answers is busy from the call to its answer');
});

test('what the readers do not understand is said, never drawn as if it were not there', () => {
  // gantt: a date format or a calendar it does not apply, a task with no start, an unknown word, a dependency that is not above
  assert.match(err('gantt\n    dateFormat DD-MM-YYYY\n    section A\n        T :t1, 01-02-2026, 1d'), /dateFormat DD-MM-YYYY is not read/);
  assert.match(err('gantt\n    excludes weekends\n    section A\n        T :t1, 2026-01-01, 5d'), /excludes/);
  assert.match(err('gantt\n    section A\n        T :t1, 2 days'), /is not a tag, an id, a date or a duration/);
  assert.match(err('gantt\n    section A\n        T :t1, 1d'), /has no start date/);
  assert.match(err('gantt\n    section A\n        T :t1, after zz, 1d'), /names a task that is not above it/);
  assert.match(err('gantt\n    section A\n        not a task'), /not understood/);
  assert.match(err('gantt\n    section A\n        T :t1, 2026-13-45, 1d'), /is not a date/);
  assert.match(err('gantt\n    section A\n        T :t1, 2026-02-30, 1d'), /is not a date/);
  assert.match(err('gantt\n    section A\n        T :t1, 2026-03-10, 2026-03-01'), /ends before it starts/);
  // gitGraph: a branch that is not there, a command it does not read
  assert.match(err('gitGraph\n    commit\n    checkout nope'), /branch that does not exist/);
  assert.match(err('gitGraph\n    commit\n    merge nope'), /branch that does not exist/);
  assert.match(err('gitGraph\n    commit\n    cherry-pick id: "x"'), /«cherry-pick» is not read/);
  assert.match(err('gitGraph\n    commit\n    branch a\n    branch a'), /created twice/);
  assert.match(err('gitGraph'), /no commits/);
  // classDiagram: anything it does not read
  assert.match(err('classDiagram\n    class Order\n    note for Order "x"'), /not understood/);
  assert.match(err('classDiagram\n    class Order {\n        +int id'), /never closed/);
  assert.match(err('classDiagram'), /no classes/);
});

test('the manual of diagrams is told in Spanish: every class and every rule', async () => {
  const { DIAGRAM_ES, inSpanish } = await import('../src/standards-es.ts');
  for (const c of Object.values(DIAGRAM_STANDARDS)) {
    assert.ok(DIAGRAM_ES[c.kind], `${c.kind} has its Spanish text`);
    const es = inSpanish(c);
    assert.notEqual(es.question, c.question, c.kind);
    assert.notEqual(es.purpose, c.purpose, c.kind);
    for (const [i, r] of es.rules.entries()) assert.notEqual(r.text, c.rules[i].text, `${c.kind}.${r.id} is translated`);
  }
  assert.match(inSpanish(DIAGRAM_STANDARDS['c4-context']).rules.find((r) => r.id === 'size')!.text, /No más de \d+ elementos/);
});

test('a flowchart nobody says the class of is never drawn as a chain of stages, and its place decides before anything', () => {
  const plain = 'flowchart LR\n  a[A] -->|x| b[B]';
  assert.equal(readDiagram(plain).kind, 'process');
  assert.equal(readDiagram('flowchart LR\n  a[A] -->|x| b[("B")]').kind, 'integration', 'it keeps things');
  assert.equal(readDiagram('flowchart LR\n  a@{ icon: "logos:redis", label: "A" }\n  a --> b[B]').kind, 'deployment', 'it wears the icons of what runs');
  assert.equal(readDiagram(plain, { kinds: ['network', 'deployment'] }).kind, 'network', 'a section of networks');
  assert.equal(readDiagram(plain, { kinds: ['sequence'] }).kind, 'process', 'none of its classes is a flowchart');
});

test('on a network each piece is what it is: who uses it, what runs, what guards it and what is outside', () => {
  const s = readDiagram('flowchart LR\n  subgraph u["Users"]\n    dev["Developer"]\n  end\n  subgraph z["Zone"]\n    api["shop-backend"]\n    gw["API gateway"]\n    db[("postgres")]\n  end\n  subgraph i["Internet"]\n    mail["smtp.gmail.com"]\n  end\n  dev -->|443| gw\n  gw -->|8080| api\n  api -->|5432| db\n  api -->|587| mail', { kind: 'network' }).scene!;
  const look = (name: string) => { const n = s.nodes.find((x) => x.name === name)!; return [n.form, n.tone, n.icon]; };
  assert.deepEqual(['Developer', 'shop-backend', 'API gateway', 'postgres', 'smtp.gmail.com'].map(look), [['person', 'actor', 'user'], ['card', 'runtime', 'service'], ['card', 'gate', 'gateway'], ['cylinder', 'store', 'database'], ['card', 'external', 'mail']]);
  assert.deepEqual(faults(s), []);
  for (const e of s.edges) { const [p, q] = e.points.slice(-2); assert.ok(p.x === q.x || p.y === q.y, `${e.id} arrives square`); assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 8, `${e.id} arrives with room for its head`); }
});

test('a chain of stages points the way it goes', () => {
  const code = DIAGRAM_STANDARDS['value-stream'].template, m = readDiagram(code, { kind: 'value-stream' }).model!;
  assert.ok(sceneOf(m, { dir: 'TB' }).nodes.every((n) => n.down));
  assert.ok(sceneOf(m, { dir: 'LR' }).nodes.every((n) => !n.down));
  assert.deepEqual(faults(sceneOf(m, { dir: 'TB' })), []);
});

test('pieces whose arrows all leave their frame stand in one line across the way', () => {
  const s = readDiagram('flowchart TB\n  subgraph f["Frame"]\n    a[A]\n    b[B]\n  end\n  a --> c[C]\n  b --> c', { kind: 'process' }).scene!, at = (name: string) => s.nodes.find((n) => n.name === name)!;
  assert.equal(at('A').y, at('B').y, 'side by side: no arrow passes the other');
});

test('a board keeps its columns and its bands, and what it holds reads', () => {
  const box = (id: string) => ({ id, w: 160, h: 60 }), bandOf = (id: string) => (id.startsWith('b') ? 1 : 0);
  const b = board([[box('a1'), box('b1')], [box('a2'), box('b2')], [box('a3')]], [
    { id: 'x', from: 'a1', to: 'a2', label: 'GraphQL' }, { id: 'y', from: 'a2', to: 'a3', label: 'SQL · writes' }, { id: 'z', from: 'a1', to: 'a3' }, { id: 'w', from: 'b1', to: 'b2', label: 'events' }, { id: 'v', from: 'a2', to: 'b2' }, { id: 'u', from: 'a2', to: 'a1', label: 'back' },
  ], { gap: 64, row: 26, left: 24, top: 44, edge: 24, bandOf, band: { head: 26, foot: 10, gap: 14 } });
  assert.deepEqual(b.crowded, []);
  assert.deepEqual(['a1', 'a2', 'a3'].map((id) => b.at.get(id)!.x), b.x);
  assert.deepEqual(b.bands.map((x) => x.n), [0, 1]);
  for (const [id, p] of b.at) { const band = b.bands[bandOf(id)]; assert.ok(p.y >= band.y && p.y + 60 <= band.y + band.h, `${id} is in its band`); }
  for (const [id, e] of b.edges) e.points.slice(1).forEach((p, i) => assert.ok(p.x === e.points[i].x || p.y === e.points[i].y, `${id} goes at right angles`));
  assert.ok(b.edges.get('y')!.points.at(-1)!.x === b.x[2], 'forward, an arrow ends on the left of its target');
});
