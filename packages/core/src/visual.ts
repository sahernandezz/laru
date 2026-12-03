/**
 * Visual regression, as the runs left it: each run whose story was compared with its flow's approved screenshots
 * (visual/ beside behavior.yaml) keeps visual-diff.json beside its trace. Runtime writes it; core only reads it,
 * for the findings, `context` and the agent.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { stateDir, type Workspace } from './workspace.ts';

/** The % of a step's pixels that may change before its screenshot drifts, without `policies.visual`. */
export const VISUAL_POLICY = 0.5;

/** A step of a run's story against its approved screenshot: the % of its pixels that changed, or why it was not compared. */
export interface VisualStep {
  n: number;
  step: string;
  pct?: number;
  /** over the policy */
  drift?: true;
  /** the run's copies of the approved screenshot and of the diff, beside its own in flows/<slug>/ */
  was?: string;
  diff?: string;
  /** a screen of another size: wholly different, with no diff */
  size?: true;
  /** not compared: the step failed, left no screenshot, or its PNG could not be read */
  skip?: 'failed' | 'no-shot' | 'unreadable';
}
export interface VisualDiff { flow: string; run: string; approvedRun: string; /** the policy it was held to, in % */ threshold: number; steps: VisualStep[] }

const read = <T>(f: string): T | null => { try { return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as T) : null; } catch { return null; } };
/**
 * What a run's story looked like against the approved screenshots, when it was compared. Its `run` is the id it is read
 * by: shared evidence imported from another machine is a run of this one, under an id of its own.
 */
export const visualDiffOf = (ws: Pick<Workspace, 'root'>, run: string, slug: string): VisualDiff | null => {
  const d = /^[\w-]+$/.test(run) && /^[\w-]+$/.test(slug) ? read<VisualDiff>(join(stateDir(ws), 'runs', run, 'flows', slug, 'visual-diff.json')) : null;
  return d && { ...d, run };
};

/**
 * A flow's newest played run against the screenshots approved now: none when it has no baseline, or when its run was
 * compared with screenshots approved before (approving again made that comparison old).
 */
export function lastVisual(ws: Workspace, dir: string, slug: string): VisualDiff | null {
  const base = join(ws.root, dir);
  if (!existsSync(join(base, 'visual'))) return null;
  let approved: string | undefined;
  try { approved = String((parse(readFileSync(join(base, 'behavior.yaml'), 'utf8')) as { approved?: { run?: unknown } })?.approved?.run ?? ''); } catch { return null; }
  const idx = join(stateDir(ws), 'runs', 'index.jsonl');
  const rows = existsSync(idx) ? readFileSync(idx, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { run: string; flow: string; status: string }) : [];
  const last = rows.filter((r) => r.flow === slug && r.status !== 'error' && r.status !== 'cached').at(-1);
  const d = last && visualDiffOf(ws, last.run, slug);
  return d && d.approvedRun === approved ? d : null;
}

/** A comparison as lines, the steps that drifted first. */
export function visualLines(d: VisualDiff): string[] {
  const off = d.steps.filter((s) => s.drift);
  return [
    `- run ${d.run} against the screenshots approved in run ${d.approvedRun} (policy ${d.threshold}% of pixels): ${off.length ? `${off.length} of ${d.steps.length} step(s) look different` : `all ${d.steps.length} compared step(s) look the same`}`,
    ...off.map((s) => `- «${s.step}» (step ${s.n}): ${s.size ? 'the screen changed size' : `${s.pct}% of its pixels changed`}; flows/${d.flow.replace(/^flow:/, '')}/${s.diff ?? `s${s.n}.png`} in run ${d.run}`),
    ...d.steps.filter((s) => s.skip).map((s) => `- «${s.step}» (step ${s.n}) not compared: ${s.skip === 'failed' ? 'it failed' : s.skip === 'no-shot' ? 'it left no screenshot' : 'its screenshot could not be read'}`),
  ];
}
