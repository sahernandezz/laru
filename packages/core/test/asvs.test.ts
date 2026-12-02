/** The OWASP ASVS level (docs/seguridad-plan.md, 24): Laru's evidence per requirement, the declarations by hand, the level reached and its gate. */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ASVS_IDS, asvsLines, asvsOf, gates, initWorkspace, loadWorkspace, securityContext, securityText, WorkspaceError } from '../src/index.ts';

const arch = (rows: Array<Record<string, string>>) => ({ pieces: [{ id: 'arch:shop', type: 'architecture', fields: { asvs: rows } }] }) as never;
const finding = (type: string, message = `${type} on svc:web`) => ({ key: type, type, subject: 'svc:web', severity: 'warning', message }) as never;
const ctx = (findings: never[] = [], o: Parameters<typeof securityContext>[5] = {}, k = arch([])) => securityContext(k, null, null, findings, undefined, o);
const by = (a: ReturnType<typeof asvsOf>) => Object.fromEntries(a.requirements.map((r) => [r.id, r]));

test('with nothing run, each requirement says how to get its evidence; what Laru always reads (secrets in the code) is met', () => {
  const r = by(ctx().asvs!);
  assert.equal(ctx().asvs!.level, 0);
  assert.deepEqual([r['V2.10.4'].state, r['V2.10.4'].why], ['met', 'no open secret-in-code']);
  assert.deepEqual([r['V14.4.3'].state, r['V14.4.3'].why], ['unknown', 'not checked: play a flow']);
  assert.deepEqual([r['V3.3.1'].state, r['V3.3.1'].why], ['unknown', 'not checked: laru security session f-…']);
  assert.deepEqual([r['V1.1.2'].state, r['V4.2.1'].why], ['unknown', 'no abuse case written yet (a flow of kind abuse)']);
  assert.equal(ctx().asvs!.requirements.length, ASVS_IDS.length);
});

test('a played flow is the passive checks\' evidence: an open finding fails its requirement, an accepted one is not counted', () => {
  const traced = { traces: [{ flow: 'pedir' }] };
  let r = by(ctx([finding('dast-csp'), finding('secret-in-code', 'src/a.ts:3 holds a secret')], traced).asvs!);
  assert.deepEqual([r['V14.4.3'].state, r['V14.4.3'].why], ['failing', '1 open dast-csp: svc:web']);
  assert.equal(r['V14.4.5'].state, 'met');
  assert.equal(r['V2.10.4'].state, 'failing');
  r = by(ctx([Object.assign(finding('dast-csp'), { accepted: { reason: 'the gateway sets it' } })], traced).asvs!);
  assert.equal(r['V14.4.3'].state, 'met');
  // a log leak and a URL leak are told apart by where the canary turned up
  r = by(ctx([finding('canary-leak', 'the password (secret) that flow:x sends in a form turns up in a URL to svc:api (GET /a)')], traced).asvs!);
  assert.deepEqual([r['V8.3.1'].state, r['V7.1.1'].state], ['failing', 'unknown']);
});

test('the tests that ran: a weak session check fails its requirement, a held one meets it; injection by its kind', () => {
  const sessions = { env: 'f-x', at: '2026-12-01T10:00:00.000Z', identities: [], results: [{ check: 'logout', result: 'ok', detail: '' }, { check: 'alg-none', result: 'weak', detail: 'a token signed with none is taken' }, { check: 'brute-login', result: 'skipped', detail: 'no login' }] } as never;
  const injection = { env: 'f-x', at: '2026-12-01T10:00:00.000Z', identities: [], tries: [], skipped: [] };
  const r = by(ctx([finding('session-weak', 'alg-none: a token signed with none is taken (on f-x)'), finding('injection', 'POST /graphql q: its id takes SQL injection: sending «\'» on f-x, ')], { sessions, injection }).asvs!);
  assert.deepEqual([r['V3.3.1'].state, r['V3.3.1'].why], ['met', 'held: logout']);
  assert.deepEqual([r['V3.5.3'].state, r['V3.5.3'].finding?.type], ['failing', 'session-weak'], 'the finding that fails it, for the web to say in its language');
  assert.deepEqual([r['V2.2.1'].state, r['V2.2.1'].why], ['unknown', 'its checks were skipped on f-x']);
  assert.equal(r['V5.3.4'].state, 'failing', 'SQL injection, whatever ZAP says');
  assert.deepEqual([r['V5.2.6'].state, r['V5.2.6'].why], ['met', 'the injection tests on f-x found none']);
});

