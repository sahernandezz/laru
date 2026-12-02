/**
 * Warnings while editing (docs/seguridad-plan.md, 23): before the agent changes a file that handles authentication,
 * cryptography or security configuration (by its path or what it holds), the edit hook says so, with the threats of
 * the model on the service that owns it and the decisions about security, and asks to keep them true in the same task.
 */
import type { Graph } from './graph.ts';
import type { Row } from './knowledge/piece.ts';
import { arrow, elementOf, securityDecisions } from './knowledge/security.ts';
import type { Knowledge } from './knowledge/store.ts';

export type SecurityTouch = 'auth' | 'crypto' | 'config';
// ponytail: by the words of the usual frameworks and libraries (Spring, Express, Django, .NET, Go); a home-made one with other words is not seen
const BY_CONTENT: Array<[SecurityTouch, RegExp]> = [
  ['auth', /\b(?:SecurityFilterChain|EnableWebSecurity|EnableMethodSecurity|PreAuthorize|Secured|RolesAllowed|AuthenticationManager|UserDetailsService|OncePerRequestFilter|permitAll|hasRole|Jwts\b|JwtParser|jsonwebtoken|jwt\.(?:sign|verify|decode)|passport\.(?:use|authenticate)|login_required|IsAuthenticated|AllowAnonymous|\[Authorize|SignInManager|bcrypt|PasswordEncoder|argon2|session\.(?:regenerate|destroy))/],
  ['crypto', /\b(?:MessageDigest|Cipher\.getInstance|SecretKeySpec|KeyGenerator|KeyPairGenerator|SecureRandom|Mac\.getInstance|createHash|createHmac|createCipheriv|randomBytes|hashlib|hmac\.new|Fernet|crypto\/(?:aes|rsa|hmac|sha256)|x509|KeyStore)\b/],
  ['config', /\b(?:CorsConfiguration|allowedOrigins|allowedOriginPatterns|csrf\(\)|CsrfToken|helmet\(|Content-Security-Policy|Strict-Transport-Security|X-Frame-Options|SameSite|httpOnly|ssl-enabled|server\.ssl|TLSv1|cors\(\{|CORS_ALLOWED)/i],
];
const BY_PATH: Array<[SecurityTouch, RegExp]> = [
  ['auth', /(?:^|[/._-])(?:auth\w*|security|jwt|login|oauth\w*|sso|permissions?|acl|rbac)(?:[/._-]|$)/i],
  ['crypto', /(?:^|[/._-])(?:crypto\w*|cipher|encrypt\w*|keystore|tls|ssl)(?:[/._-]|$)/i],
];

/** What of security a file handles, by its path and what it holds. */
export function securityTouch(path: string, src = ''): SecurityTouch[] {
  const out = new Set<SecurityTouch>();
  for (const [t, re] of BY_PATH) if (re.test(path)) out.add(t);
  for (const [t, re] of BY_CONTENT) if (re.test(src)) out.add(t);
  return [...out];
}

const WHAT: Record<SecurityTouch, string> = { auth: 'authentication or authorization', crypto: 'cryptography', config: 'security configuration (CORS, CSRF, headers, TLS)' };
/** The warning for a file that handles security: what it touches, its service's threats, the decisions about security, and what to do. */
export function securityNote(k: Pick<Knowledge, 'pieces'>, g: Graph | null, at: { repo: string; path: string }, touch: SecurityTouch[]): string[] {
  if (!touch.length) return [];
  const owner = g?.ofType('service').filter((s) => s.repo === at.repo).map((s) => ({ s, dir: String(s.attrs?.dir ?? '.') }))
    .filter(({ dir }) => dir === '.' || at.path === dir || at.path.startsWith(`${dir}/`)).sort((a, b) => b.dir.length - a.dir.length)[0]?.s;
  const threats = owner ? k.pieces.filter((p) => p.type === 'architecture').flatMap((p) => ((p.fields.threats ?? []) as Row[]).flatMap((r) => {
    const ends = ((g && elementOf(g, String(r.element ?? ''))) || arrow(String(r.element ?? ''))).split(' -> ');
    return ends.includes(owner.id) ? [`${r.stride} (${r.status || 'open'}): ${String(r.threat ?? '').slice(0, 90)}`] : [];
  })) : [];
  const decisions = securityDecisions(k);
  const out = [`- security: this file handles ${touch.map((t) => WHAT[t]).join(', ')}${owner ? ` in ${owner.id}` : ''}.`];
  if (threats.length) out.push(`  threats of the model on ${owner!.id}: ${threats.slice(0, 4).join('; ')}${threats.length > 4 ? `; and ${threats.length - 4} more` : ''}`);
  if (decisions.length) out.push(`  decisions about security: ${decisions.slice(0, 4).map((d) => `${d.id} «${d.title}»`).join(', ')}${decisions.length > 4 ? ', …' : ''}`);
  out.push(`  If this change alters how ${owner ? 'it' : 'the app'} authenticates, authorizes or protects data, update in this task the threat it affects (its mitigation, status, «Evidence») or the decision, with knowledge_write; security_context${owner ? ` (${owner.id})` : ''} has the rest.`);
  return out;
}
