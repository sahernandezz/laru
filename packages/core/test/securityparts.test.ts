/** security_context as an agent reads it: a summary first (the gravest findings, each test's last run or its command), then the parts, or one part alone. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SECURITY_PARTS, securityContext, securitySummary, securityText } from '../src/index.ts';

const k = { pieces: [] } as never;
const findings = [
  { key: 'a', type: 'zone-exposed', subject: 'ds:db', severity: 'error', message: 'ds:db: publishes 5432' },
  { key: 'b', type: 'dast-csp', subject: 'svc:web', severity: 'warning', message: 'no CSP' },
  { key: 'c', type: 'zone-skip', subject: 'svc:api', severity: 'info', message: 'skips a zone' },
] as never;

test('the summary: the open findings by severity, the gravest first, said once; each test\'s last run, or the command that runs it', () => {
  const c = securityContext(k, null, null, findings, undefined, { zap: { env: 'f-x', at: '2026-12-01T10:00:00.000Z', image: 'z', identities: [], ops: 1, skipped: [], minutes: 1, alerts: [] } });
  const s = securitySummary(c);
  assert.equal(s[1], '- open findings: 1 errors, 1 warnings, 1 notes; the gravest:');
  assert.deepEqual(s.slice(2, 5), ['  - [error] zone-exposed ds:db: publishes 5432', '  - [warning] dast-csp svc:web: no CSP', '  - [info] zone-skip svc:api: skips a zone']);
  assert.match(s[5], /zap 2026-12-01T10:00 on f-x/);
  assert.match(s[5], /authz not run \(laru security authz f-…\)/);
  assert.match(s[6], /libraries not run \(laru deps audit\); infra not run/);
  assert.equal(s.at(-1), `- parts (one alone: part): ${SECURITY_PARTS.join(', ')}`);
});

test('the whole text opens with the summary; a part comes alone, every section of it; an unknown part is refused naming the parts', () => {
  const c = securityContext(k, null, null, findings);
  const all = securityText(c);
  assert.ok(all.startsWith('## Summary'));
  assert.match(all, /## Attack surface[\s\S]*## The application[\s\S]*## Missing/);
  const zap = securityText(c, 'zap');
  assert.ok(zap.startsWith('## Active DAST (ZAP): not run yet') && !zap.includes('## Summary') && !zap.includes('## Attack surface'));
  assert.match(securityText(c, 'findings'), /^## The application[\s\S]*zone-exposed ds:db/);
  assert.match(securityText(c, 'missing'), /^## Missing/);
  assert.equal(securityText(c, 'zones'), '## zones: nothing to say yet');
  assert.throws(() => securityText(c, 'nope'), /a part is one of surface, libraries/);
});
