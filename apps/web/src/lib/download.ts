/** Saves what the page holds as a file, where the browser keeps downloads. */
export const download = (name: string, data: string | Blob, type = 'application/octet-stream') => {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
