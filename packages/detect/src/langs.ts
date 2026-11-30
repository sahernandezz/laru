/**
 * What the code of every other language says of the system, as Java's and JavaScript's do: the endpoints it serves
 * (method, path, handler), the tables it maps, the topics it publishes or consumes, the HTTP calls it makes and the
 * environment variables it reads. Python (Flask, FastAPI, Django), Go (net/http, Gin, Echo, Chi), .NET (ASP.NET Core
 * controllers and minimal APIs, EF Core), Ruby (Rails, Sinatra, ActiveRecord), PHP (Laravel, Symfony, Eloquent,
 * Doctrine) and Rust (Axum, Actix, Rocket, Diesel). Read as text, by the framework's usual shapes.
 */
import type { Finding } from './types.ts';
import { lineIndex } from './text.ts';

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
/** Each variable a pattern names (its first group that matched). */
const env = (o: Out, src: string, re: RegExp) => { for (const m of src.matchAll(re)) { const name = m.slice(1).find(Boolean); if (name) o.out.push({ kind: 'env-var', name, via: 'getenv', line: o.at(m.index) }); } };
/** Each class of a Python or Ruby file with its bases and its body, up to the next class. */
const classes = (src: string, head: RegExp) => { const all = [...src.matchAll(head)]; return all.map((m, i) => ({ name: m[1], bases: m[2] ?? '', body: src.slice(m.index, all[i + 1]?.index ?? src.length), index: m.index })); };
const topics = (o: Out, src: string, re: RegExp, op: 'publishes' | 'consumes') => { for (const m of src.matchAll(re)) o.out.push({ kind: 'topic', name: m[1], op, line: o.at(m.index) }); };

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
  // a Blueprint's or an APIRouter's prefix, by the name it was given here
  const prefix = new Map([...src.matchAll(/^(\w+)\s*=\s*(?:Blueprint|APIRouter)\(([^)]*)\)/gm)].map((m) => [m[1], /(?:url_prefix|prefix)\s*=\s*["']([^"']*)["']/.exec(m[2])?.[1] ?? '']));
  const routers = new Set([...src.matchAll(/^(\w+)\s*=\s*APIRouter\(/gm)].map((m) => m[1]));
  for (const m of src.matchAll(/^[ \t]*@(\w+)\.(route|api_route|get|post|put|patch|delete)\(\s*["']([^"']*)["']([^)]*)\)[^\n]*\n(?:[ \t]*@[^\n]*\n)*[ \t]*(?:async\s+)?def\s+(\w+)/gm)) {
    const [, obj, verb, p, rest, fn] = m;
    const listed = [.../methods\s*=\s*\[([^\]]*)\]/.exec(rest)?.[1].matchAll(/["'](\w+)["']/g) ?? []].map((x) => x[1].toUpperCase());
    for (const method of verb === 'route' || verb === 'api_route' ? (listed.length ? listed : ['GET']) : [verb.toUpperCase()]) o.out.push({ kind: 'endpoint', method, path: params(join(prefix.get(obj), p)), line: o.at(m.index), symbol: fn, source: 'code', ...(routers.has(obj) ? { router: obj } : {}) });
  }
  // FastAPI's include_router: the router it mounts, by its variable and the file its import names, under the prefix it gives
  // (and the one of the router it is mounted on); the core adds it to that file's routes
  const dir = path.split('/').slice(0, -1);
  const mod = (ref: string) => { const dots = /^\.*/.exec(ref)![0].length, rest = ref.slice(dots).split('.').filter(Boolean); return (dots ? [...dir.slice(0, dir.length - dots + 1), ...rest] : rest).join('/'); };
  const bound = new Map<string, string>(); // a name imported here → the file it is (`a/b`), or the file it is a name of (`a/b#x`)
  for (const m of src.matchAll(/^from\s+(\.*[\w.]*)\s+import\s+\(?([^)\n]+)/gm)) for (const part of m[2].split(',')) { const [name, alias] = part.trim().split(/\s+as\s+/); if (/^\w+$/.test(name)) bound.set(alias ?? name, `${mod(m[1])}#${name}`); }
  for (const m of src.matchAll(/^import\s+([\w.]+)(?:\s+as\s+(\w+))?/gm)) bound.set(m[2] ?? m[1].split('.')[0], m[2] ? mod(m[1]) : m[1].split('.')[0]);
  for (const m of src.matchAll(/\b(\w+)\.include_router\(\s*(?:router\s*=\s*)?([\w.]+)/g)) {
    const parts = m[2].split('.'), last = parts.pop()!, b = bound.get(parts[0] ?? last);
    // `refunds.router`: a name of the file its first part is; `orders_router` alone: the name it was imported as, or one of this file
    const [module, router]: [string | undefined, string] = parts.length ? [[b?.replace('#', '/') ?? parts[0], ...parts.slice(1)].join('/').replace(/^\/+/, ''), last] : b?.includes('#') ? (b.split('#') as [string, string]) : [undefined, last];
    const args = src.slice(m.index + m[0].length, spanEnd(src, m.index + m[0].length, `"'`, undefined, false));
    o.out.push({ kind: 'mount', prefix: join(prefix.get(m[1]), /\bprefix\s*=\s*["']([^"']*)["']/.exec(args)?.[1]), router, ...(module !== undefined ? { module } : {}), on: m[1], line: o.at(m.index) });
  }
  // Django's urls.py: each path to a view (an include is another urls.py)
  if (/(^|\/)urls\.py$/.test(path)) for (const m of src.matchAll(/\b(?:re_)?path\(\s*r?["']([^"']*)["']\s*,\s*([\w.]+)/g)) {
    if (m[2] !== 'include') o.out.push({ kind: 'endpoint', method: 'ANY', path: params(join(m[1].replace(/^\^|\$$/g, ''))), line: o.at(m.index), symbol: m[2], source: 'code' });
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
  return o.out;
}

export function detectGo(path: string, src: string): Finding[] {
  if (/_test\.go$/.test(path)) return [];
  const o = start(src);
  // a group's prefix, after the one it was made from: `v1 := api.Group("/v1")`
  // a main that serves with net/http alone is a service too: the core makes its module (its go.mod's folder) the root
  const serves = /^package\s+main\b/m.test(src) && !/(^|\/)(_?examples?|testdata)\//.test(path) ? /\.ListenAndServe(?:TLS)?\(/.exec(src) : null;
  if (serves) o.out.push({ kind: 'service-root', tech: 'go', line: o.at(serves.index) });
  const prefix = new Map<string, string>();
  for (const m of src.matchAll(/(\w+)\s*:?=\s*(\w+)\.Group\(\s*"([^"]*)"/g)) prefix.set(m[1], join(prefix.get(m[2]), m[3]));
  // Chi's r.Route("/x", func(r chi.Router) { … }): what its function routes is under /x, and under the Route it is in
  const spans = [...src.matchAll(/\.Route\(\s*"([^"]*)"\s*,\s*func\s*\([^)]*\)\s*\{/g)].map((m) => ({ from: m.index + m[0].length, to: spanEnd(src, m.index + m[0].length, '"`'), prefix: m[1], at: m.index }));
  for (const m of src.matchAll(/\b(\w+)\.(GET|POST|PUT|PATCH|DELETE|Any|Get|Post|Put|Patch|Delete|HandleFunc|Handle)\(\s*"([^"]*)"\s*,\s*([\w.]+)?/g)) {
    const [, obj, verb, raw, handler] = m;
    // Go 1.22's mux takes the method in its pattern: "GET /refunds/{id}"; an address (`http.Get("https://…")`) is a call, not a route
    const own = /^([A-Z]+)\s+(\/.*)$/.exec(raw);
    if (!own && !raw.startsWith('/')) continue;
    const method = /^Handle/.test(verb) ? own?.[1] ?? 'ANY' : verb === 'Any' ? 'ANY' : verb.toUpperCase();
    for (const under of prefixesAt(spans, m.index)) o.out.push({ kind: 'endpoint', method, path: params(join(under, prefix.get(obj), own ? own[2] : raw)), line: o.at(m.index), ...(handler ? { symbol: handler.split('.').pop() } : {}), source: 'code' });
  }
  for (const m of src.matchAll(/func\s*\(\s*(?:\w+\s+)?\*?(\w+)\s*\)\s*TableName\(\)\s*string\s*\{\s*return\s+"([^"]+)"/g)) o.out.push({ kind: 'table', name: m[2], op: 'maps', line: o.at(m.index), symbol: m[1] });
  env(o, src, /os\.(?:Getenv|LookupEnv)\(\s*"([^"]+)"/g);
  topics(o, src, /(?:kafka\.Writer|ProducerMessage|kafka\.Message)\s*\{[^}]*?Topic:\s*"([^"]+)"/g, 'publishes');
  topics(o, src, /ReaderConfig\s*\{[^}]*?Topic:\s*"([^"]+)"/g, 'consumes');
  for (const m of src.matchAll(/http\.(Get|Post|Head)\(\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  for (const m of src.matchAll(/http\.NewRequest(?:WithContext)?\([^"]*?(?:http\.Method(\w+)|"(\w+)")\s*,\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1] ?? m[2], m[3], o.at(m.index)));
  return o.out;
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
      o.out.push({ kind: 'endpoint', method: m[1].toUpperCase(), path: params(join(p).replace(/\[controller\]/gi, name.toLowerCase()).replace(/\[action\]/gi, m[4].toLowerCase())), line: o.at(c.index + (m.index ?? 0)), symbol: `${c[1]}.${m[4]}`, source: 'code' });
    }
  });
  // minimal APIs, with their groups' prefixes
  const prefix = new Map<string, string>();
  for (const m of src.matchAll(/(\w+)\s*=\s*(\w+)\.MapGroup\(\s*"([^"]*)"/g)) prefix.set(m[1], join(prefix.get(m[2]), m[3]));
  for (const m of src.matchAll(/\b(\w+)\.Map(Get|Post|Put|Patch|Delete)\(\s*"([^"]*)"/g)) o.out.push({ kind: 'endpoint', method: m[2].toUpperCase(), path: params(join(prefix.get(m[1]), m[3])), line: o.at(m.index), source: 'code' });
  // EF Core: a DbSet is its property's table, unless the entity names its own
  for (const m of src.matchAll(/DbSet<(\w+)>\s+(\w+)\s*\{/g)) o.out.push({ kind: 'table', name: m[2], op: 'maps', line: o.at(m.index), symbol: m[1] });
  for (const m of src.matchAll(/\[Table\(\s*"([^"]+)"(?:\s*,\s*Schema\s*=\s*"([^"]+)")?\s*\)\][\s\S]{0,200}?class\s+(\w+)/g)) o.out.push({ kind: 'table', name: m[1], ...(m[2] ? { schema: m[2] } : {}), op: 'maps', line: o.at(m.index), symbol: m[3] });
  for (const m of src.matchAll(/Entity<(\w+)>\(\)\s*\.ToTable\(\s*"([^"]+)"/g)) o.out.push({ kind: 'table', name: m[2], op: 'maps', line: o.at(m.index), symbol: m[1] });
  env(o, src, /Environment\.GetEnvironmentVariable\(\s*"([^"]+)"/g);
  topics(o, src, /\.Produce(?:Async)?\(\s*"([\w.-]+)"/g, 'publishes');
  topics(o, src, /\.Subscribe\(\s*"([\w.-]+)"/g, 'consumes');
  for (const m of src.matchAll(/\.(Get|Post|Put|Patch|Delete)(?:FromJson|AsJson|String)?Async\(\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  return o.out;
}

/** Rails' REST actions of `resources`: the API's five (and PUT beside PATCH), filtered by `only:` or `except:`. */
function railsResources(name: string, opts: string, base: string, singular: boolean): Array<[string, string, string]> {
  const all: Array<[string, string, string]> = singular
    ? [['show', 'GET', ''], ['create', 'POST', ''], ['update', 'PATCH', ''], ['update', 'PUT', ''], ['destroy', 'DELETE', '']]
    : [['index', 'GET', ''], ['create', 'POST', ''], ['show', 'GET', '/:id'], ['update', 'PATCH', '/:id'], ['update', 'PUT', '/:id'], ['destroy', 'DELETE', '/:id']];
  // `only: [:index]` or, in the older syntax, `:only => [:index]`
  const list = (k: string) => [...(new RegExp(`(?:${k}:|:${k}\\s*=>)\\s*\\[([^\\]]*)\\]`).exec(opts)?.[1] ?? new RegExp(`(?:${k}:|:${k}\\s*=>)\\s*:(\\w+)`).exec(opts)?.[1] ?? '').matchAll(/:?(\w+)/g)].map((m) => m[1]);
  const only = list('only'), except = list('except');
  return all.filter(([a]) => (!only.length || only.includes(a)) && !except.includes(a)).map(([a, verb, tail]) => [verb, `${join(base, name)}${tail}`, `${name}#${a}`]);
}

export function detectRuby(path: string, src: string): Finding[] {
  if (TEST.test(path)) return [];
  const o = start(src);
  if (/(^|\/)config\/routes\.rb$/.test(path)) {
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
      if (res) for (const [method, p, symbol] of railsResources(res[2], res[3], base, res[1] === 'resource')) o.out.push({ kind: 'endpoint', method, path: p, line: at, symbol, source: 'code' });
      if (verb) o.out.push({ kind: 'endpoint', method: verb[1] === 'match' ? 'ANY' : verb[1].toUpperCase(), path: join(base, verb[2]), line: at, ...(verb[3] ? { symbol: verb[3] } : {}), source: 'code' });
      if (root) o.out.push({ kind: 'endpoint', method: 'GET', path: base, line: at, symbol: root[1], source: 'code' });
      if (/\bdo\s*(\|[^|]*\|)?\s*$/.test(t)) stack.push(ns ? ns[1] : scope ? scope[1] : res ? (res[1] === 'resource' ? res[2] : `${res[2]}/:${res[2].replace(/s$/, '')}_id`) : '');
    }
  } else {
    // Sinatra and its kin: `get '/x' do`
    for (const m of src.matchAll(/^[ \t]*(get|post|put|patch|delete)\s+['"](\/[^'"]*)['"]\s*do\b/gm)) o.out.push({ kind: 'endpoint', method: m[1].toUpperCase(), path: m[2], line: o.at(m.index), source: 'code' });
  }
  for (const c of classes(src, /^class\s+(\w+)\s*<\s*([\w:]+)/gm)) {
    if (/^(ApplicationRecord|ActiveRecord::Base)$/.test(c.bases)) o.out.push({ kind: 'table', name: /self\.table_name\s*=\s*['"]([^'"]+)['"]/.exec(c.body)?.[1] ?? plural(snake(c.name)), op: 'maps', line: o.at(c.index), symbol: c.name });
  }
  env(o, src, /ENV(?:\[\s*['"]([^'"]+)['"]\s*\]|\.fetch\(\s*['"]([^'"]+)['"])/g);
  topics(o, src, /(?:deliver_message|produce(?:_sync|_async)?)\([^)]*?topic:\s*['"]([\w.-]+)['"]/g, 'publishes');
  topics(o, src, /^\s*topic\s+:([\w.-]+)\s+do/gm, 'consumes');
  for (const m of src.matchAll(/\b(?:Faraday|HTTParty|RestClient|HTTP)\.(get|post|put|patch|delete)\(\s*['"](https?:\/\/[^'"#{]+)/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  return o.out;
}

/** Laravel's REST actions of `resource` (and `apiResource`, without the two forms). */
const laravelResources = (name: string, api: boolean, base: string): Array<[string, string, string]> => {
  const one = `{${name.replace(/s$/, '').replace(/.*\//, '')}}`;
  return [['index', 'GET', ''], ...(api ? [] : [['create', 'GET', '/create']]), ['store', 'POST', ''], ['show', 'GET', `/${one}`], ...(api ? [] : [['edit', 'GET', `/${one}/edit`]]), ['update', 'PUT', `/${one}`], ['update', 'PATCH', `/${one}`], ['destroy', 'DELETE', `/${one}`]]
    .map(([a, verb, tail]) => [verb, `${join(base, name)}${tail}`, a]);
};

export function detectPhp(path: string, src: string): Finding[] {
  if (TEST.test(path)) return [];
  const o = start(src);
  if (/(^|\/)routes\/[^/]+\.php$/.test(path)) {
    // routes/api.php is served under /api
    const base = /(^|\/)routes\/api\.php$/.test(path) ? '/api' : '';
    // a group's prefix: Route::prefix('x')->…->group(function () { … }) and Route::group(['prefix' => 'x'], function () { … })
    const spans = [...src.matchAll(/Route::(?:\w+\((?:[^()]|\([^()]*\))*\)->)*?prefix\(\s*['"]([^'"]*)['"]\s*\)(?:->\w+\((?:[^()]|\([^()]*\))*\))*?->group\(\s*function\s*\([^)]*\)\s*(?:use\s*\([^)]*\)\s*)?\{|Route::group\(\s*\[(?:[^[\]]|\[[^\]]*\])*?['"]prefix['"]\s*=>\s*['"]([^'"]*)['"](?:[^[\]]|\[[^\]]*\])*\]\s*,\s*function\s*\([^)]*\)\s*(?:use\s*\([^)]*\)\s*)?\{/g)]
      .map((m) => ({ from: m.index + m[0].length, to: spanEnd(src, m.index + m[0].length, `'"`), prefix: m[1] ?? m[2], at: m.index }));
    for (const m of src.matchAll(/Route::(get|post|put|patch|delete|any)\(\s*['"]([^'"]*)['"](?:\s*,\s*\[\s*([\w\\]+)::class\s*,\s*['"](\w+)['"]\s*\])?/g)) {
      for (const under of prefixesAt(spans, m.index)) o.out.push({ kind: 'endpoint', method: m[1] === 'any' ? 'ANY' : m[1].toUpperCase(), path: join(base, under, m[2]), line: o.at(m.index), ...(m[3] ? { symbol: `${m[3].split('\\').pop()}@${m[4]}` } : {}), source: 'code' });
    }
    for (const m of src.matchAll(/Route::(api)?[Rr]esource\(\s*['"]([^'"]+)['"](?:\s*,\s*([\w\\]+)::class)?/g)) {
      for (const under of prefixesAt(spans, m.index)) for (const [method, p, action] of laravelResources(m[2], !!m[1], join(base, under))) o.out.push({ kind: 'endpoint', method, path: p, line: o.at(m.index), ...(m[3] ? { symbol: `${m[3].split('\\').pop()}@${action}` } : {}), source: 'code' });
    }
  }
  // Symfony: the class's #[Route] prefixes its methods'
  const cls = /#\[Route\(\s*['"]([^'"]*)['"][^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:final\s+|abstract\s+)?class\s+(\w+)/.exec(src);
  for (const m of src.matchAll(/#\[Route\(\s*['"]([^'"]*)['"]((?:[^[\]]|\[[^\]]*\])*)\]\s*(?:#\[(?:[^[\]]|\[[^\]]*\])*\]\s*)*public\s+function\s+(\w+)/g)) {
    const methods = [...(/methods:\s*\[([^\]]*)\]/.exec(m[2])?.[1] ?? '').matchAll(/['"](\w+)['"]/g)].map((x) => x[1].toUpperCase());
    for (const method of methods.length ? methods : ['ANY']) o.out.push({ kind: 'endpoint', method, path: join(cls?.[1], m[1]), line: o.at(m.index), symbol: `${cls?.[2] ?? ''}::${m[3]}`, source: 'code' });
  }
  for (const m of src.matchAll(/class\s+(\w+)\s+extends\s+(?:\\?Illuminate\\Database\\Eloquent\\)?Model\b([\s\S]*?)(?=\bclass\s|(?![\s\S]))/g)) {
    o.out.push({ kind: 'table', name: /protected\s+\$table\s*=\s*['"]([^'"]+)['"]/.exec(m[2])?.[1] ?? plural(snake(m[1])), op: 'maps', line: o.at(m.index), symbol: m[1] });
  }
  for (const m of src.matchAll(/#\[ORM\\Table\(\s*(?:name:\s*)?['"]([^'"]+)['"][^\]]*\][\s\S]{0,200}?class\s+(\w+)/g)) o.out.push({ kind: 'table', name: m[1], op: 'maps', line: o.at(m.index), symbol: m[2] });
  env(o, src, /(?:getenv|\benv)\(\s*['"]([A-Z_][A-Z0-9_]*)['"]|\$_ENV\[\s*['"]([A-Z_][A-Z0-9_]*)['"]/g);
  for (const m of src.matchAll(/Http::(get|post|put|patch|delete)\(\s*['"](https?:\/\/[^'"]+)['"]/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  for (const m of src.matchAll(/->request\(\s*['"](\w+)['"]\s*,\s*['"](https?:\/\/[^'"]+)['"]/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  return o.out;
}

export function detectRust(path: string, src: string): Finding[] {
  if (/(^|\/)tests\//.test(path)) return [];
  const o = start(src);
  // Actix's and Rocket's attributes: #[get("/x")] on the handler
  for (const m of src.matchAll(/#\[(get|post|put|patch|delete)\(\s*"([^"]*)"[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/g)) o.out.push({ kind: 'endpoint', method: m[1].toUpperCase(), path: params(m[2]), line: o.at(m.index), symbol: m[3], source: 'code' });
  // Axum's .nest("/x", router): the routes of a router built in this file (right there, by a fn or in a let) are under /x
  const spans: Span[] = [], after = (x: RegExpExecArray | null) => (x ? x.index + x[0].length : -1);
  for (const m of src.matchAll(/\.nest\(\s*"([^"]*)"\s*,\s*/g)) {
    const arg = m.index + m[0].length, rest = src.slice(arg), fn = /^(?:[\w:]+::)?(\w+)\s*\(/.exec(rest)?.[1], name = /^(\w+)\s*[),]/.exec(rest)?.[1];
    // where that router is built: right there (`Router::new()`, also `axum::Router::…`, up to the nest's `)`), in its fn's body, or after its let's `=` (up to its `;`)
    const from = /^(?:[\w:]+::)?Router::/.test(rest) ? arg : fn ? after(new RegExp(`\\bfn\\s+${fn}\\b[^{;]*\\{`).exec(src)) : name ? after(new RegExp(`\\blet\\s+(?:mut\\s+)?${name}\\b[^=;]*=`).exec(src)) : -1;
    if (from >= 0) spans.push({ from, to: spanEnd(src, from, '"', !fn && name ? ';' : undefined), prefix: m[1], at: m.index });
  }
  // Axum: .route("/x", get(h).post(h2)); Actix: .route("/x", web::get().to(h))
  for (const m of src.matchAll(/\.route\(\s*"([^"]*)"\s*,\s*((?:(?:axum::routing::)?(?:get|post|put|patch|delete|any)\([\w:]*\)\s*\.?\s*)+)\)/g)) {
    for (const under of prefixesAt(spans, m.index)) for (const h of m[2].matchAll(/(get|post|put|patch|delete|any)\(([\w:]*)\)/g)) o.out.push({ kind: 'endpoint', method: h[1] === 'any' ? 'ANY' : h[1].toUpperCase(), path: params(under ? join(under, m[1]) : m[1]), line: o.at(m.index), ...(h[2] ? { symbol: h[2].split('::').pop() } : {}), source: 'code' });
  }
  for (const m of src.matchAll(/(?:\.route|web::resource)\(\s*"([^"]*)"\s*(?:,|\)\s*\.route\()\s*web::(get|post|put|patch|delete)\(\)\.to\(([\w:]+)\)/g)) o.out.push({ kind: 'endpoint', method: m[2].toUpperCase(), path: params(m[1]), line: o.at(m.index), symbol: m[3].split('::').pop(), source: 'code' });
  for (const m of src.matchAll(/table!\s*\{\s*(?:(\w+)\.)?(\w+)\s*\(/g)) o.out.push({ kind: 'table', name: m[2], ...(m[1] ? { schema: m[1] } : {}), op: 'maps', line: o.at(m.index) });
  for (const m of src.matchAll(/#\[sea_orm\([^\]]*table_name\s*=\s*"([^"]+)"/g)) o.out.push({ kind: 'table', name: m[1], op: 'maps', line: o.at(m.index) });
  env(o, src, /(?:std::)?env::var(?:_os)?\(\s*"([^"]+)"/g);
  topics(o, src, /FutureRecord::to\(\s*"([\w.-]+)"/g, 'publishes');
  topics(o, src, /\.subscribe\(\s*&\[\s*"([\w.-]+)"/g, 'consumes');
  for (const m of src.matchAll(/(?:reqwest::|client\.|\.)(get|post|put|patch|delete)\(\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  return o.out;
}

