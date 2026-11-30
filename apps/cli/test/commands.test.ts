/** The commands a runbook is verified against are the CLI's: every one `laru help` gives, with the words that pick what it does. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LARU_COMMANDS } from '@laru/core';
import { run } from '../src/cli.ts';

test('LARU_COMMANDS is what `laru help` says: each command, and each of its subcommands in its usage lines', async () => {
  const out: string[] = [];
  assert.equal(await run(['help'], { log: (s) => out.push(s), err: () => undefined }), 0);
  const lines = out.join('\n').split('\n').map((l) => l.trim()).filter((l) => /^laru [a-z]/.test(l));
  const helped = new Set(lines.map((l) => l.split(/\s+/)[1]));
  assert.deepEqual([...helped].filter((c) => !(c in LARU_COMMANDS)), [], 'a command of the CLI that runbooks would be told does not exist');
  assert.deepEqual(Object.keys(LARU_COMMANDS).filter((c) => c !== 'help' && !helped.has(c)), [], 'a command the CLI no longer has');
  const unsaid = Object.entries(LARU_COMMANDS).flatMap(([c, subs]) => (subs ?? []).filter((s) => !lines.some((l) => l.startsWith(`laru ${c}`) && new RegExp(`(^|[^\\w-])${s}([^\\w-]|$)`).test(l.slice(5 + c.length)))).map((s) => `${c} ${s}`));
  assert.deepEqual(unsaid, [], 'a subcommand no usage line of its command gives');
});

test('every subcommand the CLI dispatches is one of LARU_COMMANDS, said in help or not', () => {
  const unknown = ['cli.ts', 'env-cli.ts'].flatMap((f) => {
    const parts = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').split(/\n\s*case '([a-z-]+)':(?: case '[a-z-]+':)*/);
    return parts.flatMap((body, i) => {
      const subs = i % 2 === 0 && i ? LARU_COMMANDS[parts[i - 1]] : undefined;
      return subs ? [...body.matchAll(/(?:\bsub|args\[0\])\s*===\s*'([a-z-]+)'/g)].map((m) => m[1]).filter((s) => !subs.includes(s)).map((s) => `${parts[i - 1]} ${s}`) : [];
    });
  });
  assert.deepEqual(unknown, [], 'a runbook running it would be told it does not exist');
});
