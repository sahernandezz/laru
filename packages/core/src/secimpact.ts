/**
 * The security review of a change (docs/seguridad-plan.md, 20), from the impact Laru already works out: the threats of
 * the model whose element it touches, the contract operations behind its endpoints with who may call them (as the
 * contract says and as the code asks), the calls between trust zones its services take part in, and whether it
 * changes the attack surface (an endpoint added or removed, a new one that asks for nobody). A surface that changes
 * while the threat model does not is said: the model must move with it.
 */
import type { Graph } from './graph.ts';
import type { Row } from './knowledge/piece.ts';
import { arrow, authzMatrix, elementOf, trustZones, zoneCrossings, type AuthzOp } from './knowledge/security.ts';
import type { Knowledge } from './knowledge/store.ts';

type Auth = NonNullable<AuthzOp['declared']>;
export interface SecurityImpact {
  /** endpoints added or removed; `open` when a new one's code asks for no authentication */
  surface: Array<{ endpoint: string; change: 'added' | 'removed'; open?: boolean }>;
  /** the operations behind the endpoints it changes, by endpoint: how many, how many with no «Auth», how many whose code asks otherwise */
  operations: Array<{ endpoint: string; ops: string[]; contracts: string[]; undeclared: number; mismatched: number; declared?: string }>;
  threats: Array<{ architecture: string; index: number; element: string; stride: string; status: string; threat: string }>;
  crossings: Array<{ from: string; to: string; way: string }>;
  threatModelChanged: boolean;
  warnings: string[];
}

const authText = (a?: Auth) => (!a ? undefined : a.need === 'roles' ? `roles: ${(a.roles ?? []).join(', ')}` : a.need);

/** What a change touches in security: `endpoints` and `services` as the impact found them, `changed` the workspace's own files that changed. */
export function securityImpact(k: Pick<Knowledge, 'pieces'>, g: Graph, endpoints: Array<{ id: string; change: 'touched' | 'added' | 'removed' }>, services: string[], changed: string[]): SecurityImpact {
  const svcOf = (ep: string) => { const name = /^ep:([^:]+):/.exec(ep)?.[1]; return g.ofType('service').find((s) => s.name === name)?.id ?? (name ? `svc:${name}` : ''); };
  const touched = new Set([...services, ...endpoints.map((e) => svcOf(e.id)), ...endpoints.map((e) => e.id)].filter(Boolean));
  // the attack surface: what was added or removed, and whether a new one asks for anyone
  const surface = endpoints.filter((e) => e.change !== 'touched').map((e) => {
    const auth = g.nodes.get(e.id)?.attrs?.auth as Auth | undefined;
    return { endpoint: e.id, change: e.change as 'added' | 'removed', ...(e.change === 'added' && auth?.need === 'none' ? { open: true } : {}) };
  });
  // the operations behind each changed endpoint (GraphQL's all share one: counted, not listed one by one)
  const ops = authzMatrix(k, g).ops;
  const operations = endpoints.flatMap((e) => {
    const key = e.id.replace(/^ep:[^:]+:/, ''), mine = ops.filter((o) => `${o.method} ${o.path}` === key && (!o.service || o.service === svcOf(e.id)));
    if (!mine.length) return [];
    const declared = [...new Set(mine.map((o) => authText(o.declared) ?? '—'))];
    return [{ endpoint: e.id, ops: [...new Set(mine.map((o) => o.op))], contracts: [...new Set(mine.map((o) => o.contract))], undeclared: mine.filter((o) => !o.declared).length, mismatched: mine.filter((o) => o.mismatch).length, ...(declared.length === 1 ? { declared: declared[0] } : {}) }];
  });
  // the threats of the model whose element (or either end of its flow) it touches
  const threats: SecurityImpact['threats'] = [];
  for (const p of k.pieces.filter((x) => x.type === 'architecture'))
    ((p.fields.threats ?? []) as Row[]).forEach((r, index) => {
      const ends = (elementOf(g, String(r.element ?? '')) ?? arrow(String(r.element ?? ''))).split(' -> ');
      if (ends.some((e) => touched.has(e))) threats.push({ architecture: p.id, index, element: arrow(String(r.element ?? '')), stride: String(r.stride ?? ''), status: String(r.status || 'open'), threat: String(r.threat ?? '') });
    });
  const crossings = zoneCrossings(g, trustZones(k, g)).filter((c) => touched.has(c.from) || touched.has(c.to)).map(({ from, to, way }) => ({ from, to, way }));
  // the model moved with it when a piece that holds threats changed in the workspace
  const models = k.pieces.filter((p) => p.type === 'architecture').map((p) => (p as { path?: string }).path).filter((x): x is string => Boolean(x));
  const threatModelChanged = changed.some((f) => models.includes(f));
  const warnings: string[] = [];
  const added = surface.filter((s) => s.change === 'added'), open = surface.filter((s) => s.open);
  if (surface.length && !threatModelChanged) warnings.push(`the attack surface changes (${added.length} endpoints added, ${surface.length - added.length} removed) and the threat model does not: review its rows on ${[...new Set(surface.map((s) => svcOf(s.endpoint)))].join(', ')}`);
  if (open.length) warnings.push(`${open.map((s) => s.endpoint).join(', ')} ${open.length === 1 ? 'is' : 'are'} new and ask${open.length === 1 ? 's' : ''} for no authentication in the code: say who may call ${open.length === 1 ? 'it' : 'them'} («Auth» in its contract) and model the threat`);
  const loose = operations.filter((o) => o.undeclared);
  if (loose.length) warnings.push(`${loose.reduce((n, o) => n + o.undeclared, 0)} operations it changes have no «Auth» in their contract: ${loose.map((o) => o.endpoint).join(', ')}`);
  return { surface, operations, threats, crossings, threatModelChanged, warnings };
}

