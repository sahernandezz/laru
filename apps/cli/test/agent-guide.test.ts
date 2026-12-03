/** What the guide and the crew tell an agent to use is there: each tool they name is one Laru's MCP server registers. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agentGuide, agentReference, initWorkspace, writeAgentFiles } from '@laru/core';

test('every tool the guide and the crew name is one the MCP server has', () => {
  const tools = new Set([...readFileSync(new URL('../src/mcp.ts', import.meta.url), 'utf8').matchAll(/registerTool\('([a-z_]+)'/g)].map((m) => m[1]));
  const ws = initWorkspace(join(mkdtempSync(join(tmpdir(), 'laru-guide-')), 'ws'), { app: 'shop', title: 'Tienda' });
  writeAgentFiles(ws);
  const agents = join(ws.root, '.claude', 'agents');
  const crew = readdirSync(agents).flatMap((f) => [...readFileSync(join(agents, f), 'utf8').matchAll(/mcp__laru__([a-z_]+)/g)].map((m) => m[1]));
  const guide = [...(agentGuide(ws) + agentReference(ws)).matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]);
  assert.deepEqual([...new Set([...crew, ...guide])].filter((t) => !tools.has(t)), [], 'a tool named that the server does not have');
  assert.ok(crew.includes('code_changes') && crew.includes('tests_run'), "the reviewer reads a change as a pull request, the developer runs the project's own tests");
});
