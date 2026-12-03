/** Stored secrets, without a store: each value told by its shape, the columns that are findings, and how they read. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { computeFindings, hashLines, hashShape, initWorkspace, readHashes, saveHashes, securityContext, securityText, type HashRun } from '../src/index.ts';

test('a stored value by its shape: a slow hash, a fast digest, or the secret as given', () => {
  const slow = ['$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy', '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA', '$scrypt$ln=16,r=8,p=1$c2FsdA$aGFzaA', 'pbkdf2_sha256$600000$salt$hash=', '{bcrypt}$2a$10$x', '$6$rounds=5000$saltsalt$' + 'a'.repeat(86)];
  assert.deepEqual(slow.map(hashShape), slow.map(() => 'slow'));
  assert.deepEqual(['5f4dcc3b5aa765d61d8327deb882cf99', 'e'.repeat(64), 'X'.repeat(43) + '='].map(hashShape), ['fast', 'fast', 'fast']);
  assert.deepEqual(['hunter2', 'Contraseña1!', 'eyJhbGciOiJIUzI1NiJ9.e30.sig', '$2a$10$short'].map(hashShape), ['plain', 'plain', 'plain', 'plain']);
});

test('a column with a value as given is an error, only fast digests a warning; the check reads as lines', async () => {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-hashes-')), { app: 'tienda', title: 'Tienda' });
  const run: HashRun = { env: 'local', at: '2026-12-02T10:00:00.000Z', skipped: [{ store: 'mysql', why: 'not reachable' }], columns: [
    { store: 'postgres', table: 'auth.customer', column: 'password', declared: false, read: 3, slow: 3, fast: 0, plain: 0 },
    { store: 'postgres', table: 'auth.customer', column: 'reset_token', declared: true, read: 2, slow: 0, fast: 0, plain: 2 },
    { store: 'postgres', table: 'legacy.users', column: 'pwd', declared: false, read: 4, slow: 0, fast: 4, plain: 0 },
    { store: 'postgres', table: 'auth.customer', column: 'otp', declared: false, read: 0, slow: 0, fast: 0, plain: 0 },
  ] };
  saveHashes(ws, run);
  assert.equal(readHashes(ws)?.columns.length, 4);
  const k = { pieces: [], byId: new Map(), issues: [] } as never;
  const f = (await computeFindings(ws, null, k)).filter((x) => x.type === 'secret-stored-plain');
  assert.deepEqual(f.map((x) => `${x.severity} ${x.key}`), ['error secret-stored-plain:ds:postgres:auth.customer.reset_token', 'warning secret-stored-plain:ds:postgres:legacy.users.pwd']);
  assert.match(f[0].message, /^auth\.customer\.reset_token keeps 2 of 2 values as given \(on local\): store a slow hash/);
  assert.deepEqual(hashLines(run), [
    '## Stored secrets, on local 2026-12-02T10:00: 4 secret columns read, 2 not kept with a slow hash',
    '- postgres auth.customer.password (secret by its name): all 3 values a slow hash',
    '- postgres auth.customer.reset_token: 2 of 2 values as given',
    '- postgres legacy.users.pwd (secret by its name): 4 of 4 values a fast digest (MD5/SHA, no salt)',
    '- postgres auth.customer.otp (secret by its name): no value yet',
    '- mysql: not read: not reachable',
  ]);
  assert.match(hashLines(undefined)[0], /not checked yet: laru security hashes/);
  assert.match(securityText(securityContext(k, null, null, f, undefined, { hashes: run })), /## Stored secrets, on local/);
});
