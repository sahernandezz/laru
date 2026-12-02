/** What Laru does about security and how the application stands on each: the state needs evidence of its own. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { securityContext, securityText, type SecurityContext, type SecurityFeature } from '../src/index.ts';

const finding = (type: string) => ({ key: type, type, subject: 'svc:web', severity: 'warning', message: type }) as never;
const ctx = (findings: never[] = [], o: Parameters<typeof securityContext>[5] = {}) => securityContext({ pieces: [] }, null, null, findings, undefined, o);
const by = (c: SecurityContext) => Object.fromEntries(c.features.map((f) => [f.key, f])) as Record<string, SecurityFeature>;

test('with nothing run nor declared every feature that measures is pending; those that work on each change are available', () => {
  const f = by(ctx());
  assert.deepEqual(Object.values(f).filter((x) => x.state === 'available').map((x) => x.key), ['review', 'context', 'hooks']);
  assert.deepEqual(Object.values(f).filter((x) => x.state === 'ok').map((x) => x.key), ['accepted'], 'nothing accepted is nothing expired');
  assert.equal(f.zap.how, 'laru security zap f-…');
});

test('a run that tried nothing is no evidence; one that did holds with nothing open, and has problems with something open', () => {
  const fuzz = (sent: number) => ({ env: 'f-x', at: '2026-12-01T10:00:00.000Z', identities: [], ops: 1, sent, hits: [], skipped: [] });
  assert.equal(by(ctx([], { fuzz: fuzz(0) })).fuzz.state, 'pending');
  assert.deepEqual(by(ctx([], { fuzz: fuzz(9) })).fuzz, { key: 'fuzz', group: 'tests', state: 'ok', how: 'laru security fuzz f-…', at: '2026-12-01T10:00:00.000Z', env: 'f-x' });
  const bad = by(ctx([finding('fuzz'), finding('dast-csp')], { fuzz: fuzz(9), traces: [{ flow: 'x' }] }));
  assert.deepEqual([bad.fuzz.state, bad.fuzz.n, bad.dast.state, bad.dast.n, bad.exposure.state], ['problems', 1, 'problems', 1, 'ok']);
  const zap = { env: 'f-x', at: '2026-12-01T10:00:00.000Z', image: 'z', identities: [], ops: 3, skipped: [], minutes: 1, alerts: [] };
  assert.equal(by(ctx([], { zap: { ...zap, error: 'it did not start' } })).zap.state, 'pending', 'a scan that failed says nothing');
  assert.equal(by(ctx([], { zap })).zap.state, 'ok');
});

test('a red-team attack stays open until its abuse case passes; the part says each state', () => {
  const round = { session: 's1', env: 'f-x', startedAt: '2026-12-02T10:00:00.000Z', until: '', minutes: 30, found: [{ n: 1, at: '', what: 'orders with no token', requests: [], flow: 'flow:abuso' }] };
  const abuse = { pieces: [{ id: 'flow:abuso', type: 'flow', kind: 'abuse', title: 'Abuso', fields: {} }] } as never;
  const at = (last: string) => by(securityContext(abuse, null, null, [], undefined, { redTeams: [round], proof: { flows: new Map([['flow:abuso', last]]), conventions: new Map() } })).redteam;
  assert.deepEqual([at('failed').state, at('failed').n, at('passed').state], ['problems', 1, 'ok']);
  const text = securityText(ctx([finding('dast-csp')]), 'features');
  assert.match(text, /^## Security features: 28 in Laru; 1 hold, 2 with problems, 22 with nothing to tell yet, 3 always available/);
  assert.match(text, /- \[problems\] Passive DAST: 1 open\n/);
  assert.match(text, /- \[pending\] Active DAST \(ZAP\): not run: laru security zap f-…/);
});
