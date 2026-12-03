/**
 * What keeps a list short when the workspace is large: a choice of project and service that narrows every list of a
 * screen (shown only when there is more than one of either), and a list that shows its first rows and the rest on
 * demand. A screen of forty services is not forty screens of rows one under the other.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Indexed } from '../api.ts';
import { tr } from '../lib/i18n.ts';
import { homeOf } from '../lib/sysmap.ts';

export interface Scope { project?: string; service?: string }

/** The service and project a finding, a threat, a table or a file belongs to: by its node, an endpoint's service, a store's, a file's folder. */
export function ownerOf(g: Indexed | null, subject: string): { service?: string; project?: string } {
  if (!g) return {};
  const first = subject.split(/\s*->\s*/)[0].trim(), n = g.nodes.get(homeOf(g, first)) ?? g.nodes.get(first);
  if (n) return n.type === 'endpoint' ? { service: n.service, project: g.nodes.get(n.service ?? '')?.repo ?? n.repo } : { service: n.id, project: n.repo };
  // `repo:dir/file`: the service whose code is under that folder, else only the project
  const [repo, path = ''] = first.split(':');
  const svc = g.map.nodes.find((x) => x.type === 'service' && x.repo === repo && typeof x.attrs?.dir === 'string' && path.startsWith(`${x.attrs.dir}/`));
  return g.map.repos.some((r) => r.name === repo) ? { project: repo, ...(svc ? { service: svc.id } : {}) } : {};
}

/** Whether something belongs to the project and service chosen; with nothing chosen, everything does. */
export function inScope(g: Indexed | null, s: Scope, subject: string | undefined): boolean {
  if (!s.project && !s.service) return true;
  if (!subject) return false;
  const o = ownerOf(g, subject);
  return (!s.project || o.project === s.project) && (!s.service || o.service === s.service);
}

/** The choice of project and service, when the map has more than one of either. */
export function ScopeBar({ g, value, onChange }: { g: Indexed | null; value: Scope; onChange: (s: Scope) => void }) {
  const projects = g?.map.repos.map((r) => r.name) ?? [];
  const services = (g?.map.nodes ?? []).filter((n) => (n.type === 'service' && n.kind !== 'actor') || n.type === 'datastore').filter((n) => !value.project || n.repo === value.project);
  if (projects.length < 2 && services.length < 2) return null;
  return (
    <div className="scope-bar" role="group" aria-label={tr('Qué parte del aplicativo')}>
      {projects.length > 1 && (
        <label><span>{tr('Proyecto')}</span>
          <select value={value.project ?? ''} onChange={(e) => onChange({ project: e.target.value || undefined })}>
            <option value="">{tr('Todos ({n})', { n: projects.length })}</option>
            {projects.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
      )}
      <label><span>{tr('Servicio')}</span>
        <select value={value.service ?? ''} onChange={(e) => onChange({ ...value, service: e.target.value || undefined })}>
          <option value="">{tr('Todos ({n})', { n: services.length })}</option>
          {services.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      </label>
      {(value.project || value.service) && <button type="button" className="btn sm" onClick={() => onChange({})}>{tr('Ver todo')}</button>}
    </div>
  );
}

/** The button that shows what a cut list left out. */
const rest = (n: number) => (n === 1 ? tr('Ver la que falta') : tr('Ver las {n} restantes', { n }));

/** A long list cut to its first rows, with the rest a click away. */
export function Paged<T>({ items, size = 10, children }: { items: T[]; size?: number; children: (shown: T[]) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, size);
  return (
    <>
      {children(shown)}
      {items.length > size && (
        <div className="paged-more"><button type="button" className="btn sm" onClick={() => setAll(!all)}>{all ? tr('Ver menos') : rest(items.length - size)}</button></div>
      )}
    </>
  );
}

const CUT = 10;
/** A table (or several) cut to the first ten rows of each of its bodies (styles.css, .cut), with the rest a click away: what it holds is counted once drawn. */
export function Cut({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [all, setAll] = useState(false), [rows, setRows] = useState(0);
  // counted again whenever what it holds changes (a filter, a part of the application chosen)
  useLayoutEffect(() => {
    const bodies = [...(box.current?.querySelectorAll('tbody') ?? [])];
    setRows(bodies.reduce((n, b) => n + Math.max(0, b.rows.length - CUT), 0));
  }, [children]);
  return (
    <>
      <div ref={box} className={`cut${all ? ' all' : ''}`}>{children}</div>
      {rows > 0 && <div className="paged-more"><button type="button" className="btn sm" onClick={() => setAll(!all)}>{all ? tr('Ver menos') : rest(rows)}</button></div>}
    </>
  );
}
