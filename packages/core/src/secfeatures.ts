/**
 * What Laru does about security and how the application stands on each (docs/seguridad-plan.md, 0.1, the Summary): every
 * feature of the plan with its state, from what is already known. `ok` needs evidence of its own (it ran, and nothing of
 * it is open); `problems` counts what is open; `pending` has nothing to tell yet (never run, nothing declared) and says
 * what is missing; `available` works on every change and measures nothing of the application by itself.
 */
import type { SecurityContext } from './security.ts';

export type FeatureGroup = 'design' | 'tests' | 'data' | 'supply' | 'agent' | 'level';
export type FeatureState = 'ok' | 'problems' | 'pending' | 'available';
/** `n`: what is open (problems) or missing (pending); `of`: out of how many; `how`: the command that runs it; `at`, `env`: its last run. */
export interface SecurityFeature { key: string; group: FeatureGroup; state: FeatureState; n?: number; of?: number; how?: string; at?: string; env?: string }

/** Each feature's name and, when it is pending for lack of something declared or measured, what that is. */
const TEXT: Record<string, [string, string?]> = {
  zones: ['Trust zones', 'elements whose zone only Laru proposes: declare them in the Architecture'],
  network: ['Network exposure', 'read the code: laru map'],
  classes: ['Data classification', 'columns whose class only Laru proposes: declare them in the Data model'],
  authz: ['Authorization matrix', 'operations with no «Auth» in their contract'],
  threats: ['Threat model', 'threats whose mitigation has no evidence yet, or no model written'],
  decisions: ['Security decisions kept by a rule', 'no decision about security written'],
  'authz-tests': ['Authorization tests'], abuse: ['Abuse cases', 'cases not run, or threats no case attempts'],
  injection: ['Injection guided by the traces'], sessions: ['Sessions and tokens'], fuzz: ['Fuzzing from the contracts'], zap: ['Active DAST (ZAP)'],
  dast: ['Passive DAST', 'play a flow: it reads its traces'], chaos: ['Chaos on denial of service', 'threats of denial of service not taken down yet, or none modelled'], redteam: ['Red team', 'no round yet: redteam_start by MCP'],
  canaries: ['Canary data', 'no flow sends a sensitive field yet'], exposure: ['Excess data exposure', 'play a flow: it watches its page'], hashes: ['Stored secrets'],
  secrets: ['Secrets in the code', 'read the code: laru map'], libraries: ['Vulnerable libraries'], reach: ['Reach of the vulnerabilities'], infra: ['Infrastructure configuration'], supply: ['Supply chain'],
  review: ['Security review of each change'], context: ['security_context for the agent'], hooks: ['Warnings while editing'],
  asvs: ['OWASP ASVS level', 'requirements with no evidence'], accepted: ['Accepted risks with owner and expiry'],
};

