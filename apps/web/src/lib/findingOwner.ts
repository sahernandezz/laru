/** The piece a finding belongs to: the one it names, the service it is about, the project a file of it is in (`billing:api/x`), else the application. */
export function ownerOf(subject: string, ids: ReadonlySet<string>, appId: string): string {
  if (ids.has(subject)) return subject;
  const ep = subject.match(/^ep:([^:]+):/);
  const svc = `svc:${(ep ? ep[1] : subject).replace(/^svc:/, '')}`;
  if (ids.has(svc)) return svc;
  const repo = subject.match(/^([\w.-]+):[^:]*\//)?.[1];
  return repo && ids.has(`repo:${repo}`) ? `repo:${repo}` : appId;
}
