/**
 * A flow's variants, the same story played again whole with other data, each as its run counts it: «verde» when only
 * its known deviations failed (`// app:`), how long it took, and what it changes (its «Qué cambia») or, when it failed,
 * where: the first step that failed unforeseen. Its scenario shows when it is its own. On the page a card each; in the
 * studio, which covers the page, a pill each in its bar. The one shown is marked, and each is a link to itself.
 */
import { CircleCheck, CircleMinus, CircleX } from 'lucide-react';
import type { ReactNode } from 'react';
import { isGreen } from '@laru/trace/trace';
import type { FlowInfo, Trace } from '../api.ts';
import { RUN_DOT, RUN_STATUS, secs } from '../lib/es.ts';
import { tr } from '../lib/i18n.ts';

export interface Play { key: string; name: string; state: string; ms: number; href: string; current: boolean; what?: string; failed?: string; own?: string; title?: string }

/** The plays of a flow's story, its variants in order: `href` says where each is shown, `at` which is shown now. */
export function playsOf(tests: Trace[], at: number, flow: FlowInfo | undefined, href: (name: string) => string): Play[] {
  return tests.map((t, i) => {
    const v = flow?.variants?.find((x) => x.name === t.variant), name = t.variant ?? t.test;
    const state = isGreen(t) ? 'passed' : t.status;
    const failed = state === 'passed' ? undefined : t.steps.find((s) => s.status === 'failed' && !s.known) ?? t.steps.find((s) => s.status === 'failed');
    const own = v?.scenario && v.scenario !== flow?.scenario ? v.scenario : undefined, scn = own ?? flow?.scenario;
    const title = [v?.what, v?.expected && tr('Se espera: {expected}', { expected: v.expected }), scn && tr('Parte de {scn}', { scn })].filter(Boolean).join('\n');
    return { key: t.test, name, state, ms: t.durationMs, href: href(name), current: i === at, ...(v?.what ? { what: v.what } : {}), ...(failed ? { failed: failed.title } : {}), ...(own ? { own } : {}), ...(title ? { title } : {}) };
  });
}

const ICON: Record<string, typeof CircleX> = { passed: CircleCheck, skipped: CircleMinus };

/** A play as a link to itself: how it went at a glance, and in words for a screen reader. */
function PlayLink({ p, className, children }: { p: Play; className: string; children: ReactNode }) {
  const Icon = ICON[p.state] ?? CircleX;
  return (
    <a className={`${className} ${RUN_DOT[p.state] ?? 'idle'}`} href={p.href} aria-current={p.current ? 'page' : undefined} title={p.title}>
      <Icon aria-hidden="true" />{children}<span className="sr-only">, {RUN_STATUS[p.state] ?? p.state}</span>
    </a>
  );
}

/** On the page: a card each, under how many pass. */
export function VariantCards({ plays }: { plays: Play[] }) {
  const green = plays.filter((p) => p.state === 'passed').length;
  return (
    <nav className="variants" aria-label={tr('Variantes del flujo')}>
      <div className="var-head"><h3>{tr('Variantes')}</h3><span className={`chip ${green === plays.length ? 'ok' : 'err'}`}>{tr('{n} de {total} pasan', { n: green, total: plays.length })}</span></div>
      <div className="var-list">
        {plays.map((p) => (
          <PlayLink key={p.key} p={p} className="var-card">
            <b className="var-name">{p.name}</b>
            <span className="var-time num">{secs(p.ms)}</span>
            {p.failed ? <span className="var-what bad">{tr('Falló en «{step}»', { step: p.failed })}</span> : p.what && <span className="var-what">{p.what}</span>}
            {p.own && <span className="var-scn">{p.own}</span>}
          </PlayLink>
        ))}
      </div>
    </nav>
  );
}

/** In the studio's bar: a pill each. */
export function VariantPills({ plays }: { plays: Play[] }) {
  return (
    <nav className="st-vars" aria-label={tr('Variantes del flujo')}>
      {plays.map((p) => <PlayLink key={p.key} p={p} className="st-var"><span>{p.name}</span></PlayLink>)}
    </nav>
  );
}
