/**
 * The pieces' titles by id: a piece's id in a text of the documentation (`flow:registro-e-inicio`, `[[mod:carpetas]]`)
 * reads as its title and opens it, its id in the tooltip (lib/md.tsx). Set as the documentation loads, apart from the
 * Markdown renderer so the shell does not load it; an id no piece has stays as written.
 */
export let titles = new Map<string, string>();
let known: unknown;
export function knowPieces(pieces: ReadonlyArray<{ id: string; title: string }>) {
  if (pieces === known) return;
  known = pieces;
  titles = new Map(pieces.map((p) => [p.id, p.title]));
}

/** A bare id in prose (`flow:x`, `(flow:x)`, `ext:smtp.gmail.com.`), not inside a word, a path, a URL or a link already (`[text](flow:x)`). */
export const BARE = /(^|[^\w[(/:.@-]|(?<!\])\()([a-z][a-z0-9]*:[a-z0-9](?:[a-z0-9-]|\.(?=[a-z0-9]))*)(?![\w-])/g;
/** `[[id]]`, and the id of a known piece written bare, as a Markdown link of Laru's own scheme (`laru:<id>`). Text, not code: the caller keeps code apart. */
export const refLinks = (text: string) => text
  .replace(/\[\[([^\]\n]+)\]\]/g, (_, id: string) => `[${id}](laru:${encodeURIComponent(id)})`)
  .replace(BARE, (all, pre: string, id: string) => (titles.has(id) ? `${pre}[${id}](laru:${encodeURIComponent(id)})` : all));

/** A one-line text in parts: `code`, **bold** (holding code, ids and links, closed by its own `**`, never by one inside code), [[id]] and a known piece's bare id. */
export type Part = string | { code: string } | { bold: Part[] } | { ref: string };
const INLINE = /`([^`]+)`|\*\*((?:`[^`]*`|[^*`]|\*(?!\*))+?)\*\*|\[\[([^\]]+)\]\]|(?<![\w[/:.@-])(?<!\]\()([a-z][a-z0-9]*:[a-z0-9](?:[a-z0-9-]|\.(?=[a-z0-9]))*)(?![\w-])/g;
export function inlineParts(text: string): Part[] {
  const out: Part[] = [], re = new RegExp(INLINE.source, 'g');
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[4] !== undefined && !titles.has(m[4])) continue; // a word with a colon that names no piece is just text
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[1] !== undefined ? { code: m[1] } : m[2] !== undefined ? { bold: inlineParts(m[2]) } : { ref: m[3] ?? m[4] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** A long path or name written as code, cut after each `/`, `.` or `_`: where it may break in a narrow column, never inside a word. A short one stays whole. */
export const codeBreaks = (code: string): string[] => (code.length < 30 ? [code] : code.split(/(?<=[/._])/));
