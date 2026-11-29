/**
 * Passive DAST: what the browser received from the application's own services, read from the traces the tap recorded
 * (nothing is sent to the app). Missing security headers, cookies without their flags, CORS open to any origin with
 * credentials, the server's version, a secret in a URL and a stack trace in a 5xx body; one finding per service and
 * what it is about, whichever run or flow saw it first.
 */

export type DastType = 'dast-csp' | 'dast-hsts' | 'dast-nosniff' | 'dast-frame' | 'dast-referrer' | 'dast-cookie' | 'dast-cors' | 'dast-version' | 'dast-url-secret' | 'dast-stacktrace';
export interface DastHit { type: DastType; subject: string; detail?: string; severity: 'error' | 'warning' | 'info'; message: string; evidence: string }

interface Ex { from: string; to: string; kind: string; status?: number; method?: string; path?: string; query?: string; endpoint?: string; mock?: string; resHeaders?: Record<string, string>; res?: { text?: string } }
export interface DastTrace { flow: string; run: string; test?: string; env?: string; participants?: Array<{ id: string; node?: string }>; exchanges: Ex[] }
/** Who answered, when it is the application's: the finding's subject and whether the browser reached it over https. */
export type Own = (t: DastTrace, to: string) => { subject: string; tls: boolean } | undefined;

/** A map service, as the trace's participant says: never a CDN, an external system or a mock. */
export const ownService: Own = (t, to) => {
  const node = t.participants?.find((p) => p.id === to)?.node;
  return node?.startsWith('svc:') ? { subject: node, tls: false } : undefined;
};

