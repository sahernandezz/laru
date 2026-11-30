/**
 * The images Laru builds for envs, scanned by Trivy in its own pinned container through Laru's docker: each built
 * service's image once, read from this machine's Docker only, kept with its digest by env and service, the worst first.
 * Against a fake docker first on PATH that answers as Trivy's JSON report does.
 */
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { imageAuditLines, lastImageAudit, type Workspace } from '@laru/core';
import { auditImages, builtImages, envDir, readTrivy, TRIVY_DB, TRIVY_IMAGE } from '../src/index.ts';

const REPORT = readFileSync(new URL('./fixtures/trivy-image.json', import.meta.url), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'laru-images-'));
const bin = join(tmp, 'bin');
mkdirSync(bin);
writeFileSync(join(tmp, 'report.json'), REPORT);
// `image inspect` knows the images listed in `images` (tag and id); `run` is Trivy, which answers its report, or fails when `broken` exists
writeFileSync(join(bin, 'docker'), `#!/bin/sh
echo "$*" >> "${bin}/calls"
case "$1 $2" in
  "image inspect") grep "^$5 " "${bin}/images" | cut -d' ' -f2 | grep . || { echo "Error: No such image: $5" >&2; exit 1; };;
  "volume create") echo "$5";;
  "run --rm") [ -f "${bin}/broken" ] && { echo "FATAL failed to download vulnerability DB" >&2; exit 1; }; cat "${tmp}/report.json";;
esac
`);
chmodSync(join(bin, 'docker'), 0o755);
writeFileSync(join(bin, 'images'), 'ks-shop/api:k1 sha256:4f1b2c3d\nks-shop/worker:k3 sha256:9a8b7c6d\n');
process.env.PATH = `${bin}:${process.env.PATH}`;

const ws = { root: join(tmp, 'ws'), app: 'shop', repos: [] } as unknown as Workspace;
mkdirSync(join(ws.root, 'envs'), { recursive: true });
const compose = (env: string, services: Record<string, object>) => {
  writeFileSync(join(ws.root, 'envs', `${env}.yaml`), 'from: shop:compose.yml\n');
  mkdirSync(envDir(ws, env), { recursive: true });
  writeFileSync(join(envDir(ws, env), 'compose.yml'), JSON.stringify({ services }));
};
const built = (name: string, tag: string) => ({ image: `ks-shop/${name}:${tag}`, build: { context: `/src/${name}` }, labels: { 'keelson.service': name } });
compose('local', { 'api-real': built('api', 'k1'), web: built('web', 'k2'), db: { image: 'postgres:16' }, 'ks-tap': { image: 'laru-tap:1' } });
compose('fast', { 'api-real': built('api', 'k1'), worker: built('worker', 'k3') });
const calls = () => readFileSync(join(bin, 'calls'), 'utf8').split('\n').filter(Boolean);
const reset = () => writeFileSync(join(bin, 'calls'), '');

test('Trivy\'s report as one scan: each vulnerability once, the worst first, counted by severity', () => {
  const s = readTrivy('ks-shop/api:k1', REPORT, '2026-11-29T10:00:00.000Z');
  assert.equal(s.digest, 'sha256:4f1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef');
  assert.equal(s.os, 'debian 12.8');
  assert.deepEqual(s.counts, { CRITICAL: 2, HIGH: 1, MEDIUM: 1, LOW: 1, UNKNOWN: 1 }, 'snakeyaml in two jars is one; a severity Laru does not know is unknown');
  assert.deepEqual(s.vulns.map((v) => `${v.id} ${v.severity} ${v.pkg}${v.fixed ? ` → ${v.fixed}` : ''}`), [
    'CVE-2026-1002 CRITICAL zlib1g', 'CVE-2026-1005 CRITICAL org.yaml:snakeyaml → 2.0', 'CVE-2026-1001 HIGH libssl3 → 3.0.16-1~deb12u1',
    'GHSA-aaaa-bbbb-cccc MEDIUM com.fasterxml.jackson.core:jackson-databind → 2.13.4.2', 'CVE-2026-1003 LOW libc6', 'CVE-2026-1004 UNKNOWN tar',
  ]);
  assert.deepEqual(readTrivy('x', '{"Results":[{"Target":"x"}]}', 'now'), { image: 'x', at: 'now', counts: {}, vulns: [] }, 'an image with nothing known');
});

