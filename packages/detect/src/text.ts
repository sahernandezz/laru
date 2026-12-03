/** Small text helpers shared by the detectors. */
import type { Auth, Finding } from './types.ts';

/** Folders of dependencies, builds and tools: never the project's own code. */
export const SKIP_DIR = /(^|\/)(node_modules|dist|build|target|\.git|vendor|coverage|\.next|\.angular|\.nuxt|out|bin|obj|\.idea|\.vscode|\.gradle|\.mvn)\//;

/** Line number (1-based) of a character offset, precomputed once per file. */
export function lineIndex(src: string): (offset: number) => number {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
  return (offset) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** Blanks out comments but keeps offsets, so line numbers stay true. Strings are left alone. */
export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\/|(^|[^:"'`\\])\/\/[^\n]*/g, (m, pre?: string) => {
    const keep = pre ?? '';
    return keep + m.slice(keep.length).replace(/[^\n]/g, ' ');
  });
}

/** What the bracket at `open` encloses, strings skipped, and where it closes (unclosed: the next 400 characters). */
export function enclosed(src: string, open: number): { inner: string; end: number } {
  const o = src[open], c = o === '(' ? ')' : o === '{' ? '}' : o === '<' ? '>' : ']';
  let depth = 0, quote = '';
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === o) depth++;
    else if (ch === c && --depth === 0) return { inner: src.slice(open + 1, i), end: i };
  }
  return { inner: src.slice(open + 1, open + 400), end: src.length };
}

/** A parameter list split at its own commas, never at one inside `<>`, `()`, `{}` or a string. */
export function topLevel(list: string): string[] {
  const out: string[] = [];
  let depth = 0, quote = '', from = 0;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if ('<({['.includes(ch)) depth++;
    else if ('>)}]'.includes(ch)) depth--;
    else if (ch === ',' && depth === 0) { out.push(list.slice(from, i)); from = i + 1; }
  }
  return [...out, list.slice(from)].map((s) => s.trim()).filter(Boolean);
}

/** The status a name stands for, in Spring's `HttpStatus`, JAX-RS's `Status` and the exceptions both throw. */
export const STATUS_NAME: Record<string, number> = {
  OK: 200, CREATED: 201, ACCEPTED: 202, NO_CONTENT: 204, PARTIAL_CONTENT: 206, MOVED_PERMANENTLY: 301, FOUND: 302, SEE_OTHER: 303, NOT_MODIFIED: 304,
  TEMPORARY_REDIRECT: 307, BAD_REQUEST: 400, UNAUTHORIZED: 401, PAYMENT_REQUIRED: 402, FORBIDDEN: 403, NOT_FOUND: 404, METHOD_NOT_ALLOWED: 405,
  NOT_ACCEPTABLE: 406, CONFLICT: 409, GONE: 410, PRECONDITION_FAILED: 412, PAYLOAD_TOO_LARGE: 413, REQUEST_ENTITY_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415, UNPROCESSABLE_ENTITY: 422, LOCKED: 423, TOO_MANY_REQUESTS: 429, INTERNAL_SERVER_ERROR: 500, NOT_IMPLEMENTED: 501,
  BAD_GATEWAY: 502, SERVICE_UNAVAILABLE: 503, GATEWAY_TIMEOUT: 504,
};
/** `NotFoundException`, `BadRequestException`…: what JAX-RS and Nest answer when a handler throws one. */
export const EXCEPTION_STATUS: Record<string, number> = {
  BadRequest: 400, NotAuthorized: 401, Unauthorized: 401, Forbidden: 403, NotFound: 404, NotAllowed: 405, MethodNotAllowed: 405, NotAcceptable: 406,
  Conflict: 409, Gone: 410, PayloadTooLarge: 413, NotSupported: 415, UnsupportedMediaType: 415, UnprocessableEntity: 422, InternalServerError: 500,
  ServerError: 500, ServiceUnavailable: 503,
};

/** Every string literal ("…" or '…') inside a fragment. */
export const strings = (s: string): string[] => [...s.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1] ?? m[2]);

/** `@X("v")` → v; `@X(name = "v")` → v when `name` is one of `names`. A literal only counts in first position. */
export function annotationValue(args: string | undefined, ...names: string[]): string | undefined {
  if (!args) return undefined;
  for (const n of names) {
    const m = args.match(new RegExp(`\\b${n}\\s*=\\s*\\{?\\s*["']([^"']*)["']`));
    if (m) return m[1];
  }
  return args.replace(/^\s*\(\s*/, '').match(/^\{?\s*["']([^"']*)["']/)?.[1];
}

/** Placeholder `{x}`, `:x` and `${x}` path parameters all become `{}` so paths can be compared. */
export const normalizePath = (p: string): string =>
  ('/' + p).replace(/\/+/g, '/').replace(/\$\{[^}]*\}|\{[^}]*\}|:[A-Za-z_]\w*/g, '{}').replace(/(.)\/$/, '$1');

