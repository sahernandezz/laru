const blobOf = async (text: Promise<string>) => new Blob([await text], { type: 'text/plain' });

/**
 * Copies a text still being fetched. The clipboard is asked for within the click, as Safari and Firefox need (they
 * refuse it once an await has spent the gesture), and filled when the text arrives; the fetch's own error comes first.
 * Without ClipboardItem it copies once the text is there, as before.
 */
export async function writeLater(text: Promise<string>, clipboard: Pick<Clipboard, 'write' | 'writeText'> = navigator.clipboard): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined') { const t = await text; return clipboard.writeText(t).then(() => true, () => false); }
  const wrote = clipboard.write([new ClipboardItem({ 'text/plain': blobOf(text) })]).then(() => true, () => false);
  await text;
  return wrote;
}
