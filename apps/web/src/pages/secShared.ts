/** What every part of «Seguridad» reads once and shares: the system's health, the findings and the security context. */
import { useApi, type Finding, type Indexed, type SecurityContext, type SystemHealth } from '../api.ts';
import type { Tone } from '../components/Live.tsx';
import { tr } from '../lib/i18n.ts';
import type { Scope } from '../components/Scope.tsx';

export const nameOf = (g: Indexed | null, id: string) => g?.nodes.get(id)?.name ?? id.replace(/^\w+:/, '');
export const SEV_TONE: Record<string, Tone> = { MALICIOUS: 'err', CRITICAL: 'err', HIGH: 'err', MEDIUM: 'warn', LOW: 'idle', UNKNOWN: 'idle' };
export const SEV_WORD: Record<string, string> = { MALICIOUS: tr('maliciosa'), CRITICAL: tr('crítica'), HIGH: tr('alta'), MEDIUM: tr('media'), LOW: tr('baja'), UNKNOWN: tr('sin grado') };

/** What the security area reads once and every part shares. */
export function useSecurity() {
  const sys = useApi<SystemHealth>('/api/system');
  const fl = useApi<Finding[]>('/api/findings');
  const ctx = useApi<SecurityContext>('/api/security');
  const s = sys.data, findings = (fl.data ?? []).filter((f) => !f.accepted);
  const nodes = Object.entries(s?.nodes ?? {});
  const libs = nodes.flatMap(([id, h]) => (h.libs ? [{ id, l: h.libs }] : []));
  const worst: Record<string, number> = {};
  for (const { l } of libs) for (const [k, n] of Object.entries(l.worst)) worst[k] = (worst[k] ?? 0) + (n ?? 0);
  const secrets = findings.filter((f) => f.type === 'secret-in-code');
  // what the runs showed: passive DAST and the canaries
  const dast = findings.filter((f) => f.type.startsWith('dast-') || f.type === 'canary-leak' || f.type === 'injection' || f.type === 'session-weak' || f.type === 'fuzz' || f.type === 'zap' || f.type === 'excess-data-exposure' || f.type === 'secret-stored-plain');
  const auth = nodes.flatMap(([id, h]) => (h.auth && h.auth.code !== undefined && h.auth.endpoints - h.auth.code - h.auth.open > 0 ? [{ id, n: h.auth.endpoints - h.auth.code - h.auth.open, all: h.auth.endpoints }] : []));
  const threats = [...nodes, ...Object.entries(s?.pairs ?? {})].flatMap(([id, h]) => h.threats.map((t) => ({ id, ...t })));
  const suggested = [...nodes, ...Object.entries(s?.pairs ?? {})].flatMap(([id, h]) => h.suggested.map((t) => ({ id, ...t })));
  return {
    s, ctx: ctx.data, error: sys.error, libs, worst, secrets, dast, auth, threats, suggested, open: threats.filter((t) => t.status === 'open'),
    vulnerable: libs.reduce((n, x) => n + x.l.vulnerable, 0), checked: libs.reduce((n, x) => n + x.l.checked, 0), fixable: libs.reduce((n, x) => n + x.l.fixable, 0),
    grave: (worst.MALICIOUS ?? 0) + (worst.CRITICAL ?? 0) + (worst.HIGH ?? 0),
  };
}
/** What every part reads, and the project and service chosen in the section's menu: each list keeps only what belongs to them. */
export type Sec = ReturnType<typeof useSecurity> & { scope: Scope };
