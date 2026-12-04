/**
 * The explanations of how to read a screen the person has already seen: a map's legend, what a section holds, what drives
 * a clock. Each one shows whole the first time; once it has been on screen a moment it is learned, and from then on it
 * waits behind ⓘ. Kept in this browser; Ajustes › Apariencia shows them all again, or always.
 */
const SEEN = 'laru.explanations.seen', MODE = 'laru.explanations', MAX = 500;

const read = (): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SEEN) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
};
const write = (keys: string[]) => { try { localStorage.setItem(SEEN, JSON.stringify(keys.slice(-MAX))); } catch { /* private window: learned for this page only */ } };

/** An explanation by its words alone: a legend that counts things is the same legend with other counts. */
export const explanationKey = (text: string) => text.replace(/\d+(?:[.,]\d+)*/g, '#').replace(/\s+/g, ' ').trim().slice(0, 240);

/** Whether the person wants every explanation whole, always. */
export const showAlways = () => { try { return localStorage.getItem(MODE) === 'always'; } catch { return false; } };
export const setShowAlways = (on: boolean) => { try { if (on) localStorage.setItem(MODE, 'always'); else localStorage.removeItem(MODE); } catch { /* not kept */ } };

/** Seen before, so it can wait behind ⓘ (never while they are all wanted whole). */
export const learned = (key: string) => key !== '' && !showAlways() && read().includes(key);
/** It has been on screen long enough to be read: from its next time on, it folds. The newest kept, up to MAX. */
export function markSeen(key: string) {
  if (!key) return;
  const keys = read();
  if (!keys.includes(key)) write([...keys, key]);
}
export const seenCount = () => read().length;
export const forgetSeen = () => write([]);
