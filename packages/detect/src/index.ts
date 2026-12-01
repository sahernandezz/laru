/**
 * The detectors: given a file path and its contents, what does the code say about the system?
 * Pure functions with no I/O, so the core can cache their output by blob hash.
 */
import type { Finding } from './types.ts';
import { detectJava, detectKotlin } from './java.ts';
import { detectJs } from './node.ts';
import { detectProperties, detectYamlConfig } from './config.ts';
import { detectCSharp, detectGo, detectPhp, detectPython, detectRuby, detectRust } from './langs.ts';
import { detectCsTests, detectGoTests, detectKtTests, detectPhpTests, detectPyTests, detectRbTests, detectRsTests } from './tests.ts';
import { detectCargo, detectComposer, detectCsproj, detectGemfile, detectGoMod, detectPyproject, detectRequirements, gradleDeps } from './manifests.ts';
import { detectMigration, MIGRATION_PATH } from './migrations.ts';
import { detectCompose, detectDockerfile, detectEnvFile, detectGradle, detectNginx, detectOpenApi, detectPackageJson, detectPom, detectPrisma, detectProxyConf, detectPubspec, detectSql, detectXcode } from './files.ts';
import { SKIP_DIR } from './text.ts';

export type { Auth, Ecosystem, Finding, FindingOf, MigrationTool, Param, Tech } from './types.ts';
export { envName, normalizePath, topLevel } from './text.ts';
export { detectMigration, MIGRATION_PATH } from './migrations.ts';
export { codeLang, codeLines, duplicatedBlocks, importsIn, metricsIn, MANIFEST, TEST_CODE, type CodeFunction, type CodeImports, type CodeLang, type CodeMetrics, type DupBlock } from './quality.ts';

/** Bump when a detector changes what it emits: cached findings from an older version are re-read. */
export const DETECTORS_VERSION = 21; // 21: Spring Security's central rules (the `authorizeHttpRequests` chain, `ignoring()`) are guards by path. 20: Gradle's developmentOnly (dev scope), testCompileOnly and testAnnotationProcessor are dependencies too. 19: a Gradle dependency with no version says Spring Boot's BOM fixes it (`managedBy`), as a Maven one says its parent. 18: a router mounted from another file is said in every framework (`mount` from Flask, Django, Express, Hono, Fastify, Gin, Echo and Chi), an endpoint says its `router` in more languages and the `base` a mount may replace (`replaces`). 17: an endpoint says the auth its code asks (`auth`), FastAPI routers and their mounts (`router`, `mount`), Django/Rails guards, feature flags, database migrations, and Kotlin's env vars and flags. 16: the endpoints, tables, topics, calls and variables of Python, Go, .NET, Ruby, PHP and Rust, and the services their web frameworks make. 15: the tests of Python, Go, .NET, Ruby, PHP, Rust and Kotlin. 14: the libraries of Python, Go, .NET, Ruby, PHP, Rust and Gradle manifests. 13: a Next.js app is a web front (stack next), no longer a node server. 12: a topic says the type of the message its code sends or takes, its key and a consumer's group, and a data class its fields (`shape`); 11: a test case says its title (@DisplayName, the string of an `it`), and its file what it tests (its class's @DisplayName or Javadoc, its first `describe`); a Maven dependency's version is resolved from the pom's properties, or says the parent or BOM that fixes it; 10: a Dockerfile says the image it builds from (its last FROM); 9: an endpoint says its parameters, the body it returns and the statuses its handler answers (an OpenAPI one also its summary); 8: mobile fronts (React Native, Expo, Flutter, Android, iOS) and the stack of a web one; 7: Angular `new HttpRequest(verb, url)` is an outbound call; 6: a topic a service creates says its partitions; 5: a tests finding lists its cases by name and line; 4: an env-var finding says `hasDefault`, no longer the default's value

type Detector = (path: string, src: string) => Finding[];
const RULES: Array<[RegExp, Detector]> = [
  [/\.java$/, detectJava],
  [/\.(?:[cm]?js|jsx|tsx?)$/, detectJs],
  [/(^|\/)(application|bootstrap)(-[\w-]+)?\.properties$/, detectProperties],
  [/(^|\/)(application|bootstrap)(-[\w-]+)?\.ya?ml$/, detectYamlConfig],
  [/(^|\/)pom\.xml$/, (_p, s) => detectPom(s)],
  [/(^|\/)package\.json$/, (_p, s) => detectPackageJson(s)],
  [/(^|\/)pubspec\.yaml$/, (_p, s) => detectPubspec(s)],
  [/(^|\/)build\.gradle(\.kts)?$/, (p, s) => [...detectGradle(p, s), ...gradleDeps(s)]],
  [/(^|\/)requirements[\w.-]*\.txt$/, detectRequirements],
  [/(^|\/)(test_[^/]*|[^/]*_test)\.py$/, detectPyTests],
  [/_test\.go$/, detectGoTests],
  [/(Tests?|Specs?)\.cs$|(^|\/)[^/]*tests?[^/]*\/(.+\/)?[^/]+\.cs$/i, detectCsTests],
  [/_(spec|test)\.rb$/, detectRbTests],
  [/Test\.php$/, detectPhpTests],
  [/\.rs$/, detectRsTests],
  [/Tests?\.kt$/, detectKtTests],
  [/\.kt$/, detectKotlin],
  [/(^|\/)pyproject\.toml$/, (_p, s) => detectPyproject(s)],
  [/(^|\/)go\.mod$/, (_p, s) => detectGoMod(s)],
  [/\.(cs|fs|vb)proj$/, detectCsproj],
  [/\.py$/, detectPython],
  [/\.go$/, detectGo],
  [/\.cs$/, detectCSharp],
  [/\.rb$/, detectRuby],
  [/\.php$/, detectPhp],
  [/\.rs$/, detectRust],
  [/(^|\/)Gemfile$/, (_p, s) => detectGemfile(s)],
  [/(^|\/)composer\.json$/, (_p, s) => detectComposer(s)],
  [/(^|\/)Cargo\.toml$/, (_p, s) => detectCargo(s)],
  [/\.xcodeproj\/project\.pbxproj$/, (p) => detectXcode(p)],
  [/(^|\/)Dockerfile(\.[\w-]+)?$/, (_p, s) => detectDockerfile(s)],
  [/(^|\/)(docker-)?compose(\.[\w-]+)?\.ya?ml$/, (_p, s) => detectCompose(s)],
  [/(^|\/)nginx[^/]*\.conf$|(^|\/)nginx\/.*\.conf$/, (_p, s) => detectNginx(s)],
  [/(^|\/)proxy\.conf\.json$/, (_p, s) => detectProxyConf(s)],
  [/\.sql$/, (_p, s) => detectSql(s)],
  [/(^|\/)(\.env\.(example|sample|template|dist)|example\.env|[\w-]+\.env\.example)$/, (_p, s) => detectEnvFile(s)],
  [/(^|\/)(openapi|swagger)[\w.-]*\.(ya?ml|json)$/i, detectOpenApi],
  [/\.prisma$/, (_p, s) => detectPrisma(s)],
  [MIGRATION_PATH, detectMigration],
];

export function isRelevant(path: string): boolean {
  return !SKIP_DIR.test('/' + path) && !/\.d\.ts$|\.min\.js$/.test(path) && RULES.some(([re]) => re.test(path));
}

export function detectFile(path: string, src: string): Finding[] {
  const out: Finding[] = [];
  for (const [re, fn] of RULES) if (re.test(path)) out.push(...fn(path, src));
  return out;
}
