/** How wide a text is drawn and where it breaks, without a page to measure it: the same answer in Node and in a browser. */

// ponytail: widths of Geist by the kind of character; a face with other proportions is off by a few percent
const NARROW = new Set('iljtfrI.,:;\'|!()[]{}`·-'), WIDE = new Set('mwMW@%&—…');
const advance = (c: string) => (NARROW.has(c) ? 0.34 : WIDE.has(c) ? 0.88 : c === ' ' ? 0.28 : c >= 'A' && c <= 'Z' ? 0.66 : c >= '0' && c <= '9' ? 0.6 : c > '⺀' ? 1 : 0.545);
export const textWidth = (s: string, size: number, bold = false): number => { let w = 0; for (const c of s) w += advance(c); return w * size * (bold ? 1.04 : 1); };

/** A word longer than the room it has, broken where a reader would: at its separators, else anywhere. */
function breakWord(word: string, room: number, size: number, bold: boolean): string[] {
  const out: string[] = [];
  let cur = '';
  for (const part of word.split(/(?<=[-_./:@])|(?<=[a-z])(?=[A-Z])/)) {
    if (cur && textWidth(cur + part, size, bold) > room) { out.push(cur); cur = ''; }
    cur += part;
    while (textWidth(cur, size, bold) > room && cur.length > 1) {
      let n = cur.length - 1;
      while (n > 1 && textWidth(cur.slice(0, n), size, bold) > room) n--;
      out.push(cur.slice(0, n));
      cur = cur.slice(n);
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** A text in lines of at most `room`; past `max` lines the last one ends in «…». */
export function wrap(text: string, room: number, size: number, bold = false, max = Infinity): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.replace(/<br\s*\/?>|\\n|\n/gi, ' ').split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (textWidth(next, size, bold) <= room) { cur = next; continue; }
    if (cur) lines.push(cur);
    const parts = textWidth(word, size, bold) > room ? breakWord(word, room, size, bold) : [word];
    lines.push(...parts.slice(0, -1));
    cur = parts.at(-1)!;
  }
  if (cur) lines.push(cur);
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  let last = kept[max - 1];
  while (last.length > 1 && textWidth(`${last}…`, size, bold) > room) last = last.slice(0, -1);
  kept[max - 1] = `${last.trimEnd()}…`;
  return kept;
}

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
