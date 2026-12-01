/**
 * «Aplicación», the documentation's tree as a section of its own: the menu's entry opens it, any other entry of the menu
 * leaves it, and only inside it does the tree stand beside the sheet. Kept in this browser, so a reload stays in it.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'laru.tree.section', EVENT = 'laru:tree-section';
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export function setTreeSection(on: boolean) {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* only for this page */ }
  dispatchEvent(new Event(EVENT));
}
const subscribe = (f: () => void) => { addEventListener(EVENT, f); return () => removeEventListener(EVENT, f); };
export const useTreeSection = () => useSyncExternalStore(subscribe, read, () => false);