test('declared by hand: met where Laru has no evidence, expired past its date, not over evidence; the level, the highest with everything at or below it met', () => {
  const today = '2026-12-02';
  const all = ASVS_IDS.map((requirement) => ({ requirement, status: 'met', why: 'pentest of 2026-11', until: '2027-06-01' }));
  let a = asvsOf(arch(all), ctx(), today);
  assert.equal(a.level, 2, 'no level 3 requirement here: 3 is not reached by default');
  assert.deepEqual([by(a)['V14.4.3'].state, by(a)['V14.4.3'].why], ['declared', 'pentest of 2026-11 (until 2027-06-01)']);
  assert.equal(by(a)['V2.10.4'].state, 'met', 'evidence wins');
  a = asvsOf(arch([...all, { requirement: 'v9.1.1', status: 'not-applicable', why: 'no TLS here: the gateway ends it', level: '3' }]), ctx(), today);
  assert.deepEqual([a.level, by(a)['V9.1.1'].state, by(a)['V9.1.1'].level], [3, 'not-applicable', 3], 'a requirement Laru does not check counts too');
  a = asvsOf(arch(all.map((r) => (r.requirement === 'V2.4.1' ? { ...r, until: '2026-11-30' } : r))), ctx(), today);
  assert.deepEqual([by(a)['V2.4.1'].state, a.level], ['expired', 1], 'an expired L2 declaration keeps level 1');
  a = asvsOf(arch(all), ctx([finding('dast-csp')], { traces: [{ flow: 'x' }] }), today);
  assert.deepEqual([by(a)['V14.4.3'].state, a.level], ['failing', 0], 'evidence that fails wins over a declaration');
  assert.deepEqual(a.chapters.find((c) => c.chapter === 'V14'), { chapter: 'V14', met: 6, failing: 1, unknown: 0, declared: 2 });
  assert.match(asvsLines(a)[0], /^## OWASP ASVS 4\.0\.3: level none reached among the 26 requirements/);
  assert.ok(asvsLines(a).includes('  - V14.4.3 (L1) A Content-Security-Policy is sent: failing: 1 open dast-csp: svc:web'));
});

test('security_context has it as a part; laru.yaml takes asvs 1 to 3; the gate fails with each requirement at or below it not met', async () => {
  assert.match(securityText(ctx(), 'asvs'), /^## OWASP ASVS 4\.0\.3: level none[\s\S]*V14 Configuration: 0 met/);
  const root = join(mkdtempSync(join(tmpdir(), 'laru-asvs-')), 'ws');
  initWorkspace(root, { app: 'shop' });
  const load = (v: string) => { writeFileSync(join(root, 'laru.yaml'), `app: shop\npolicies:\n  asvs: ${v}\n`); return loadWorkspace(root); };
  assert.throws(() => load('4'), (e: WorkspaceError) => e.at === 'policies.asvs');
  const ws = load('1');
  const g = (await gates(ws, null)).find((x) => x.name === 'asvs')!;
  assert.equal(g.ok, false);
  assert.match(g.summary, /^\d+ requirements of ASVS level 1 not met \(level 0 reached\)$/);
  assert.ok(g.failures.includes('V3.3.1 (L1) Logging out ends the session: no evidence: not checked: laru security session f-…'), g.failures.join('\n'));
  assert.ok(!g.failures.some((f) => f.startsWith('V2.4.1')), 'a level 2 requirement is not asked');
});
