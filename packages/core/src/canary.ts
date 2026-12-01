/**
 * Canaries (docs/seguridad-plan.md, 13): the sensitive values a flow's actors send (a password, an email, a card) are
 * followed through that run's own trace to where they must not be: a service's log, a URL, a call to an external
 * system, a response that echoes a secret back, or a query that carries a secret as it was typed (stored or compared in
 * plain text). Masking keeps it working: a masked value reads as the same mark everywhere in an env.
 */
import { nameClass, type DataClass } from './knowledge/security.ts';

type Ex = { id: string; from: string; to: string; kind: string; label?: string; path?: string; query?: string; req?: { text?: string }; res?: { text?: string } };
export interface CanaryTrace { flow: string; run: string; participants?: Array<{ id: string; type?: string; node?: string }>; exchanges: Ex[]; logs?: Array<{ id: string; service: string; line: string }> }
export type LeakWhere = 'log' | 'url' | 'external' | 'response' | 'sql';
export interface Leak { flow: string; run: string; field: string; class: DataClass; where: LeakWhere; subject: string; at: string; sent: string }
/** What was followed (each flow's sensitive fields) and where any of it turned up. */
export interface Canaries { followed: Array<{ flow: string; field: string; class: DataClass }>; leaks: Leak[] }

/** A masked value (mask.ts): `…` and four characters. */
const MARK = /^…[\w-]{4}$/;
// ponytail: a value shorter than this is too common to tell apart (`123456` is in many places); a mark always counts
const MIN = 6;

const unquote = (s: string) => { try { return JSON.parse(`"${s}"`) as string; } catch { return s; } };
/** The fields a request body carries: a JSON body's keys at any depth, a GraphQL document's inline arguments, a form's fields. */
export function bodyFields(text: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const walk = (x: unknown, k: string): void => {
    if (typeof x === 'string') {
      if (k === 'query') for (const m of x.matchAll(/(\w+)\s*:\s*"((?:[^"\\]|\\.)*)"/g)) out.push([m[1], unquote(m[2])]);
      else out.push([k, x]);
    } else if (Array.isArray(x)) for (const v of x) walk(v, k);
    else if (x && typeof x === 'object') for (const [kk, v] of Object.entries(x)) walk(v, kk);
  };
  try { walk(JSON.parse(text), ''); } catch { if (/^[\w.%+-]+=/.test(text)) for (const [k, v] of new URLSearchParams(text)) out.push([k, v]); }
  return out;
}

/** Each flow's sensitive fields, and where a value its actors sent turns up in its own trace and must not, once per place, service and field. */
export function canaries(traces: CanaryTrace[]): Canaries {
  const out = new Map<string, Leak>(), followed = new Map<string, Canaries['followed'][number]>();
  for (const t of traces) {
    const part = new Map((t.participants ?? []).map((p) => [p.id, p]));
    const node = (id: string) => part.get(id)?.node ?? `svc:${id}`;
    const canaries = new Map<string, { field: string; class: DataClass; sent: string }>();
    for (const e of t.exchanges) {
      if (e.kind !== 'http' || part.get(e.from)?.type !== 'browser' || !e.req?.text) continue;
      for (const [field, v] of bodyFields(e.req.text)) {
        const c = nameClass(field);
        if (c && (v.length >= MIN || MARK.test(v)) && !canaries.has(v)) canaries.set(v, { field, class: c, sent: e.label ?? e.id });
      }
    }
    for (const [v, c] of canaries) {
      followed.set(`${t.flow}|${c.field}`, { flow: t.flow, field: c.field, class: c.class });
      const secret = c.class !== 'personal', esc = JSON.stringify(v).slice(1, -1), url = [v, encodeURIComponent(v), encodeURIComponent(v).replace(/%20/g, '+')];
      const has = (s: string | undefined) => !!s && (s.includes(v) || s.includes(esc));
      const leak = (where: LeakWhere, subject: string, at: string) => { const k = `${where}|${subject}|${c.field}`; if (!out.has(k)) out.set(k, { flow: t.flow, run: t.run, ...c, where, subject, at }); };
      for (const l of t.logs ?? []) if (l.line.includes(v)) leak('log', node(l.service), l.id);
      for (const e of t.exchanges) {
        const at = e.label ?? e.id, where = `${e.path ?? ''}?${e.query ?? ''}`;
        if (e.kind === 'http' && url.some((u) => where.includes(u))) leak('url', node(e.to), at);
        if (!secret) continue;
        if (part.get(e.to)?.type === 'external' && (has(e.req?.text) || url.some((u) => where.includes(u)))) leak('external', node(e.to), at);
        else if (e.kind === 'http' && has(e.res?.text)) leak('response', node(e.to), at);
        if (e.kind === 'sql' && c.class === 'secret' && has(e.req?.text)) leak('sql', node(e.to), at);
      }
    }
  }
  return { followed: [...followed.values()], leaks: [...out.values()] };
}
