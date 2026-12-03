/**
 * A click that asks the service says it is waiting. The button it came from is marked (`data-pending`, and `aria-busy`
 * unless it says so itself) until every request that click started has answered, and it takes no second click
 * meanwhile: a slow action is never asked for again by a person who thinks nothing happened. The page's root is marked
 * too, for a bar that shows it even when the button is gone (a dialog that closed on its «Confirmar»).
 *
 * Every request goes through api.ts, which hands it here, so no screen does this itself. A request is the click's when
 * it starts while that click is handled, before its handler waits on anything else; one started later (a poll, a
 * screen that loads after the click changed it) is no button's.
 */
export interface PendingElement {
  closest(selector: string): PendingElement | null;
  hasAttribute(name: string): boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}
interface Click { target: unknown; preventDefault(): void; stopImmediatePropagation(): void }
export interface PendingDocument {
  documentElement: PendingElement;
  addEventListener(type: 'click', listener: (e: Click) => void, capture: boolean): void;
}

/** What a person presses to act. A link only navigates; a tab or a row only shows. */
export const ACTS = 'button, [role="button"], [role="menuitem"]';

/** Installs the marking on a document; returns `track`, which api.ts passes each request through. */
export function pendingOn(doc: PendingDocument, afterClick: (f: () => void) => void = (f) => setTimeout(f, 0)) {
  let from: PendingElement | null = null;
  const waiting = new Map<PendingElement, { n: number; ownBusy: boolean }>();
  let all = 0;
  // capture, on the document: before React's own listener, so a second click never reaches the button's handler
  doc.addEventListener('click', (e) => {
    const target = e.target as Partial<PendingElement> | null;
    const el = typeof target?.closest === 'function' ? target.closest(ACTS) : null;
    if (el?.hasAttribute('data-pending')) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    from = el;
    // the handler's own awaits (a microtask each) still count as the click; the next task does not
    afterClick(() => { if (from === el) from = null; });
  }, true);
  return function track<T>(p: Promise<T>): Promise<T> {
    const el = from;
    if (!el) return p;
    const w = waiting.get(el) ?? { n: 0, ownBusy: el.hasAttribute('aria-busy') };
    if (!w.n) { el.setAttribute('data-pending', ''); if (!w.ownBusy) el.setAttribute('aria-busy', 'true'); }
    w.n++;
    waiting.set(el, w);
    if (!all++) doc.documentElement.setAttribute('data-pending', '');
    const done = () => {
      if (!--w.n) { waiting.delete(el); el.removeAttribute('data-pending'); if (!w.ownBusy) el.removeAttribute('aria-busy'); }
      if (!--all) doc.documentElement.removeAttribute('data-pending');
    };
    p.then(done, done);
    return p;
  };
}