test('the images an env builds from source, by service; what it pulls is not Laru\'s to scan', () => {
  assert.deepEqual(builtImages(ws, 'local'), [{ service: 'api', image: 'ks-shop/api:k1' }, { service: 'web', image: 'ks-shop/web:k2' }]);
  assert.deepEqual(builtImages(ws, 'nope'), []);
});

test('every env\'s images through Laru\'s docker: Trivy pinned, its database in a Laru volume, the image read from this Docker only; one image once', async () => {
  reset();
  const a = await auditImages(ws);
  const trivy = calls().filter((c) => c.startsWith('run '));
  assert.equal(trivy.length, 2, 'api is built the same in both envs: scanned once; web is not on this machine');
  for (const c of trivy) {
    assert.ok(c.includes(TRIVY_IMAGE) && /@sha256:[0-9a-f]{64}/.test(TRIVY_IMAGE), 'Trivy by its digest');
    for (const flag of ['--rm', '--label keelson.tool=trivy', `-v ${TRIVY_DB}:/cache`, '-v /var/run/docker.sock:/var/run/docker.sock', 'image --cache-dir /cache', '--image-src docker', '--scanners vuln', '--offline-scan', '--disable-telemetry', '--format json'])
      assert.ok(c.includes(flag), `${flag} in: ${c}`);
  }
  assert.ok(calls().includes(`volume create --label keelson.tool=trivy ${TRIVY_DB}`), 'its database volume carries Laru\'s mark');
  assert.deepEqual(Object.keys(a.envs).sort(), ['fast', 'local']);
  assert.deepEqual(Object.keys(a.envs.local).sort(), ['svc:api', 'svc:web']);
  assert.equal(a.envs.local['svc:api'].digest, 'sha256:4f1b2c3d', 'the digest Docker gives the image scanned');
  assert.deepEqual(a.envs.local['svc:api'].counts, { CRITICAL: 2, HIGH: 1, MEDIUM: 1, LOW: 1, UNKNOWN: 1 });
  assert.deepEqual(a.envs.local['svc:web'], { image: 'ks-shop/web:k2', at: a.envs.local['svc:web'].at, counts: {}, vulns: [], error: 'not on this machine: the next laru up builds it' });
  assert.deepEqual(lastImageAudit(ws), a, 'kept in Laru\'s state for the service page and the agent');

  const lines = imageAuditLines(a, 'svc:api');
  assert.match(lines[0], /^- fast, local: ks-shop\/api:k1 \(sha256:4f1b2c3d, debian 12\.8\), scanned \d{4}-\d\d-\d\d \d\d:\d\d: 2 critical, 1 high, 1 medium, 1 low, 1 unknown$/, 'one image the two envs build, said once');
  assert.deepEqual(lines.slice(1), ['  - CVE-2026-1002 CRITICAL in zlib1g 1:1.2.13.dfsg-1, no fix yet', '  - CVE-2026-1005 CRITICAL in org.yaml:snakeyaml 1.33, fixed in 2.0']);
  assert.match(imageAuditLines(a, 'svc:web')[0], /: could not be scanned: not on this machine/);
});

test('one service\'s image leaves the rest as they were; a scan that fails says why; nothing built is said', async () => {
  const before = lastImageAudit(ws)!;
  writeFileSync(join(bin, 'broken'), '');
  reset();
  const a = await auditImages(ws, { service: 'svc:worker' });
  assert.equal(calls().filter((c) => c.startsWith('run ')).length, 1);
  assert.match(a.envs.fast['svc:worker'].error ?? '', /failed to download vulnerability DB/);
  assert.equal(a.envs.fast['svc:worker'].digest, 'sha256:9a8b7c6d');
  assert.deepEqual([a.envs.fast['svc:api'], a.envs.local], [before.envs.fast['svc:api'], before.envs.local], 'the others keep their last scan');
  await assert.rejects(auditImages(ws, { env: 'local', service: 'svc:worker' }), /no image of svc:worker that Laru built: laru up builds them/);
  await assert.rejects(auditImages(ws, { env: '../../elsewhere' }), /no env "\.\.\/\.\.\/elsewhere"/, 'an env is one of envs/');
  writeFileSync(join(ws.root, 'envs', 'empty.yaml'), 'from: shop:compose.yml\n');
  await assert.rejects(auditImages(ws, { env: 'empty' }), /no image Laru built in empty: laru up builds them/);
});
