/**
 * What the code of every other language says of the system, as Java's and JavaScript's do: the endpoints it serves
 * (method, path, handler), the tables it maps, the topics it publishes or consumes, the HTTP calls it makes and the
 * environment variables it reads. Python (Flask, FastAPI, Django), Go (net/http, Gin, Echo, Chi), .NET (ASP.NET Core
 * controllers and minimal APIs, EF Core), Ruby (Rails, Sinatra, ActiveRecord), PHP (Laravel, Symfony, Eloquent,
 * Doctrine) and Rust (Axum, Actix, Rocket, Diesel). Read as text, by the framework's usual shapes.
 */
import type { Finding } from './types.ts';
import { flagReads, lineIndex } from './text.ts';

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

export function detectPython(path: string, src: string): Finding[] {
  if (TEST.test(path)) return [];
  const o = start(src);
  // a Blueprint's or an APIRouter's prefix, by the name it was given here
  const prefix = new Map([...src.matchAll(/^(\w+)\s*=\s*(?:Blueprint|APIRouter)\(([^)]*)\)/gm)].map((m) => [m[1], /(?:url_prefix|prefix)\s*=\s*["']([^"']*)["']/.exec(m[2])?.[1] ?? '']));
  for (const m of src.matchAll(/^[ \t]*@(\w+)\.(route|api_route|get|post|put|patch|delete)\(\s*["']([^"']*)["']([^)]*)\)[^\n]*\n(?:[ \t]*@[^\n]*\n)*[ \t]*(?:async\s+)?def\s+(\w+)/gm)) {
    const [, obj, verb, p, rest, fn] = m;
    const listed = [.../methods\s*=\s*\[([^\]]*)\]/.exec(rest)?.[1].matchAll(/["'](\w+)["']/g) ?? []].map((x) => x[1].toUpperCase());
    for (const method of verb === 'route' || verb === 'api_route' ? (listed.length ? listed : ['GET']) : [verb.toUpperCase()]) o.out.push({ kind: 'endpoint', method, path: params(join(prefix.get(obj), p)), line: o.at(m.index), symbol: fn, source: 'code' });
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
  return done(o, src);
}

export function detectGo(path: string, src: string): Finding[] {
  if (/_test\.go$/.test(path)) return [];
  const o = start(src);
  // a group's prefix, after the one it was made from: `v1 := api.Group("/v1")`
  const prefix = new Map<string, string>();
  for (const m of src.matchAll(/(\w+)\s*:?=\s*(\w+)\.Group\(\s*"([^"]*)"/g)) prefix.set(m[1], join(prefix.get(m[2]), m[3]));
  for (const m of src.matchAll(/\b(\w+)\.(GET|POST|PUT|PATCH|DELETE|Any|Get|Post|Put|Patch|Delete|HandleFunc|Handle)\(\s*"([^"]*)"\s*,\s*([\w.]+)?/g)) {
    const [, obj, verb, raw, handler] = m;
    // Go 1.22's mux takes the method in its pattern: "GET /refunds/{id}"; an address (`http.Get("https://…")`) is a call, not a route
    const own = /^([A-Z]+)\s+(\/.*)$/.exec(raw);
    if (!own && !raw.startsWith('/')) continue;
    const method = /^Handle/.test(verb) ? own?.[1] ?? 'ANY' : verb === 'Any' ? 'ANY' : verb.toUpperCase();
    o.out.push({ kind: 'endpoint', method, path: params(join(prefix.get(obj), own ? own[2] : raw)), line: o.at(m.index), ...(handler ? { symbol: handler.split('.').pop() } : {}), source: 'code' });
  }
  for (const m of src.matchAll(/func\s*\(\s*(?:\w+\s+)?\*?(\w+)\s*\)\s*TableName\(\)\s*string\s*\{\s*return\s+"([^"]+)"/g)) o.out.push({ kind: 'table', name: m[2], op: 'maps', line: o.at(m.index), symbol: m[1] });
  env(o, src, /os\.(?:Getenv|LookupEnv)\(\s*"([^"]+)"/g);
  topics(o, src, /(?:kafka\.Writer|ProducerMessage|kafka\.Message)\s*\{[^}]*?Topic:\s*"([^"]+)"/g, 'publishes');
  topics(o, src, /ReaderConfig\s*\{[^}]*?Topic:\s*"([^"]+)"/g, 'consumes');
  for (const m of src.matchAll(/http\.(Get|Post|Head)\(\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  for (const m of src.matchAll(/http\.NewRequest(?:WithContext)?\([^"]*?(?:http\.Method(\w+)|"(\w+)")\s*,\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1] ?? m[2], m[3], o.at(m.index)));
  return done(o, src);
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
  return done(o, src);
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
  return done(o, src);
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
    for (const m of src.matchAll(/Route::(get|post|put|patch|delete|any)\(\s*['"]([^'"]*)['"](?:\s*,\s*\[\s*([\w\\]+)::class\s*,\s*['"](\w+)['"]\s*\])?/g)) {
      o.out.push({ kind: 'endpoint', method: m[1] === 'any' ? 'ANY' : m[1].toUpperCase(), path: join(base, m[2]), line: o.at(m.index), ...(m[3] ? { symbol: `${m[3].split('\\').pop()}@${m[4]}` } : {}), source: 'code' });
    }
    for (const m of src.matchAll(/Route::(api)?[Rr]esource\(\s*['"]([^'"]+)['"](?:\s*,\s*([\w\\]+)::class)?/g)) {
      for (const [method, p, action] of laravelResources(m[2], !!m[1], base)) o.out.push({ kind: 'endpoint', method, path: p, line: o.at(m.index), ...(m[3] ? { symbol: `${m[3].split('\\').pop()}@${action}` } : {}), source: 'code' });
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
  return done(o, src);
}

export function detectRust(path: string, src: string): Finding[] {
  if (/(^|\/)tests\//.test(path)) return [];
  const o = start(src);
  // Actix's and Rocket's attributes: #[get("/x")] on the handler
  for (const m of src.matchAll(/#\[(get|post|put|patch|delete)\(\s*"([^"]*)"[^\]]*\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/g)) o.out.push({ kind: 'endpoint', method: m[1].toUpperCase(), path: params(m[2]), line: o.at(m.index), symbol: m[3], source: 'code' });
  // Axum: .route("/x", get(h).post(h2)); Actix: .route("/x", web::get().to(h))
  for (const m of src.matchAll(/\.route\(\s*"([^"]*)"\s*,\s*((?:(?:axum::routing::)?(?:get|post|put|patch|delete|any)\([\w:]*\)\s*\.?\s*)+)\)/g)) {
    for (const h of m[2].matchAll(/(get|post|put|patch|delete|any)\(([\w:]*)\)/g)) o.out.push({ kind: 'endpoint', method: h[1] === 'any' ? 'ANY' : h[1].toUpperCase(), path: params(m[1]), line: o.at(m.index), ...(h[2] ? { symbol: h[2].split('::').pop() } : {}), source: 'code' });
  }
  for (const m of src.matchAll(/(?:\.route|web::resource)\(\s*"([^"]*)"\s*(?:,|\)\s*\.route\()\s*web::(get|post|put|patch|delete)\(\)\.to\(([\w:]+)\)/g)) o.out.push({ kind: 'endpoint', method: m[2].toUpperCase(), path: params(m[1]), line: o.at(m.index), symbol: m[3].split('::').pop(), source: 'code' });
  for (const m of src.matchAll(/table!\s*\{\s*(?:(\w+)\.)?(\w+)\s*\(/g)) o.out.push({ kind: 'table', name: m[2], ...(m[1] ? { schema: m[1] } : {}), op: 'maps', line: o.at(m.index) });
  for (const m of src.matchAll(/#\[sea_orm\([^\]]*table_name\s*=\s*"([^"]+)"/g)) o.out.push({ kind: 'table', name: m[1], op: 'maps', line: o.at(m.index) });
  env(o, src, /(?:std::)?env::var(?:_os)?\(\s*"([^"]+)"/g);
  topics(o, src, /FutureRecord::to\(\s*"([\w.-]+)"/g, 'publishes');
  topics(o, src, /\.subscribe\(\s*&\[\s*"([\w.-]+)"/g, 'consumes');
  for (const m of src.matchAll(/(?:reqwest::|client\.|\.)(get|post|put|patch|delete)\(\s*"(https?:\/\/[^"]+)"/g)) o.out.push(call(m[1], m[2], o.at(m.index)));
  return done(o, src);
}

