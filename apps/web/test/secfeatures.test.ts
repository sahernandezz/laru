/** Every security feature and every kind of test the core tells has its words and its group in the Summary of its section, and its part exists. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deployFeatures, initWorkspace, loadKnowledge, securityContext, testFeatures } from '../../../packages/core/src/index.ts';
import { INFRA_FEATURE_GROUP, INFRA_FEATURES, INFRA_PARTS } from '../src/lib/infraParts.ts';
import { TEST_FEATURE_GROUP, TEST_FEATURES, TEST_PARTS } from '../src/lib/testParts.ts';
import { SEC_FEATURE_GROUP, SEC_FEATURES, SEC_PARTS } from '../src/lib/securityParts.ts';

test('each feature of the core is named in the Summary, in a group it draws, leading to a part of the menu', () => {
  const fs = securityContext({ pieces: [] }, null, null, []).features;
  assert.deepEqual(fs.map((f) => f.key).sort(), Object.keys(SEC_FEATURES).sort());
  assert.deepEqual(fs.filter((f) => !SEC_FEATURE_GROUP[f.group]), []);
  assert.deepEqual(Object.values(SEC_FEATURES).filter((f) => f.part && !SEC_PARTS.some((p) => p.key === f.part)), []);
});

test('each kind of test of the core is named in «Pruebas», in a group it draws, leading to a part of its menu', () => {
  const ws = initWorkspace(join(mkdtempSync(join(tmpdir(), 'laru-tp-')), 'ws'), { app: 'shop' });
  const fs = testFeatures(ws, loadKnowledge(ws), null, []);
  assert.deepEqual(fs.map((f) => f.key).sort(), Object.keys(TEST_FEATURES).sort());
  assert.deepEqual(fs.filter((f) => !TEST_FEATURE_GROUP[f.group]), []);
  assert.deepEqual(Object.values(TEST_FEATURES).filter((f) => !TEST_PARTS.some((p) => p.key === f.part)), []);
});

test('each part of the deployment the core tells is named in «Infraestructura», in a group it draws, leading to a part of its menu', async () => {
  const ws = initWorkspace(join(mkdtempSync(join(tmpdir(), 'laru-ip-')), 'ws'), { app: 'shop' });
  const fs = await deployFeatures(ws, loadKnowledge(ws), null, []);
  assert.deepEqual(fs.map((f) => f.key).sort(), Object.keys(INFRA_FEATURES).sort());
  assert.deepEqual(fs.filter((f) => !INFRA_FEATURE_GROUP[f.group]), []);
  assert.deepEqual(Object.values(INFRA_FEATURES).filter((f) => !INFRA_PARTS.some((p) => p.key === f.part)), []);
});
