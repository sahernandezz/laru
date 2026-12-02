/** A written diagram's title and its lines, its front matter aside. */
export function bodyOf(code: string): { title: string; lines: string[] } {
  const front = /^\s*---\s*\n([\s\S]*?)\n---\s*\n/.exec(code), text = front ? code.slice(front[0].length) : code;
  const title = (front && /(?:^|\n)\s*title:\s*(.+)/.exec(front[1])?.[1]) ?? /^\s*title\s+(.+)$/m.exec(text)?.[1] ?? '';
  return { title: title.trim(), lines: text.split('\n') };
}
