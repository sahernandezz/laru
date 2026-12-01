/**
 * An environment that is up, with its ways in: the address a person opens first (`front`), and every port it listens on
 * is listed on the env's page.
 */
import type { EnvSummary, Indexed } from '../api.ts';

/** The address a person opens first: the service the map calls «web», else the first HTTP one. */
export const front = (e: EnvSummary, g: Indexed | null) => {
  const web = new Set((g?.map.nodes ?? []).filter((n) => n.type === 'service' && n.kind === 'web').map((n) => n.name));
  const http = e.addresses.filter((a) => a.kind === 'http');
  return http.find((a) => web.has(a.service)) ?? http.find((a) => a.service === 'frontend') ?? http[0];
};

