/** Every security feature the core tells has its words and its group in the Summary of «Seguridad», and its part exists. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { securityContext } from '../../../packages/core/src/index.ts';
import { SEC_FEATURE_GROUP, SEC_FEATURES, SEC_PARTS } from '../src/lib/securityParts.ts';

test('each feature of the core is named in the Summary, in a group it draws, leading to a part of the menu', () => {
  const fs = securityContext({ pieces: [] }, null, null, []).features;
  assert.deepEqual(fs.map((f) => f.key).sort(), Object.keys(SEC_FEATURES).sort());
  assert.deepEqual(fs.filter((f) => !SEC_FEATURE_GROUP[f.group]), []);
  assert.deepEqual(Object.values(SEC_FEATURES).filter((f) => f.part && !SEC_PARTS.some((p) => p.key === f.part)), []);
});