/** A file the importer names relative to its own folder, with `.` and `..` folded: `src/app` and `../lib/x` are `lib/x`. */
export const relativeTo = (dir: string, spec: string): string =>
  `${dir}/${spec}`.split('/').reduce<string[]>((acc, s) => (s === '..' ? acc.slice(0, -1) : s && s !== '.' ? [...acc, s] : acc), []).join('/');

/** MicroProfile / Spring relaxed binding: `stripe.webhook-secret` → `STRIPE_WEBHOOK_SECRET`. */
export const envName = (key: string): string => key.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();

/** The flag SDKs a file may use, by the names of their packages and clients. */
const FLAG_SDK = /launchdarkly|\bldclient|unleash|openfeature|configcat|flagsmith|growthbook/i;
/**
 * A flag read by its key, in each language's casing (`boolVariation`, `BoolVariation`, `bool_variation`): LaunchDarkly's
 * variations, Unleash's isEnabled, OpenFeature's typed values, ConfigCat's getValue, Flagsmith's and GrowthBook's checks.
 * What comes before the key (a context, a type) is skipped; a keyword `flag_key` and a Ruby symbol are keys too.
 */
const FLAG_CALL = /(?:\b(\w+)|\))\s*(?:\?\.|\.|->|::)\s*(?:(?:(?:bool|string|int|float|double|json|number)_?)?variation(?:_?detail)?|is_?enabled\??|enabled\?|(?:get_?|fetch_?)?(?:boolean|bool|string|integer|int|float|double|number|object)_?value(?:_?details)?|get_?value|is_?feature_?enabled|has_?feature|get_?feature_?value|is_?on|on\?|feature_?on\?)(?:_?async)?\s*\(\s*(?:(?:[^"'`()]|\([^()]*\))*?,\s*)?(?:flag_?key\s*[:=]\s*)?(?:["'`]([\w.:/-]+)["'`]|:(\w+))/gi;
/** React's hooks of those SDKs: GrowthBook's, Unleash's, OpenFeature's and LaunchDarkly's. */
const FLAG_HOOK = /\b(?:useFeatureIsOn|useFeatureValue|useFlag|useVariant|use(?:Boolean|String|Number|Object)FlagValue|use(?:Bool|String|Number|Json)Variation)\s*\(\s*["'`]([\w.:/-]+)["'`]/g;

/**
 * The feature flags a file of code reads, in any language: by its key in a flag SDK (a generic method name only counts
 * in a file that names an SDK or on a receiver that says flag, feature or toggle), a Spring `@ConditionalOnProperty`
 * under `feature.`, and the `FEATURE_*` and `FF_*` variables among what the file's detector already found.
 */
export function flagReads(src: string, at: (offset: number) => number, found: Finding[]): Finding[] {
  const sdk = FLAG_SDK.test(src), out = new Map<string, Finding>();
  const add = (name: string, line: number) => out.set(`${name}:${line}`, { kind: 'flag', name, line });
  for (const m of src.matchAll(FLAG_CALL)) if (sdk || /flag|feature|toggle/i.test(m[1] ?? '')) add(m[2] ?? m[3], at(m.index));
  for (const m of src.matchAll(FLAG_HOOK)) add(m[1], at(m.index));
  for (const m of src.matchAll(/@ConditionalOnProperty\s*\(((?:[^()]|\([^()]*\))*)\)/g)) {
    const prefix = /\bprefix\s*=\s*"([^"]*)"/.exec(m[1])?.[1];
    const names = /\b(?:name|value)\s*=\s*(\{[^}]*\}|\[[^\]]*\]|"[^"]*")/.exec(m[1])?.[1] ?? /^\s*(\{[^}]*\}|\[[^\]]*\]|"[^"]*")/.exec(m[1])?.[1] ?? '';
    for (const n of strings(names)) { const key = prefix ? `${prefix.replace(/\.$/, '')}.${n}` : n; if (/^features?\./.test(key)) add(key, at(m.index)); }
  }
  for (const f of found) if (f.kind === 'env-var' && /^(FEATURE|FF)_\w+$/.test(f.name)) add(f.configKey ?? f.name, f.line);
  return [...out.values()];
}

