/**
 * `~/.laru/config.yaml`: this machine's knobs. One reader for everyone, and a writer that keeps the file's comments
 * and every key it does not change.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, parseDocument } from 'yaml';
import { laruHome } from '@laru/core';

/**
 * Applied per workspace: each flow keeps its last `keepRuns` runs and, always, its last passed one (its pivot, never
 * removed); older runs go. Videos and screenshots older than videoDays go (never the pivot's), then the oldest runs
 * until under maxGB.
 */
export interface Retention { videoDays: number; keepRuns: number; maxGB: number }
export interface MachineConfig {
  /** how many persistent envs may run at once on this machine */
  maxEnvs: number;
  /** the video clock against the trace clock, measured by `laru calibrate` */
  videoOffsetMs: number;
  retention: Retention;
  /** runners that play a run's flows at once; 0: as many as Docker's memory leaves room for, at most 3 */
  workers: number;
  /** how long a recorded story holds the screen still at the end of each step, so its video can be followed */
  stepHoldMs: number;
  /** a recorded story's pause before each action (Playwright's slowMo); unset, the runner's own (300 ms) */
  storyPaceMs?: number;
  /** mask secrets in what Laru records and shows on this machine; off by default: what it shows here is what passed (an env's next up applies it). What leaves the machine (shared evidence, a mock's recordings, the MCP's answers) is masked whatever this says */
  mask: boolean;
  /** Laru's build cache (its own builder's; Docker's, shared with other projects, is never touched) is trimmed to this after each up, least recently used first; 0: left alone */
  buildCacheGB: number;
  /** what no build of Laru's used in this many days leaves its build cache whatever its size (an old version's layers, an app no longer built); 0: kept */
  buildCacheDays: number;
  /** each video Laru keeps is H.264 at this CRF (0–51: lower is sharper and heavier); 26 keeps a UI's text as sharp as recorded at about a fifth of the bytes */
  videoCrf: number;
  /** re-encode each video as it is recorded (runs, sessions, a screen's uploaded video); false keeps them as recorded. `laru videos optimize` re-encodes those there are whatever this says */
  videoOptimize: boolean;
}

export const CONFIG_DEFAULTS: MachineConfig = { maxEnvs: 0, videoOffsetMs: 0, retention: { videoDays: 7, keepRuns: 5, maxGB: 5 }, workers: 0, stepHoldMs: 0, mask: false, buildCacheGB: 5, buildCacheDays: 7, videoCrf: 26, videoOptimize: true };
const file = () => join(laruHome(), 'config.yaml');
const num = (v: unknown, dflt: number) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : dflt);

export function readConfig(): MachineConfig {
  const raw = (existsSync(file()) ? parseDocument(readFileSync(file(), 'utf8')).toJS() : null) as Record<string, any> | null;
  const r = raw?.retention ?? {}, d = CONFIG_DEFAULTS;
  return {
    maxEnvs: num(raw?.maxEnvs, d.maxEnvs), videoOffsetMs: num(raw?.videoOffsetMs, d.videoOffsetMs), workers: num(raw?.workers, d.workers), stepHoldMs: Math.max(0, num(raw?.stepHoldMs, d.stepHoldMs)), ...(raw?.storyPaceMs !== undefined ? { storyPaceMs: Math.max(0, num(raw.storyPaceMs, 0)) } : {}), mask: raw?.mask === true, buildCacheGB: Math.max(0, num(raw?.buildCacheGB, d.buildCacheGB)), buildCacheDays: Math.max(0, num(raw?.buildCacheDays, d.buildCacheDays)),
    videoCrf: Math.min(51, Math.max(0, num(raw?.videoCrf, d.videoCrf))), videoOptimize: raw?.videoOptimize !== false,
    retention: { videoDays: num(r.videoDays, d.retention.videoDays), keepRuns: Math.max(0, Math.floor(num(r.keepRuns, d.retention.keepRuns))), maxGB: num(r.maxGB, d.retention.maxGB) },
  };
}

/** Sets the keys given; comments and the rest of the file stay as they were. */
export function writeConfig(patch: { maxEnvs?: number; videoOffsetMs?: number; retention?: Partial<Retention>; mask?: boolean }): MachineConfig {
  const doc = existsSync(file()) ? parseDocument(readFileSync(file(), 'utf8')) : new Document({});
  if (!doc.contents) doc.contents = doc.createNode({});
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (k === 'retention') { for (const [rk, rv] of Object.entries(v as Partial<Retention>)) if (rv !== undefined) doc.setIn(['retention', rk], rv); }
    else doc.set(k, v);
  }
  mkdirSync(laruHome(), { recursive: true });
  writeFileSync(file(), doc.toString());
  return readConfig();
}
