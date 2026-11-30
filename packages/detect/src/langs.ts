/**
 * What the code of every other language says of the system, as Java's and JavaScript's do: the endpoints it serves
 * (method, path, handler), the tables it maps, the topics it publishes or consumes, the HTTP calls it makes and the
 * environment variables it reads. Python (Flask, FastAPI, Django), Go (net/http, Gin, Echo, Chi), .NET (ASP.NET Core
 * controllers and minimal APIs, EF Core), Ruby (Rails, Sinatra, ActiveRecord), PHP (Laravel, Symfony, Eloquent,
 * Doctrine) and Rust (Axum, Actix, Rocket, Diesel). Read as text, by the framework's usual shapes.
 */
import type { Auth, Finding } from './types.ts';
import { authOfNames, enclosed, flagReads, lineIndex, namedForAuth, opener, relativeTo, strings, topLevel } from './text.ts';

/** A path from its parts: `/api` and `refunds/{id}` are `/api/refunds/{id}`. */
const join = (...parts: Array<string | undefined>) => '/' + parts.map((p) => (p ?? '').replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
/** Each framework's parameter as `{name}`: Flask's and Django's `<int:id>`, Rocket's `<id>`, ASP.NET's `{id:int}`. */
const params = (p: string) => p.replace(/<(?:\w+:)?(\w+)>/g, '{$1}').replace(/\{(\w+):[^}]+\}/g, '{$1}').replace(/\{\*?(\w+)\??\}/g, '{$1}');
/** An HTTP call to an absolute address: its method, its path and the address it goes to. */
const call = (method: string, url: string, line: number): Finding => ({ kind: 'outbound', method: method.toUpperCase(), path: (/^https?:\/\/[^/]+(\/[^?#]*)?/.exec(url)?.[1] ?? '/'), url, relative: false, line });
const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
/** A model's table as its ORM names it by default: `Refund` → `refunds`, `Category` → `categories`. */
const plural = (s: string) => (/[^aeiou]y$/.test(s) ? `${s.slice(0, -1)}ies` : /(s|x|z|ch|sh)$/.test(s) ? `${s}es` : `${s}s`);
const TEST = /(^|\/)(tests?|spec|__tests__)\/|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|Tests?\.(cs|php)$|_spec\.rb$/;

interface Out { out: Finding[]; at: (i: number) => number }
const start = (src: string): Out => ({ out: [], at: lineIndex(src) });
/** What a file says, with the feature flags it reads. */
const done = (o: Out, src: string) => [...o.out, ...flagReads(src, o.at, o.out)];
/** Each variable a pattern names (its first group that matched). */
const env = (o: Out, src: string, re: RegExp) => { for (const m of src.matchAll(re)) { const name = m.slice(1).find(Boolean); if (name) o.out.push({ kind: 'env-var', name, via: 'getenv', line: o.at(m.index) }); } };
/** Each class of a Python or Ruby file with its bases and its body, up to the next class. */
const classes = (src: string, head: RegExp) => { const all = [...src.matchAll(head)]; return all.map((m, i) => ({ name: m[1], bases: m[2] ?? '', body: src.slice(m.index, all[i + 1]?.index ?? src.length), index: m.index })); };
const topics = (o: Out, src: string, re: RegExp, op: 'publishes' | 'consumes') => { for (const m of src.matchAll(re)) o.out.push({ kind: 'topic', name: m[1], op, line: o.at(m.index) }); };

/** The decorator lines right above an offset at the start of a line: those written over a route's own. */
const above = (src: string, at: number) => { const lines = src.slice(0, at).split('\n').slice(0, -1); let i = lines.length; while (i > 0 && /^[ \t]*@/.test(lines[i - 1])) i--; return lines.slice(i).join('\n'); };
const ROUTE_DECORATOR = /^[ \t]*@\w+\.(?:route|api_route|get|post|put|patch|delete)\(/m;
/** Django REST framework's permission classes: AllowAny lets anyone in, IsAdminUser asks for staff, IsAuthenticated for a signed-in caller. */
const drfAuth = (list: string): Auth | undefined => /\bAllowAny\b/.test(list) ? { need: 'none', via: 'AllowAny' } : /\bIsAdminUser\b/.test(list) ? { need: 'roles', roles: ['admin'], via: 'IsAdminUser' } : authOfNames(topLevel(list.replace(/^\s*[[(]|[\])]\s*$/g, '')));
/**
 * What Python asks of a route's caller, from its decorators and its signature: Flask's and Django's `@login_required`,
 * `@permission_required('shop.add_refund')`, DRF's `@permission_classes`, FastAPI's `Depends(get_current_user)` and the
 * scopes of a `Security(…)`.
 */
function pyAuth(text: string): Auth | undefined {
  const scopes = strings(/\bSecurity\([^)]*?scopes\s*=\s*\[([^\]]*)\]/.exec(text)?.[1] ?? '');
  if (scopes.length) return { need: 'roles', roles: scopes, via: 'Security' };
  const drf = /@permission_classes\(\s*([[(][^\n]*?[\])])\s*\)/.exec(text);
  if (drf) return drfAuth(drf[1]);
  const decorators = [...text.matchAll(/^[ \t]*@([\w.]+(?:\([^\n]*\))?)/gm)].filter((m) => !ROUTE_DECORATOR.test(m[0])).map((m) => m[1]);
  // the whole dependency, so what a role-named one is given stays: `Depends(require_role("admin"))`
  return authOfNames([...decorators, ...[...text.matchAll(/\b(?:Depends|Security)\(/g)].map((m) => enclosed(text, m.index + m[0].length - 1).inner)]);
}

/** Where a span that starts at `from` ends: at the bracket that closes one opened before it, or at `stop` outside any; strings (and `//`, `/* *\/` comments) skipped. */
function spanEnd(src: string, from: number, quotes: string, stop?: string, comments = true): number {
  let depth = 0;
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (quotes.includes(c)) { for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++; }
    else if (comments && c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) i = src[i + 1] === '/' ? (src.indexOf('\n', i) + 1 || src.length) - 1 : (src.indexOf('*/', i + 2) + 1 || src.length);
    else if (c === stop && !depth) return i;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth < 0) return i;
  }
  return src.length;
}
/** A part of a file whose routes are served under a prefix (a Chi `Route`, a Laravel group, a router Axum nests), and where that is said. */
interface Span { from: number; to: number; prefix: string; at: number }
/** The prefixes a place of a file is served under: its innermost span's, after the ones of where that span is said. */
function prefixesAt(spans: Span[], i: number, depth = 0): string[] {
  const inside = spans.filter((s) => s.from <= i && i < s.to);
  if (!inside.length || depth > 8) return [''];
  const inner = Math.max(...inside.map((s) => s.from));
  return inside.filter((s) => s.from === inner).flatMap((s) => prefixesAt(spans, s.at, depth + 1).map((p) => join(p, s.prefix)));
}

export function detectPython(path: string, src: string): Finding[] {
  if (TEST.test(path)) return [];
  const o = start(src);
  // a Blueprint's or an APIRouter's prefix, by the name it was given here, and what an APIRouter's dependencies ask of all its routes
  const routers = [...src.matchAll(/^(\w+)\s*=\s*(?:Blueprint|APIRouter)\(([^)]*)\)/gm)];
  const prefix = new Map(routers.map((m) => [m[1], /(?:url_prefix|prefix)\s*=\s*["']([^"']*)["']/.exec(m[2])?.[1] ?? '']));
  const shared = new Map(routers.map((m) => [m[1], pyAuth(m[2])]));
  // a Blueprint's own url_prefix is what a register_blueprint with one replaces
  const blueprints = new Set(routers.filter((m) => /=\s*Blueprint\(/.test(m[0])).map((m) => m[1]));
  for (const m of src.matchAll(/^[ \t]*@(\w+)\.(route|api_route|get|post|put|patch|delete)\(\s*["']([^"']*)["']([^)]*)\)[^\n]*\n(?:[ \t]*@[^\n]*\n)*[ \t]*(?:async\s+)?def\s+(\w+)/gm)) {
    const [, obj, verb, p, rest, fn] = m;
    const listed = [.../methods\s*=\s*\[([^\]]*)\]/.exec(rest)?.[1].matchAll(/["'](\w+)["']/g) ?? []].map((x) => x[1].toUpperCase());
    const open = src.indexOf('(', m.index + m[0].length);
    const auth = pyAuth(`${above(src, m.index)}\n${m[0]}${open >= 0 ? enclosed(src, open).inner : ''}`) ?? shared.get(obj);
    for (const method of verb === 'route' || verb === 'api_route' ? (listed.length ? listed : ['GET']) : [verb.toUpperCase()]) o.out.push({ kind: 'endpoint', method, path: params(join(prefix.get(obj), p)), line: o.at(m.index), symbol: fn, source: 'code', ...(auth ? { auth } : {}), ...(prefix.has(obj) ? { router: obj } : {}), ...(blueprints.has(obj) && prefix.get(obj) ? { base: params(join(prefix.get(obj))) } : {}) });
  }
  // Django's views, which urls.py routes from another file: what each function or class asks, by its name
  for (const m of src.matchAll(/^(?:async\s+)?def\s+(\w+)/gm)) {
    const decorators = above(src, m.index), auth = ROUTE_DECORATOR.test(decorators) ? undefined : pyAuth(decorators);
    if (auth) o.out.push({ kind: 'guard', symbol: m[1], auth, line: o.at(m.index) });
  }
  for (const c of classes(src, /^class\s+(\w+)\(([^)]*)\):/gm)) {
    const perms = /^\s+permission_classes\s*=\s*([[(][^\n]*)/m.exec(c.body)?.[1], needs = /^\s+permission_required\s*=\s*([^\n]+)/m.exec(c.body)?.[1];
    const auth = perms ? drfAuth(perms) : /\bPermissionRequiredMixin\b/.test(c.bases) && needs ? { need: 'roles' as const, roles: strings(needs), via: 'PermissionRequiredMixin' }
      : /\bLoginRequiredMixin\b/.test(c.bases) ? { need: 'required' as const, via: 'LoginRequiredMixin' } : pyAuth(above(src, c.index));
    if (auth) o.out.push({ kind: 'guard', symbol: c.name, auth, line: o.at(c.index) });
  }
  // FastAPI's include_router and Flask's register_blueprint: the router it mounts, by its variable and the file its import names,
  // under the prefix it gives (and the one of the router it is mounted on); the core adds it to that file's routes. Flask's
  // url_prefix replaces the blueprint's own.
  const dir = path.split('/').slice(0, -1);
  const mod = (ref: string) => { const dots = /^\.*/.exec(ref)![0].length, rest = ref.slice(dots).split('.').filter(Boolean); return (dots ? [...dir.slice(0, dir.length - dots + 1), ...rest] : rest).join('/'); };
  // a name imported here → the file it is (`a/b`), or the file it is a name of (`a/b#x`), where it is imported: also inside a
  // function (Flask's application factory imports each blueprint right before it registers it), the last one before a place
  const binds: Array<{ name: string; at: number; ref: string }> = [];
  for (const m of src.matchAll(/^[ \t]*from\s+(\.*[\w.]*)\s+import\s+\(?([^)\n]+)/gm)) for (const part of m[2].split(',')) { const [name, alias] = part.trim().split(/\s+as\s+/); if (/^\w+$/.test(name)) binds.push({ name: alias ?? name, at: m.index, ref: `${mod(m[1])}#${name}` }); }
  for (const m of src.matchAll(/^[ \t]*import\s+([\w.]+)(?:\s+as\s+(\w+))?/gm)) binds.push({ name: m[2] ?? m[1].split('.')[0], at: m.index, ref: m[2] ? mod(m[1]) : m[1].split('.')[0] });
  const boundAt = (name: string, at: number) => { const all = binds.filter((b) => b.name === name); return (all.findLast((b) => b.at < at) ?? all.at(-1))?.ref; };
  for (const m of src.matchAll(/\b(\w+)\.(?:include_router|register_blueprint)\(\s*(?:(?:router|blueprint)\s*=\s*)?([\w.]+)/g)) {
    const parts = m[2].split('.'), last = parts.pop()!, b = boundAt(parts[0] ?? last, m.index);
    // `refunds.router`: a name of the file its first part is; `orders_router` alone: the name it was imported as, or one of this file
    const [module, router]: [string | undefined, string] = parts.length ? [[b?.replace('#', '/') ?? parts[0], ...parts.slice(1)].join('/').replace(/^\/+/, ''), last] : b?.includes('#') ? (b.split('#') as [string, string]) : [undefined, last];
    const args = src.slice(m.index + m[0].length, spanEnd(src, m.index + m[0].length, `"'`, undefined, false));
    const given = /\b(url_)?prefix\s*=\s*["']([^"']*)["']/.exec(args);
    // a blueprint registered on another says the part of the prefix its parent's own url_prefix gives: one that replaces that one takes it off
    const base = blueprints.has(m[1]) && prefix.get(m[1]) ? { base: params(join(prefix.get(m[1]))) } : {};
    o.out.push({ kind: 'mount', prefix: params(join(prefix.get(m[1]), given?.[2])), ...base, router, ...(module !== undefined ? { module } : {}), on: m[1], line: o.at(m.index), ...(given?.[1] ? { replaces: true } : {}) });
  }
  // Django's urls.py: each path to a view, every one mountable as the file's (`*`); an include("shop.urls") mounts that urls.py under its path
  if (/(^|\/)urls\.py$/.test(path)) for (const m of src.matchAll(/\b(?:re_)?path\(\s*r?["']([^"']*)["']\s*,\s*([\w.]+)(?:\(\s*\(?\s*["']([\w.]+)["'])?/g)) {
    const at = params(join(m[1].replace(/^\^|\$$/g, '')));
    if (m[2] !== 'include') o.out.push({ kind: 'endpoint', method: 'ANY', path: at, line: o.at(m.index), symbol: m[2], source: 'code', router: '*' });
    else if (m[3]) o.out.push({ kind: 'mount', prefix: at, router: '*', module: m[3].replace(/\./g, '/'), on: '*', line: o.at(m.index) });
  }
  // SQLAlchemy's __tablename__; Django's model: its Meta's db_table, else `<app>_<model>`
  const app = path.split('/').slice(-2, -1)[0] === 'models' ? path.split('/').slice(-3, -2)[0] : path.split('/').slice(-2, -1)[0];
  for (const c of classes(src, /^class\s+(\w+)\(([^)]*)\):/gm)) {
    const name = /__tablename__\s*=\s*["']([^"']+)["']/.exec(c.body)?.[1] ?? (/\bModel\b/.test(c.bases) && /(^|\/)models(\.py|\/[^/]+\.py)$/.test(path) && /models\.Model/.test(src) ? /db_table\s*=\s*["']([^"']+)["']/.exec(c.body)?.[1] ?? `${app}_${c.name.toLowerCase()}` : undefined);
    if (name) o.out.push({ kind: 'table', name, op: 'maps', line: o.at(c.index), symbol: c.name });
  }
  env(o, src, /os\.(?:environ\[\s*["']([A-Z_][A-Z0-9_]*)["']\s*\]|environ\.get\(\s*["']([A-Z_][A-Z0-9_]*)["']|getenv\(\s*["']([A-Z_][A-Z0-9_]*)["'])/g);
  topics(o, src, /\.(?:send|produce)\(\s*["']([\w.-]+)["']/g, 'publishes');
  topics(o, src, /KafkaConsumer\(\s*["']([\w.-]+)["']/g, 'consumes');
  topics(o, src, /\.subscribe\(\s*\[\s*["']([\w.-]+)["']/g, 'consumes');
  for (const m of src.matchAll(/\b(?:requests|httpx|session|client|aiohttp)\.(get|post|put|patch|delete)\(\s*f?["'](https?:\/\/[^"'{]+)/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  return done(o, src);
}

export function detectGo(path: string, src: string): Finding[] {
  if (/_test\.go$/.test(path)) return [];
  const o = start(src);
  // a main that serves with net/http alone is a service too: the core makes its module (its go.mod's folder) the root
  const serves = /^package\s+main\b/m.test(src) && !/(^|\/)(_?examples?|testdata)\//.test(path) ? /\.ListenAndServe(?:TLS)?\(/.exec(src) : null;
  if (serves) o.out.push({ kind: 'service-root', tech: 'go', line: o.at(serves.index) });
  // a group's prefix, after the one it was made from (`v1 := api.Group("/v1")`), and the middlewares that ask for a caller: a
  // group's own and its parent's (`e.Group("/admin", middleware.JWT(key))`), and what `.Use` adds to what a router serves after it
  // a `.Use` in a closure (Chi's `r.Group(func(r chi.Router) {…})`, `r.Route("/x", …)`) rules only the routes inside it
  // the function each place is in: the last one started before it (gofmt's body ends at the first `}` that starts a line; a one-liner's,
  // before); a method by its receiver's type (`Refunds.Routes`: two types of a package may each have a `Routes`), with its receiver's name
  const funcs = [...src.matchAll(/^func\s+(?:\(\s*(?:(\w+)\s+)?\*?(\w+)(?:\[[^\]]*\])?\s*\)\s*)?(\w+)/gm)].map((m) => ({ name: m[2] ? `${m[2]}.${m[3]}` : m[3], self: m[1], type: m[2], from: m.index, to: src.indexOf('\n}', m.index) + 1 || src.length }));
  const funcAt = (i: number) => funcs.findLast((f) => f.from <= i && i < f.to);
  // a group's prefix is its function's: a parameter of another function named as it is not that group (`setup(api)`, `func setup(api …)`)
  const prefix = new Map<string, string>(), guards: Array<{ recv: string; at: number; end: number; auth: Auth }> = [];
  const scoped = (name: string, at: number) => `${funcAt(at)?.name ?? ''} ${name}`, pre = (name: string, at: number) => prefix.get(scoped(name, at)) ?? prefix.get(` ${name}`);
  const guardOf = (recv: string, at: number) => guards.findLast((x) => x.recv === recv && x.at < at && at < x.end)?.auth;
  for (const m of src.matchAll(/(\w+)\s*:?=\s*(\w+)\.Group\(\s*"([^"]*)"|\b(\w+)\.Use\(/g)) {
    const args = topLevel(enclosed(src, m.index + m[0].indexOf('(')).inner);
    if (m[1]) prefix.set(scoped(m[1], m.index), join(pre(m[2], m.index), m[3]));
    const auth = m[1] ? authOfNames(args.slice(1)) ?? guardOf(m[2], m.index) : authOfNames(args);
    const block = opener(src, m.index, '{');
    if (auth) guards.push({ recv: m[1] ?? m[4], at: m.index, end: block < 0 ? src.length : enclosed(src, block).end, auth });
  }
  // Chi's r.Route("/x", func(r chi.Router) { … }): what its function routes is under /x, and under the Route it is in
  const spans = [...src.matchAll(/\.Route\(\s*"([^"]*)"\s*,\s*func\s*\([^)]*\)\s*\{/g)].map((m) => ({ from: m.index + m[0].length, to: spanEnd(src, m.index + m[0].length, '"`'), prefix: m[1], at: m.index }));
  // a function's routes are mounted where it is called with a router (`api.Register(v1)`, a Gin or Echo group), where its router
  // is mounted (`r.Mount("/refunds", refunds.Routes())`) and where it is a Route's (`r.Route("/admin", admin.Routes)`): the core
  // puts them under that prefix, by its package (the path its import names, or this folder: the same package's)
  const dir = path.split('/').slice(0, -1).join('/'), imports = new Map<string, string>();
  for (const m of src.matchAll(/^import\s*\(([^)]*)\)|^import\s+((?:\w+\s+)?"[^"\n]+")/gm)) for (const x of (m[1] ?? m[2]).matchAll(/(?:(\w+)\s+)?"([^"\n]+)"/g)) imports.set(x[1] ?? x[2].split('/').filter((seg) => !/^v\d+$/.test(seg)).pop()!, x[2]);
  // the type a receiver is, and its package: a literal (`usersResource{}`, `&refunds.Handler{}`), a constructor's (`refunds.NewHandler(db)`
  // makes a Handler), the enclosing method's own receiver, or what a variable was made from before (`h := refunds.NewHandler(db)`)
  const typeOf = (x: string, at: number, depth = 0): { pkg?: string; type: string } | undefined => {
    const made = /^\(?&?(?:(\w+)\.)?(\w+)\s*\{[^{}]*\}\)?$/.exec(x) ?? /^(?:(\w+)\.)?New(\w+)\s*\((?:[^()]|\([^()]*\))*\)$/.exec(x);
    if (made) return made[1] && !imports.has(made[1]) ? undefined : { pkg: made[1] && imports.get(made[1]), type: made[2] };
    const fn = funcAt(at);
    if (!/^\w+$/.test(x) || depth > 2) return undefined;
    if (fn?.self === x) return { type: fn.type };
    const set = [...src.matchAll(new RegExp(`\\b${x}(?:\\s*,\\s*\\w+)*\\s*:?=\\s*([^\\n;]+)`, 'g'))].findLast((a) => a.index < at);
    return set ? typeOf(set[1].trim(), set.index, depth + 1) : undefined;
  };
  // `refunds.Routes()`, `adminRoutes`: a function of the package its first name imports, or of this one; `h.Routes()`,
  // `refunds.NewHandler(db).Routes()`: a method of its receiver's type, never one by its name alone (when its type is unknown, nothing)
  const mounted = (at: number, under: string[], expr: string) => {
    const end = /(\w+)\s*(?:\((?:[^()]|\([^()]*\))*\))?\s*$/.exec(expr), on = funcAt(at)?.name, head = end ? expr.slice(0, end.index).replace(/\s*\.\s*$/, '') : '';
    const t = !end || !on ? undefined : !head ? { module: dir, router: end[1] } : imports.has(head) ? { module: imports.get(head)!, router: end[1] }
      : ((r) => r && { module: r.pkg ?? dir, router: `${r.type}.${end[1]}` })(typeOf(head, at));
    if (t && on) for (const prefix of under) o.out.push({ kind: 'mount', prefix, ...t, on, line: o.at(at) });
  };
  const made = new Set([...src.matchAll(/(\w+)\s*:?=\s*(?:gin\.(?:Default|New)|chi\.NewRouter|echo\.New|http\.NewServeMux|mux\.NewRouter)\(/g)].map((m) => m[1]));
  const routers = new Set([...made, ...[...prefix.keys()].map((k) => k.split(' ')[1]), ...[...src.matchAll(/[(,]\s*(\w+)\s+\*?(?:gin\.(?:RouterGroup|Engine|IRouter|IRoutes)|chi\.(?:Router|Mux)|echo\.(?:Echo|Group)|http\.ServeMux|mux\.Router)\b/g)].map((m) => m[1])]);
  for (const m of src.matchAll(/\b(\w+)\.(Mount|Route)\(\s*"([^"]*)"\s*,/g)) {
    const arg = topLevel(enclosed(src, m.index + m[0].indexOf('(')).inner)[1] ?? '', under = prefixesAt(spans, m.index).map((p) => join(p, pre(m[1], m.index), m[3]));
    if (/^func\b/.test(arg)) continue;
    // a router made here takes the prefix itself; one a variable holds is mounted as what made it (`sub := refunds.Routes()`)
    if (m[2] === 'Mount' && made.has(arg)) prefix.set(scoped(arg, m.index), join(pre(m[1], m.index), m[3]));
    else mounted(m.index, under, /^\w+$/.test(arg) ? new RegExp(`\\b${arg}\\s*:?=\\s*([^\\n;]+)`).exec(src)?.[1].trim() ?? arg : arg);
  }
  // also a group made right there: `refunds.Register(r.Group("/refunds"))`
  for (const m of src.matchAll(/\b(?:(\w+)\.)?(\w+)\(\s*(\w+)(?:\.Group\(\s*"([^"]*)"[^()]*\))?\s*[,)]/g)) {
    if (!routers.has(m[3]) || (m[1] && routers.has(m[1])) || /\bfunc\s+(?:\([^)]*\)\s*)?$/.test(src.slice(Math.max(0, m.index - 80), m.index))) continue;
    mounted(m.index, prefixesAt(spans, m.index).map((p) => join(p, pre(m[3], m.index), m[4])), m[0].slice(0, m[0].indexOf('(')));
  }
  // Echo takes the handler first and its middlewares after it; Gin, Chi and net/http, the handler last
  const echo = /labstack\/echo/.test(src);
  for (const m of src.matchAll(/\b(\w+)(?:\.With\(((?:[^()]|\([^()]*\))*)\))?\.(GET|POST|PUT|PATCH|DELETE|Any|Get|Post|Put|Patch|Delete|HandleFunc|Handle)\(\s*"([^"]*)"\s*,/g)) {
    const [, obj, withs, verb, raw] = m;
    // Go 1.22's mux takes the method in its pattern: "GET /refunds/{id}"; an address (`http.Get("https://…")`) is a call, not a route
    const own = /^([A-Z]+)\s+(\/.*)$/.exec(raw);
    if (!own && !raw.startsWith('/')) continue;
    const method = /^Handle/.test(verb) ? own?.[1] ?? 'ANY' : verb === 'Any' ? 'ANY' : verb.toUpperCase();
    const args = topLevel(enclosed(src, m.index + m[0].lastIndexOf('(')).inner).slice(1);
    const handler = (echo ? args[0] : args.at(-1)) ?? '', symbol = /([\w.]+)\s*\)*$/.exec(handler)?.[1].split('.').pop();
    // a middleware wraps the handler in net/http: `requireAuth(http.HandlerFunc(getRefund))`; Chi's `r.With(auth).Get(…)`
    const auth = authOfNames([...(echo ? args.slice(1) : args.slice(0, -1)), ...(withs ? topLevel(withs) : []), /^([\w.]+)\(/.exec(handler)?.[1] ?? '']) ?? guardOf(obj, m.index);
    const router = funcAt(m.index)?.name;
    for (const under of prefixesAt(spans, m.index)) o.out.push({ kind: 'endpoint', method, path: params(join(under, pre(obj, m.index), own ? own[2] : raw)), line: o.at(m.index), ...(symbol ? { symbol } : {}), source: 'code', ...(auth ? { auth } : {}), ...(router ? { router } : {}) });
  }
  for (const m of src.matchAll(/func\s*\(\s*(?:\w+\s+)?\*?(\w+)\s*\)\s*TableName\(\)\s*string\s*\{\s*return\s+"([^"]+)"/g)) o.out.push({ kind: 'table', name: m[2], op: 'maps', line: o.at(m.index), symbol: m[1] });
  env(o, src, /os\.(?:Getenv|LookupEnv)\(\s*"([^"]+)"/g);
  topics(o, src, /(?:kafka\.Writer|ProducerMessage|kafka\.Message)\s*\{[^}]*?Topic:\s*"([^"]+)"/g, 'publishes');
  topics(o, src, /ReaderConfig\s*\{[^}]*?Topic:\s*"([^"]+)"/g, 'consumes');
  for (const m of src.matchAll(/http\.(Get|Post|Head)\(\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  for (const m of src.matchAll(/http\.NewRequest(?:WithContext)?\([^"]*?(?:http\.Method(\w+)|"(\w+)")\s*,\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1] ?? m[2], m[3], o.at(m.index)));
  return done(o, src);
}

/** ASP.NET Core's attributes: [AllowAnonymous] lets anyone in, [Authorize] asks for a signed-in caller, or the roles or the policy it names. */
function csAuth(attrs: string): Auth | undefined {
  if (/\[\s*AllowAnonymous\b/.test(attrs)) return { need: 'none', via: '[AllowAnonymous]' };
  const a = /\[\s*Authorize\b\s*(?:\(((?:[^()]|\([^()]*\))*)\))?/.exec(attrs);
  if (!a) return undefined;
  const roles = [...(a[1] ?? '').matchAll(/(?:^|,)\s*(?:(?:Roles|Policy)\s*=\s*)?"([^"]*)"/g)].flatMap((m) => m[1].split(',')).map((r) => r.trim()).filter(Boolean);
  return roles.length ? { need: 'roles', roles, via: '[Authorize]' } : { need: 'required', via: '[Authorize]' };
}

export function detectCSharp(path: string, src: string): Finding[] {
  if (TEST.test(path)) return [];
  const o = start(src);
  // controllers: the class's route, then each action's own
  const cs = [...src.matchAll(/class\s+(\w+)/g)];
  cs.forEach((c, i) => {
    const before = src.slice(cs[i - 1]?.index ?? 0, c.index), body = src.slice(c.index, cs[i + 1]?.index ?? src.length);
    // the attributes right before `class`: its [Route] is the prefix of its actions
    const attrs = /((?:\[(?:[^[\]]|\[[^\]]*\])*\]\s*)+)(?:(?:public|internal|sealed|abstract|partial|static)\s+)*$/.exec(before)?.[1] ?? '';
    const base = /\[Route\(\s*"([^"]*)"/.exec(attrs);
    const name = c[1].replace(/Controller$/, '');
    for (const m of body.matchAll(/\[Http(Get|Post|Put|Patch|Delete)(?:\(\s*"([^"]*)"[^)]*\))?\]\s*((?:\[[^\]]*\]\s*)*)(?:public\s+)?(?:async\s+)?(?:static\s+)?[\w<>[\],?\s]+?\s+(\w+)\s*\(/g)) {
      const own = m[2] ?? /\[Route\(\s*"([^"]*)"/.exec(m[3])?.[1] ?? '';
      const p = own.startsWith('/') || own.startsWith('~/') ? own.replace(/^~/, '') : join(base?.[1], own);
      // the action's attributes, before its verb's and after it, rule over the class's
      const auth = csAuth(`${/((?:\[(?:[^[\]]|\[[^\]]*\])*\]\s*)*)$/.exec(body.slice(0, m.index))?.[1] ?? ''}${m[0]}`) ?? csAuth(attrs);
      o.out.push({ kind: 'endpoint', method: m[1].toUpperCase(), path: params(join(p).replace(/\[controller\]/gi, name.toLowerCase()).replace(/\[action\]/gi, m[4].toLowerCase())), line: o.at(c.index + (m.index ?? 0)), symbol: `${c[1]}.${m[4]}`, source: 'code', ...(auth ? { auth } : {}) });
    }
  });
  // minimal APIs, with their groups' prefixes, and what the chain after a call or a group asks: `.RequireAuthorization("admin")`, `.AllowAnonymous()`
  const chained = (open: number): Auth | undefined => {
    const end = enclosed(src, open).end, semi = src.indexOf(';', end), rest = src.slice(end + 1, semi < 0 ? undefined : semi);
    if (/\.AllowAnonymous\(\s*\)/.test(rest)) return { need: 'none', via: 'AllowAnonymous()' };
    const r = /\.RequireAuthorization\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/.exec(rest);
    const roles = strings(r?.[1] ?? '');
    return !r ? undefined : roles.length ? { need: 'roles', roles, via: 'RequireAuthorization()' } : { need: 'required', via: 'RequireAuthorization()' };
  };
  const prefix = new Map<string, string>(), groupAuth = new Map<string, Auth>();
  for (const m of src.matchAll(/(\w+)\s*=\s*(\w+)\.MapGroup\(\s*"([^"]*)"/g)) {
    prefix.set(m[1], join(prefix.get(m[2]), m[3]));
    const auth = chained(m.index + m[0].indexOf('(')) ?? groupAuth.get(m[2]);
    if (auth) groupAuth.set(m[1], auth);
  }
  for (const m of src.matchAll(/\b(\w+)\.Map(Get|Post|Put|Patch|Delete)\(\s*"([^"]*)"/g)) {
    const auth = chained(m.index + m[0].indexOf('(')) ?? groupAuth.get(m[1]);
    o.out.push({ kind: 'endpoint', method: m[2].toUpperCase(), path: params(join(prefix.get(m[1]), m[3])), line: o.at(m.index), source: 'code', ...(auth ? { auth } : {}) });
  }
  // EF Core: a DbSet is its property's table, unless the entity names its own
  for (const m of src.matchAll(/DbSet<(\w+)>\s+(\w+)\s*\{/g)) o.out.push({ kind: 'table', name: m[2], op: 'maps', line: o.at(m.index), symbol: m[1] });
  for (const m of src.matchAll(/\[Table\(\s*"([^"]+)"(?:\s*,\s*Schema\s*=\s*"([^"]+)")?\s*\)\][\s\S]{0,200}?class\s+(\w+)/g)) o.out.push({ kind: 'table', name: m[1], ...(m[2] ? { schema: m[2] } : {}), op: 'maps', line: o.at(m.index), symbol: m[3] });
  for (const m of src.matchAll(/Entity<(\w+)>\(\)\s*\.ToTable\(\s*"([^"]+)"/g)) o.out.push({ kind: 'table', name: m[2], op: 'maps', line: o.at(m.index), symbol: m[1] });
  env(o, src, /Environment\.GetEnvironmentVariable\(\s*"([^"]+)"/g);
  topics(o, src, /\.Produce(?:Async)?\(\s*"([\w.-]+)"/g, 'publishes');
  topics(o, src, /\.Subscribe\(\s*"([\w.-]+)"/g, 'consumes');
  for (const m of src.matchAll(/\.(Get|Post|Put|Patch|Delete)(?:FromJson|AsJson|String)?Async\(\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  return done(o, src);
}

/** The actions a Rails option names: `only: [:index]`, `only: %i[index show]` or, in the older syntax, `:only => [:index]`. */
const railsOption = (opts: string, k: string) => [...(new RegExp(`(?:${k}:|:${k}\\s*=>)\\s*(?:%[iwIW])?\\[([^\\]]*)\\]`).exec(opts)?.[1] ?? new RegExp(`(?:${k}:|:${k}\\s*=>)\\s*:(\\w+)`).exec(opts)?.[1] ?? '').matchAll(/:?(\w+)/g)].map((m) => m[1]);

/**
 * A Rails controller's filters, for the routes routes.rb gives its actions: what `before_action :authenticate_user!` asks
 * (of every action, of those `only:` names, of those it defines but `except:`), and what `skip_before_action` lets through.
 * ApplicationController's rule every controller.
 */
function railsGuards(o: Out, src: string) {
  for (const c of classes(src, /^[ \t]*class\s+(?:\w+::)*(\w+?)Controller\s*<\s*([\w:]+)/gm)) {
    // `refunds#create`, `refunds#*`; ApplicationController's are every route's
    const ctl = c.name === 'Application' ? '' : snake(c.name), at = (a: string) => (ctl ? `${ctl}#${a}` : '*');
    for (const m of c.body.matchAll(/^[ \t]*(skip_)?(?:prepend_)?before_action\s+([^\n]+)/gm)) {
      const [names, ...opts] = m[2].split(/,\s*(?=:?(?:only|except|if|unless)\s*(?::|=>))/);
      const auth = authOfNames([...names.matchAll(/:(\w+[!?]?)/g)].map((x) => x[1]));
      if (!auth) continue;
      const said = m[1] ? { need: 'none' as const, via: `skip_before_action ${auth.via}` } : auth, line = o.at(c.index + (m.index ?? 0));
      // `except:` leaves out some of the actions it defines, which keep what their parent's filters ask
      const only = railsOption(opts.join(','), 'only'), except = railsOption(opts.join(','), 'except');
      const actions = except.length ? [...c.body.matchAll(/^[ \t]*def\s+(\w+)/gm)].map((x) => x[1]).filter((x) => !except.includes(x)) : only.length ? only : ['*'];
      for (const a of actions) o.out.push({ kind: 'guard', symbol: at(a), auth: said, line });
    }
  }
}

/** Rails' REST actions of `resources`: the API's five (and PUT beside PATCH), filtered by `only:` or `except:`. */
function railsResources(name: string, opts: string, base: string, singular: boolean): Array<[string, string, string]> {
  const all: Array<[string, string, string]> = singular
    ? [['show', 'GET', ''], ['create', 'POST', ''], ['update', 'PATCH', ''], ['update', 'PUT', ''], ['destroy', 'DELETE', '']]
    : [['index', 'GET', ''], ['create', 'POST', ''], ['show', 'GET', '/:id'], ['update', 'PATCH', '/:id'], ['update', 'PUT', '/:id'], ['destroy', 'DELETE', '/:id']];
  const only = railsOption(opts, 'only'), except = railsOption(opts, 'except');
  return all.filter(([a]) => (!only.length || only.includes(a)) && !except.includes(a)).map(([a, verb, tail]) => [verb, `${join(base, name)}${tail}`, `${name}#${a}`]);
}

export function detectRuby(path: string, src: string): Finding[] {
  if (TEST.test(path)) return [];
  const o = start(src);
  // config/routes.rb, and the files under config/routes/ its `draw(:admin)` mounts where it is drawn (every route of one is the file's: `*`)
  if (/(^|\/)config\/routes(\.rb|\/.+\.rb)$/.test(path)) {
    // a stack of what each open block adds to the path: a namespace, a scope, a resource whose routes nest
    const stack: string[] = [];
    let offset = 0;
    for (const l of src.split('\n')) {
      const base = join(...stack), at = o.at(offset);
      offset += l.length + 1;
      const t = l.trim();
      if (/^end\b/.test(t)) { stack.pop(); continue; }
      const ns = /^namespace\s+:(\w+)/.exec(t), scope = /^scope\s+(?:path:\s*)?['"]([^'"]+)['"]/.exec(t), res = /^(resources?)\s+:(\w+)(.*)$/.exec(t);
      const verb = /^(get|post|put|patch|delete|match)\s+['"]([^'"]+)['"](?:.*?(?:to:\s*|=>\s*)['"]([^'"]+)['"])?/.exec(t), root = /^root\s+(?:to:\s*)?['"]([^'"]+)['"]/.exec(t);
      const draw = /^draw\s*\(?\s*:(\w+)/.exec(t);
      if (res) for (const [method, p, symbol] of railsResources(res[2], res[3], base, res[1] === 'resource')) o.out.push({ kind: 'endpoint', method, path: p, line: at, symbol, source: 'code', router: '*' });
      if (verb) o.out.push({ kind: 'endpoint', method: verb[1] === 'match' ? 'ANY' : verb[1].toUpperCase(), path: join(base, verb[2]), line: at, ...(verb[3] ? { symbol: verb[3] } : {}), source: 'code', router: '*' });
      if (root) o.out.push({ kind: 'endpoint', method: 'GET', path: base, line: at, symbol: root[1], source: 'code', router: '*' });
      if (draw) o.out.push({ kind: 'mount', prefix: base, router: '*', module: `${path.replace(/(config\/routes)(\.rb|\/.+)$/, '$1')}/${draw[1]}`, on: '*', line: at });
      if (/\bdo\s*(\|[^|]*\|)?\s*$/.test(t)) stack.push(ns ? ns[1] : scope ? scope[1] : res ? (res[1] === 'resource' ? res[2] : `${res[2]}/:${res[2].replace(/s$/, '')}_id`) : '');
    }
  } else {
    // Sinatra and its kin: `get '/x' do`
    for (const m of src.matchAll(/^[ \t]*(get|post|put|patch|delete)\s+['"](\/[^'"]*)['"]\s*do\b/gm)) o.out.push({ kind: 'endpoint', method: m[1].toUpperCase(), path: m[2], line: o.at(m.index), source: 'code' });
    railsGuards(o, src);
  }
  for (const c of classes(src, /^class\s+(\w+)\s*<\s*([\w:]+)/gm)) {
    if (/^(ApplicationRecord|ActiveRecord::Base)$/.test(c.bases)) o.out.push({ kind: 'table', name: /self\.table_name\s*=\s*['"]([^'"]+)['"]/.exec(c.body)?.[1] ?? plural(snake(c.name)), op: 'maps', line: o.at(c.index), symbol: c.name });
  }
  env(o, src, /ENV(?:\[\s*['"]([^'"]+)['"]\s*\]|\.fetch\(\s*['"]([^'"]+)['"])/g);
  topics(o, src, /(?:deliver_message|produce(?:_sync|_async)?)\([^)]*?topic:\s*['"]([\w.-]+)['"]/g, 'publishes');
  topics(o, src, /^\s*topic\s+:([\w.-]+)\s+do/gm, 'consumes');
  for (const m of src.matchAll(/\b(?:Faraday|HTTParty|RestClient|HTTP)\.(get|post|put|patch|delete)\(\s*['"](https?:\/\/[^'"#{]+)/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  return done(o, src);
}

/** Laravel's REST actions of `resource` (and `apiResource`, without the two forms). */
const laravelResources = (name: string, api: boolean, base: string): Array<[string, string, string]> => {
  const one = `{${name.replace(/s$/, '').replace(/.*\//, '')}}`;
  return [['index', 'GET', ''], ...(api ? [] : [['create', 'GET', '/create']]), ['store', 'POST', ''], ['show', 'GET', `/${one}`], ...(api ? [] : [['edit', 'GET', `/${one}/edit`]]), ['update', 'PUT', `/${one}`], ['update', 'PATCH', `/${one}`], ['destroy', 'DELETE', `/${one}`]]
    .map(([a, verb, tail]) => [verb, `${join(base, name)}${tail}`, a]);
};

/** Laravel's middlewares by name: `auth`, `auth:sanctum` and `verified` ask for a signed-in caller, `role:admin` and `can:refund` name what it needs, `guest` lets anyone in. */
function laravelAuth(names: string[]): Auth | undefined {
  const roles = names.flatMap((n) => /^(?:role|roles|can|permission|ability|abilities|scope|scopes):(.+)$/.exec(n)?.[1].split(/[,|]/) ?? []);
  if (roles.length) return { need: 'roles', roles, via: names.find((n) => n.includes(':') && !n.startsWith('auth')) ?? 'role' };
  const req = names.find((n) => /^(?:auth\b|verified$)/.test(n));
  return req ? { need: 'required', via: req } : names.includes('guest') ? { need: 'none', via: 'guest' } : undefined;
}
/** Symfony's #[IsGranted] (and `is_granted()` in #[Security]): its roles; IS_AUTHENTICATED… a signed-in caller, PUBLIC_ACCESS anyone. */
function symfonyAuth(attrs: string): Auth | undefined {
  const said = [...attrs.matchAll(/#\[IsGranted\(\s*(?:attribute:\s*)?['"]([^'"]+)['"]|is_granted\(\s*\\?['"]([^'"\\]+)/g)].map((m) => m[1] ?? m[2]);
  if (!said.length) return undefined;
  if (said.some((r) => /^(?:PUBLIC_ACCESS|IS_AUTHENTICATED_ANONYMOUSLY)$/.test(r))) return { need: 'none', via: '#[IsGranted]' };
  const roles = said.filter((r) => !/^IS_AUTHENTICATED/.test(r));
  return roles.length ? { need: 'roles', roles, via: '#[IsGranted]' } : { need: 'required', via: '#[IsGranted]' };
}
const PHP_ATTRS = /((?:#\[(?:[^[\]]|\[[^\]]*\])*\]\s*)*)$/;

export function detectPhp(path: string, src: string): Finding[] {
  if (TEST.test(path)) return [];
  const o = start(src);
  // routes/api.php is served under /api
  const base = /(^|\/)routes\/api\.php$/.test(path) ? '/api' : '';
  // a group's prefix: Route::prefix('x')->…->group(function () { … }) and Route::group(['prefix' => 'x'], function () { … })
  const spans = [...src.matchAll(/Route::(?:\w+\((?:[^()]|\([^()]*\))*\)->)*?prefix\(\s*['"]([^'"]*)['"]\s*\)(?:->\w+\((?:[^()]|\([^()]*\))*\))*?->group\(\s*function\s*\([^)]*\)\s*(?:use\s*\([^)]*\)\s*)?\{|Route::group\(\s*\[(?:[^[\]]|\[[^\]]*\])*?['"]prefix['"]\s*=>\s*['"]([^'"]*)['"](?:[^[\]]|\[[^\]]*\])*\]\s*,\s*function\s*\([^)]*\)\s*(?:use\s*\([^)]*\)\s*)?\{/g)]
    .map((m) => ({ from: m.index + m[0].length, to: spanEnd(src, m.index + m[0].length, `'"`), prefix: m[1] ?? m[2], at: m.index }));
  // a routes file another one mounts, by its path: `Route::prefix('admin')->group(base_path('routes/admin.php'))` (also in a provider),
  // `Route::group(['prefix' => 'x'], __DIR__.'/x.php')`, a require in a routes file or its group; routes/api.php and web.php the framework mounts
  const FILE = String.raw`(?:base_path\(\s*['"]([^'"]+)\.php['"]\s*\)|__DIR__\s*\.\s*['"]([^'"]+)\.php['"])`, routesFile = /(^|\/)routes\/.+\.php$/.test(path);
  const dir = path.split('/').slice(0, -1).join('/');
  for (const m of src.matchAll(new RegExp(String.raw`Route::((?:\w+\((?:[^()]|\([^()]*\))*\)->)*?)group\(\s*(?:\[((?:[^[\]]|\[[^\]]*\])*)\]\s*,\s*)?${FILE}\s*\)|\b(?:require|include)(?:_once)?\b[\s(]*${FILE}`, 'g'))) {
    const module = m[3] ?? m[5] ?? relativeTo(dir, m[4] ?? m[6]), own = /(?:^|->)prefix\(\s*['"]([^'"]*)['"]/.exec(m[1] ?? '')?.[1] ?? /['"]prefix['"]\s*=>\s*['"]([^'"]*)['"]/.exec(m[2] ?? '')?.[1];
    if ((m[5] || m[6]) && !routesFile || /(^|\/)routes\/(?:api|web)$/.test(module)) continue;
    for (const under of prefixesAt(spans, m.index)) o.out.push({ kind: 'mount', prefix: join(base, under, own), router: '*', module, on: '*', line: o.at(m.index) });
  }
  if (routesFile) {
    // what a group's middlewares ask of the routes in its closure: `Route::middleware('auth:sanctum')->group(function () {…})`,
    // `Route::group(['middleware' => ['auth']], function () {…})`; a route's own `->middleware(…)` rules over them
    const groups = [...src.matchAll(/Route::([^;{]*?)group\(\s*(\[(?:[^[\]]|\[[^\]]*\])*\]\s*,\s*)?function\b[^{]*\{/g)].flatMap((m) => {
      const said = [...m[1].matchAll(/middleware\(([^)]*)\)/g)].flatMap((x) => strings(x[1])), auth = laravelAuth([...said, ...strings(/['"]middleware['"]\s*=>\s*(\[[^\]]*\]|['"][^'"]*['"])/.exec(m[2] ?? '')?.[1] ?? '')]);
      return auth ? [{ from: m.index, to: enclosed(src, m.index + m[0].length - 1).end, auth }] : [];
    });
    const authAt = (at: number, open: number) => {
      const end = enclosed(src, open).end, semi = src.indexOf(';', end), rest = src.slice(end + 1, semi < 0 ? undefined : semi);
      const own = laravelAuth([...rest.matchAll(/->middleware\(([^)]*)\)/g)].flatMap((x) => strings(x[1])));
      if (own) return own;
      if ([...rest.matchAll(/->withoutMiddleware\(([^)]*)\)/g)].some((x) => laravelAuth(strings(x[1])))) return { need: 'none' as const, via: 'withoutMiddleware' };
      return groups.findLast((g) => g.from < at && at < g.to)?.auth;
    };
    for (const m of src.matchAll(/Route::(get|post|put|patch|delete|any)\(\s*['"]([^'"]*)['"](?:\s*,\s*\[\s*([\w\\]+)::class\s*,\s*['"](\w+)['"]\s*\])?/g)) {
      const auth = authAt(m.index, m.index + m[0].indexOf('('));
      for (const under of prefixesAt(spans, m.index)) o.out.push({ kind: 'endpoint', method: m[1] === 'any' ? 'ANY' : m[1].toUpperCase(), path: join(base, under, m[2]), line: o.at(m.index), ...(m[3] ? { symbol: `${m[3].split('\\').pop()}@${m[4]}` } : {}), source: 'code', ...(auth ? { auth } : {}), router: '*' });
    }
    for (const m of src.matchAll(/Route::(api)?[Rr]esource\(\s*['"]([^'"]+)['"](?:\s*,\s*([\w\\]+)::class)?/g)) {
      const auth = authAt(m.index, m.index + m[0].indexOf('('));
      for (const under of prefixesAt(spans, m.index)) for (const [method, p, action] of laravelResources(m[2], !!m[1], join(base, under))) o.out.push({ kind: 'endpoint', method, path: p, line: o.at(m.index), ...(m[3] ? { symbol: `${m[3].split('\\').pop()}@${action}` } : {}), source: 'code', ...(auth ? { auth } : {}), router: '*' });
    }
  }
  // Symfony: the class's #[Route] prefixes its methods', and its #[IsGranted] rules those that say nothing of their own
  const cls = /#\[Route\(\s*['"]([^'"]*)['"][^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:final\s+|abstract\s+)?class\s+(\w+)/.exec(src);
  const classAuth = symfonyAuth(PHP_ATTRS.exec(src.slice(0, src.search(/^[ \t]*(?:(?:final|abstract|readonly)\s+)*class\s+\w+/m)))?.[1] ?? '');
  for (const m of src.matchAll(/#\[Route\(\s*['"]([^'"]*)['"]((?:[^[\]]|\[[^\]]*\])*)\]\s*(?:#\[(?:[^[\]]|\[[^\]]*\])*\]\s*)*public\s+function\s+(\w+)/g)) {
    const methods = [...(/methods:\s*\[([^\]]*)\]/.exec(m[2])?.[1] ?? '').matchAll(/['"](\w+)['"]/g)].map((x) => x[1].toUpperCase());
    const auth = symfonyAuth(`${PHP_ATTRS.exec(src.slice(0, m.index))?.[1] ?? ''}${m[0]}`) ?? classAuth;
    for (const method of methods.length ? methods : ['ANY']) o.out.push({ kind: 'endpoint', method, path: join(cls?.[1], m[1]), line: o.at(m.index), symbol: `${cls?.[2] ?? ''}::${m[3]}`, source: 'code', ...(auth ? { auth } : {}) });
  }
  for (const m of src.matchAll(/class\s+(\w+)\s+extends\s+(?:\\?Illuminate\\Database\\Eloquent\\)?Model\b([\s\S]*?)(?=\bclass\s|(?![\s\S]))/g)) {
    o.out.push({ kind: 'table', name: /protected\s+\$table\s*=\s*['"]([^'"]+)['"]/.exec(m[2])?.[1] ?? plural(snake(m[1])), op: 'maps', line: o.at(m.index), symbol: m[1] });
  }
  for (const m of src.matchAll(/#\[ORM\\Table\(\s*(?:name:\s*)?['"]([^'"]+)['"][^\]]*\][\s\S]{0,200}?class\s+(\w+)/g)) o.out.push({ kind: 'table', name: m[1], op: 'maps', line: o.at(m.index), symbol: m[2] });
  env(o, src, /(?:getenv|\benv)\(\s*['"]([A-Z_][A-Z0-9_]*)['"]|\$_ENV\[\s*['"]([A-Z_][A-Z0-9_]*)['"]/g);
  for (const m of src.matchAll(/Http::(get|post|put|patch|delete)\(\s*['"](https?:\/\/[^'"]+)['"]/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  for (const m of src.matchAll(/->request\(\s*['"](\w+)['"]\s*,\s*['"](https?:\/\/[^'"]+)['"]/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  return done(o, src);
}

/** What a Rust extractor takes from the caller's request, not who the caller is: a body, a path, a query, the app's state; an `Option` lets nobody in too. */
const RUST_DATA = /^(?:Json|Path|Query|Form|State|Data|Bytes|Multipart|Option|String|Request|HttpRequest)$/;
/** A Rust handler's extractors that only a signed-in caller gets past: `claims: Claims`, `AuthUser`, `TypedHeader<Authorization<Bearer>>`, `Identity`; never a `Json<AuthPayload>` the login takes. */
function rustAuth(sig: string): Auth | undefined {
  for (const p of topLevel(sig)) {
    const ty = p.slice((/(?<!:):(?!:)/.exec(p)?.index ?? -1) + 1).replace(/^[\s&]*(?:mut\s+)?/, '');
    if (RUST_DATA.test(/^(?:\w+::)*(\w+)/.exec(ty)?.[1] ?? '')) continue;
    const t = ty.match(/[A-Za-z_]\w*/g)?.find((x) => namedForAuth(x) || /^(?:\w*Claims|Identity|AdminUser)$/.test(x));
    if (t) return { need: 'required', via: t };
  }
  return undefined;
}

export function detectRust(path: string, src: string): Finding[] {
  if (/(^|\/)tests\//.test(path)) return [];
  const o = start(src);
  // what a route asks: its handler's extractors (when the handler is in this file), an Axum layer added after it in its
  // chain (`.route_layer(middleware::from_fn(require_auth))`), an Actix scope's `.wrap(…)`
  const fnAuth = (name?: string) => { const at = name ? new RegExp(`\\bfn\\s+${name}\\s*(?:<[^>]*>)?\\(`).exec(src) : null; return at ? rustAuth(enclosed(src, at.index + at[0].length - 1).inner) : undefined; };
  // a layer or a wrap rules the builder it is chained on: the whole statement's, or a `.nest(…)`'s or a `web::scope(…)`'s
  // inside it, never a route outside those parentheses; an Axum layer, the routes before it
  const layered = (at: number) => {
    const from = src.lastIndexOf(';', at) + 1, semi = src.indexOf(';', at), stmt = src.slice(from, semi < 0 ? undefined : semi);
    const route = stmt.indexOf('(', at - from);
    const args = (re: RegExp, after: number) => [...stmt.matchAll(re)].filter((x) => {
      const g = opener(stmt, x.index, '(');
      return x.index >= after && (g < 0 || (g <= route && route <= enclosed(stmt, g).end));
    }).map((x) => enclosed(stmt, x.index + x[0].length - 1).inner);
    return authOfNames([...args(/\.(?:route_)?layer\(/g, at - from), ...args(/\.wrap\(/g, 0)]);
  };
  // where each place is, innermost: the fn a route is in is what another file mounts it by
  const fns = [...src.matchAll(/\bfn\s+(\w+)\b[^{;]*\{/g)].map((m) => ({ name: m[1], from: m.index, body: m.index + m[0].length, to: spanEnd(src, m.index + m[0].length, '"') }));
  const fnAt = (i: number) => fns.filter((f) => f.from <= i && i < f.to).at(-1)?.name, fnHere = (name: string) => fns.find((f) => f.name === name);
  // what `use` binds: `use crate::routes::{refunds, orders::router as orders_router};` names refunds `crate::routes::refunds`
  const bound = new Map<string, string>();
  const bind = (tree: string): void => {
    const open = tree.indexOf('{');
    if (open >= 0) { for (const part of topLevel(tree.slice(open + 1, tree.lastIndexOf('}')))) bind(tree.slice(0, open) + part); return; }
    const [p, alias] = tree.replace(/\s+/g, ' ').trim().split(/\s+as\s+/), segs = p.split('::'), named = segs.at(-1) === 'self' ? segs.slice(0, -1) : segs;
    if (named.at(-1) !== '*') bound.set(alias ?? named.at(-1)!, named.join('::'));
  };
  for (const m of src.matchAll(/^[ \t]*(?:pub(?:\([^)]*\))?\s+)?use\s+([^;]+);/gm)) bind(m[1]);
  // this file's module under its crate's src/ (`src/v1/mod.rs` is v1, `src/v1/x.rs` v1/x, main.rs and lib.rs the root), which a path
  // that is not `crate::` starts from (`mod refunds;` in src/v1/mod.rs makes `refunds::router` v1/refunds's), `super::` from its parent
  const crate = /^(.*?)\bsrc\/(.*)\.rs$/.exec(path), root = crate ? `${crate[1]}src` : path.split('/').slice(0, -1).join('/');
  const here = crate ? crate[2].split('/').filter((x, i, all) => i < all.length - 1 || !/^(?:main|lib|mod)$/.test(x)) : [];
  // the file a fn of another module is in, from the crate's root, and its name: `refunds::router` (`use crate::routes::refunds`) is src/routes/refunds's `router`
  const target = (expr: string) => {
    const segs = expr.split('::'), name = segs.pop()!, head = bound.get(segs[0] ?? name)?.split('::');
    const full = segs.length ? [...(head ?? [segs[0]]), ...segs.slice(1)] : head?.slice(0, -1) ?? [];
    let at = full[0] === 'crate' ? 1 : 0, mod = at ? [] : here;
    for (; full[at] === 'self' || full[at] === 'super'; at++) if (full[at] === 'super') mod = mod.slice(0, -1);
    const rest = [...mod, ...full.slice(at)];
    return full.length && rest.length ? { module: [root, ...rest].filter(Boolean).join('/'), router: segs.length || !head ? name : head.at(-1)! } : undefined;
  };
  // Axum's .nest("/x", router): the routes of a router built in this file (right there, by a fn or in a let) are under /x; one a fn
  // of another file builds (`refunds::router()`, also through a let), the core puts there
  const spans: Span[] = [], across: Array<{ at: number; prefix: string; expr: string }> = [];
  const inFn = (name: string, prefix: string, at: number) => { const f = fnHere(name); if (f) spans.push({ from: f.body, to: f.to, prefix, at }); return !!f; };
  for (const m of src.matchAll(/\.nest\(\s*"([^"]*)"\s*,\s*/g)) {
    const arg = m.index + m[0].length, name = /^(\w+)\s*[),]/.exec(src.slice(arg))?.[1];
    const let_ = name ? new RegExp(`\\blet\\s+(?:mut\\s+)?${name}\\b[^=;]*=\\s*`).exec(src) : null, from = let_ ? let_.index + let_[0].length : arg;
    const call = name && !let_ ? null : /^((?:\w+::)*)(\w+)\s*\(/.exec(src.slice(from));
    // built right there (`Router::new()`, also `axum::Router::…`, up to the nest's `)`) or after its let's `=` (up to its `;`)
    if (/^(?:[\w:]+::)?Router::/.test(src.slice(from))) spans.push({ from, to: spanEnd(src, from, '"', let_ ? ';' : undefined), prefix: m[1], at: m.index });
    else if (call && !(!call[1] && inFn(call[2], m[1], m.index))) across.push({ at: m.index, prefix: m[1], expr: call[1] + call[2] });
  }
  // Actix's web::scope("/x"): what its chain routes, serves or configures is under /x; Rocket's .mount("/x", routes![…]), what it mounts
  for (const m of src.matchAll(/\bweb::scope\(\s*"([^"]*)"\s*\)/g)) spans.push({ from: m.index + m[0].length, to: spanEnd(src, m.index + m[0].length, '"', ';'), prefix: m[1], at: m.index });
  for (const m of src.matchAll(/\.mount\(\s*"([^"]*)"\s*,/g)) spans.push({ from: m.index + m[0].length, to: spanEnd(src, m.index + m[0].length, '"'), prefix: m[1], at: m.index });
  // a handler or a configure fn given there (`.service(get_refund)`, `.configure(refunds::config)`, `routes![health, refunds::list]`):
  // a configure fn of this file routes under the prefix where it is given; a handler's attribute route, below; one of another file, the core's
  const sites = [...src.matchAll(/\.(?:service|configure)\(\s*((?:\w+::)*\w+)\s*\)/g)].map((m) => ({ at: m.index, expr: m[1] }));
  for (const m of src.matchAll(/\broutes!\s*\[([^\]]*)\]/g)) for (const x of m[1].matchAll(/(?:\w+::)*\w+/g)) sites.push({ at: m.index + m[0].indexOf('[') + 1 + x.index, expr: x[0] });
  for (const x of sites) if (x.expr.includes('::') || !inFn(x.expr, '', x.at)) across.push({ at: x.at, prefix: '', expr: x.expr });
  for (const x of across) {
    const t = target(x.expr), on = fnAt(x.at);
    if (t && on) for (const under of prefixesAt(spans, x.at)) o.out.push({ kind: 'mount', prefix: join(under, x.prefix), router: t.router, module: t.module, on, line: o.at(x.at) });
  }
  // Actix's and Rocket's attributes: #[get("/x")] on the handler, under the prefix of where this file gives it and as the fn it is given
  // in (a configure fn another file mounts: `cfg.service(get_refund)` in `config`), else as itself, for another file to give
  for (const m of src.matchAll(/#\[(get|post|put|patch|delete)\(\s*"([^"]*)"([^\]]*)\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/g)) {
    const auth = authOfNames(strings(/\bwrap\s*=\s*("[^"]*")/.exec(m[3])?.[1] ?? '')) ?? rustAuth(enclosed(src, src.indexOf('(', m.index + m[0].length)).inner);
    const given = sites.filter((x) => x.expr === m[4]).flatMap((x) => prefixesAt(spans, x.at).map((under) => ({ under, router: fnAt(x.at) ?? m[4] })));
    for (const { under, router } of given.length ? given : [{ under: '', router: m[4] }]) o.out.push({ kind: 'endpoint', method: m[1].toUpperCase(), path: params(under ? join(under, m[2]) : m[2]), line: o.at(m.index), symbol: m[4], source: 'code', ...(auth ? { auth } : {}), router });
  }
  // Axum: .route("/x", get(h).post(h2)); Actix: .route("/x", web::get().to(h))
  for (const m of src.matchAll(/\.route\(\s*"([^"]*)"\s*,\s*((?:(?:axum::routing::)?(?:get|post|put|patch|delete|any)\([\w:]*\)\s*\.?\s*)+)\)/g)) {
    const router = fnAt(m.index);
    for (const under of prefixesAt(spans, m.index)) for (const h of m[2].matchAll(/(get|post|put|patch|delete|any)\(([\w:]*)\)/g)) {
      const symbol = h[2] ? h[2].split('::').pop() : undefined, auth = layered(m.index) ?? fnAuth(symbol);
      o.out.push({ kind: 'endpoint', method: h[1] === 'any' ? 'ANY' : h[1].toUpperCase(), path: params(under ? join(under, m[1]) : m[1]), line: o.at(m.index), ...(symbol ? { symbol } : {}), source: 'code', ...(auth ? { auth } : {}), ...(router ? { router } : {}) });
    }
  }
  for (const m of src.matchAll(/(?:\.route|web::resource)\(\s*"([^"]*)"\s*(?:,|\)\s*\.route\()\s*web::(get|post|put|patch|delete)\(\)\.to\(([\w:]+)\)/g)) {
    const symbol = m[3].split('::').pop(), auth = layered(m.index) ?? fnAuth(symbol), router = fnAt(m.index);
    for (const under of prefixesAt(spans, m.index)) o.out.push({ kind: 'endpoint', method: m[2].toUpperCase(), path: params(under ? join(under, m[1]) : m[1]), line: o.at(m.index), symbol, source: 'code', ...(auth ? { auth } : {}), ...(router ? { router } : {}) });
  }
  for (const m of src.matchAll(/table!\s*\{\s*(?:(\w+)\.)?(\w+)\s*\(/g)) o.out.push({ kind: 'table', name: m[2], ...(m[1] ? { schema: m[1] } : {}), op: 'maps', line: o.at(m.index) });
  for (const m of src.matchAll(/#\[sea_orm\([^\]]*table_name\s*=\s*"([^"]+)"/g)) o.out.push({ kind: 'table', name: m[1], op: 'maps', line: o.at(m.index) });
  env(o, src, /(?:std::)?env::var(?:_os)?\(\s*"([^"]+)"/g);
  topics(o, src, /FutureRecord::to\(\s*"([\w.-]+)"/g, 'publishes');
  topics(o, src, /\.subscribe\(\s*&\[\s*"([\w.-]+)"/g, 'consumes');
  for (const m of src.matchAll(/(?:reqwest::|client\.|\.)(get|post|put|patch|delete)\(\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  return done(o, src);
}

