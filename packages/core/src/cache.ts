/**
 * What Laru computed once and reuses while what it came from is unchanged: in memory for the process, and in
 * `.laru/index/<name>.jsonl` for the next one (git ignores `.laru/`). Each entry keeps the key it was computed from, so
 * a different key is a miss, never a wrong answer; each read gives a fresh copy, so no caller can change another's; an
 * entry no one asked for in a run is dropped when it saves. Laru's own code is part of every key: an update, or an edit
 * to Laru itself, starts every index again.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stateDir, type Workspace } from './workspace.ts';

export const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');

/** A file as it is now, without reading it: rewritten, replaced or touched, it is another key. */
export function statKey(file: string): string {
  const s = statSync(file, { bigint: true });
  return `${s.mtimeNs}:${s.ctimeNs}:${s.size}:${s.ino}`;
}

let code: string | undefined;
/** The sources of Laru's packages, by date and size. */
const stamp = () =>
  (code ??= (() => {
    const root = join(import.meta.dirname, '..', '..');
    const files = readdirSync(root).flatMap((p) => {
      try {
        return (readdirSync(join(root, p, 'src'), { recursive: true }) as string[]).map((f) => join(p, 'src', f));
      } catch {
        return []; /* a folder with no src */
      }
    });
    return sha1(
      files
        .filter((f) => f.endsWith('.ts'))
        .sort()
        .map((f) => {
          const s = statSync(join(root, f));
          return `${f}:${s.mtimeMs}:${s.size}`;
        })
        .join('\n'),
    );
  })());

interface Entry {
  key: string;
  json: string;
}
const opened = new Map<string, Map<string, Entry>>();

export interface Cache<T> {
  get(id: string, key: string): T | undefined;
  set(id: string, key: string, value: T): void;
  save(): void;
}

export function cacheOf<T>(ws: Workspace, name: string): Cache<T> {
  const file = join(stateDir(ws), 'index', `${name}.jsonl`);
  let all = opened.get(file);
  if (!all) {
    all = new Map();
    try {
      const lines = readFileSync(file, 'utf8').split('\n');
      if (lines[0] === stamp())
        for (const l of lines.slice(1)) {
          const a = l.indexOf('\t'),
            b = l.indexOf('\t', a + 1);
          if (a > 0 && b > a) all.set(l.slice(0, a), { key: l.slice(a + 1, b), json: l.slice(b + 1) });
        }
    } catch {
      /* no index yet, or one that does not read: computed again */
    }
    opened.set(file, all);
  }
  const entries = all,
    used = new Set<string>();
  let changed = false;
  return {
    get(id, key) {
      const e = entries.get(id);
      if (e?.key !== key) return undefined;
      used.add(id);
      return JSON.parse(e.json) as T;
    },
    set(id, key, value) {
      if (/[\t\n]/.test(id + key)) return; // a line is id, key and value split by tabs
      entries.set(id, { key, json: JSON.stringify(value) });
      used.add(id);
      changed = true;
    },
    save() {
      for (const id of entries.keys())
        if (!used.has(id)) {
          entries.delete(id);
          changed = true;
        }
      if (!changed) return;
      changed = false;
      try {
        mkdirSync(dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}`;
        writeFileSync(tmp, [stamp(), ...[...entries].map(([id, e]) => `${id}\t${e.key}\t${e.json}`)].join('\n'));
        renameSync(tmp, file); // whole or not at all, for the processes reading it
      } catch {
        /* a folder that cannot be written: the next run computes it again */
      }
    },
  };
}
