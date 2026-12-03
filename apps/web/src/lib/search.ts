/**
 * Finding by what a person types: each word, in any order, with or without accents, at the start of a word or inside one.
 * A word one slip away from what is written (a letter missing, extra, wrong, or two swapped) is found too, but only when
 * nothing is found as typed: a typo still finds, and a search that finds gets no noise from it.
 */

/** A text as it is compared: lower case and without accents, «Sesión» as «sesion». */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The words of what a person typed. */
export const words = (q: string) => fold(q).split(/\s+/).filter(Boolean);

const inWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** How well a word is in a folded text: as a whole word 3, at a word's start 2, inside one 1 (three letters or more), not 0. */
function found(w: string, text: string): number {
  let best = 0;
  for (let i = text.indexOf(w); i >= 0 && best < 3; i = text.indexOf(w, i + 1)) {
    const start = !inWord(text[i - 1]), whole = start && !inWord(text[i + w.length]);
    best = Math.max(best, whole ? 3 : start ? 2 : w.length >= 3 ? 1 : 0);
  }
  return best;
}

/** The fewest slips that turn `a` into the start of `b`: letters missing, extra or wrong, and two swapped. */
function slips(a: string, b: string): number {
  let before: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = prev;
    prev = row;
  }
  return Math.min(...prev);
}

/** The words of a folded text that a typed word is one slip from (two, from eight letters): none for a word under four. */
const near = (w: string, text: string) => (w.length < 4 ? [] : text.split(/[^\p{L}\p{N}]+/u).filter((x) => x.length >= w.length - 2 && slips(w, x) <= (w.length < 8 ? 1 : 2)));

/** A text to look in and what a word found there weighs: a name more than its description. */
export type Field = readonly [text: string, weight: number];
export type Hit = { score: number; near: boolean };

/** How well every word is found in these fields; none when one is not. `slip` takes a word one slip away, for less. */
export function hit(ws: string[], fields: readonly Field[], slip = false): Hit | undefined {
  const texts = fields.map(([t, weight]) => [fold(t), weight] as const);
  let score = 0, isNear = false;
  for (const w of ws) {
    let best = Math.max(0, ...texts.map(([t, weight]) => found(w, t) * weight));
    if (!best && slip && texts.some(([t]) => near(w, t).length)) { best = 0.5; isNear = true; }
    if (!best) return undefined;
    score += best;
  }
  return { score, near: isNear };
}

/** What a search finds among items, in their order: as typed when anything is, else one slip away. */
export function search<T>(q: string, items: readonly T[], fields: (x: T) => readonly Field[]): Map<T, Hit> {
  const ws = words(q), out = new Map<T, Hit>();
  for (const slip of [false, true]) {
    for (const x of items) { const h = hit(ws, fields(x), slip); if (h) out.set(x, h); }
    if (out.size) break;
  }
  return out;
}

/** What a search found, best first; equals keep their order. */
export const ranked = <T>(found: Map<T, Hit>) => [...found].sort((a, b) => b[1].score - a[1].score).map(([x]) => x);

/**
 * Where the words are in a text, as it is written (accents and all), to mark them: sorted ranges that do not overlap. With
 * `slip`, a word not there as typed marks the words one slip from it.
 */
export function marks(ws: string[], text: string, slip = false): Array<[number, number]> {
  // the folded text, and for each of its letters the one of the text it comes from
  let low = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) { const f = fold(text[i]); low += f; for (let n = 0; n < f.length; n++) at.push(i); }
  const spans: Array<[number, number]> = [];
  for (const w of ws) {
    let some = false;
    for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + 1)) if (w.length >= 3 || !inWord(low[i - 1])) { spans.push([at[i], at[i + w.length - 1] + 1]); some = true; }
    if (some || !slip) continue;
    for (const x of near(w, low)) for (let i = low.indexOf(x); i >= 0; i = low.indexOf(x, i + 1)) if (!inWord(low[i - 1]) && !inWord(low[i + x.length])) spans.push([at[i], at[i + x.length - 1] + 1]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const s of spans) { const last = out.at(-1); if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else out.push([...s]); }
  return out;
}
