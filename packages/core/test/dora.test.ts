/** The DORA metrics from git (tags, pushes a pipeline deploys, fixes) and the postmortems, over repos with dated commits. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { addRepo, dora, doraLines, incidentOf, initWorkspace, refreshMap } from '../src/index.ts';
import { makeFixture } from './fixture.ts';

const DAY = 86_400_000;
const ago = (days: number, now: number) => new Date(now - days * DAY).toISOString();

/** A bare remote from dated steps: a commit (subject, days ago) or an annotated tag (`tag:v1`, days ago). */
function remote(tmp: string, name: string, now: number, files: Record<string, string>, steps: Array<[string, number]>): string {
  const work = join(tmp, 'seed', name);
  const git = (when: number, ...args: string[]) => execFileSync('git', args, { cwd: work, stdio: 'pipe', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_AUTHOR_DATE: ago(when, now), GIT_COMMITTER_DATE: ago(when, now) } });
  for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(work, p)), { recursive: true }); writeFileSync(join(work, p), c); }
  git(0, 'init', '--quiet', '-b', 'main');
  git(100, 'add', '-A');
  git(100, 'commit', '--quiet', '-m', 'first');
  for (const [what, when] of steps) {
    if (what.startsWith('tag:')) { git(when, 'tag', '-a', what.slice(4), '-m', what.slice(4)); continue; }
    writeFileSync(join(work, 'log.txt'), `${what}\n`);
    git(when, 'add', '-A');
    git(when, 'commit', '--quiet', '-m', what);
  }
  const bare = join(tmp, 'remotes', `${name}.git`);
  execFileSync('git', ['clone', '--quiet', '--bare', work, bare], { stdio: 'pipe' });
  return `file://${bare}`;
}

test('DORA from tags: how often, how long from commit to release, how many needed a fix; a pipeline that deploys on push counts its pushes', async () => {
  const fx = makeFixture(), now = Date.now();
  const shop = remote(fx.tmp, 'shop', now, { 'README.md': 'shop\n' }, [
    ['feat: refunds', 30], ['tag:v1.0.0', 29], ['fix: rounding of refunds', 27], ['tag:v1.0.1', 26], ['feat: partial returns', 12], ['tag:v1.1.0', 9],
  ]);
  const web = remote(fx.tmp, 'web', now, { 'README.md': 'web\n', '.github/workflows/deploy.yml': 'on: push\njobs:\n  deploy:\n    environment: production\n    steps:\n      - run: kubectl apply -f k8s/\n' }, [['feat: banner', 20], ['fix: banner colour', 5]]);
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda' });
  await addRepo(ws, shop);
  await addRepo(ws, web);
  await refreshMap(ws);

  const d = await dora(ws, { pieces: [] }, { now });
  assert.deepEqual(d.repos, [
    { repo: 'shop', source: 'tags', deployments: 3, leadTimeHours: 24, failed: 1, pipelines: [] },
    { repo: 'web', source: 'pushes', deployments: 2, failed: 0, pipelines: ['.github/workflows/deploy.yml: deploy → production'] },
  ]);
  assert.deepEqual([d.deployments, d.perWeek, d.leadTimeHours, d.changeFailureRate, d.failed, d.releases, d.failureSource, d.restoreHours], [5, 0.4, 24, 33.3, 1, 3, 'fixes', undefined],
    'v1.0.0 was followed by a fix within a week; the commit of v1.1.0 waited 3 days, the others one');
  assert.equal((await dora(ws, { pieces: [] }, { now, days: 15 })).deployments, 2, 'the window: v1.1.0 and the push of 5 days ago');

  // postmortems, when the documentation has them, say what failed and how long it took to restore
  const pm = (started: string, restored?: string) => ({ type: 'postmortem' as never, meta: { started, ...(restored ? { restored } : {}) }, fields: {} });
  const p = await dora(ws, { pieces: [pm(ago(8, now), ago(8 - 2 / 24, now)), pm(ago(4, now), ago(4 - 6 / 24, now)), pm('not a date')] }, { now });
  assert.deepEqual([p.failureSource, p.failed, p.releases, p.changeFailureRate, p.restoreHours, p.incidents], ['postmortems', 2, 5, 40, 4, 2], 'each incident is blamed on the last deployment before it');
  assert.deepEqual(incidentOf({ meta: {}, fields: { detected: '2026-11-01T10:00:00Z', resolved: '2026-11-01T12:00:00Z' } }), { start: Date.parse('2026-11-01T10:00:00Z'), end: Date.parse('2026-11-01T12:00:00Z') });
  const timeline = [{ time: '2026-11-03T09:40:00Z', event: 'Support reports it' }, { time: '2026-11-03T09:12:00Z', event: 'It starts' }, { time: '2026-11-03T11:22:00Z', event: 'Recovered' }];
  assert.deepEqual(incidentOf({ meta: {}, fields: { timeline } }), { start: Date.parse('2026-11-03T09:12:00Z'), end: Date.parse('2026-11-03T11:22:00Z') }, 'a postmortem as the standard writes it: its timeline, from when it started to the recovery');
  assert.deepEqual(incidentOf({ meta: {}, fields: { timeline: timeline.slice(0, 1) } }), { start: Date.parse('2026-11-03T09:40:00Z') }, 'one row says when, not how long');
  const text = doraLines(d).join('\n');
  assert.match(text, /- Deployment frequency: 5 \(0\.4 a week\)\n {2}- shop: 3 tags\n {2}- web: 2 pushes a pipeline deploys; deploys with \.github\/workflows\/deploy\.yml: deploy → production/);
  assert.match(text, /- Lead time for changes: 24 h \(median/);
  assert.match(text, /- Change failure rate: 33\.3 % \(1 of 3 releases followed by a fix or a revert\)/);
  assert.match(text, /- Time to restore: n\/a \(no postmortem/);
});

test('DORA: a fix fails only the release before it; a pipeline that deploys only tags counts no push', async () => {
  const fx = makeFixture(), now = Date.now();
  const shop = remote(fx.tmp, 'shop', now, { 'README.md': 'shop\n' }, [['feat: a', 6], ['tag:v1.0.0', 5], ['feat: b', 4], ['tag:v1.1.0', 3], ['fix: one bug', 2]]);
  const web = remote(fx.tmp, 'web', now, { 'README.md': 'web\n', '.github/workflows/deploy.yml': "on:\n  push:\n    tags: ['v*']\njobs:\n  deploy:\n    steps:\n      - run: kubectl apply -f k8s/\n" }, [['feat: banner', 3]]);
  const ws = initWorkspace(join(fx.tmp, 'ws'), { app: 'tienda' });
  await addRepo(ws, shop);
  await addRepo(ws, web);
  await refreshMap(ws);

  const d = await dora(ws, { pieces: [] }, { now });
  assert.deepEqual(d.repos.map((r) => [r.repo, r.source, r.deployments, r.failed]), [['shop', 'tags', 2, 1], ['web', 'none', 0, 0]]);
  assert.deepEqual([d.failed, d.releases, d.changeFailureRate], [1, 2, 50], 'v1.1.0 needed the fix, not v1.0.0 too');
});
