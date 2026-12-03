/**
 * The OWASP ASVS level (docs/seguridad-plan.md, 24), as far as Laru can tell: the ASVS 4.0.3 requirements it has
 * evidence of its own for (a finding that is not open, a test that ran and held, a flow, a model), each met, failing,
 * or with no evidence yet; and the ones a person declares by hand in the Architecture's «ASVS» table (met or not
 * applicable, why, until when). The level reached is the highest whose requirements here, and every one below, are met
 * or declared. The requirements' wording is Laru's own, short; their ids and levels are the standard's.
 */
import type { Row } from './knowledge/piece.ts';
import type { Knowledge } from './knowledge/store.ts';
import type { SecurityContext } from './security.ts';

export type AsvsState = 'met' | 'failing' | 'unknown' | 'declared' | 'not-applicable' | 'expired';
type Seen = Pick<SecurityContext['findings'][number], 'type' | 'subject' | 'message'>;
/** `finding`: the open finding that fails it, when its message is the why (the web says it in its language) */
export interface AsvsRequirement { id: string; chapter: string; level: 1 | 2 | 3; title: string; state: AsvsState; why: string; finding?: Seen }
export interface AsvsResult { level: 0 | 1 | 2 | 3; requirements: AsvsRequirement[]; chapters: Array<{ chapter: string; met: number; failing: number; unknown: number; declared: number }> }

export const ASVS_CHAPTERS: Record<string, string> = { V1: 'Architecture', V2: 'Authentication', V3: 'Session management', V4: 'Access control', V5: 'Validation and encoding', V6: 'Stored cryptography', V7: 'Errors and logging', V8: 'Data protection', V9: 'Communication', V10: 'Malicious code', V11: 'Business logic', V12: 'Files and resources', V13: 'API and web service', V14: 'Configuration' };

type Said = { state: 'met' | 'failing' | 'unknown'; why: string; finding?: Seen };
type Check = (c: Omit<SecurityContext, 'asvs' | 'features'>, open: (type: string) => SecurityContext['findings']) => Said;
const met = (why: string): Said => ({ state: 'met', why }), failing = (why: string, f?: Seen): Said => ({ state: 'failing', why, ...(f ? { finding: { type: f.type, subject: f.subject, message: f.message } } : {}) }), unknown = (why: string): Said => ({ state: 'unknown', why });
/** No open finding of `type`, once what produces it has run (`ran`, else said how to run it). */
const absent = (type: string, ran: (c: Omit<SecurityContext, 'asvs' | 'features'>) => boolean, how: string): Check => (c, open) => {
  const xs = open(type);
  return xs.length ? failing(`${xs.length} open ${type}: ${xs[0].subject}`) : ran(c) ? met(`no open ${type}`) : unknown(`not checked: ${how}`);
};
const traced = (c: Omit<SecurityContext, 'asvs' | 'features'>) => (c.traced ?? 0) > 0;
/** The session tests: failing when one of `checks` came out weak (and is not accepted), met when one held. */
const session = (...checks: string[]): Check => (c, open) => {
  if (!c.sessions) return unknown('not checked: laru security session f-…');
  const weak = open('session-weak').filter((f) => checks.some((k) => f.message.startsWith(`${k}:`)));
  if (weak.length) return failing(weak.map((f) => f.message).join('; ').slice(0, 200), weak[0]);
  const held = c.sessions.results.filter((r) => checks.includes(r.check) && r.result === 'ok').map((r) => r.check);
  return held.length ? met(`held: ${held.join(', ')}`) : unknown(`its checks were skipped on ${c.sessions.env}`);
};
const zapAlert = (name: RegExp): Check => (c, open) => {
  if (!c.zap || c.zap.error) return unknown('not checked: laru security zap f-…');
  const hits = open('zap').filter((f) => name.test(f.message));
  return hits.length ? failing(hits[0].message.slice(0, 200), hits[0]) : met(`ZAP raised none on ${c.zap.env}`);
};
const injected = (what: string): Check => (c, open) => {
  if (!c.injection.tested) return unknown('not checked: laru security inject f-…');
  const hits = open('injection').filter((f) => f.message.includes(`takes ${what}`));
  return hits.length ? failing(hits[0].message.slice(0, 200), hits[0]) : met(`the injection tests on ${c.injection.tested.env} found none`);
};
const both = (a: Check, b: Check): Check => (c, open) => { const x = a(c, open), y = b(c, open); return x.state === 'failing' ? x : y.state === 'failing' ? y : x.state === 'met' && y.state === 'met' ? met(`${x.why}; ${y.why}`) : x.state === 'unknown' ? x : y; };
const PASSWORD = /pass|contrase|pwd/i;