/** Every feature with its state, in the plan's order. */
export function securityFeatures(c: Omit<SecurityContext, 'features'>): SecurityFeature[] {
  const open = (...types: string[]) => c.findings.filter((f) => types.some((t) => (t.endsWith('-') ? f.type.startsWith(t) : f.type === t))).length;
  const state = (n: number, done: boolean): FeatureState => (n ? 'problems' : done ? 'ok' : 'pending');
  /** A test or a check with a run of its own: `told` when the run tried something. */
  const run = (key: string, group: FeatureGroup, r: { at: string; env?: string } | undefined, told: boolean, n: number, how: string): SecurityFeature =>
    ({ key, group, state: state(n, Boolean(r) && told), ...(n ? { n } : {}), how, ...(r ? { at: r.at, ...(r.env ? { env: r.env } : {}) } : {}) });
  /** Something declared: `bad` is wrong, `miss` is missing, of `of`; nothing at all is pending. */
  const declared = (key: string, bad: number, miss: number, of: number, group: FeatureGroup = 'design'): SecurityFeature =>
    ({ key, group, state: state(bad, of > 0 && !miss), ...(bad || miss ? { n: bad || miss } : {}), of });
  const read = c.surface.length > 0, traced = (c.traced ?? 0) > 0;
  const rows = c.threats.rows, dos = rows.filter((r) => r.stride === 'denial-of-service');
  const cases = c.abuse.cases, refused = new Set(cases.filter((a) => a.last === 'passed').map((a) => a.id));
  const rounds = c.redTeams ?? [], attacks = rounds.flatMap((r) => r.found).filter((f) => !f.flow || !refused.has(f.flow)).length;
  const reqs = c.asvs?.requirements ?? [];
  const z = c.zap?.error ? undefined : c.zap, t = c.authz.tested, i = c.injection.tested, h = c.data.hashes;
  return [
    declared('zones', open('zone-skip'), c.zones.elements.filter((x) => !x.declared).length, c.zones.elements.length),
    declared('network', open('zone-exposed'), 0, c.zones.elements.length),
    declared('classes', 0, c.data.columns.filter((x) => !x.declared).length, c.data.columns.length),
    declared('authz', c.authz.mismatched, c.authz.undeclared, c.authz.ops.length),
    declared('threats', rows.filter((r) => r.status === 'open' || r.proven === 'failing').length, rows.filter((r) => r.status === 'mitigated' && r.proven === 'unproven').length, rows.length),
    declared('decisions', c.decisions.filter((d) => d.status === 'accepted' && !d.checked).length, 0, c.decisions.length),
    run('authz-tests', 'tests', t, Boolean(t?.calls.length), open('authz-open'), 'laru security authz f-…'),
    { ...declared('abuse', cases.filter((a) => a.last && a.last !== 'passed').length, cases.filter((a) => !a.last).length + c.abuse.uncovered.length, cases.length, 'tests') },
    run('injection', 'tests', i, Boolean(i?.tries.length), open('injection'), 'laru security inject f-…'),
    run('sessions', 'tests', c.sessions, Boolean(c.sessions?.results.some((r) => r.result === 'ok')), open('session-weak'), 'laru security session f-…'),
    run('fuzz', 'tests', c.fuzz, Boolean(c.fuzz?.sent), open('fuzz'), 'laru security fuzz f-…'),
    run('zap', 'tests', z, Boolean(z?.ops), open('zap'), 'laru security zap f-…'),
    { key: 'dast', group: 'tests', state: state(open('dast-'), traced), ...(open('dast-') ? { n: open('dast-') } : {}) },
    { ...declared('chaos', open('chaos'), dos.filter((r) => !r.chaos || r.chaos.outcome === 'skipped').length, dos.length, 'tests'), how: 'laru security chaos f-…' },
    { key: 'redteam', group: 'tests', state: state(attacks, rounds.length > 0), ...(attacks ? { n: attacks } : {}), ...(rounds[0] ? { at: rounds[0].startedAt, env: rounds[0].env } : {}) },
    { key: 'canaries', group: 'data', state: state(open('canary-leak'), c.data.canaries.followed.length > 0), ...(open('canary-leak') ? { n: open('canary-leak') } : {}) },
    { key: 'exposure', group: 'data', state: state(open('excess-data-exposure'), traced), ...(open('excess-data-exposure') ? { n: open('excess-data-exposure') } : {}) },
    run('hashes', 'data', h, Boolean(h?.columns.some((x) => x.read)), open('secret-stored-plain'), 'laru security hashes <env>'),
    { key: 'secrets', group: 'supply', state: state(open('secret-in-code'), read), ...(open('secret-in-code') ? { n: open('secret-in-code') } : {}) },
    run('libraries', 'supply', c.audit ?? undefined, c.libraries.some((l) => l.checked), c.libraries.reduce((n, l) => n + l.vulnerable, 0), 'laru deps audit'),
    run('reach', 'supply', c.audit ?? undefined, c.libraries.some((l) => l.checked), c.libReach.filter((l) => l.reach === 'used').length, 'laru deps audit'),
    run('infra', 'supply', c.infra, Boolean(c.infra?.files), c.findings.filter((f) => f.type === 'iac-misconfig' && f.severity !== 'info').length, 'laru security infra'),
    run('supply', 'supply', c.supply, Boolean(c.supply?.packages), c.findings.filter((f) => f.type === 'supply-chain' && f.severity !== 'info').length, 'laru security supply'),
    { key: 'review', group: 'agent', state: 'available', how: 'laru impact' }, { key: 'context', group: 'agent', state: 'available', how: 'laru security' }, { key: 'hooks', group: 'agent', state: 'available' },
    declared('asvs', reqs.filter((r) => r.state === 'failing' || r.state === 'expired').length, reqs.filter((r) => r.state === 'unknown').length, reqs.length, 'level'),
    { key: 'accepted', group: 'level', state: state(c.accepted.filter((r) => r.state === 'expired' || r.state === 'incomplete').length, true), of: c.accepted.length, ...(c.accepted.some((r) => r.state === 'expired' || r.state === 'incomplete') ? { n: c.accepted.filter((r) => r.state === 'expired' || r.state === 'incomplete').length } : {}) },
  ];
}

/** The features as lines: how many stand each way, then each with its state and what is open or missing. */
export function featureLines(fs: SecurityFeature[]): string[] {
  const n = (s: FeatureState) => fs.filter((f) => f.state === s).length;
  const out = [`## Security features: ${fs.length} in Laru; ${n('ok')} hold, ${n('problems')} with problems, ${n('pending')} with nothing to tell yet, ${n('available')} always available`];
  for (const f of fs) {
    const [name, todo] = TEXT[f.key];
    const count = f.n ? `${f.n}${f.of ? ` of ${f.of}` : ''}` : '';
    const said = f.state === 'problems' ? `${count} open` : f.state === 'pending' ? [count, todo ?? `not run: ${f.how}`].filter(Boolean).join(' ') : f.state === 'ok' ? 'holds' : 'available';
    out.push(`- [${f.state}] ${name}: ${said}${f.at ? `; last ${f.at.slice(0, 16)}${f.env ? ` on ${f.env}` : ''}` : ''}`);
  }
  return out;
}
