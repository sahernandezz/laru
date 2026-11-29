/**
 * The tests of every other language, as Java's and JavaScript's are read: each case by its name and line, and its
 * level by where it lives and what it uses. Python (pytest, unittest), Go (testing), .NET (xUnit, NUnit, MSTest), Ruby
 * (RSpec, Minitest), PHP (PHPUnit), Rust (#[test]) and Kotlin (JUnit).
 */
import type { Finding } from './types.ts';
import { lineIndex } from './text.ts';

type Level = 'unit' | 'integration' | 'e2e';
/** The level a test file says by its folder or its name, and by the tools it uses to reach a browser or a real system. */
function levelOf(path: string, src: string, integration: RegExp): Level {
  if (/(^|\/)(e2e|end-to-end|system|features|browser|acceptance)(\/|_|\.)/i.test(path) || /\b(playwright|selenium|capybara|dusk|cypress)\b/i.test(src)) return 'e2e';
  if (/(^|\/|\.)(integration|it|functional|feature|requests)(\/|_|\.)|IntegrationTests?\b/i.test(path) || integration.test(src)) return 'integration';
  return 'unit';
}
/** The cases a pattern finds (its first group that matched is the name), as one finding of their level. */
function found(path: string, src: string, re: RegExp, integration: RegExp, title?: string, level?: Level): Finding[] {
  const lineOf = lineIndex(src);
  const cases = [...src.matchAll(re)].map((m) => ({ name: m.slice(1).find(Boolean) ?? '', line: lineOf(m.index) })).filter((c) => c.name);
  return cases.length ? [{ kind: 'tests', count: cases.length, cases, level: level ?? levelOf(path, src, integration), ...(title ? { title } : {}) }] : [];
}

export const detectPyTests = (path: string, src: string) =>
  found(path, src, /^[ \t]*(?:async\s+)?def\s+(test\w*)\s*\(/gm, /\b(testcontainers|TestClient|LiveServerTestCase)\b/, /^class\s+(Test\w+)/m.exec(src)?.[1]);
export const detectGoTests = (path: string, src: string) =>
  found(path, src, /^func\s+(Test\w+)\s*\(\s*\w+\s+\*testing\.T\s*\)/gm, /\/\/go:build\s+integration|testcontainers|httptest\.NewServer/);
export const detectCsTests = (path: string, src: string) =>
  found(path, src, /\[(?:Fact|Theory|Test|TestMethod|TestCase)\b[^\]]*\]\s*(?:\[[^\]]*\]\s*)*public\s+(?:async\s+)?[\w<>[\],\s]+?\s+(\w+)\s*\(/g, /\b(WebApplicationFactory|Testcontainers|TestServer)\b/, /\bclass\s+(\w+)/.exec(src)?.[1]);
export const detectRbTests = (path: string, src: string) =>
  found(path, src, /^[ \t]*(?:it|specify|scenario|test)\s*\(?\s*['"]([^'"]+)['"]|^[ \t]*def\s+(test_\w+)/gm, /\b(type:\s*:request|ActionDispatch::IntegrationTest)\b/, /^\s*(?:RSpec\.)?describe\s+['"]?([\w:]+)/m.exec(src)?.[1]);
export const detectPhpTests = (path: string, src: string) =>
  found(path, src, /(?:#\[Test\]\s*|@test\b[^/]*\*\/\s*)public\s+function\s+(\w+)|public\s+function\s+(test\w+)/g, /\b(RefreshDatabase|WebTestCase|KernelTestCase)\b/, /\bclass\s+(\w+)/.exec(src)?.[1]);
/** Rust's unit tests live beside the code (`mod tests`); the ones under `tests/` are its integration tests. */
export const detectRsTests = (path: string, src: string) =>
  found(path, src, /#\[(?:tokio::)?test(?:\([^)]*\))?\]\s*(?:#\[[^\]]*\]\s*)*(?:async\s+)?fn\s+(\w+)/g, /^$/, undefined, /(^|\/)tests\//.test(path) ? 'integration' : undefined);
export const detectKtTests = (path: string, src: string) =>
  found(path, src, /@Test\b(?:\s*@\w+(?:\([^)]*\))?)*\s*fun\s+(`[^`]+`|\w+)\s*\(/g, /@(SpringBootTest|QuarkusTest|Testcontainers|DataJpaTest|WebMvcTest)\b/, /\bclass\s+(\w+)/.exec(src)?.[1]);