/** The requirements Laru has evidence for: ASVS 4.0.3 id, level, a short title of its own, and how it reads its evidence. */
const CATALOGUE: Array<[string, 1 | 2 | 3, string, Check]> = [
  ['V1.1.2', 2, 'A threat model kept with the design, its mitigations proven', (c, open) => (!c.threats.rows.length ? unknown('no threat model written yet') : open('threat-evidence-failing').length ? failing(`${open('threat-evidence-failing').length} mitigated threats whose evidence fails`) : met(`${c.threats.rows.length} threats modelled`))],
  ['V2.2.1', 1, 'Anti-automation against guessing passwords', session('brute-login')],
  ['V2.4.1', 2, 'Passwords stored with a slow, salted hash', (c) => {
    const h = c.data.hashes; if (!h) return unknown('not checked: laru security hashes <env>');
    const pw = h.columns.filter((x) => x.read && PASSWORD.test(x.column)), bad = pw.filter((x) => x.plain || x.fast);
    return bad.length ? failing(bad.map((x) => `${x.table}.${x.column}`).join(', ')) : pw.length ? met(`${pw.map((x) => `${x.table}.${x.column}`).join(', ')}: slow hashes`) : unknown('no password column with values read');
  }],
  ['V2.10.4', 2, 'No secret written in the source code', absent('secret-in-code', () => true, '')],
  ['V3.3.1', 1, 'Logging out ends the session', session('logout')],
  ['V3.4.1', 1, 'Cookies are Secure, HttpOnly and SameSite', absent('dast-cookie', traced, 'play a flow (its traces are read)')],
  ['V3.5.3', 2, 'Tokens are signed and their signature and expiry checked', session('alg-none', 'bad-signature', 'expired', 'key-in-code')],
  ['V4.1.1', 1, 'Access is enforced on the server: nobody gets what the contract forbids', absent('authz-open', (c) => Boolean(c.authz.tested), 'laru security authz f-…')],
  ['V4.2.1', 1, "One user cannot reach another's data (abuse cases refused)", (c) => {
    const cs = c.abuse.cases; if (!cs.length) return unknown('no abuse case written yet (a flow of kind abuse)');
    const bad = cs.filter((a) => a.last && a.last !== 'passed');
    return bad.length ? failing(`${bad.map((a) => a.id).join(', ')} not refused`) : cs.every((a) => a.last === 'passed') ? met(`${cs.length} abuse cases refused`) : unknown('an abuse case has not run yet');
  }],
  ['V5.1.3', 1, 'Every input is validated', absent('fuzz', (c) => Boolean(c.fuzz), 'laru security fuzz f-…')],
  ['V5.2.6', 1, 'No server-side request forgery', injected('server-side request forgery')],
  ['V5.3.3', 1, 'Output is encoded against cross-site scripting', zapAlert(/cross site scripting/i)],
  ['V5.3.4', 1, 'Queries are parameterised: no SQL injection', both(injected('SQL injection'), zapAlert(/sql injection/i))],
  ['V7.1.1', 1, 'Credentials and payment data never reach a log', (c, open) => {
    const xs = open('canary-leak').filter((f) => f.message.includes('turns up in the log of'));
    return xs.length ? failing(`${xs.length} sensitive values in a log`) : c.data.canaries.followed.length ? met(`${new Set(c.data.canaries.followed.map((f) => f.field)).size} sensitive fields followed, none in a log`) : unknown('no flow sends a sensitive field yet');
  }],
  ['V7.4.1', 1, 'Errors show a generic message, never the code', (c, open) => {
    const xs = [...open('dast-stacktrace'), ...open('fuzz').filter((f) => f.message.includes('shows its insides'))];
    return xs.length ? failing(`${xs.length} answers show the code`) : traced(c) ? met('no stack trace in what the runs and the fuzzing saw') : unknown('not checked: play a flow');
  }],
  ['V8.3.1', 1, 'Sensitive data never travels in a URL', (c, open) => {
    const xs = [...open('dast-url-secret'), ...open('canary-leak').filter((f) => f.message.includes('turns up in a URL to'))];
    return xs.length ? failing(`${xs.length} sensitive values in a URL`) : traced(c) ? met('none in the URLs the runs saw') : unknown('not checked: play a flow');
  }],
  ['V8.3.4', 2, 'Secrets are stored protected', absent('secret-stored-plain', (c) => Boolean(c.data.hashes), 'laru security hashes <env>')],
  ['V14.2.1', 1, 'No component with a known grave vulnerability', (c) => (!c.audit ? unknown('not checked: laru deps audit') : c.libraries.some((l) => l.grave) ? failing(`${c.libraries.reduce((n, l) => n + l.grave, 0)} libraries with a high or critical vulnerability`) : met('no high or critical vulnerability'))],
  ['V14.2.4', 2, 'Components come from trusted, checked sources', (c, open) => {
    if (!c.supply) return unknown('not checked: laru security supply');
    const xs = open('supply-chain').filter((f) => !c.supply!.issues.some((i) => i.kind === 'license' && i.message === f.message));
    return xs.length ? failing(xs[0].message.slice(0, 200), xs[0]) : met('every lockfile checks what it downloads, no name close to a well-known one');
  }],
  ['V14.3.3', 1, 'Headers do not say what runs or its version', absent('dast-version', traced, 'play a flow')],
  ['V14.4.3', 1, 'A Content-Security-Policy is sent', absent('dast-csp', traced, 'play a flow')],
  ['V14.4.4', 1, 'X-Content-Type-Options: nosniff is sent', absent('dast-nosniff', traced, 'play a flow')],
  ['V14.4.5', 1, 'Strict-Transport-Security is sent', absent('dast-hsts', traced, 'play a flow')],
  ['V14.4.6', 1, 'A Referrer-Policy is sent', absent('dast-referrer', traced, 'play a flow')],
  ['V14.4.7', 1, 'The page cannot be framed by another site', absent('dast-frame', traced, 'play a flow')],
  ['V14.5.3', 1, 'CORS allows only the origins it should', absent('dast-cors', traced, 'play a flow')],
];
export const ASVS_IDS = CATALOGUE.map(([id]) => id);