/** The review as lines (in the documentation's language, `L`), for the impact and a pull request's description. */
export function securityImpactLines(s: SecurityImpact, L: (en: string, es: string) => string = (en) => en): string[] {
  if (!s.surface.length && !s.operations.length && !s.threats.length && !s.crossings.length) return [];
  const out: string[] = [];
  for (const w of s.warnings) out.push(`! ${w}`);
  if (s.surface.length) out.push(`${L('attack surface', 'superficie de ataque')}: ${s.surface.map((x) => `${x.endpoint} [${x.change === 'added' ? L('added', 'añadido') : L('removed', 'quitado')}${x.open ? `, ${L('open', 'abierto')}` : ''}]`).join(', ')}`);
  for (const o of s.operations) out.push(`${o.endpoint}: ${o.ops.length > 3 ? `${o.ops.length} ${L('operations', 'operaciones')}` : o.ops.join(', ')} ${L('in', 'en')} ${o.contracts.join(', ')}${o.declared ? ` (Auth: ${o.declared})` : ''}${o.undeclared ? `, ${o.undeclared} ${L('with no Auth', 'sin Auth')}` : ''}${o.mismatched ? `, ${o.mismatched} ${L('whose code asks otherwise', 'cuyo código pide otra cosa')}` : ''}`);
  // the same kind of threat on the same element counted once: a model may hold several
  const said = new Map<string, number>();
  for (const t of s.threats) { const k = `${t.stride} ${L('on', 'en')} ${t.element} (${t.status})`; said.set(k, (said.get(k) ?? 0) + 1); }
  if (s.threats.length) out.push(`${L('threats it touches', 'amenazas que toca')}: ${[...said].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).join('; ')}${s.threatModelChanged ? ` — ${L('the model changed too', 'el modelo cambió también')}` : ''}`);
  if (s.crossings.length) out.push(`${L('zone crossings', 'cruces de zona')}: ${s.crossings.map((c) => `${c.from} -> ${c.to} (${c.way})`).join(', ')}`);
  return out;
}
