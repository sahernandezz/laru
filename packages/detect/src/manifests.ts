/**
 * The libraries a project declares in its own ecosystem's manifest, beyond pom.xml and package.json: Python
 * (requirements, pyproject), Go (go.mod), .NET (.csproj, .fsproj, .vbproj), Ruby (Gemfile), PHP (composer.json), Rust
 * (Cargo.toml) and Gradle's build scripts. A version is kept as written; the exact one, when only a lockfile says it,
 * is read when it is needed (vulnerabilities).
 */
import type { Ecosystem, Finding, Tech } from './types.ts';

/** A web framework among a manifest's libraries makes its folder a service of that language, as Spring's pom or Express's package.json do. */
const SERVES: Array<[Tech, RegExp]> = [
  ['python', /^(fastapi|flask|django|starlette|aiohttp|tornado|sanic|falcon|bottle|quart|litestar)$/],
  ['go', /^(github\.com\/(gin-gonic\/gin|labstack\/echo(\/v\d+)?|go-chi\/chi(\/v\d+)?|gofiber\/fiber(\/v\d+)?|gorilla\/mux)|google\.golang\.org\/grpc|connectrpc\.com\/connect)$/],
  ['ruby', /^(rails|sinatra|hanami|grape|roda)$/],
  ['php', /^(laravel\/(framework|lumen-framework)|symfony\/(framework-bundle|http-kernel)|slim\/slim)$/],
  ['rust', /^(axum|actix-web|rocket|warp|poem|tide)$/],
];
/** The service-root a manifest's libraries make, when one of them serves the web. */
const served = (found: Finding[], tech: Tech, name?: string): Finding[] => {
  const re = SERVES.find(([t]) => t === tech)?.[1];
  return re && found.some((f) => f.kind === 'dependency' && f.scope !== 'dev' && re.test(f.name)) ? [{ kind: 'service-root', tech, ...(name ? { name } : {}), line: 1 }, ...found] : found;
};

const dep = (ecosystem: Ecosystem, name: string, version?: string, scope?: string): Finding => ({ kind: 'dependency', ecosystem, name, ...(version ? { version } : {}), ...(scope ? { scope } : {}) });