/** The Architecture's «ASVS» table: each requirement declared by hand, its state, why and until when. */
function declarations(k: Pick<Knowledge, 'pieces'>): Map<string, Row> {
  return new Map(k.pieces.filter((p) => p.type === 'architecture').flatMap((p) => (p.fields.asvs ?? []) as Row[])
    .map((r) => [String(r.requirement ?? '').trim().toUpperCase().replace(/^(?!V)/, 'V'), r] as [string, Row]).filter(([id]) => /^V\d+(?:\.\d+){2}$/.test(id)));
}

/** Every requirement here with its state, by chapter, and the level reached (`today`, YYYY-MM-DD, for the declarations' expiry). */
export function asvsOf(k: Pick<Knowledge, 'pieces'>, c: Omit<SecurityContext, 'asvs' | 'features'>, today = new Date().toISOString().slice(0, 10)): AsvsResult {
  const findings = c.findings, open = (type: string) => findings.filter((f) => f.type === type);
  const said = declarations(k);
  const declared = (id: string, level: 1 | 2 | 3, title: string, chapter: string): AsvsRequirement | undefined => {
    const r = said.get(id);
    if (!r) return undefined;
    const until = String(r.until ?? '').trim(), st = String(r.status ?? 'met').trim();
    const why = `${String(r.why ?? 'declared').trim()}${until ? ` (until ${until})` : ''}`;
    return { id, chapter, level, title, state: until && until < today ? 'expired' : st === 'not-applicable' ? 'not-applicable' : 'declared', why };
  };
  const requirements: AsvsRequirement[] = CATALOGUE.map(([id, level, title, check]) => {
    const chapter = id.split('.')[0], ev = check(c, open);
    // evidence wins over a declaration: a declared requirement Laru sees broken is broken, one it sees met is met
    return (ev.state === 'unknown' && declared(id, level, title, chapter)) || { id, chapter, level, title, ...ev };
  });
  // what is declared beyond what Laru checks counts too: its level as the person wrote it (1 when not said)
  for (const [id, r] of said) if (!ASVS_IDS.includes(id)) {
    const lv = Number(r.level) === 3 ? 3 : Number(r.level) === 2 ? 2 : 1;
    requirements.push(declared(id, lv, 'declared by hand', id.split('.')[0])!);
  }
  const ok = (r: AsvsRequirement) => r.state === 'met' || r.state === 'declared' || r.state === 'not-applicable';
  const level = ([3, 2, 1] as const).find((l) => requirements.some((r) => r.level === l) && requirements.filter((r) => r.level <= l).every(ok)) ?? 0;
  const chapters = [...new Set(requirements.map((r) => r.chapter))].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).map((chapter) => {
    const rs = requirements.filter((r) => r.chapter === chapter);
    return { chapter, met: rs.filter((r) => r.state === 'met').length, failing: rs.filter((r) => r.state === 'failing' || r.state === 'expired').length, unknown: rs.filter((r) => r.state === 'unknown').length, declared: rs.filter((r) => r.state === 'declared' || r.state === 'not-applicable').length };
  });
  return { level, requirements: requirements.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })), chapters };
}

/** The level as lines: reached, by chapter, and each requirement not met. */
export function asvsLines(a: AsvsResult): string[] {
  const out = [`## OWASP ASVS 4.0.3: level ${a.level || 'none'} reached among the ${a.requirements.length} requirements Laru checks or you declared (not the whole standard)`];
  for (const ch of a.chapters) out.push(`- ${ch.chapter} ${ASVS_CHAPTERS[ch.chapter] ?? ''}: ${ch.met} met, ${ch.declared} declared, ${ch.failing} failing, ${ch.unknown} with no evidence`);
  for (const r of a.requirements.filter((x) => x.state === 'failing' || x.state === 'expired' || x.state === 'unknown')) out.push(`  - ${r.id} (L${r.level}) ${r.title}: ${r.state === 'unknown' ? 'no evidence' : r.state}: ${r.why}`);
  out.push('- a requirement Laru cannot check is declared by hand in the Architecture\'s «ASVS» table (requirement, status met or not-applicable, why, until)');
  return out;
}
