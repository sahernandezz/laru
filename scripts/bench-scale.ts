/**
 * How Laru's everyday operations grow with the workspace: a synthetic workspace at each scale (one monorepo with 5
 * modules of 50 files per 1×, each module documented with 10 pieces: a convention it checks, decisions, a contract and
 * flows with their spec; and a folder project of 50 files per 1×), and every command timed in a new process, as a
 * hook or the CLI runs it. With `--check`, exits
 * 1 when one takes at 40× more times its 1× time than its budget (CONSTRAINTS.md, «Escala»): a ratio of two times on
 * the same machine, so it holds on a laptop and in CI.
 *
 *   node scripts/bench-scale.ts [--scales 1,10,40] [--reps 3] [--check] [--json <file>]
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: o } = parseArgs({
  options: {
    scales: { type: 'string', default: '1,10,40' },
    reps: { type: 'string', default: '3' },
    check: { type: 'boolean' },
    json: { type: 'string' },
    keep: { type: 'boolean' },
  },
});
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'laru-scale-')));
process.env.LARU_HOME = join(tmp, 'home'); // before Laru loads: its registry and clones stay in here
process.on('exit', () => (o.keep ? console.error(`  kept in ${tmp}`) : rmSync(tmp, { recursive: true, force: true })));
const {
  addRepo,
  initWorkspace,
  knowledgeWrite,
  loadKnowledge,
  loadWorkspace,
  refreshMap,
  scaffoldSpec,
  specPath,
  verifyPiece,
} = await import('../packages/core/src/index.ts');
const cli = join(import.meta.dirname, '..', 'apps', 'cli', 'bin', 'laru.js');

/** How many times its own 1× time each command may take at 40×. Measured on 2026-11-27, with the indexes: 1.2, 1.2, 1.0, 1.2, 1.4, 2.5, 1.7, 1.0. */
// what does not grow: the shell hook's budget is the noise of a busy machine, and that of the hooks the service answers
// (some 50 ms, where 20 ms of noise is 40%) is wider, still far below the 6 times of reading all docs/ again;
// map runs one git process per folder project (40 at 40×), the seven it took before were about 20 times its 1×
const BUDGETS: Record<string, number> = {
  'hook pre-edit, service': 2,
  'hook post-edit, service': 2,
  'hook pre-bash, service': 2,
  'hook pre-edit': 1.5,
  'hook post-edit': 1.5,
  'hook pre-bash': 1.4,
  'context of a module': 1.5,
  'docs tree': 1.7,
  'check, no index': 3,
  check: 2.1,
  'map, nothing changed': 2,
};

const M = 'm0001';
const pad = (k: number) => `m${String(k).padStart(4, '0')}`;
const git = (cwd: string, ...a: string[]) =>
  execFileSync('git', ['-c', 'gc.auto=0', ...a], {
    cwd,
    stdio: 'pipe',
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'b',
      GIT_AUTHOR_EMAIL: 'b@example.com',
      GIT_COMMITTER_NAME: 'b',
      GIT_COMMITTER_EMAIL: 'b@example.com',
    },
  });
const put = (f: string, s: string) => {
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, s);
};

