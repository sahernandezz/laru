/**
 * What «Mocks y fallos» is about: the dependencies an env mocks, then the systems outside the application that go real
 * and could be mocked (a mail server, a payment API). Never the application's own services and stores, which run real,
 * nor Laru's own pieces (its mailbox); each dependency once, though the interceptor answers it on several networks.
 */
import type { Indexed, MocksData, TapRoute } from '../api.ts';

export function mockRoutes(d: MocksData, g: Indexed | null | undefined): { mocked: TapRoute[]; could: TapRoute[] } {
  const once = [...new Map(d.routes.map((r) => [r.svc, r])).values()];
  const outside = (r: TapRoute) => Boolean(g?.map.nodes.some((n) => n.type === 'external' && (n.name === r.svc || r.aliases.includes(n.name))));
  return {
    mocked: once.filter((r) => d.rules.mocks[r.svc]),
    could: once.filter((r) => !d.rules.mocks[r.svc] && !r.svc.startsWith('laru-') && outside(r)),
  };
}
