import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { caDir, ensureCA, leafFor } from '../src/tls.ts';

const mode = (f: string) => statSync(f).mode & 0o777;

test('the local CA and every host key are this user\'s alone, a CA made before this too', () => {
  process.env.LARU_HOME = mkdtempSync(join(tmpdir(), 'laru-tls-'));
  const ca = ensureCA();
  assert.deepEqual([mode(caDir()), mode(join(caDir(), 'hosts')), mode(ca.key), mode(ca.cert)], [0o700, 0o700, 0o600, 0o644], 'the certificate is the one public part');
  const leaf = leafFor('pay.example.com');
  assert.equal(mode(leaf.key), 0o600, 'the tap that reads it runs as this user');
  // made by an older Laru: 0644 key, a folder anyone could list
  chmodSync(leaf.key, 0o644);
  chmodSync(caDir(), 0o755);
  leafFor('pay.example.com');
  assert.deepEqual([mode(caDir()), mode(leaf.key)], [0o700, 0o600]);
});
