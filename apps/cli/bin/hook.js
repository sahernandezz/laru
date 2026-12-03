// `laru hook <event>`, which Claude Code runs before and after every edit, command and request: asked of Laru's service
// (`POST /api/hook`), which keeps each workspace's documentation in memory, so an answer costs a Node start and one
// request on this machine. With no service of this version answering (not started, its pid gone, busy past WAIT_MS),
// the same answer is worked out here, loading Laru whole as before. Plain JavaScript that loads nothing of Laru's until
// then: the first TypeScript file a process loads costs as much as starting Node.
import { existsSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

// it answers in milliseconds: past this, working it out here (under half a second) is sooner
const WAIT_MS = 500;
// laruHome() of packages/core/src/workspace.ts: LARU_HOME, its old name, or ~/.laru (~/.keelson where only that one is)
const fresh = join(homedir(), '.laru'),
  old = join(homedir(), '.keelson'); // legacy-name
const home = process.env.LARU_HOME ?? process.env.KEELSON_HOME ?? (!existsSync(fresh) && existsSync(old) ? old : fresh); // legacy-name
const event = process.argv[3] ?? '';
const input = JSON.parse(readFileSync(0, 'utf8') || '{}');

/** The service's answer: the line to print, or null for silence; undefined when no service of this version answers. */
function asked() {
  let d, session, version;
  try {
    d = JSON.parse(readFileSync(join(home, 'daemon.json'), 'utf8'));
    session = readFileSync(join(home, 'session'), 'utf8').trim();
    version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
    process.kill(d.pid, 0); // a file left by a service that is gone names a port that may be anyone's: the cookie goes only to a live one
  } catch {
    return Promise.resolve(undefined);
  }
  if (d.version !== version) return Promise.resolve(undefined);
  return new Promise((done) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: d.port,
        path: '/api/hook',
        method: 'POST',
        timeout: WAIT_MS,
        headers: { 'content-type': 'application/json', cookie: `laru_${d.port}=${session}` },
      },
      (res) => {
        let text = '';
        res
          .setEncoding('utf8')
          .on('data', (c) => {
            text += c;
          })
          .on('end', () => {
            try {
              const r = JSON.parse(text);
              done(res.statusCode === 200 && 'out' in r ? (r.out ?? null) : undefined);
            } catch {
              done(undefined); /* not Laru's answer */
            }
          });
      },
    );
    req.on('timeout', () => req.destroy()).on('error', () => done(undefined));
    req.end(JSON.stringify({ event, input, cwd: process.cwd() }));
  });
}

let out = await asked();
if (out === undefined) {
  try {
    out = await (await import('../src/env-cli.ts')).hookAnswer(event, input, process.cwd());
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  }
}
if (out) process.stdout.write(`${out}\n`);
