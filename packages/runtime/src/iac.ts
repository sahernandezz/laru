/**
 * The infrastructure's configuration of every project (core's iac.ts): Trivy's config checks in its pinned container,
 * with no network at all (its checks are the ones it carries, `--skip-check-update`) and the project mounted read-only,
 * and Laru's own checks of the compose files, which Trivy does not read.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { composeFilesIn, composeIssues, k8sIn, k8sIssues, IAC_SKIP, readTrivyConfig, saveIac, type IacRun, type Workspace } from '@laru/core';
import { docker, LABEL } from './docker.ts';
import { TRIVY_IMAGE } from './images.ts';
import { EnvError } from './up.ts';

/** Every project's Dockerfiles, compose files, Kubernetes manifests, Helm charts and Terraform, checked. */
export async function auditInfra(ws: Workspace, o: { each?: (repo: string) => void } = {}): Promise<IacRun> {
  const repos = ws.repos.filter((r) => ws.checkouts?.[r.name]);
  if (!repos.length) throw new EnvError('no project checked out on this machine: laru repos sync');
  const run: IacRun = { at: new Date().toISOString(), repos: repos.map((r) => r.name), files: 0, issues: [], errors: [] };
  for (const r of repos) {
    const dir = ws.checkouts[r.name];
    o.each?.(r.name);
    try {
      const out = await docker(['run', '--rm', '--network', 'none', '--label', `${LABEL.tool}=trivy`, '-v', `${dir}:/src:ro`, TRIVY_IMAGE,
        'config', '--skip-check-update', '--skip-version-check', '--disable-telemetry', '--quiet', '--format', 'json', '--skip-dirs', IAC_SKIP.map((d) => `**/${d}`).join(','), '/src'], { timeoutMs: 10 * 60_000 });
      const t = readTrivyConfig(out, r.name);
      run.issues.push(...t.issues);
      run.files += t.files;
    } catch (e) { run.errors.push({ repo: r.name, why: `Trivy: ${(e as Error).message.split('\n')[0]}` }); }
    // Kubernetes Services that take a workload outside the cluster (its charts rendered too)
    try { run.issues.push(...k8sIssues(k8sIn(dir, dir, r.name))); } catch (e) { run.errors.push({ repo: r.name, why: `Kubernetes: ${(e as Error).message.split('\n')[0]}` }); }
    for (const f of composeFilesIn(dir)) {
      run.files++;
      try { run.issues.push(...composeIssues(r.name, f, readFileSync(join(dir, f), 'utf8'))); } catch (e) { run.errors.push({ repo: r.name, why: `${f}: ${(e as Error).message.split('\n')[0]}` }); }
    }
  }
  return saveIac(ws, run);
}
