/**
 * Secrets written in the code: a provider's key (AWS, GitHub, GitLab, Slack, Stripe, Google, SendGrid, OpenAI…), a
 * private key, a signed token, credentials in a URL, or a password or a token written by hand in a configuration file.
 * In every language: it reads the text of each file the reference branch tracks, once per blob. The value is never kept
 * nor said: what is kept is the rule, where, and a fingerprint (a hash of the value) so an accepted finding stays
 * accepted when its line moves.
 */
import { sha1, cacheOf } from './cache.ts';
import { loadExtraction } from './extract.ts';
import { gitOf } from './folder.ts';
import { readBlobs } from './git.ts';
import type { Workspace } from './workspace.ts';

export interface SecretHit { repo: string; file: string; line: number; rule: string; fingerprint: string; test: boolean }

/** Each provider's key by its own shape: what it looks like says what it is. */
const RULES: Array<[string, RegExp]> = [
  ['private-key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/],
  ['aws-access-key', /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/],
  ['github-token', /\b((?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['gitlab-token', /\b(glpat-[A-Za-z0-9_-]{20})\b/],
  ['slack-token', /\b(xox[baprs]-[A-Za-z0-9-]{10,})/],
  ['stripe-key', /\b((?:sk|rk)_live_[A-Za-z0-9]{20,})/],
  ['google-api-key', /\b(AIza[0-9A-Za-z_-]{35})\b/],
  ['sendgrid-key', /\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})\b/],
  ['openai-key', /\b(sk-(?:proj-)?[A-Za-z0-9_-]{40,})/],
  ['jwt', /\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/],
  // a URL with a password, unless it points at this machine or at a service of a compose (a local env's own)
  ['url-credentials', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:([^\s@/'"${}<>]{3,})@((?:[\w-]+\.)+[a-z]{2,}|\d+\.\d+\.\d+\.\d+)/i],
];
/** In a configuration file: a key that names a secret with a literal value, not a reference to where it lives. */
const CONFIG_FILE = /(^|\/)(\.env(\.[\w-]+)?|[\w.-]+\.(properties|ya?ml|json|ini|toml|conf|cfg|xml|tfvars))$/i;
const CONFIG_SECRET = /(?:^|[\s,{;"'])(?:[\w.-]*?(?:password|passwd|pwd|secret|token|api[_-]?key|client[_-]?secret|private[_-]?key)[\w.-]*)["']?\s*[:=]\s*["']?([^\s"']{8,})/i;
/**
 * In code, where names alone are too noisy: a name that says secret given a long key written as a literal (hex or base64,
 * 32 characters or more), as `private static final String SECRET_KEY = "404E63…"`; a short password is left to the config rule.
 */
const CODE_SECRET = /(?:^|[^\w])[\w.-]*?(?:secret|passw(?:or)?d|token|api[_-]?key|private[_-]?key|signing[_-]?key)[\w-]*["']?\s*(?::\s*\w[\w<>[\]|.]*\s*)?(?::=|=|:)\s*[rbf]?["'`]([A-Za-z0-9+/=_-]{32,})["'`]/i;
/** What a key looks like, never a path or a name: hex, or upper and lower case with digits, with a letter and a digit. */
const keyLike = (v: string) => /[A-Za-z]/.test(v) && /\d/.test(v) && (/^[0-9a-f]+$/i.test(v) || (/[A-Z]/.test(v) && /[a-z]/.test(v) && !v.startsWith('/')));
/** A value that says it is not a real one: a reference, a placeholder, an example. */
const PLACEHOLDER = /^(\$|%|<|\{\{|\*+$|x+$|change.?me|example|sample|dummy|fake|test|your[_-]|replace|placeholder|password$|secret$|null$|none$|true$|false$)|\$\{|\{\{|^[a-z]+(\.[a-z]+)+$/i;
const NOT_TEXT = /\.(png|jpe?g|gif|ico|webp|svg|pdf|zip|gz|tgz|jar|war|class|so|dylib|dll|exe|woff2?|ttf|otf|eot|mp[34]|mov|lock)$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|uv\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock|packages\.lock\.json)$|\.min\.(js|css)$|(^|\/)(vendor|node_modules|dist)\//i;
const TEST_PATH = /(^|\/)(tests?|spec|__tests__|__mocks__|fixtures?|testdata|test-data|examples?|samples?|mocks?)\/|(^|\/)[^/]*[._-](test|spec)\.\w+$|(^|\/)test_[^/]+$|(^|\/)[^/]*Tests?\.\w+$/i;
const RULES_VERSION = 'secrets-2'; // 2: a long key written as a literal in code (code-secret)

/** The secrets one file's text holds: rule, line and fingerprint, never the value. */
export function secretsIn(path: string, text: string): Array<{ rule: string; line: number; fingerprint: string }> {
  if (text.includes('\0')) return [];
  const out: Array<{ rule: string; line: number; fingerprint: string }> = [];
  const config = CONFIG_FILE.test(path), test = TEST_PATH.test(path);
  text.split('\n').forEach((l, i) => {
    if (l.length > 2000) return;
    for (const [rule, re] of RULES) {
      const m = re.exec(l);
      if (m && !PLACEHOLDER.test(m[1] ?? '')) { out.push({ rule, line: i + 1, fingerprint: sha1(m[1] ?? m[0]).slice(0, 10) }); return; }
    }
    const c = config ? CONFIG_SECRET.exec(l) : null;
    if (c && !PLACEHOLDER.test(c[1]) && /[A-Za-z]/.test(c[1]) && /[\d\W_]/.test(c[1])) { out.push({ rule: 'config-secret', line: i + 1, fingerprint: sha1(c[1]).slice(0, 10) }); return; }
    const k = config || test ? null : CODE_SECRET.exec(l);
    if (k && !PLACEHOLDER.test(k[1]) && keyLike(k[1])) out.push({ rule: 'code-secret', line: i + 1, fingerprint: sha1(k[1]).slice(0, 10) });
  });
  return out;
}

/** Every secret written in the files the reference branch of each project tracks; each blob read once, ever. */
export async function scanSecrets(ws: Workspace): Promise<SecretHit[]> {
  const index = cacheOf<Array<{ rule: string; line: number; fingerprint: string }>>(ws, 'secrets');
  const out: SecretHit[] = [];
  for (const r of ws.repos) {
    const ex = loadExtraction(ws, r.name), checkout = ws.checkouts?.[r.name];
    if (!ex || !checkout) continue;
    const files = Object.entries(ex.tree).filter(([p]) => !NOT_TEXT.test(p));
    const todo = files.filter(([, blob]) => !index.get(blob, RULES_VERSION));
    const read = todo.length ? await readBlobs(checkout, [...new Set(todo.map(([, b]) => b))], gitOf(ws, r.name).env) : new Map<string, string>();
    for (const [path, blob] of todo) { const text = read.get(blob); if (text !== undefined) index.set(blob, RULES_VERSION, text.length > 1_000_000 ? [] : secretsIn(path, text)); }
    for (const [path, blob] of files) for (const h of index.get(blob, RULES_VERSION) ?? []) out.push({ repo: r.name, file: path, ...h, test: TEST_PATH.test(path) });
  }
  index.save();
  return out;
}