async function build(scale: number) {
  const modules = 5 * scale,
    at = join(tmp, `x${scale}`);
  // the code: one monorepo, a folder per module
  const code = join(at, 'shop');
  for (let k = 1; k <= modules; k++) {
    const m = pad(k);
    put(
      join(code, `svc-${m}`, 'src', 'routes.ts'),
      `import express from 'express';\nconst app = express();\napp.get('/api/${m}/orders', (_req, res) => res.json([]));\napp.post('/api/${m}/orders', (_req, res) => res.sendStatus(201));\nexport default app;\n`,
    );
    for (let i = 0; i < 49; i++)
      put(join(code, `svc-${m}`, 'src', `part${i}.ts`), `export const part${i} = (x: number): number => x + ${i};\n`);
  }
  git(code, 'init', '-q', '-b', 'main');
  git(code, 'add', '-A');
  git(code, 'commit', '-qm', 'base');

  const ws = initWorkspace(join(at, 'ws'), { app: 'shop', title: 'Shop' });
  await addRepo(ws, `file://${code}`, { name: 'shop' });
  // folders with no git, as a team without a remote adds them: each one hashed through its shadow
  for (let k = 1; k <= scale; k++) {
    const dir = join(at, 'folders', `tool-${k}`);
    for (let i = 0; i < 50; i++) put(join(dir, 'src', `tool${i}.ts`), `export const tool${i} = ${i};\n`);
    await addRepo(ws, dir, { name: `tool-${k}` });
  }
  await refreshMap(ws);
  const w = (x: Parameters<typeof knowledgeWrite>[1]) => {
    const r = knowledgeWrite(ws, x);
    if (!r.ok) throw new Error(`${x.type}: ${JSON.stringify(r.issues)}`);
  };
  w({
    type: 'application',
    title: 'Shop',
    kind: 'product',
    status: 'active',
    summary: 'A shop that sells and ships orders.',
    fields: { purpose: 'Sell.', users: [{ actor: 'Customer', need: 'Buy' }], scope: ['Orders'] },
  });
  w({
    type: 'agreement',
    in: 'app:shop',
    title: 'How I work',
    status: 'active',
    summary: 'How the agent works in this workspace.',
    fields: {
      purpose: 'Tickets of the sprint.',
      protected: ['release/*'],
      never: ['cmd: git push --force'],
      confirm: ['cmd: ^git push'],
      notes: '## PR\nTitle «SHOP-123 · what changes».\n\n## Commits\nOne per change, in the imperative.',
    },
  });
  // one module written by Laru, then copied with its ids, files and anchors renamed
  const mod = `mod:${M}`;
  w({
    type: 'module',
    id: mod,
    in: 'app:shop',
    title: `Orders ${M}`,
    summary: 'Takes and ships orders.',
    kind: 'area',
    anchors: [`shop:svc-${M}/src/**`],
    fields: { purpose: 'Orders.' },
  });
  w({
    type: 'convention',
    id: `conv:${M}-logger`,
    in: mod,
    title: `No console.log ${M}`,
    summary: 'Logged with the logger.',
    fields: {
      rule: 'No console.log.',
      rationale: 'It is lost.',
      good: '`log.info(...)`',
      check: ['forbid: console\\.log\\('],
    },
  });
  for (const n of ['a', 'b'])
    w({
      type: 'convention',
      id: `conv:${M}-${n}`,
      in: mod,
      title: `Rule ${n} ${M}`,
      summary: 'A rule of the module.',
      fields: { rule: 'Small functions.', rationale: 'Read in one go.', good: '`const f = () => 1`' },
    });
  for (const n of ['a', 'b', 'c'])
    w({
      type: 'decision',
      id: `dec:${M}-${n}`,
      in: mod,
      title: `Decision ${n} ${M}`,
      summary: 'Orders go through a queue.',
      fields: {
        context: 'The carrier is slow.',
        decision: '`POST /orders` queues the order.',
        alternatives: [{ option: 'Wait', 'why-not': 'Times out' }],
        tradeoffs: 'A mail arrives later.',
      },
    });
  w({
    type: 'contract',
    id: `ctr:${M}-orders`,
    in: mod,
    title: `Orders API ${M}`,
    summary: 'Take orders.',
    anchors: [`shop:svc-${M}/src/routes.ts`],
    fields: {
      purpose: 'Take orders.',
      operations: [{ method: 'POST', path: `/api/${M}/orders`, summary: 'Takes an order' }],
    },
  });
  for (const n of ['buy', 'ship'])
    w({
      type: 'flow',
      id: `flow:${M}-${n}`,
      in: mod,
      title: `${n} ${M}`,
      status: 'active',
      summary: `The customer can ${n}.`,
      fields: { goal: 'Done.', actors: ['Customer'], steps: [{ step: n, actor: 'Customer', expected: 'It is done' }] },
    });
  for (const p of loadKnowledge(ws).pieces.filter((x) => x.type === 'flow'))
    put(join(ws.root, specPath(p)), scaffoldSpec(p));
  verifyPiece(ws, mod);
  const src = join(ws.root, 'docs', 'modules', M);
  for (let k = 2; k <= modules; k++) {
    const dst = join(ws.root, 'docs', 'modules', pad(k));
    cpSync(src, dst, { recursive: true });
    for (const f of readdirSync(dst, { recursive: true }) as string[]) {
      const p = join(dst, f);
      if (statSync(p).isDirectory()) continue;
      const to = join(dst, f.replaceAll(M, pad(k)));
      const text = readFileSync(p, 'utf8').replaceAll(M, pad(k)).replaceAll(M.toUpperCase(), pad(k).toUpperCase());
      if (to !== p) rmSync(p);
      put(to, text);
    }
    for (const f of readdirSync(dst, { recursive: true }) as string[])
      if (f.includes(M)) rmSync(join(dst, f), { recursive: true, force: true });
  }
  return {
    ws: loadWorkspace(ws.root),
    file: join(ws.checkouts.shop, `svc-${M}`, 'src', 'part1.ts'),
    pieces: loadKnowledge(ws).pieces.length,
  };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
function time(cwd: string, args: string[], input?: () => string, reps = Number(o.reps), before?: () => void) {
  const ts: number[] = [];
  for (let i = 0; i < reps; i++) {
    before?.();
    const t = performance.now();
    const r = spawnSync(process.execPath, [cli, ...args], { cwd, input: input?.(), encoding: 'utf8' });
    ts.push((performance.now() - t) / 1000);
    if (r.status !== 0 && r.status !== 1) throw new Error(`laru ${args.join(' ')}: exit ${r.status}\n${r.stderr}`);
  }
  return median(ts);
}

/** Laru's service, as `laru serve` starts it, for the hooks that ask it (apps/cli/bin/hook.js); gone after. */
async function withService<T>(f: () => T): Promise<T> {
  const file = join(process.env.LARU_HOME!, 'daemon.json');
  const p = spawn(process.execPath, [cli, 'serve'], { stdio: 'ignore' });
  for (let i = 0; i < 200 && !existsSync(file); i++) await new Promise((ok) => setTimeout(ok, 50));
  try {
    return f();
  } finally {
    p.kill();
    await once(p, 'exit');
    rmSync(file, { force: true });
  }
}

const results: Record<string, Record<number, number>> = {};
const sizes: Record<number, string> = {};
for (const scale of o.scales.split(',').map(Number)) {
  const { ws, file, pieces } = await build(scale);
  sizes[scale] = `${pieces} pieces`;
  let n = 0;
  const hook = (event: string, input: object) => () =>
    JSON.stringify({ session_id: `bench-${n++}`, hook_event_name: event, cwd: ws.root, ...input });
  // every operation as it runs once the workspace's indexes are there (the next one after any change); a check with none
  // of them, as after an update of Laru, apart
  const forget = () => rmSync(join(ws.root, '.laru', 'index'), { recursive: true, force: true });
  const ops: Record<string, [string[], (() => string)?, number?, (() => void)?]> = {
    'hook pre-edit': [['hook', 'pre-edit'], hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file } })],
    'hook post-edit': [
      ['hook', 'post-edit'],
      hook('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: file } }),
    ],
    'hook pre-bash': [['hook', 'pre-bash'], hook('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } })],
    'context of a module': [['context', `mod:${M}`]],
    'docs tree': [['docs', 'tree']],
    'check, no index': [['check'], undefined, 1, forget],
    check: [['check']],
    'map, nothing changed': [['map'], undefined, Math.min(2, Number(o.reps))],
  };
  for (const [name, [args, input, reps, before]] of Object.entries(ops))
    (results[name] ??= {})[scale] = time(ws.root, args, input, reps, before);
  await withService(() => {
    for (const [name, op] of Object.entries(ops).filter(([n]) => n.startsWith('hook ')))
      (results[`${name}, service`] ??= {})[scale] = time(ws.root, ...(op as [string[], () => string]));
  });
  console.error(`  ${scale}×: ${pieces} pieces, measured`);
}

const scales = Object.keys(sizes).map(Number);
const ratio = (name: string) =>
  results[name][40] && results[name][1] ? results[name][40] / results[name][1] : undefined;
console.log(
  [
    'operation'.padEnd(22),
    ...scales.map((s) => `${s}× (${sizes[s]})`.padStart(20)),
    '40× / 1×'.padStart(10),
    'budget'.padStart(8),
  ].join(''),
);
for (const [name, by] of Object.entries(results))
  console.log(
    [
      name.padEnd(22),
      ...scales.map((s) => `${by[s].toFixed(2)} s`.padStart(20)),
      (ratio(name)?.toFixed(2) ?? '-').padStart(10),
      String(BUDGETS[name] ?? '-').padStart(8),
    ].join(''),
  );
if (o.json) writeFileSync(o.json, JSON.stringify({ sizes, seconds: results }, null, 2));

if (o.check) {
  const over = Object.entries(BUDGETS).flatMap(([name, max]) => {
    const r = ratio(name);
    if (r === undefined) return [`${name}: needs --scales with 1 and 40`];
    return r > max ? [`${name}: at 40× it takes ${r.toFixed(2)} times its 1× time, budget ${max}`] : [];
  });
  for (const l of over) console.error(`over budget: ${l}`);
  process.exit(over.length ? 1 : 0);
}
