/**
 * The known vulnerabilities of the images Laru builds for envs, found by Trivy in a container of its own: a pinned
 * image, its database cached in a Laru volume. Trivy downloads its public database (data comes in, nothing goes out):
 * the image is read from this machine's Docker, never looked for in a registry (`--image-src docker`), and nothing of
 * it is looked up anywhere (`--offline-scan`, no telemetry).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { imageAuditFile, lastImageAudit, SEVERITIES, stateDir, type ImageAudit, type ImageScan, type ImageVuln, type Workspace } from '@laru/core';
import type { ComposeDoc } from './compose.ts';
import { docker, LABEL } from './docker.ts';
import { envDir, listEnvs } from './env.ts';
import { EnvError } from './up.ts';

/** Trivy 0.76.1, by the digest of its multi-platform index: a tag can be moved, a digest cannot. */
export const TRIVY_IMAGE = 'aquasec/trivy:0.76.1@sha256:790fd66d1697395d8693d1acaa1ea702406a20f109b6fc7bac8db623eca6c06c';
/** Trivy's databases, kept between scans (a first scan downloads them). */
export const TRIVY_DB = 'laru-trivy-db';

interface TrivyReport {
  Metadata?: { ImageID?: string; OS?: { Family?: string; Name?: string } };
  Results?: Array<{ Vulnerabilities?: Array<{ VulnerabilityID: string; PkgName: string; InstalledVersion?: string; FixedVersion?: string; Severity?: string; Title?: string }> }>;
}

/** Trivy's JSON report as one scan: each vulnerability once (a package two results list), the worst first, and their counts by severity. */
export function readTrivy(image: string, json: string, at = new Date().toISOString()): ImageScan {
  const r = JSON.parse(json) as TrivyReport, seen = new Map<string, ImageVuln>();
  for (const res of r.Results ?? []) for (const v of res.Vulnerabilities ?? []) {
    const severity = SEVERITIES.includes((v.Severity ?? '').toUpperCase()) ? v.Severity!.toUpperCase() : 'UNKNOWN';
    seen.set(`${v.VulnerabilityID} ${v.PkgName} ${v.InstalledVersion}`, { id: v.VulnerabilityID, pkg: v.PkgName, version: v.InstalledVersion ?? '', severity, ...(v.FixedVersion ? { fixed: v.FixedVersion } : {}), ...(v.Title ? { title: v.Title } : {}) });
  }
  const vulns = [...seen.values()].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.id.localeCompare(b.id));
  const counts: Record<string, number> = {};
  for (const v of vulns) counts[v.severity] = (counts[v.severity] ?? 0) + 1;
  const os = [r.Metadata?.OS?.Family, r.Metadata?.OS?.Name].filter(Boolean).join(' ');
  return { image, at, ...(r.Metadata?.ImageID ? { digest: r.Metadata.ImageID } : {}), ...(os ? { os } : {}), counts, vulns };
}

/** The images an env builds from source, by service, as its last up rendered them (its compose.yml). */
export function builtImages(ws: Workspace, env: string): Array<{ service: string; image: string }> {
  const file = join(envDir(ws, env), 'compose.yml');
  if (!existsSync(file)) return [];
  const doc = parse(readFileSync(file, 'utf8')) as ComposeDoc;
  return Object.entries(doc.services ?? {}).filter(([, s]) => s.build && s.image).map(([k, s]) => ({ service: s.labels?.[LABEL.service] ?? k, image: String(s.image) }));
}

/** One image as Trivy reads it from this machine's Docker, with its digest; what fails is kept as the scan's error. */
async function scanImage(image: string): Promise<ImageScan> {
  const at = new Date().toISOString();
  const digest = await docker(['image', 'inspect', '--format', '{{.Id}}', image]).then((o) => o.trim(), () => '');
  if (!digest) return { image, at, counts: {}, vulns: [], error: 'not on this machine: the next laru up builds it' };
  try {
    // ponytail: Docker's socket at its usual path (Docker Desktop, Colima, Linux); a rootless or remote engine needs its own
    const out = await docker(['run', '--rm', '--label', `${LABEL.tool}=trivy`, '-v', '/var/run/docker.sock:/var/run/docker.sock', '-v', `${TRIVY_DB}:/cache`, TRIVY_IMAGE,
      'image', '--cache-dir', '/cache', '--image-src', 'docker', '--scanners', 'vuln', '--offline-scan', '--skip-version-check', '--disable-telemetry', '--quiet', '--timeout', '15m', '--format', 'json', image], { timeoutMs: 20 * 60_000 });
    return { ...readTrivy(image, out, at), digest };
  } catch (e) { return { image, at, digest, counts: {}, vulns: [], error: (e as Error).message }; }
}

/**
 * Scans the images Laru built for an env (every env, without one), or only a service's (`svc:<name>`), and keeps each
 * env's in Laru's state with its digest; the same image in two envs is scanned once. A service's scan leaves the
 * others of its envs as they were.
 */
export async function auditImages(ws: Workspace, opts: { env?: string; service?: string; each?: (at: { image: string; service: string; env: string }, done: number, total: number) => void } = {}): Promise<ImageAudit> {
  if (opts.env && !listEnvs(ws).includes(opts.env)) throw new EnvError(`no env "${opts.env}"`);
  const audit: ImageAudit = lastImageAudit(ws) ?? { envs: {} };
  const scans = new Map<string, Promise<ImageScan>>();
  const envs = (opts.env ? [opts.env] : listEnvs(ws)).map((env) => ({ env, mine: builtImages(ws, env).filter((b) => !opts.service || `svc:${b.service}` === opts.service) }));
  const total = new Set(envs.flatMap((e) => e.mine.map((b) => b.image))).size;
  let cache: Promise<string> | undefined, found = 0;
  for (const { env, mine } of envs) {
    const kept = opts.service ? Object.fromEntries(Object.entries(audit.envs[env] ?? {}).filter(([s]) => s !== opts.service)) : {};
    for (const b of mine) {
      found++;
      cache ??= docker(['volume', 'create', '--label', `${LABEL.tool}=trivy`, TRIVY_DB]);
      await cache;
      if (!scans.has(b.image)) { opts.each?.({ image: b.image, service: `svc:${b.service}`, env }, scans.size, total); scans.set(b.image, scanImage(b.image)); }
      kept[`svc:${b.service}`] = await scans.get(b.image)!;
    }
    if (Object.keys(kept).length) audit.envs[env] = kept;
    else delete audit.envs[env];
  }
  if (!found) throw new EnvError(opts.service ? `no image of ${opts.service} that Laru built: laru up builds them` : opts.env ? `no image Laru built in ${opts.env}: laru up builds them` : 'no image Laru built in any env: laru up builds them');
  mkdirSync(stateDir(ws), { recursive: true });
  writeFileSync(imageAuditFile(ws), JSON.stringify(audit));
  return audit;
}