/** A PEP 508 requirement: its name (lower case, `_` and `.` as `-`, as PyPI compares them) and its version when pinned with `==`. */
function pep508(line: string): [string, string | undefined] | null {
  const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*(.*)$/.exec(line.split(/[;#]/)[0]);
  if (!m) return null;
  return [m[1].toLowerCase().replace(/[._]+/g, '-'), /^==\s*([\w.!+-]+)\s*$/.exec(m[2].trim())?.[1] ?? (m[2].trim() || undefined)];
}

export function detectRequirements(path: string, src: string): Finding[] {
  const dev = /dev|test/i.test(path.split('/').pop() ?? '') ? 'dev' : undefined;
  return served(src.split('\n').map((l) => l.trim()).filter((l) => l && !/^(#|-|git\+|https?:|\.)/.test(l)).map(pep508).filter((x): x is [string, string | undefined] => !!x).map(([n, v]) => dep('pypi', n, v, dev)), 'python');
}

/** The body of a TOML table, up to the next one. */
const table = (src: string, name: string) => new RegExp(`^\\[${name.replace(/[.[\]]/g, (c) => `\\${c}`)}\\]\\s*$([\\s\\S]*?)(?=^\\[|(?![\\s\\S]))`, 'm').exec(src)?.[1] ?? '';
/** A TOML array of strings at a key: `dependencies = ["a>=1", "b==2"]`, on one line or several. */
const tomlArray = (body: string, key: string) => [...(new RegExp(`^${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm').exec(body)?.[1] ?? '').matchAll(/"([^"]+)"|'([^']+)'/g)].map((m) => m[1] ?? m[2]);
/** `name = "1.2"` or `name = { version = "1.2", … }` of a TOML table. */
const tomlDeps = (body: string) => [...body.matchAll(/^([\w.-]+)\s*=\s*(?:"([^"]*)"|\{[^}]*?\bversion\s*=\s*"([^"]*)"[^}]*\}|\{[^}]*\})/gm)].map((m) => [m[1], m[2] ?? m[3]] as [string, string | undefined]);

export function detectPyproject(src: string): Finding[] {
  const out: Finding[] = [];
  for (const r of tomlArray(table(src, 'project'), 'dependencies')) { const p = pep508(r); if (p) out.push(dep('pypi', ...p)); }
  for (const [n, v] of tomlDeps(table(src, 'tool.poetry.dependencies'))) if (n !== 'python') out.push(dep('pypi', n.toLowerCase(), v));
  for (const [n, v] of tomlDeps(table(src, 'tool.poetry.group.dev.dependencies'))) out.push(dep('pypi', n.toLowerCase(), v, 'dev'));
  return served(out, 'python', /^name\s*=\s*"([^"]+)"/m.exec(table(src, 'project') || table(src, 'tool.poetry'))?.[1]);
}

export function detectGoMod(src: string): Finding[] {
  const out: Finding[] = [];
  const lines = [...src.matchAll(/^require\s+([^\s(]+)\s+(v[^\s]+)(.*)$/gm), ...[...src.matchAll(/^require\s*\(([\s\S]*?)^\)/gm)].flatMap((b) => [...b[1].matchAll(/^\s*([^\s/][^\s]*)\s+(v[^\s]+)(.*)$/gm)])];
  for (const m of lines) out.push(dep('go', m[1], m[2], /\/\/\s*indirect/.test(m[3]) ? 'indirect' : undefined));
  return served(out, 'go', /^module\s+(\S+)/m.exec(src)?.[1]?.split('/').pop());
}

export function detectCsproj(path: string, src: string): Finding[] {
  // a project of the web SDK serves the web: ASP.NET Core
  const web: Finding[] = /Sdk="Microsoft\.NET\.Sdk\.Web"/.test(src) ? [{ kind: 'service-root', tech: 'dotnet', name: path.split('/').pop()!.replace(/\.\w+proj$/, ''), line: 1 }] : [];
  return [...web, ...[...src.matchAll(/<PackageReference\s+([^>]*?)(\/>|>([\s\S]*?)<\/PackageReference>)/g)].flatMap((m) => {
    const name = /Include="([^"]+)"/.exec(m[1])?.[1], version = /Version="([^"]+)"/.exec(m[1])?.[1] ?? /<Version>([^<]+)<\/Version>/.exec(m[3] ?? '')?.[1];
    return name ? [dep('nuget', name, version)] : [];
  })];
}

export function detectGemfile(src: string): Finding[] {
  let group: string | undefined;
  const out: Finding[] = [];
  for (const l of src.split('\n')) {
    const g = /^\s*group\s+(.+?)\s+do\b/.exec(l);
    if (g) { group = /:development|:test/.test(g[1]) ? 'dev' : undefined; continue; }
    if (/^\s*end\b/.test(l)) { group = undefined; continue; }
    const m = /^\s*gem\s+['"]([^'"]+)['"](?:\s*,\s*['"]([^'"]+)['"])?/.exec(l);
    if (m) out.push(dep('rubygems', m[1], m[2], group));
  }
  return served(out, 'ruby');
}

export function detectComposer(src: string): Finding[] {
  let c: { name?: string; require?: Record<string, string>; 'require-dev'?: Record<string, string> };
  try { c = JSON.parse(src); } catch { return []; }
  const real = (n: string) => n.includes('/');  // `php` and `ext-*` are the platform, not a library
  return served([
    ...Object.entries(c.require ?? {}).filter(([n]) => real(n)).map(([n, v]) => dep('packagist', n, v)),
    ...Object.entries(c['require-dev'] ?? {}).filter(([n]) => real(n)).map(([n, v]) => dep('packagist', n, v, 'dev')),
  ], 'php', c.name?.split('/').pop());
}

export function detectCargo(src: string): Finding[] {
  return served([...tomlDeps(table(src, 'dependencies')).map(([n, v]) => dep('cargo', n, v)), ...tomlDeps(table(src, 'dev-dependencies')).map(([n, v]) => dep('cargo', n, v, 'dev'))], 'rust', /^name\s*=\s*"([^"]+)"/m.exec(table(src, 'package'))?.[1]);
}

/**
 * Gradle's `implementation 'g:a:v'`, `api("g:a:v")`, `testImplementation …`: what only tests use is test scope, what only
 * runs while developing (`developmentOnly`, Spring Boot's devtools) dev scope. With
 * Spring Boot's plugin and io.spring.dependency-management, one without a version takes it from Boot's BOM.
 */
export function gradleDeps(src: string): Finding[] {
  const boot = /io\.spring\.dependency-management/.test(src) ? /\bid\s*\(?\s*['"]org\.springframework\.boot['"]\s*\)?\s*version\s*\(?\s*['"]([^'"]+)/.exec(src)?.[1] : undefined;
  return [...src.matchAll(/^\s*(\w+)\s*\(?\s*['"]([\w.-]+):([\w.-]+)(?::([^'"@]+))?['"]/gm)]
    .filter((m) => /^(implementation|api|compile|runtimeOnly|compileOnly|developmentOnly|testImplementation|testRuntimeOnly|testCompileOnly|testAnnotationProcessor|testCompile|kapt|annotationProcessor)$/.test(m[1]))
    .map((m) => ({ ...dep('maven', `${m[2]}:${m[3]}`, m[4], /^test/.test(m[1]) ? 'test' : m[1] === 'developmentOnly' ? 'dev' : /compileOnly|annotationProcessor|kapt/.test(m[1]) ? 'provided' : undefined), ...(!m[4] && boot ? { managedBy: `spring-boot-dependencies ${boot}` } : {}) }));
}
