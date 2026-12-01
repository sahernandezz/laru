/**
 * An environment that is up, with its ways in: the address a person opens first (`front`), and every port it listens on
 * as a link (HTTP, through the entrance) or a copyable address (data stores and raw TCP).
 */
import type { EnvSummary, Indexed } from '../api.ts';
import { CopyButton } from './ui.tsx';
import { tr } from '../lib/i18n.ts';

const portOf = (url: string) => /:(\d+)\/?$/.exec(url)?.[1];
/** The address a person opens first: the service the map calls «web», else the first HTTP one. */
export const front = (e: EnvSummary, g: Indexed | null) => {
  const web = new Set((g?.map.nodes ?? []).filter((n) => n.type === 'service' && n.kind === 'web').map((n) => n.name));
  const http = e.addresses.filter((a) => a.kind === 'http');
  return http.find((a) => web.has(a.service)) ?? http.find((a) => a.service === 'frontend') ?? http[0];
};

/** Every port of an env: HTTP ones as links, the rest as addresses to copy. */
export function EnvPorts({ e }: { e: EnvSummary }) {
  return (
    <ul className="ports">
      {e.addresses.map((a) => (
        <li key={a.url + a.service}>
          <span className="svc">{a.kind === 'http' ? new URL(a.url).hostname.split('.')[0] : a.service}</span>
          {a.kind === 'http'
            ? <a className="mono" href={a.url} target="_blank" rel="noreferrer" title={a.url}>:{portOf(a.url) ?? '80'}<span className="sr-only"> {a.service}{' '}{tr('(se abre en otra pestaña)')}</span></a>
            : <><code title={a.url}>:{portOf(a.url) ?? a.url}</code><CopyButton value={a.url} label={tr('Copiar la dirección de {service}', { service: a.service })} /></>}
        </li>
      ))}
    </ul>
  );
}
