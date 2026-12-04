/** Laru on Windows: a checkout git gave with `/`, build wrappers with no `sh`, a tool that is not there. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { test } from 'node:test';
import { runPlan, toolStep, within } from '../src/index.ts';

test('a folder is inside a checkout whatever the separator: git says C:/…, Windows joins with \\', () => {
  const checkout = 'C:/Users/ana/code/shop-app';
  assert.equal(
    win32.join(checkout, 'src/constants/country.test.ts').startsWith(`${checkout}\\`),
    false,
    'the check this replaces: it never matched, so no test there found its project',
  );
  for (const d of [
    'C:\\Users\\ana\\code\\shop-app',
    'C:\\Users\\ana\\code\\shop-app\\src\\constants',
    'c:\\users\\ana\\code\\shop-app\\src',
  ])
    assert.equal(within(d, checkout, win32), true, d);
  for (const d of ['C:\\Users\\ana\\code', 'C:\\Users\\ana\\code\\shop-app-old\\src', 'D:\\Users\\ana\\code\\shop-app'])
    assert.equal(within(d, checkout, win32), false, d);
  assert.equal(within('/home/ana/code/shop-app/src', '/home/ana/code/shop-app'), true);
  assert.equal(within('/home/ana/code/shop-app-old', '/home/ana/code/shop-app'), false);
  assert.equal(within('/home/ana/code/..shop/x', '/home/ana/code'), true, 'a folder named ..shop is inside');
});

test('a build wrapper runs as the system can: sh here, mvnw.cmd or gradlew.bat on Windows, else the tool on the PATH', () => {
  const args = ['-q', 'test'];
  assert.deepEqual(toolStep('/repo/mvnw', 'mvn', args, 'darwin'), { cmd: 'sh', args: ['/repo/mvnw', '-q', 'test'] });
  assert.deepEqual(
    toolStep('C:\\repo\\mvnw', 'mvn', args, 'win32', (f) => f === 'C:\\repo\\mvnw.cmd'),
    { cmd: 'C:\\repo\\mvnw.cmd', args },
  );
  assert.deepEqual(
    toolStep('C:\\repo\\gradlew', 'gradle', args, 'win32', (f) => f === 'C:\\repo\\gradlew.bat'),
    { cmd: 'C:\\repo\\gradlew.bat', args },
  );
  assert.deepEqual(
    toolStep('C:\\repo\\mvnw', 'mvn', args, 'win32', () => false),
    { cmd: 'mvn', args },
    'a wrapper with no Windows script: Maven on the PATH, never sh',
  );
  assert.deepEqual(toolStep(undefined, 'gradle', args, 'win32'), { cmd: 'gradle', args });
});

test('a tool that is not on this machine says so, and what to do', async () => {
  const out: string[] = [];
  const code = await runPlan(
    {
      project: mkdtempSync(join(tmpdir(), 'laru-win-')),
      tool: 'jest',
      steps: [{ cmd: 'laru-no-such-tool', args: ['--version'] }],
    } as Parameters<typeof runPlan>[0],
    (l) => out.push(l),
  );
  assert.equal(code, 127);
  assert.equal(out.at(-1), 'laru-no-such-tool: not found on this machine; install it or put it on the PATH');
});
