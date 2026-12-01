/** The authorization tests send mutations: only on a flow's env, or on one the caller says can be thrown away. */
import { strict as assert } from 'node:assert';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initWorkspace } from '@laru/core';
import { EnvError, testAuthzOn, testInjectionOn } from '../src/index.ts';

test('laru security authz and inject: an env that is not a flow\'s is refused unless said disposable, before anything is sent', async () => {
  const ws = initWorkspace(mkdtempSync(join(tmpdir(), 'laru-authz-rt-')), { app: 'tienda', title: 'Tienda' });
  await assert.rejects(testAuthzOn(ws, 'local'), (e: Error) => e instanceof EnvError && /local is not a flow's env.*--disposable/.test(e.message));
  await assert.rejects(testInjectionOn(ws, 'local'), (e: Error) => e instanceof EnvError && /local is not a flow's env: the injection tests.*--disposable/.test(e.message));
});