/** A query parameter that carries a secret; a page's or a cursor's token is not one. */
const SECRET_PARAM = /pass(?:word|wd)?|pwd|secret|token|api[-_]?key|access[-_]?key|session|credential/i;
const NOT_SECRET = /page|next|cursor|continuation/i;
/** A stack trace in each language Laru reads, as a body (raw or inside JSON) shows it. */
const STACK: Array<[string, RegExp]> = [
  ['Java', /\([\w$]+\.(?:java|kt|scala|groovy):\d+\)/],
  ['JavaScript', /(?:\(|\sat )(?:file:\/\/)?\/[\w.@/-]+\.(?:[cm]?[jt]sx?):\d+:\d+/],
  ['Python', /Traceback \(most recent call last\)|File \\?"[^"\\]+\.py\\?", line \d+/],
  ['Go', /goroutine \d+ \[\w+|\/[\w./-]+\.go:\d+/],
  ['.NET', /\.cs:line \d+|\bSystem\.[\w.]*Exception:/],
  ['Ruby', /\.rb:\d+:in [`'‘]/],
  ['PHP', /\.php(?:\(\d+\): | on line \d+)|Stack trace:(?:\\n|\s)+#0 /],
  ['Rust', /panicked at [^\n]*\.rs:\d+:\d+|[\w/-]+\.rs:\d+:\d+/],
];

/** Each cookie of a `set-cookie` (Playwright joins them with newlines, the tap with commas): its name and lowercase attributes. A masked one is a mark and says nothing. */
function cookiesOf(header: string): Array<{ name: string; attrs: string[]; gone: boolean }> {
  return header.split(/\n|,\s*(?=[^;,=\s]+=)/).flatMap((c) => {
    const [pair, ...rest] = c.split(';');
    const at = pair.indexOf('=');
    if (at < 1) return [];
    const attrs = rest.map((a) => a.trim().toLowerCase());
    return [{ name: pair.slice(0, at).trim(), attrs, gone: !pair.slice(at + 1).trim() || attrs.includes('max-age=0') }];
  });
}

export function passiveDast(traces: DastTrace[], own: Own = ownService): DastHit[] {
  const out = new Map<string, DastHit>();
  for (const t of traces) {
    const evidence = `run ${t.run} ${t.flow}${t.test ? ` · ${t.test}` : ''}`;
    for (const e of t.exchanges) {
      if (e.kind !== 'http' || !(e.from === 'browser' || e.from.startsWith('browser:')) || e.mock) continue;
      const o = own(t, e.to);
      if (!o) continue;
      const svc = o.subject;
      const req = `${e.method ?? 'GET'} ${e.endpoint ? e.endpoint.replace(/^ep:[^:]+:\S+ /, '') : e.path ?? '/'}`;
      const add = (type: DastType, severity: DastHit['severity'], message: string, detail?: string) => {
        const k = `${type}:${svc}:${detail ?? ''}`;
        if (!out.has(k)) out.set(k, { type, subject: svc, ...(detail ? { detail } : {}), severity, message, evidence });
      };
      // what the browser sent: a secret in the URL stays in its history, the logs of every proxy and the Referer it sends on
      const params = [...new URLSearchParams(e.query ?? '').keys(), ...(/;jsessionid=/i.test(e.path ?? '') ? ['jsessionid'] : [])];
      for (const p of new Set(params)) if (SECRET_PARAM.test(p) && !NOT_SECRET.test(p)) add('dast-url-secret', 'warning', `${req} to ${svc} carries ${p} in its URL`, `${req} ${p}`);
      // what it received: an answer, not a redirect or a 304
      if (e.status === undefined || e.status < 200 || (e.status >= 300 && e.status < 400)) continue;
      const h = Object.fromEntries(Object.entries(e.resHeaders ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
      const body = e.res?.text ?? '';
      const html = /text\/html/i.test(h['content-type'] ?? '');
      if (html && !h['content-security-policy'] && !/<meta[^>]+http-equiv=["']?content-security-policy/i.test(body)) add('dast-csp', 'warning', `${svc} answers ${req} (an HTML page) without Content-Security-Policy`);
      if (html && !h['x-frame-options'] && !/frame-ancestors/i.test(h['content-security-policy'] ?? '')) add('dast-frame', 'warning', `${svc} answers ${req} (an HTML page) without X-Frame-Options or a CSP frame-ancestors: another site can frame it (clickjacking)`);
      if (html && !h['referrer-policy'] && !/<meta[^>]+name=["']?referrer/i.test(body)) add('dast-referrer', 'info', `${svc} answers ${req} (an HTML page) without Referrer-Policy`);
      if (o.tls && !h['strict-transport-security']) add('dast-hsts', 'warning', `${svc} answers ${req} over HTTPS without Strict-Transport-Security`);
      if (h['content-type'] && h['x-content-type-options']?.trim().toLowerCase() !== 'nosniff') add('dast-nosniff', 'info', `${svc} answers ${req} without X-Content-Type-Options: nosniff`);
      if (h['access-control-allow-origin']?.trim() === '*' && h['access-control-allow-credentials']?.trim().toLowerCase() === 'true') add('dast-cors', 'warning', `${svc} answers ${req} with Access-Control-Allow-Origin: * and Access-Control-Allow-Credentials: true`);
      for (const [name, re] of [['server', /\d/], ['x-powered-by', /./], ['x-aspnet-version', /./], ['x-aspnetmvc-version', /./]] as const) {
        if (h[name] && re.test(h[name])) add('dast-version', 'info', `${svc} says what it runs in ${name}: ${h[name].slice(0, 80)} (${req})`, name);
      }
      for (const c of h['set-cookie'] ? cookiesOf(h['set-cookie']) : []) {
        if (c.gone) continue;
        const has = (a: string) => c.attrs.some((x) => x === a || x.startsWith(`${a}=`));
        if (o.tls && !has('secure')) add('dast-cookie', 'warning', `${svc} sets the cookie ${c.name} without Secure (${req})`, `${c.name}:Secure`);
        // a CSRF token's cookie is read by the page on purpose
        if (!has('httponly') && !/xsrf|csrf/i.test(c.name)) add('dast-cookie', 'warning', `${svc} sets the cookie ${c.name} without HttpOnly (${req})`, `${c.name}:HttpOnly`);
        if (!has('samesite')) add('dast-cookie', 'info', `${svc} sets the cookie ${c.name} without SameSite (${req})`, `${c.name}:SameSite`);
      }
      const stack = e.status >= 500 && body ? STACK.find(([, re]) => re.test(body)) : undefined;
      if (stack) add('dast-stacktrace', 'warning', `${svc} answered ${req} ${e.status} with a stack trace (${stack[0]}) in its body`, req);
    }
  }
  return [...out.values()];
}
