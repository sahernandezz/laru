/** What the guide and the crew tell an agent to use is there: each tool they name is one Laru's MCP server registers. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agentGuide, initWorkspace, writeAgentFiles } from '@laru/core';

test('every tool the guide and the crew name is one the MCP server has', () => {
  const tools = new Set([...readFileSync(new URL('../src/mcp.ts', import.meta.url), 'utf8').matchAll(/registerTool\('([a-z_]+)'/g)].map((m) => m[1]));
  const ws = initWorkspace(join(mkdtempSync(join(tmpdir(), 'laru-guide-')), 'ws'), { app: 'shop', title: 'Tienda' });
  writeAgentFiles(ws);
  const agents = join(ws.root, '.claude', 'agents');
  const crew = readdirSync(agents).flatMap((f) => [...readFileSync(join(agents, f), 'utf8').matchAll(/mcp__laru__([a-z_]+)/g)].map((m) => m[1]));
  const guide = [...agentGuide(ws).matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]);
  assert.deepEqual([...new Set([...crew, ...guide])].filter((t) => !tools.has(t)), [], 'a tool named that the server does not have');
  assert.ok(crew.includes('code_changes') && crew.includes('tests_run'), "the reviewer reads a change as a pull request, the developer runs the project's own tests");
  assert.ok(crew.includes('code_worktree') && /`code_worktree`/.test(agentGuide(ws)), "the developer gets a ticket's worktree, and the guide says that is where its code is changed");
});

test("a crew file made before a tool existed gets it, and keeps the rest of its header as the person left it", () => {
  const ws = initWorkspace(join(mkdtempSync(join(tmpdir(), 'laru-guide-')), 'ws'), { app: 'shop', title: 'Tienda' });
  writeAgentFiles(ws);
  const file = join(ws.root, '.claude', 'agents', 'developer.md');
  const old = readFileSync(file, 'utf8').replace(', mcp__laru__code_worktree', '').replace(/^description: .*$/m, 'description: la mía');
  writeFileSync(file, old);
  writeAgentFiles(ws);
  const now = readFileSync(file, 'utf8');
  assert.match(now, /^tools: .*mcp__laru__code_worktree/m);
  assert.match(now, /^description: la mía$/m, 'what the person wrote in it stays');
  assert.equal(now.match(/mcp__laru__code_worktree/g)?.length, 1, 'once: a second pass adds nothing');
  writeAgentFiles(ws);
  assert.equal(readFileSync(file, 'utf8'), now);
});
