/** A run's video as the service sends it: by ranges, revalidated cheaply, and closed the moment a seek gives a range up. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, get, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { sendFile } from '../src/daemon.ts';

const file = join(mkdtempSync(join(tmpdir(), 'ks-send-')), 'video.mp4');
writeFileSync(file, Buffer.from(Array.from({ length: 8 * 2 ** 20 }, (_, i) => i % 251)));
const server = createServer((req, res) => sendFile(req, res, file, 'video/mp4'));
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
const port = (server.address() as { port: number }).port;
test.after(() => server.close());

/** One request: its status, headers and body; `abort` gives it up after the first bytes, as a seek does. */
const ask = (headers: Record<string, string>, abort = false) => new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((ok, fail) => {
  const r = get({ host: '127.0.0.1', port, headers }, (res) => {
    const parts: Buffer[] = [];
    res.on('data', (c: Buffer) => { parts.push(c); if (abort) { r.destroy(); ok({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }); } });
    res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts) }));
  });
  r.on('error', (e) => (abort ? undefined : fail(e)));
});

test('sixty seeks given up halfway leave no file open in the service', async () => {
  const open = () => readdirSync('/dev/fd').length, before = open();
  for (let k = 0; k < 60; k++) await ask({ range: `bytes=${k * 100_000}-` }, true);
  for (let i = 0; i < 40 && open() > before + 2; i++) await sleep(50);
  assert.ok(open() <= before + 2, `${open() - before} files left open`);
});

test('a range is the bytes asked; the same file asked again is a 304; a range of a file put again is the whole new file', async () => {
  const r = await ask({ range: 'bytes=1000-1009' });
  assert.equal(r.status, 206);
  assert.equal(r.headers['content-range'], `bytes 1000-1009/${8 * 2 ** 20}`);
  assert.deepEqual([...r.body], Array.from({ length: 10 }, (_, i) => (1000 + i) % 251));
  assert.equal(r.headers['cache-control'], 'private, no-cache');
  const etag = String(r.headers.etag);
  assert.equal((await ask({ 'if-none-match': etag })).status, 304);
  assert.equal((await ask({ range: 'bytes=0-1', 'if-range': etag })).status, 206, 'the copy it has is this file: the range');
  utimesSync(file, new Date(), new Date(Date.now() + 60_000));
  const again = await ask({ range: 'bytes=0-1', 'if-range': etag });
  assert.equal(again.status, 200, 'put again: never a range spliced into the old copy');
  assert.equal(again.body.length, 8 * 2 ** 20);
  assert.equal((await ask({ range: 'bytes=-4' })).body.length, 4, 'the last bytes');
  assert.equal((await ask({ range: `bytes=${9 * 2 ** 20}-` })).status, 416);
});
