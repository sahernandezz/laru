/**
 * Accessibility and web performance of a flow's recorded steps (what the runner measured on each page: axe-core's
 * violations and the Web Vitals) against the workspace's budget, `policies` in laru.yaml: the highest axe-core impact
 * allowed (`a11y`), LCP and INP in ms, CLS. Without them, nothing serious or critical and Google's «good» marks.
 * Pure: the caller reads the traces.
 */
import { A11Y_IMPACTS, type A11yImpact, type Workspace } from './workspace.ts';

export interface WebBudget { a11y: A11yImpact | 'none'; lcp: number; cls: number; inp: number }
export const WEB_BUDGET: WebBudget = { a11y: 'moderate', lcp: 2500, cls: 0.1, inp: 200 };
export const webBudget = (ws: Pick<Workspace, 'policies'>): WebBudget => {
  const p = ws.policies ?? {};
  return { a11y: p.a11y ?? WEB_BUDGET.a11y, lcp: p.lcp ?? WEB_BUDGET.lcp, cls: p.cls ?? WEB_BUDGET.cls, inp: p.inp ?? WEB_BUDGET.inp };
};

/** A step as a trace keeps it (trace's Step, by shape: core does not import trace). */
export interface QualityStep {
  n: number;
  title: string;
  a11y?: Array<{ id: string; impact: A11yImpact; help: string; nodes: number; targets: string[] }>;
  vitals?: { lcp?: number; cls?: number; inp?: number; nav?: true };
}

export type Vital = 'lcp' | 'cls' | 'inp';
export const VITALS: Vital[] = ['lcp', 'cls', 'inp'];
/** What goes past the budget: on the first step it shows on, with every step it is on (`steps`). */
export type WebIssue =
  | { kind: 'a11y'; rule: string; impact: A11yImpact; help: string; nodes: number; targets: string[]; step: number; title: string; steps: number[] }
  | { kind: Vital; value: number; budget: number; step: number; title: string; steps: number[] };

const rank = (i: string) => A11Y_IMPACTS.indexOf(i as A11yImpact);
/** Whether a violation of that impact goes past the budget. */
export const overA11y = (impact: string, b: WebBudget) => rank(impact) > (b.a11y === 'none' ? -1 : rank(b.a11y));

/**
 * What a test's steps break of the budget: each axe-core rule past the impact allowed, once (its worst impact, the
 * step where it had the most elements); each vital over its mark, with its worst value. The vitals are the page's so
 * far, so a page over its mark counts on the step it crossed it, not on every step after.
 */
export function webIssues(steps: QualityStep[], b: WebBudget): WebIssue[] {
  const rules = new Map<string, Extract<WebIssue, { kind: 'a11y' }>>();
  const vitals = new Map<Vital, Extract<WebIssue, { kind: Vital }>>();
  const crossed = new Set<string>();
  let page = 0;
  for (const s of [...steps].sort((x, y) => x.n - y.n)) {
    for (const v of s.a11y ?? []) {
      if (!overA11y(v.impact, b)) continue;
      const had = rules.get(v.id);
      if (!had) { rules.set(v.id, { kind: 'a11y', rule: v.id, impact: v.impact, help: v.help, nodes: v.nodes, targets: v.targets, step: s.n, title: s.title, steps: [s.n] }); continue; }
      if (!had.steps.includes(s.n)) had.steps.push(s.n);
      if (rank(v.impact) > rank(had.impact)) had.impact = v.impact;
      if (v.nodes > had.nodes) Object.assign(had, { nodes: v.nodes, targets: v.targets });
    }
    if (s.vitals?.nav) page++;
    for (const k of VITALS) {
      const value = s.vitals?.[k];
      if (value === undefined || value <= b[k]) continue;
      const had = vitals.get(k);
      if (had) had.value = Math.max(had.value, value);
      if (crossed.has(`${k}:${page}`)) continue;
      crossed.add(`${k}:${page}`);
      if (had) had.steps.push(s.n);
      else vitals.set(k, { kind: k, value, budget: b[k], step: s.n, title: s.title, steps: [s.n] });
    }
  }
  return [...rules.values(), ...vitals.values()];
}

/** A flow's issues across its plays (its story and its variants): each once, from the play it is worst in. */
export function worstWebIssues<T extends { steps?: QualityStep[] }>(plays: T[], b: WebBudget): Array<{ issue: WebIssue; play: T }> {
  const score = (i: WebIssue) => (i.kind === 'a11y' ? [rank(i.impact), i.nodes] : [i.value, 0]);
  const worse = (x: WebIssue, y: WebIssue) => { const [a, c] = score(x), [d, e] = score(y); return a > d || (a === d && c > e); };
  const worst = new Map<string, { issue: WebIssue; play: T }>();
  for (const play of plays) for (const issue of webIssues(play.steps ?? [], b)) {
    const key = issue.kind === 'a11y' ? issue.rule : issue.kind, had = worst.get(key);
    if (!had || worse(issue, had.issue)) worst.set(key, { issue, play });
  }
  return [...worst.values()];
}

const unit = (k: Vital, v: number) => (k === 'cls' ? String(v) : `${v} ms`);
const also = (steps: number[]) => (steps.length > 1 ? `; also in steps ${steps.slice(1).join(', ')}` : '');

/** An issue as a finding says it (web/lib/es.ts reads this shape). */
export const webIssueLine = (flow: string, i: WebIssue) => (i.kind === 'a11y'
  ? `${flow}, step ${i.step} «${i.title}»: ${i.rule} (${i.impact}), ${i.help}; ${i.nodes} element(s), first ${i.targets[0] ?? 'unnamed'}${also(i.steps)}`
  : `${flow}, step ${i.step} «${i.title}»: ${i.kind.toUpperCase()} ${unit(i.kind, i.value)}, over the budget of ${unit(i.kind, i.budget)} (policies.${i.kind})${also(i.steps)}`);

/** Each measured step for the agent: its vitals and axe-core's violations, with what goes past the budget marked. */
export function webQualityLines(steps: QualityStep[], b: WebBudget): string[] {
  return steps.filter((s) => s.a11y || s.vitals).slice(0, 30).map((s) => {
    const v = s.vitals ?? {};
    const vital = VITALS.filter((k) => v[k] !== undefined).map((k) => `${k.toUpperCase()} ${unit(k, v[k]!)}${v[k]! > b[k] ? ' OVER BUDGET' : ''}`);
    const axe = !s.a11y ? 'axe not run (the page did not change)' : !s.a11y.length ? 'axe: no violations'
      : `axe: ${s.a11y.map((x) => `${x.id} (${x.impact}${overA11y(x.impact, b) ? ', OVER BUDGET' : ''}) on ${x.nodes}, first ${x.targets[0] ?? 'unnamed'}`).join('; ')}`;
    return `- step ${s.n} «${s.title}»${v.nav ? ' (loads a page)' : ''}: ${[...vital, axe].join(' · ')}`;
  });
}

/** The budget in one line, as the agent reads it. */
export const budgetLine = (b: WebBudget) => `Budget (policies in laru.yaml): axe-core impact up to ${b.a11y}, LCP ${b.lcp} ms, CLS ${b.cls}, INP ${b.inp} ms.`;
