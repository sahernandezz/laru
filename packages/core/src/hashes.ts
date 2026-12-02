/**
 * Secrets stored without protection (docs/seguridad-plan.md, 15). The columns classified as secret (a Data model's
 * «Clasificación de datos», else by their name: `password`, `token`, `recovery_code`) are read in an env's stores, a
 * few values each, and every value is judged by its shape: a slow hash (bcrypt, argon2, scrypt, PBKDF2, SHA-crypt),
 * a fast digest (MD5, SHA as hex: cracked offline) or as it was given. Only those counts are kept; no value is.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir, type Workspace } from './workspace.ts';

export type HashShape = 'slow' | 'fast' | 'plain';
/** One secret column as read: how many values, of what shape. */
export interface StoredSecret { store: string; table: string; column: string; declared: boolean; read: number; slow: number; fast: number; plain: number }
export interface HashRun { env: string; at: string; columns: StoredSecret[]; skipped: Array<{ store: string; why: string }> }

const SLOW = [
  /^\$2[abxy]?\$\d{2}\$[./A-Za-z0-9]{53}$/, // bcrypt
  /^\$argon2(?:id|i|d)\$/, // argon2
  /^\$(?:scrypt|7)\$/, // scrypt
  /^(?:\$pbkdf2(?:-sha\d+)?\$|pbkdf2_sha\d+\$|\{PBKDF2[^}]*\})/i, // PBKDF2, as passlib, Django and Spring write it
  /^\$[56]\$(?:rounds=\d+\$)?[./A-Za-z0-9]{1,16}\$[./A-Za-z0-9]{43,86}$/, // SHA-crypt: salted and iterated
  /^\{(?:bcrypt|argon2|scrypt|pbkdf2[^}]*)\}/i, // Spring's DelegatingPasswordEncoder prefix
];
// ponytail: a fast digest by its length in hex (MD5, SHA-1, SHA-256, SHA-512) or base64 (SHA-256, SHA-512); a random token of those lengths reads as one too
const FAST = /^(?:[a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64}|[a-f0-9]{128}|[A-Za-z0-9+/]{43}=|[A-Za-z0-9+/]{86}==)$/i;

/** What a stored value looks like: a slow hash, a fast digest, or the secret as given. */
export const hashShape = (v: string): HashShape => (SLOW.some((re) => re.test(v)) ? 'slow' : FAST.test(v) ? 'fast' : 'plain');

const file = (ws: Pick<Workspace, 'root'>) => join(stateDir(ws), 'security', 'hashes.json');
export function saveHashes(ws: Pick<Workspace, 'root'>, run: HashRun): HashRun {
  mkdirSync(join(stateDir(ws), 'security'), { recursive: true });
  writeFileSync(file(ws), JSON.stringify(run, null, 2));
  return run;
}
/** The newest check of the stored secrets, if any. */
export function readHashes(ws: Pick<Workspace, 'root'>): HashRun | undefined {
  try { return existsSync(file(ws)) ? (JSON.parse(readFileSync(file(ws), 'utf8')) as HashRun) : undefined; } catch { return undefined; }
}
/** The columns that are findings: a value as given (an error), or only fast digests (a warning). */
export const hashFindings = (r: HashRun | undefined) => (r?.columns ?? []).filter((c) => c.plain > 0 || c.fast > 0);

/** The check, a line each: what was read, and each column that keeps a secret as given or as a fast digest. */
export function hashLines(r: HashRun | undefined): string[] {
  if (!r) return ['## Stored secrets: not checked yet: laru security hashes <env> reads a few values of each secret column and tells a hash from the secret as given'];
  const bad = hashFindings(r);
  const out = [`## Stored secrets, on ${r.env} ${r.at.slice(0, 16)}: ${r.columns.length} secret columns read, ${bad.length} not kept with a slow hash`];
  for (const c of r.columns) {
    const how = c.plain ? `${c.plain} of ${c.read} values as given` : c.fast ? `${c.fast} of ${c.read} values a fast digest (MD5/SHA, no salt)` : c.read ? `all ${c.read} values a slow hash` : 'no value yet';
    out.push(`- ${c.store} ${c.table}.${c.column}${c.declared ? '' : ' (secret by its name)'}: ${how}`);
  }
  for (const s of r.skipped) out.push(`- ${s.store}: not read: ${s.why}`);
  return out;
}