/** A name's words, snake-cased: `JwtAuthGuard` → jwt_auth_guard, `OAuth2PasswordBearer` → o_auth2_password_bearer. */
const words = (seg: string) => seg.replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase();
/**
 * Named for authentication, word by word: `requireAuth`, `passport.authenticate`, `get_current_active_user`, `JwtAuthGuard`,
 * `login_required`, `verify_token`, `jwtauth`; never `authors` nor `authenticity`, nor a `validateLogin` before the login itself.
 */
const AUTH_WORDS = /(?:^|_)(?:[a-z\d]*auth[nz]?\d*|authenticat[a-z]*|authori[sz][a-z]*|jwt[a-z\d]*|bearer|passport|protect(?:ed)?|login_required|requires?_login|logged_in|signed_in|current(?:_[a-z\d]+)*_user|(?:require|ensure|is)_(?:user|admin|staff)|(?:verify|validate|check|require)_token|api_?key)(?:_|$)/;
/** What a name ends in when it is a router, a handler or a shape named after auth, not a guard: `authRoutes`, `authController`, `AuthPayload`. */
const NOT_GUARD_END = /(?:^|_)(?:routes?|routers?|controllers?|validations?|validators?|schemas?|payloads?|forms?|requests?|dtos?)$/;
/** Named so and asking nothing: passport's setup on every request and its login itself (`local`), Rails' and Express's CSRF filters */
const NOT_GUARD = /passport\.(?:initialize|session)\b|passport\.authenticate\(\s*['"]local['"]|verify_authenticity_token|protect_from_forgery|csrf/i;
/** Named for a role, a permission or a scope, or a call that names them (`authorize('admin')`, `restrictTo('admin')`, `can('refund')`): what it is given are those roles. */
const ROLE = /(?:^|_)(?:roles?|permissions?|scopes?|authorit(?:y|ies))(?:_|$)|^(?:authori[sz]e|restrict_to|allow(?:_only)?|can)$/;
/** A dotted name: `passport.authenticate`, `middleware::from_fn`, `Auth\\Guard` */
const NAME = /[A-Za-z_$][\w$]*(?:(?:\.|::|\\)[A-Za-z_$][\w$]*)*/g;
/** Strings blanked, offsets kept: names inside them are no guard's */
const blank = (e: string) => e.replace(/(["'`])(?:\\.|(?!\1)[\s\S])*\1/g, (m) => m[0] + ' '.repeat(m.length - 2) + m[0]);
const segments = (name: string) => name.split(/\.|::|\\/).map(words);

/** A name a guard has: one of its words says auth, and none of its parts is a router's, a controller's or a payload's. */
export const namedForAuth = (name: string): boolean => { const w = segments(name); return !w.some((x) => NOT_GUARD_END.test(x)) && w.some((x) => AUTH_WORDS.test(x)); };

/**
 * What the middlewares, dependencies or guards named where a route is registered ask of its caller: the roles a
 * role-named call is given (`requireRole('admin')`, `authorize('admin')`, `requireRole(Role.Admin)`), else a signed-in
 * caller when one is named for authentication or for roles it names no literal of.
 */
export function authOfNames(exprs: string[]): Auth | undefined {
  let out: Auth | undefined;
  for (const e of exprs) {
    if (NOT_GUARD.test(e)) continue;
    const b = blank(e);
    for (const t of b.matchAll(NAME)) {
      const w = segments(t[0]), end = t.index + t[0].length, open = /^\s*\(/.test(b.slice(end)) ? b.indexOf('(', end) : -1;
      if (w.some((x) => NOT_GUARD_END.test(x))) continue;
      // a role-named call or guard, never an object's key (`{ role: … }`) nor passport's strategy
      if (ROLE.test(w.at(-1)!) && !t[0].startsWith('passport.') && (open >= 0 || b.trim().replace(/[!?]$/, '') === t[0])) {
        const inner = open >= 0 ? enclosed(e, open).inner : '', said = strings(inner);
        const roles = said.length ? said : [...inner.matchAll(/\b\w*Roles?\.(\w+)/g)].map((m) => m[1]);
        if (roles.length) out = { need: 'roles', roles: [...(out?.roles ?? []), ...roles], via: out?.need === 'roles' ? out.via : t[0] };
        else out ??= { need: 'required', via: t[0] };
      } else if (w.some((x) => AUTH_WORDS.test(x))) out ??= { need: 'required', via: t[0] };
    }
  }
  return out;
}

/** Where the innermost bracket around an offset opens, or -1 at the top. */
export function opener(src: string, at: number, o: '(' | '{'): number {
  const c = o === '(' ? ')' : '}';
  for (let i = at - 1, depth = 0; i >= 0; i--) {
    if (src[i] === c) depth++;
    else if (src[i] === o && depth-- === 0) return i;
  }
  return -1;
}
