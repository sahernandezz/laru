/**
 * Hash routes: every object has an address, and reloading returns to it. The address is read in one place and every
 * reader (the shell's menu, the screen) gets the same route in the same render. An address that moved is put right
 * before anything is drawn — replaced, not pushed, so Back does not bounce off it — and no screen ever shows on the old
 * one only to jump to the new one.
 *
 * What Back walks through: a place is a step of the history (a screen, a thing on it, a section of its sheet — `…/t/<tab>`
 * on the map, in «Proyectos» and in the documentation —, a test of a flow); a way of showing it (Secuencia or Mapa, a
 * stop of «Paso a paso», a list's filters) replaces the address, so it survives a reload and a link without being a step.
 * A form saved or a thing deleted replaces its address too (Back never returns to either), and closing something goes
 * back when it was opened from the step before (leaveFor). SCREENS is every screen App draws; test/route.test.ts holds
 * every address written in the web to it.
 */
import { useSyncExternalStore } from 'react';

/** An address's parts, decoded. */
/** A part of an address as written: one that does not decode (a stray %) is kept as it is, so no address breaks the page. */
const part = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
export const partsOf = (hash: string) => hash.replace(/^#\/?/, '').split('?')[0].split('/').map(part).filter(Boolean);
/** The `?a=b` of a hash route (filters, kept in the address): `#/runs?flujo=x&estado=failed`. */
export const queryOf = (hash: string) => new URLSearchParams(hash.split('?')[1] ?? '');

/** Where an address lives now, or null when it is where it should be. */
type Fix = (parts: string[]) => string | null;
let fixes: Fix[] = [(parts) => moved(parts)];
const fixed = (): string[] => {
  for (let i = 0; i < 3; i++) {
    const parts = partsOf(location.hash), found = fixes.map((f) => f(parts)).find(Boolean);
    // a way of showing (`?capa=`, a filter) goes with the address that moved, unless the new one says its own
    const q = location.hash.split('?')[1], to = found && !found.includes('?') && q ? `${found}?${q}` : found;
    if (!to || to === location.hash) return parts;
    history.replaceState(history.state, '', `${location.pathname}${location.search}${to}`);
  }
  return partsOf(location.hash);
};
// read on first use: the rules call functions defined further down this module
let route: string[] | undefined;
const current = () => (route ??= fixed());
const subs = new Set<() => void>();
const sync = () => { const now = fixed(); if (now.join('/') !== current().join('/')) { route = now; subs.forEach((f) => f()); } };
if (typeof window !== 'undefined') { addEventListener('hashchange', sync); addEventListener('popstate', sync); }
// The desktop app has no browser around it to follow a mouse's back and forward buttons: they are followed here
if (typeof window !== 'undefined' && /\bElectron\//.test(navigator.userAgent)) addEventListener('mouseup', (e) => { if (e.button === 3 || e.button === 4) { e.preventDefault(); history.go(e.button === 3 ? -1 : 1); } });

/** Every screen App draws, by the first part of its address (`#/<screen>/…`); any other shows «No existe la pantalla». */
export const SCREENS = ['gc', 'security', 'tests', 'infra', 'overview', 'mocks', 'queues', 'mail', 'storage', 'repos', 'docs', 'standard', 'diagrams', 'flows', 'envs', 'data', 'flowdata', 'runs', 'live', 'scenarios', 'vars', 'settings', 'files', 'theme', 'language', 'map', 'studio'] as const;

/**
 * The page's history as the Navigation API tells it (Chromium, and so the desktop app): whether there is a step of
 * Laru's to go back or forward to, and which. Undefined where the API is missing: there the browser's own buttons serve.
 */
type PageHistory = EventTarget & { canGoBack: boolean; canGoForward: boolean; currentEntry: { index: number } | null; entries(): Array<{ url: string | null }> };
export const pageHistory = (): PageHistory | undefined => (globalThis as { navigation?: PageHistory }).navigation;

/**
 * Leaves for `to`, an address of this page: back in the history when it is the step before this one (a studio closed
 * goes back to where it was opened, a sheet closed to its map), so Back from there does not walk into it again; else
 * forward to it, a step of its own.
 */
export function leaveFor(to: string) {
  const h = pageHistory(), i = h?.currentEntry?.index ?? 0;
  if (h && i > 0 && h.entries()[i - 1]?.url === `${location.origin}${location.pathname}${location.search}${to}`) history.back();
  else location.hash = to;
}
/** Rules that need what the page has loaded (the map knows where an endpoint lives): added when it is there. */
export function addRouteFix(f: Fix) { fixes = [...fixes, f]; sync(); return () => { fixes = fixes.filter((x) => x !== f); }; }

export function useRoute(): string[] {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, current);
}

/**
 * A data screen's address keeps the recording it is on (`?run=21&flujo=x`): opening a table, a topic or a mail inside
 * a run's recording stays in it. Every other address is the same with or without one.
 */
const EXPLORER = new Set(['data', 'queues', 'storage', 'mail', 'vars']);
const keepRecording = (screen: string) => {
  if (typeof location === 'undefined' || !EXPLORER.has(screen)) return '';
  const q = queryOf(location.hash), run = q.get('run');
  return run && /^\d+$/.test(run) ? `?${new URLSearchParams({ run, ...(q.get('flujo') ? { flujo: q.get('flujo')! } : {}) })}` : '';
};
export const href = (...parts: string[]) => '#/' + parts.map(encodeURIComponent).join('/') + keepRecording(parts[0] ?? '');
/** A data screen's address on a run's recording, whatever the address is now. */
export const recordedHref = (screen: string, env: string, run: string, flow?: string) => `#/${encodeURIComponent(screen)}/${encodeURIComponent(env)}?${new URLSearchParams({ run, ...(flow ? { flujo: flow } : {}) })}`;
/** A data screen's address live: the same screen without the recording. */
export const envDataHref = (screen: string, env: string) => `#/${encodeURIComponent(screen)}/${encodeURIComponent(env)}`;
/** Where a session still open is watched: in the sheet of the flow it was opened from, else on its own screen. */
export const liveHref = (r: { id: string; flow?: string }) => (r.flow ? href('docs', `flow:${r.flow}`, 't', 'live', r.id) : href('live', r.id));

/** The workspace a page serves, from its path (`/w/<id>/`, then the hash route as always); none on the home page. */
export const wsOf = (pathname: string) => { const m = /^\/w\/([^/]+)\//.exec(pathname); return m ? part(m[1]) : undefined; };
/** The machine's routes, and a route already under a workspace: never prefixed. */
const MACHINE = /^\/api\/(ping|workspaces|machine|monitor|w)(\/|\?|$)/;
/** A workspace's API path under its id (`/api/runs` → `/api/w/<id>/runs`); everything else as it is. */
export const apiUrlFor = (ws: string | undefined, p: string) => (ws && p.startsWith('/api/') && !MACHINE.test(p) ? `/api/w/${encodeURIComponent(ws)}/${p.slice(5)}` : p);
/** A workspace's page, keeping the hash route: a switch is a full load, so nothing of the other workspace stays. */
export const wsPage = (id: string, hash = '') => `/w/${encodeURIComponent(id)}/${hash}`;

/**
 * The screen of a route without what it points at: `#/mocks/local/api-gateway` → `#/mocks`. Another workspace has no
 * `api-gateway`, no run 44 and no piece `flow:x`, so switching to it keeps the screen and leaves the rest behind.
 */
export const screenOnly = (hash: string) => { const [screen] = partsOf(hash); return screen ? `#/${encodeURIComponent(screen)}` : ''; };

/** The home page asked for by name, as every link inside Laru does: shown even with one workspace registered. */
export const HOME = '/?home';

/**
 * Where the home page sends the browser, or null to show itself: the only registered workspace, or an address from
 * before workspaces had paths (`/#/runs/44`) to the one opened last (rows come most recently opened first). Never
 * when the page was asked for by name (HOME): «Esta máquina» lives there.
 */
export function homeRedirect(hash: string, rows: Array<{ id: string | null; exists: boolean }>, search = ''): string | null {
  if (new URLSearchParams(search).has('home')) return null;
  const open = rows.filter((r) => r.exists && r.id);
  if (rows.length === 1 && open.length === 1) return wsPage(open[0].id!, hash);
  if (/^#\/./.test(hash) && open.length) return wsPage(open[0].id!, hash);
  return null;
}
/**
 * «Paso a paso» as a suffix on a flow's address (`…/paso-a-paso/<stop>`), on the flow page and in Runs alike. Read from
 * the end: the stop is one part, or a response row's `<id>/respuesta`; whatever comes before is the screen's own.
 */
export const STEP = 'paso-a-paso';
export function splitStop(parts: string[]): [string[], string | undefined] {
  const n = parts.length;
  if (n >= 3 && parts[n - 3] === STEP && parts[n - 1] === 'respuesta') return [parts.slice(0, n - 3), `${parts[n - 2]}/respuesta`];
  if (n >= 2 && parts[n - 2] === STEP) return [parts.slice(0, n - 2), parts[n - 1]];
  return [parts, undefined];
}
/** The address with a stop, or without one. */
export const withStop = (base: string, stop?: string) => (stop ? `${base}/${STEP}/${stop.split('/').map(encodeURIComponent).join('/')}` : base);
/** The stop an address names, and its suffix as written (to keep it when the screen rewrites the rest). */
export const stopIn = (hash: string) => splitStop(partsOf(hash))[1];
export const stopSuffix = (hash: string) => withStop('', stopIn(hash));

/** Services, stores and externals are documented on the map; everything else in the documentation. */
const ON_MAP = /^(svc|ds|ext):/;
/** A piece's page: a service, store or external on its map sheet, a project in «Proyectos», the rest in the documentation. */
export const pageOf = (id: string) => (ON_MAP.test(id) ? href('map', id) : id.startsWith('repo:') ? href('repos', id.slice(5)) : href('docs', id));

/**
 * Where an address that moved lives now, or null. The map and the state are one view, «Mapa y estado», the home: the map
 * with nothing selected is it; a service, store or external is documented on its map sheet, and a project in «Proyectos»
 * (their edit forms stay in docs); a service's endpoints and events are its «Contratos».
 */
export function moved(parts: string[]): string | null {
  const [screen, id] = parts;
  if (screen === 'map' && !id) return href('overview');
  if (screen === 'services') return id ? href('map', `svc:${id}`) : href('map');
  if (screen === 'findings' || (screen === 'flows' && id)) return href('docs');
  if (screen === 'docs' && parts.length === 2 && ON_MAP.test(id)) return href('map', id);
  if (screen === 'docs' && parts.length === 2 && id?.startsWith('repo:')) return href('repos', id.slice(5));
  // a service's endpoints and its events are one tab, its contracts
  if (screen === 'map' && parts[2] === 't' && (parts[3] === 'endpoints' || parts[3] === 'events')) return href('map', id, 't', 'contracts');
  return null;
}

/**
 * Where a flow's last run failed, in an address that says which play: the flow on the map, on the variant that failed
 * when it has Variantes. Nothing when it did not fail.
 */
export function whereFailed(f: { id: string; last: { status: string; failure?: { variant?: string }; variants: Array<{ name: string; status: string }> } | null }): string | undefined {
  if (f.last?.status !== 'failed') return undefined;
  const v = f.last.failure?.variant ?? f.last.variants.find((x) => x.status === 'failed')?.name;
  return href('docs', f.id, 'map', ...(v ? [v] : []));
}


/**
 * A MongoDB _id as its address, read back by /api/mongo/doc: an ObjectId by its hex, a string as itself unless it would
 * read as another type (`"5"`, `"true"`, 24 hex digits: then quoted) or is empty (`""`), anything else as its Extended JSON.
 */
export function idOf(id: unknown): string | undefined {
  if (id === undefined) return undefined;
  if (id && typeof id === 'object' && '$oid' in id) return String((id as { $oid: unknown }).$oid);
  if (typeof id !== 'string') return JSON.stringify(id);
  // An empty _id is quoted too: an empty part is no part of an address.
  let other = id === '' || /^[0-9a-fA-F]{24}$/.test(id);
  try { JSON.parse(id); other = true; } catch { /* only a string */ }
  return other ? JSON.stringify(id) : id;
}

/** Whether a part reads as one quoted JSON string. */
const quoted = (s: string) => /^".*"$/s.test(s);
/**
 * A Redis key as its address: its name, quoted as JSON when bare it would be lost (empty: an empty part is no part of
 * an address) or read as a quoted one. `keyOf` reads it back.
 */
export const keyAddress = (name: string) => (name === '' || quoted(name) ? JSON.stringify(name) : name);
export function keyOf(address: string): string {
  if (quoted(address)) { try { return String(JSON.parse(address)); } catch { /* a bare name that looks quoted */ } }
  return address;
}
/**
 * Whether an open Redis key's name is masked, so the key cannot be asked for by it: true once any list loaded since
 * flagged it (`seen` keeps those names across lists), false when the list has it unflagged, undefined when the list
 * does not say (another pattern, past the cap, a list that failed).
 */
export function keyMasked(name: string, list: Array<{ key: string; masked?: true }>, seen: Set<string>): boolean | undefined {
  for (const k of list) if (k.masked) seen.add(k.key);
  return seen.has(name) || (list.some((k) => k.key === name) ? false : undefined);
}

/** Where the findings of a type are listed: the map's sheets for what is about a service or an endpoint, the envs for production's contrast; the rest, the application's «Lo que debe». */
const FINDING_HOME: Record<string, string> = { 'untested-endpoint': href('map'), 'contract-drift': href('map'), 'contract-broken': href('map'), 'undeclared-call': href('map'), 'dead-declaration': href('map'), 'fidelity-gap': href('envs') };
/** The tab of a service's sheet that lists a type's findings: its contracts, its links; DAST sits above its tabs. */
const SHEET_TAB: Record<string, string> = { 'untested-endpoint': 'contracts', 'contract-drift': 'contracts', 'undeclared-call': 'links', 'dead-declaration': 'links' };
/**
 * Where a chip of findings goes: when all of them are about one service (an endpoint's, `backend` or `svc:backend`), that
 * service's sheet, on the tab that lists them (its contracts with only the differences, for what strays from them); a
 * secret written in the code, the Secrets piece that lists them (`pieces`, when there is one); else the screen of the
 * type, or the application's «Lo que debe».
 */
export function findingHome(type: string, subjects: string[] | undefined, has: (id: string) => boolean, pieces?: Array<{ id: string; type: string }>): string {
  const secrets = type === 'secret-in-code' ? pieces?.find((p) => p.type === 'secrets') : undefined;
  if (secrets) return pageOf(secrets.id);
  const svc = new Set((subjects ?? []).map((x) => (/^ep:/.test(x) ? `svc:${x.split(':')[1]}` : /^svc:/.test(x) ? x : has(`svc:${x}`) ? `svc:${x}` : '')));
  const [one] = svc;
  if (svc.size === 1 && one && has(one) && (type.startsWith('dast-') || SHEET_TAB[type])) return type.startsWith('dast-') ? href('map', one) : href('map', one, 't', SHEET_TAB[type]) + (type === 'contract-drift' ? '?diff=1' : '');
  return FINDING_HOME[type] ?? (type.startsWith('dast-') ? href('map') : href('docs'));
}
