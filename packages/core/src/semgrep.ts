/**
 * SAST as a convention: a `semgrep: <rule or ruleset>` check runs Semgrep, when this machine has it, over the files a
 * convention rules, as the reference branch holds them (written to a folder of their own, removed after). Metrics and
 * the version check are off, so nothing of the code is sent; a registry ruleset (`p/owasp-top-ten`) is downloaded.
 * Without Semgrep, or when it fails, the rule says it could not be checked: a skip, never a pass.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';

export interface SemgrepHit { file: string; line: number; rule: string }
export type SemgrepResult = { hits: SemgrepHit[] } | { unchecked: string };

/** A registry rule by its dotted id (`java.lang.security.audit.xxe`) is `r/<id>`; a file of the repo, its path in the checkout; anything else as written. */
export function semgrepConfig(rule: string, checkout?: string): string {
  if (/^[\w-]+(\.[\w-]+){2,}$/.test(rule)) return `r/${rule}`;
  return checkout && !isAbsolute(rule) && existsSync(join(checkout, rule)) ? join(checkout, rule) : rule;
}

/** Semgrep's `--json` answer as hits, or why it ran nothing (a fatal error: a ruleset that does not exist, a bad config). */
export function semgrepHits(out: string, root = ''): SemgrepResult {
  let j: { results?: Array<{ check_id: string; path: string; start?: { line?: number } }>; errors?: Array<{ level?: string; message?: string }> };
  try { j = JSON.parse(out); } catch { return { unchecked: `semgrep gave no JSON: ${out.trim().split('\n').at(-1)?.slice(0, 200) || 'nothing'}` }; }
  const fatal = j.errors?.find((e) => e.level === 'error');
  if (fatal) return { unchecked: `semgrep failed: ${String(fatal.message ?? '').trim().split('\n')[0].slice(0, 200)}` };
  return { hits: (j.results ?? []).map((r) => ({ file: (isAbsolute(r.path) && root ? relative(root, r.path) : r.path).replace(/^\.\//, '').split('\\').join('/'), line: r.start?.line ?? 1, rule: r.check_id })) };
}

/** Runs `config` over these files (path → content), each at its own path in a folder of its own, so its results name them as the repo does. */
export async function runSemgrep(files: Map<string, string>, config: string, bin = 'semgrep'): Promise<SemgrepResult> {
  if (!files.size) return { hits: [] };
  const root = mkdtempSync(join(tmpdir(), 'laru-semgrep-'));
  try {
    for (const [f, src] of files) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), src); }
    // an empty .semgrepignore: Semgrep's default one would leave out tests/ and other files the convention rules
    writeFileSync(join(root, '.semgrepignore'), '');
    const out = await new Promise<string | undefined>((resolve) => execFile(bin, ['scan', '--config', config, '--json', '--metrics=off', '--disable-version-check', '--quiet', '.'],
      { cwd: root, maxBuffer: 256 * 1024 * 1024, timeout: 15 * 60_000, env: { ...process.env, SEMGREP_SEND_METRICS: 'off', SEMGREP_ENABLE_VERSION_CHECK: '0' } },
      // it exits non-zero on its own errors and still prints them as JSON
      (e, stdout) => resolve(e && (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : stdout)));
    if (out === undefined) return { unchecked: 'semgrep is not installed: install it (pip install semgrep, or brew install semgrep) and check again' };
    // a rule of a file is named after the file's folder (`home.me.repo..semgrep.no-eval`): its own id is what the person wrote
    const folder = isAbsolute(config) && existsSync(config) ? [dirname(config), realpathSync(dirname(config))].map((d) => `${d.replace(/^\/+/, '').split('/').join('.')}.`) : [];
    const r = semgrepHits(out, root);
    return 'hits' in r ? { hits: r.hits.map((h) => ({ ...h, rule: folder.reduce((id, p) => (id.startsWith(p) ? id.slice(p.length) : id), h.rule) })) } : r;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
