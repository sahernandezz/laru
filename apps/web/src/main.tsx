import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { WS } from './api.ts';
import { App } from './App.tsx';
import { AskHost } from './components/ui.tsx';
import './styles.css';

// A text cut with «…» (a long name in a table, a path) says itself whole on hover: the title is put the first time the
// pointer reaches it, and only when it is really cut.
addEventListener('mouseover', (e) => {
  const el = (e.target as Element | null)?.closest?.<HTMLElement>('.chip, td, .clip, .ellipsis, h1, h2, h3, h4, .crumbs span');
  if (el && !el.title && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) el.title = el.textContent?.trim() ?? '';
});

// The room a scrollbar takes on this machine (17 px on Windows, 0 where scrollbars overlay the content): what floats at
// the right edge keeps its distance from the content's scrollbar, not from the window's edge (styles.css, --float-gap).
const probe = document.createElement('div');
probe.style.cssText = 'position:absolute;top:-200px;width:100px;height:100px;overflow:scroll';
document.body.append(probe);
document.documentElement.style.setProperty('--scrollbar', `${probe.offsetWidth - probe.clientWidth}px`);
probe.remove();

// Scrollbars as a Mac draws them on every system (styles.css; index.html marks data-os before the first paint): thin and
// round, shown while their pane scrolls, a moment after it stops, or under the pointer. A Mac keeps its own.
if (document.documentElement.dataset.os !== 'mac') {
  const quiet = new WeakMap<Element, ReturnType<typeof setTimeout>>();
  addEventListener('scroll', (e) => {
    const el = e.target instanceof Element ? e.target : document.documentElement;
    el.setAttribute('data-scrolling', '');
    clearTimeout(quiet.get(el));
    quiet.set(el, setTimeout(() => el.removeAttribute('data-scrolling'), 900));
  }, { capture: true, passive: true });
}

// The machine's home page is fetched only there: a workspace's page never loads it.
const Home = lazy(() => import('./pages/Home.tsx').then((m) => ({ default: m.Home })));

// A workspace's page lives under its path (/w/<id>/, then the hash route); the service's home page is /.
createRoot(document.getElementById('root')!).render(<StrictMode>{WS ? <><App /><AskHost /></> : <Suspense fallback={null}><Home /></Suspense>}</StrictMode>);
