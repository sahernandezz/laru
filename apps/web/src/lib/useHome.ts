/**
 * The home's own state: the layer it shows, kept in the address; the runs in progress, as the shell's pulse says them;
 * and its intro, once per page load.
 */
import { useEffect, useRef, useState } from 'react';
import type { RunInfo } from '../api.ts';
import { capaOf, capaQuery, type Capa } from './system.ts';

/** The intro plays once per page load: never again on a layer switch, a sheet opened or a reload of the data. */
let played = false;

const write = (c: Capa) =>
  history.replaceState(
    history.state,
    '',
    `${location.pathname}${location.search}${location.hash.split('?')[0] || '#/overview'}${capaQuery(c)}`,
  );
/** The layer, kept in the address as a way of showing: replaced, never a step of the history. */
export function useCapa(): [Capa, (c: Capa) => void] {
  const [capa, set] = useState<Capa>(() => capaOf(location.hash));
  const now = useRef(capa);
  now.current = capa;
  // an address that names a layer shows it; one that names none (a tab of a sheet, a link) keeps the one shown
  useEffect(() => {
    const on = () => {
      if (/[?&]capa=/.test(location.hash)) set(capaOf(location.hash));
      else if (now.current !== 'todo') write(now.current);
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return [
    capa,
    (c) => {
      set(c);
      write(c);
    },
  ];
}

/** The runs in progress, as the shell's pulse says them (`laru:running`); when one ends, what it changed is read again. */
export function useRunning(seed: RunInfo[] | undefined, reload: () => void): RunInfo[] {
  const [running, setRunning] = useState<RunInfo[] | null>(null);
  useEffect(() => {
    // every beat says it again: the page draws again only when a run starts or ends
    const key = (rs: RunInfo[] | null) => rs?.map((r) => `${r.id}:${r.phase}`).join(',');
    const on = (e: Event) => {
      const now = (e as CustomEvent<RunInfo[]>).detail;
      setRunning((was) => (key(was) === key(now) ? was : now));
    };
    addEventListener('laru:running', on);
    return () => removeEventListener('laru:running', on);
  }, []);
  const now = running ?? (seed ?? []).filter((r) => r.phase !== 'done');
  const ids = now.map((r) => r.id).join(',');
  const was = useRef(ids),
    again = useRef(reload);
  again.current = reload;
  useEffect(() => {
    const gone = was.current.split(',').filter((id) => id && !ids.split(',').includes(id));
    was.current = ids;
    if (gone.length) again.current();
  }, [ids]);
  return now;
}

/** The intro, once per page load, the first time the drawing has its numbers: its class lasts as long as it plays. */
export function useIntro(ready: boolean) {
  const [intro, setIntro] = useState(false);
  useEffect(() => {
    if (played || !ready) return;
    played = true;
    setIntro(true);
  }, [ready]);
  useEffect(() => {
    if (!intro) return;
    const t = setTimeout(() => setIntro(false), 900);
    return () => clearTimeout(t);
  }, [intro]);
  return intro;
}
