/**
 * `@laru/flow`: what a flow spec imports. A story is one recorded test whose steps are the Pasos of its flow.md;
 * each step shows its caption on the video and leaves a screenshot when it fails. Runs inside the runner image,
 * where `@laru/flow` resolves here and `@playwright/test` to the image's own copy.
 */
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, statSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { crc32 } from 'node:zlib';
import { test as base, expect, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page, type Request, type TestInfo } from '@playwright/test';

export { expect };

/**
 * A screen's window by its kind, from the runner's config (KS_SCREENS, set from RUNNER_DEFAULTS there). This file
 * imports nothing of its own package: inside the runner a spec loads it as CommonJS, and Node then refuses a sibling
 * .ts module of this package (`"type": "module"`), so no flow could start.
 */
const SCREENS = JSON.parse(process.env.KS_SCREENS ?? '{}') as Record<string, { width: number; height: number }>;

interface Fixtures {
  /** applies the flow's own time limit before the test starts; never used by name */
  _limit: void;
  /** a value no other test of this run gets: `<prefix>-r<run>-<n>` */
  uniq: (prefix: string) => string;
  /** the vault's `flows:` level */
  vars: Record<string, string>;
  /** a request context on a service of the env, by its compose name */
  api: (service: string, port?: number) => Promise<APIRequestContext>;
  /** what the env's services did since this test began, as the tap saw it (masked): a check on a dependency */
  observed: Observed;
  /** the scenario the flow starts from (its `scenario:`), applied right before it: who can sign in */
  given: Given;
  /**
   * the variant this play of the story is (a row of the flow's Variantes): its name, and its Datos as `data.<key>`, so
   * the one story fills its forms and checks its outcome with them. A flow with no Variantes plays once, with no name.
   */
  variant: Variant;
  /** what the env's mailbox received since this test began: a check on the mail the app sends */
  mail: Mail;
  /** the same, for the texts the app sends */
  sms: Sms;
  /**
   * another screen of the same test, by name (`otherScreen('luis')`): a second person's browser, with its own video on the
   * same clock and its own lane in the trace. Its kind sets its window and its video: `'pc'` (the default) is the flow's
   * own `screen`, the same as the story's, so two pcs never differ; `'phone'` 390×844, `'tablet'` 820×1180. A size of its
   * own only for a device none of those is.
   */
  otherScreen: (name: string, kind?: 'pc' | 'phone' | 'tablet' | { width: number; height: number }) => Promise<Page>;
}
/** The state a flow starts from: its scenario and who its setup left able to sign in. */
export interface Given { scenario?: string; identities: Identity[]; identity(name?: string): Identity }

/** One exchange the tap recorded: who called which service, how, and how it ended. */
export interface Seen { from: string; to: string; kind: string; method?: string; path?: string; status?: number; t0: number; ms?: number; mock?: string; fault?: string }
export interface ObservedQuery { from?: string; to?: string; method?: string; path?: string | RegExp; status?: number | ((s: number) => boolean) }
export interface Observed {
  /** exchanges recorded since this test began that match the query */
  find(q: ObservedQuery): Seen[];
  /** waits until one matching exchange is recorded (default 15 s), and returns it */
  wait(q: ObservedQuery, timeoutMs?: number): Promise<Seen>;
}

/** A mail the env's mailbox received. Its codes and links are as they arrived: a flow needs them to go on. */
export interface MailMsg { id: string; subject: string; from: string; to: string[]; cc: string[]; text: string; codes: string[]; links: Array<{ url: string; text?: string; class: string }>; attachments: Array<{ name: string; type: string; size: number }>; t: number }
export interface SmsMsg { id: string; to: string; from: string; body: string; codes: string[]; status: string; direction: string; t: number }
export interface MailQuery { to?: string | RegExp; subject?: string | RegExp; from?: string | RegExp }
export interface SmsQuery { to?: string | RegExp; body?: string | RegExp }
export interface Mail {
  /** waits (15 s by default) for a mail received since this test began that matches; when none comes it says what did */
  waitFor(q?: MailQuery, timeoutMs?: number): Promise<MailMsg>;
  /** the links of a message, by class (`local` are the env's own names, which the runner reaches as they are) */
  links(m: MailMsg, o?: { class?: 'local' | 'external' | 'production' | 'tracking' | 'unsubscribe' }): MailMsg['links'];
  /** everything received since this test began */
  all(): MailMsg[];
}
export interface Sms {
  waitFor(q?: SmsQuery, timeoutMs?: number): Promise<SmsMsg>;
  /** the code (4 to 8 digits) of the latest text to that number since this test began, waiting for it */
  code(to?: string | RegExp, timeoutMs?: number): Promise<string>;
}

/** The env's tap directory, mounted read-only: traffic.jsonl and the peers in rules.json. */
const TAP = '/ks/tap';

/**
 * An env by URL (KS_RECORD): no tap stands between the browser and the app, so the browser keeps what it asks, a line
 * per request, and the service turns each into a record of the env's journal. The same as hits.ts `hitOf` (a test keeps
 * them equal): this file cannot import a sibling module (see SCREENS).
 */
const RECORD = process.env.KS_RECORD;
const KEEP = 64 * 1024 + 4096, READ = /^text\/(?!css|javascript)|json|xml|x-www-form-urlencoded/i;
export async function hitOf(q: Pick<Request, 'url' | 'method' | 'timing' | 'allHeaders' | 'postDataBuffer' | 'response' | 'failure'>, o: { screen?: string } = {}) {
  const url = q.url();
  if (!/^https?:/i.test(url)) return undefined;
  const t = q.timing();
  const res = await q.response().catch(() => null);
  const reqHeaders = await q.allHeaders().catch(() => ({} as Record<string, string>));
  const resHeaders = res ? await res.allHeaders().catch(() => ({} as Record<string, string>)) : undefined;
  const post = q.postDataBuffer();
  const body = res && READ.test(resHeaders?.['content-type'] ?? '') ? await res.body().catch(() => undefined) : undefined;
  const failure = q.failure()?.errorText;
  return {
    t0: Math.round(t.startTime), t1: Math.round(t.responseEnd >= 0 ? t.startTime + t.responseEnd : Date.now()), method: q.method(), url,
    ...(res ? { status: res.status() } : {}), reqHeaders, ...(resHeaders ? { resHeaders } : {}),
    reqBytes: post?.length ?? 0, ...(post && READ.test(reqHeaders['content-type'] ?? '') ? { req: post.subarray(0, KEEP).toString('base64') } : {}),
    ...(res ? { resBytes: body?.length ?? (Number(resHeaders?.['content-length']) || 0) } : {}), ...(body ? { res: body.subarray(0, KEEP).toString('base64') } : {}),
    ...(o.screen ? { screen: o.screen } : {}), ...(failure ? { error: failure } : {}),
  };
}
/** The level of a console message or of an error of the page; the same as hits.ts `consoleLevel`. */
export const consoleLevel = (type: string) => (type === 'error' || type === 'pageerror' ? 'error' : type === 'warning' ? 'warn' : type === 'debug' || type === 'trace' ? 'debug' : 'info');
/**
 * Keeps what a context's pages ask, and what they say in their console and the errors they throw (an env by URL only,
 * to KS_RECORD and KS_CONSOLE); the answer waits for the lines still being read, before the context closes.
 */
function recording(c: BrowserContext, screen?: string): () => Promise<unknown> {
  if (!RECORD) return async () => undefined;
  const pending = new Set<Promise<void>>();
  const keep = (q: Request) => {
    const p: Promise<void> = hitOf(q, { screen }).then((h) => { if (h) appendFileSync(RECORD, JSON.stringify(h) + '\n'); }, () => undefined).finally(() => pending.delete(p));
    pending.add(p);
  };
  c.on('requestfinished', keep);
  c.on('requestfailed', keep);
  const said = (type: string, line: string) => { if (process.env.KS_CONSOLE) appendFileSync(process.env.KS_CONSOLE, JSON.stringify({ t0: Date.now(), service: screen ? `browser:${screen}` : 'browser', line, level: consoleLevel(type) }) + '\n'); };
  c.on('console', (msg) => said(msg.type(), msg.text()));
  c.on('weberror', (e) => said('pageerror', e.error().message));
  return () => Promise.all([...pending]);
}
/** The mailbox's journal read as the observer reads traffic: only what was appended, folded into messages with their latest state. */
function mailbox(since: number) {
  const file = `${TAP}/messages.jsonl`;
  const mails = new Map<string, MailMsg>(), texts = new Map<string, SmsMsg>();
  let at = 0;
  const pull = () => {
    if (!existsSync(file)) throw new Error('this env has no mailbox: bring up an env with a mail or SMS sink (laru mail enable)');
    const size = statSync(file).size;
    if (size < at) at = 0; // emptied or rotated: read it again from the start
    if (size === at) return;
    const fd = openSync(file, 'r');
    const buf = Buffer.alloc(size - at);
    readSync(fd, buf, 0, buf.length, at);
    closeSync(fd);
    const text = buf.toString('utf8');
    const end = text.lastIndexOf('\n') + 1;
    at += Buffer.byteLength(text.slice(0, end));
    for (const l of text.slice(0, end).split('\n').filter(Boolean)) {
      let m: Record<string, any>;
      try { m = JSON.parse(l); } catch { continue; }
      if (m.kind === 'mail') mails.set(m.id, { id: m.id, subject: m.headers.subject, from: m.headers.from, to: m.headers.to?.length ? m.headers.to : m.envelope.rcpt, cc: m.headers.cc ?? [], text: m.text ?? '', codes: m.codes ?? [], links: m.links ?? [], attachments: (m.attachments ?? []).map((a: { name: string; type: string; size: number }) => ({ name: a.name, type: a.type, size: a.size })), t: m.t });
      else if (m.kind === 'sms') texts.set(m.id, { id: m.id, to: m.to, from: m.sender, body: m.body, codes: m.codes ?? [], status: 'queued', direction: m.direction, t: m.t });
      else if (m.kind === 'status' && texts.has(m.id) && !m.callback) texts.get(m.id)!.status = m.status;
      else if (m.kind === 'gone') { mails.delete(m.id); texts.delete(m.id); }
    }
  };
  const has = (v: string, q?: string | RegExp) => q === undefined || (typeof q === 'string' ? v.toLowerCase().includes(q.toLowerCase()) : q.test(v));
  const wait = async <T extends { t: number }>(pool: Map<string, T>, ok: (x: T) => boolean, what: string, summary: (x: T) => string, ms: number): Promise<T> => {
    for (const t0 = Date.now(); ; await new Promise((r) => setTimeout(r, 150))) {
      pull();
      const hit = [...pool.values()].filter((x) => x.t >= since && ok(x)).sort((a, b) => b.t - a.t)[0];
      if (hit) return hit;
      if (Date.now() - t0 > ms) {
        const got = [...pool.values()].filter((x) => x.t >= since);
        throw new Error(`${what} did not arrive in ${ms / 1000} s; ${got.length ? `what arrived since the test began: ${got.map(summary).join('; ')}` : 'nothing arrived since the test began'}`);
      }
    }
  };
  return {
    mail: {
      waitFor: (q: MailQuery = {}, ms = 15000) => wait(mails, (m) => (q.to === undefined || m.to.some((a) => has(a, q.to))) && has(m.subject, q.subject) && has(m.from, q.from), `a mail${q.to ? ` to ${q.to}` : ''}${q.subject ? ` about ${q.subject}` : ''}`, (m) => `«${m.subject}» to ${m.to.join(', ')}`, ms),
      links: (m: MailMsg, o: { class?: string } = {}) => m.links.filter((l) => !o.class || l.class === o.class),
      all: () => { pull(); return [...mails.values()].filter((m) => m.t >= since); },
    } satisfies Mail,
    sms: {
      waitFor: (q: SmsQuery = {}, ms = 15000) => wait(texts, (m) => m.direction === 'outbound' && has(m.to, q.to) && has(m.body, q.body), `a text${q.to ? ` to ${q.to}` : ''}`, (m) => `to ${m.to}: «${m.body.slice(0, 40)}»`, ms),
      code: async (to?: string | RegExp, ms = 15000) => {
        const m = await wait(texts, (x) => x.direction === 'outbound' && has(x.to, to) && x.codes.length > 0, `a text with a code${to ? ` to ${to}` : ''}`, (x) => `to ${x.to}: «${x.body.slice(0, 40)}»`, ms);
        return m.codes[0];
      },
    } satisfies Sms,
  };
}

function observer(): Observed {
  // an env by URL: what this runner's browser asked, as the tap would have seen it, from the runner
  const file = RECORD ?? `${TAP}/traffic.jsonl`;
  let at = existsSync(file) ? statSync(file).size : 0;
  const seen: Seen[] = [];
  const peers = (): Record<string, string> => { try { return JSON.parse(readFileSync(`${TAP}/rules.json`, 'utf8')).peers ?? {}; } catch { return {}; } };
  const pull = () => {
    if (!existsSync(file)) return;
    const size = statSync(file).size;
    if (size < at) at = 0; // rotated
    if (size === at) return;
    const fd = openSync(file, 'r');
    const buf = Buffer.alloc(size - at);
    readSync(fd, buf, 0, buf.length, at);
    closeSync(fd);
    const text = buf.toString('utf8');
    const end = text.lastIndexOf('\n') + 1;
    at += Buffer.byteLength(text.slice(0, end));
    const ip = peers();
    // The runner joins the env per run, so the env's map does not know its address.
    for (const a of Object.values(networkInterfaces()).flat()) if (a && !a.internal) ip[a.address] ??= 'runner';
    for (const l of text.slice(0, end).split('\n').filter(Boolean)) {
      try {
        const r = JSON.parse(l);
        if (RECORD) { const u = new URL(r.url); seen.push({ from: 'runner', to: u.host, kind: 'http', method: r.method, path: u.pathname, status: r.status, t0: r.t0, ms: r.t1 - r.t0 }); continue; }
        seen.push({ from: ip[r.from] ?? r.from, to: r.svc, kind: r.kind, method: r.method, path: r.path, status: r.status, t0: r.t0, ms: r.t1 === undefined ? undefined : r.t1 - r.t0, mock: r.mock, fault: r.fault });
      } catch { /* a line cut by rotation */ }
    }
  };
  const match = (q: ObservedQuery) => (e: Seen) => (!q.from || e.from === q.from) && (!q.to || e.to === q.to) && (!q.method || e.method === q.method.toUpperCase())
    && (!q.path || (typeof q.path === 'string' ? e.path === q.path : q.path.test(e.path ?? '')))
    && (q.status === undefined || (typeof q.status === 'function' ? e.status !== undefined && q.status(e.status) : e.status === q.status));
  return {
    find: (q) => { pull(); return seen.filter(match(q)); },
    wait: async (q, timeoutMs = 15_000) => {
      const until = Date.now() + timeoutMs;
      for (;;) {
        pull();
        const hit = seen.find(match(q));
        if (hit) return hit;
        if (Date.now() > until) throw new Error(`no exchange ${JSON.stringify({ ...q, path: String(q.path ?? '') })} in ${timeoutMs} ms; seen: ${seen.slice(-8).map((e) => `${e.from}→${e.to} ${e.method ?? e.kind} ${e.path ?? ''} ${e.status ?? ''}`).join(' | ')}`);
        await new Promise((r) => setTimeout(r, 250));
      }
    },
  };
}

/**
 * What the page did with the data the API sent it (docs/seguridad-plan.md, 14). Each JSON answer a flow's page receives
 * is read as fields (`data.getMyOrders[].customer.email`); a field counts as shown when one of its values turns up on
 * the screen at a step's end (its text, or a form's value), and as sent when the page sends one back in a later request
 * (a token in a header, an id in a URL) or keeps it to send (localStorage, sessionStorage, a cookie). The values stay
 * in the runner: only where each field sits and those two marks reach the trace (its `Exposed`, which this file cannot import).
 */
type Field = { method: string; host: string; path: string; op?: string; field: string; n: number; shown: boolean; sent: boolean };
// ponytail: a value is judged by its text as it came; one the screen formats otherwise (a date, a phone with spaces) reads
// as not shown, and one the page had from elsewhere (the user's own email, kept at sign-in) as used
const MIN = 3, MAX = 500, VALUES = 50, LOG = 200, LOG_CHARS = 20_000;
const GQL = /^\s*(query|mutation|subscription)?\s*\w*\s*(?:\([^)]*\))?\s*\{\s*(?:\w+\s*:\s*)?(\w+)/;

/** A GraphQL request's operation, from its body: its kind and first field (`mutation createOrder`), as the contracts name it. */
export function gqlOp(body: string | undefined): string | undefined {
  if (!body) return undefined;
  let q: unknown;
  try { q = JSON.parse(body); } catch { return undefined; }
  const query = (Array.isArray(q) ? q[0] : q) as { query?: unknown } | undefined;
  const m = typeof query?.query === 'string' ? GQL.exec(query.query.replace(/#[^\n]*/g, '')) : null;
  return m ? `${m[1] ?? 'query'} ${m[2]}` : undefined;
}

/** Every leaf of a JSON value with its place, arrays as `[]`: strings and numbers long enough to be told on a screen. */
function leaves(v: unknown, at: string, out: Array<[string, string]>) {
  if (Array.isArray(v)) for (const x of v) leaves(x, `${at}[]`, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) leaves(x, at ? `${at}.${k}` : k, out);
  else if (typeof v === 'string' || typeof v === 'number') {
    const s = String(v).trim();
    if (s.length >= MIN && s.length <= MAX) out.push([at, s.toLowerCase()]);
  }
}

const WORD = /[\p{L}\p{N}]/u;
/** Whether `v` is in `t` whole: not inside a longer word or number (`600` is not in `16000`). */
function has(t: string, v: string): boolean {
  for (let i = t.indexOf(v); i >= 0; i = t.indexOf(v, i + 1)) if (!WORD.test(t[i - 1] ?? '') && !WORD.test(t[i + v.length] ?? '')) return true;
  return false;
}

/**
 * One page's watch: `answer` for each JSON answer, `look` with the screen's text at a step's end, `request` for what it
 * sends. An answer is read after it arrived (its JSON takes a moment): `mark()` when it arrives says which requests
 * came after it, and those count as sending it back.
 */
export function exposureWatch() {
  const fields = new Map<string, Field & { values: Set<string> }>(), sentLog: string[] = [];
  let dropped = 0;
  return {
    mark: () => dropped + sentLog.length,
    answer(method: string, url: string, body: string | undefined, json: unknown, after = dropped + sentLog.length) {
      let u: URL;
      try { u = new URL(url); } catch { return; }
      const op = /graphql/i.test(u.pathname) ? gqlOp(body) : undefined, found: Array<[string, string]> = [];
      leaves(json, '', found);
      for (const [field, value] of found) {
        const key = `${method} ${u.host}${u.pathname} ${op ?? ''} ${field}`;
        const f = fields.get(key) ?? fields.set(key, { method, host: u.host, path: u.pathname, ...(op ? { op } : {}), field, n: 0, shown: false, sent: false, values: new Set() }).get(key)!;
        f.n++;
        if (f.values.size < VALUES) f.values.add(value);
      }
      // what the page sent since it arrived, before it was read
      for (const t of sentLog.slice(Math.max(0, after - dropped))) for (const f of fields.values()) if (!f.sent && [...f.values].some((v) => has(t, v))) f.sent = true;
    },
    look(text: string) {
      const t = text.toLowerCase();
      for (const f of fields.values()) if (!f.shown && [...f.values].some((v) => has(t, v))) f.shown = true;
    },
    request(text: string) {
      const t = text.toLowerCase().slice(0, LOG_CHARS);
      sentLog.push(t);
      // ponytail: the last requests only; an answer read later than LOG requests after it misses the earlier ones
      if (sentLog.length > LOG) { sentLog.shift(); dropped++; }
      for (const f of fields.values()) if (!f.sent && [...f.values].some((v) => has(t, v))) f.sent = true;
    },
    fields: (): Field[] => [...fields.values()].map(({ values: _, ...f }) => f),
  };
}

/**
 * The watch on a page: each JSON answer of a fetch read as fields, the screen
 * read at each step's end, and what the page sends after. Only the main screen's page; the values never leave here.
 */
function watchExposure(page: Page) {
  const w = exposureWatch(), pending: Array<Promise<unknown>> = [];
  page.on('response', (res) => {
    const req = res.request();
    if (!['fetch', 'xhr'].includes(req.resourceType()) || !/json/i.test(res.headers()['content-type'] ?? '')) return;
    const at = w.mark();
    pending.push(res.json().then((j) => w.answer(req.method(), req.url(), req.postData() ?? undefined, j, at), () => undefined));
  });
  // a URL as the server reads it: an email in a query string is `ana%40…` on the wire
  const url = (u: string) => { try { return decodeURIComponent(u); } catch { return u; } };
  page.on('request', (req) => w.request(`${url(req.url())}\n${Object.values(req.headers()).join('\n')}\n${req.postData() ?? ''}`));
  const look = async () => {
    await within(Promise.all(pending.splice(0)), 1500);
    // the screen, and what the page keeps to send later (a token in localStorage, a cookie): kept is used too
    const seen = page.isClosed() ? undefined : await within(page.evaluate(() => {
      const store = (s: Storage) => Object.keys(s).map((k) => s.getItem(k) ?? '').join('\n');
      return { text: [document.title, document.body?.innerText ?? '', ...[...document.querySelectorAll('input, textarea, select')].map((e) => (e as HTMLInputElement).value)].join('\n'), kept: [store(localStorage), store(sessionStorage), document.cookie].join('\n') };
    }), 1500);
    if (seen) { w.look(seen.text); w.request(seen.kept); }
  };
  return { look, fields: w.fields };
}
type Watch = ReturnType<typeof watchExposure>;

/** `doc`: the page a story's last step ended on (its vitals script's id), and `lcpOf` that page and the LCP last said */
let current: { page?: Page; info?: TestInfo; n: number; doc?: number; lcpOf?: string; watch?: Watch } = { n: 0 };
/** One counter per worker process; with the worker index, every test of every flow gets values no other test has. */
let uniqCount = 0;

/**
 * The marker a recorded screen opens with: a ticking black page, then magenta at a known instant (returned). The evidence finds that frame in
 * the screen's video, so the trace and the video share one clock even when the video starts late.
 */
async function drawMarker(page: Page): Promise<number> {
  await page.setContent(`<html><body style="margin:0;background:#000;height:100vh"><div id="t" style="position:fixed;left:0;top:0;width:8px;height:8px"></div>
<script>let n = 0; (function tick() { document.getElementById('t').style.background = n++ % 2 ? '#111' : '#222'; requestAnimationFrame(tick); })();</script></body></html>`);
  await page.waitForTimeout(250);
  const drawn = await page.evaluate(() => new Promise<number>((done) => requestAnimationFrame(() => { document.body.style.background = '#ff00ff'; requestAnimationFrame(() => done(Date.now())); })));
  await page.waitForTimeout(120);
  // back to black once recorded: left on, the magenta filled the video until the story opened the app
  await page.evaluate(() => { document.body.style.background = '#000'; });
  return drawn;
}

const CAPTION = 'ks-caption';
/** Draws the caption in a corner of the page; re-applied after every navigation from sessionStorage. */
function drawCaption() {
  const text = sessionStorage.getItem('ks-caption');
  const id = 'ks-caption';
  let el = document.getElementById(id);
  if (!text) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = id;
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;max-width:60%;padding:6px 10px;border-radius:6px;background:rgba(10,10,10,.82);color:#fff;font:500 13px/18px system-ui,sans-serif;pointer-events:none';
    (document.body ?? document.documentElement).appendChild(el);
  }
  el.textContent = text;
}

/**
 * The cursor of a recorded story: an arrow that follows the page's mouse and rings when it presses, and glides
 * (`__ksCursor.to`) along a slight curve to what the next action touches, so the video moves as a person's hand does.
 * Its place is kept in sessionStorage across navigations, as the caption's text is. Top frame only.
 */
function drawCursor() {
  const w = window as unknown as { __ksCursor?: { to(x: number, y: number): Promise<void> } };
  if (window !== window.top || w.__ksCursor) return;
  const KEY = 'ks-cursor', NS = 'http://www.w3.org/2000/svg';
  let at: number[] | undefined;
  try { at = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') ?? undefined; } catch { /* a page with no storage */ }
  const keep = () => { try { sessionStorage.setItem(KEY, JSON.stringify(at)); } catch { /* a page with no storage */ } };
  const place = () => {
    const root = document.documentElement;
    if (!at || !root) return;
    let c = document.getElementById(KEY);
    if (!c) {
      // built node by node: a page that enforces Trusted Types refuses innerHTML
      const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
      for (const [k, v] of Object.entries({ id: KEY, width: '28', height: '28', viewBox: '0 0 24 24', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
      for (const [k, v] of Object.entries({ d: 'M5 3v16.5l4.4-4.2 3 6.3 3-1.4-2.9-6.1h6.1z', fill: '#111', stroke: '#fff', 'stroke-width': '1.5', 'stroke-linejoin': 'round' })) path.setAttribute(k, v);
      svg.appendChild(path);
      svg.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 1px 1px rgba(0,0,0,.4))';
      root.appendChild(svg);
      c = svg as unknown as HTMLElement;
    }
    // the arrow's tip (5,3 of 24, at 28 px) on the point
    c.style.transform = `translate(${at[0] - 5.8}px,${at[1] - 3.5}px)`;
  };
  addEventListener('mousemove', (e) => { at = [e.clientX, e.clientY]; place(); keep(); }, true);
  addEventListener('mousedown', (e) => {
    at = [e.clientX, e.clientY];
    place();
    const ring = document.createElement('div');
    ring.className = 'ks-ring';
    ring.setAttribute('aria-hidden', 'true');
    ring.style.cssText = `position:fixed;left:${at[0] - 14}px;top:${at[1] - 14}px;width:28px;height:28px;border-radius:50%;border:2px solid rgba(239,68,68,.9);z-index:2147483646;pointer-events:none`;
    document.documentElement.appendChild(ring);
    ring.animate([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.4)', opacity: 0 }], { duration: 450, easing: 'ease-out' }).onfinish = () => ring.remove();
  }, true);
  document.addEventListener('DOMContentLoaded', place);
  w.__ksCursor = {
    to: (x, y) => new Promise<void>((done) => {
      const [x0, y0] = at ?? [innerWidth / 2, innerHeight / 2];
      const dx = x - x0, dy = y - y0, d = Math.hypot(dx, dy);
      const ms = d < 2 ? 0 : Math.min(1000, 280 + d * 0.6);
      // the curve's middle pushed a little to one side: a hand never draws a straight line
      const bend = (Math.random() - 0.5) * 0.3;
      const cx = x0 + dx / 2 - dy * bend, cy = y0 + dy / 2 + dx * bend;
      const t0 = performance.now();
      let over = false;
      const end = () => { if (over) return; over = true; at = [x, y]; place(); keep(); setTimeout(done, 120); };
      const frame = (now: number) => {
        if (over) return;
        const p = ms ? Math.min(1, (now - t0) / ms) : 1, e = p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2, u = 1 - e;
        at = [u * u * x0 + 2 * u * e * cx + e * e * x, u * u * y0 + 2 * u * e * cy + e * e * y];
        place();
        if (p < 1) requestAnimationFrame(frame); else end();
      };
      requestAnimationFrame(frame);
      setTimeout(end, ms + 400); // a page whose frames stall still gets its action
    }),
  };
}

/**
 * A story's page keeps its Web Vitals as it lives (LCP, CLS, INP) and counts what changes in its DOM, Laru's caption and
 * cursor aside; `__ksVitals.read()` hands them to the step that ends (the changes since the last read). Top frame
 * only; buffered, so what happened before this script ran counts too. The page's own timers as they were when it ran,
 * and its own id: a story that installs Playwright's clock fakes both the timers and the time origin.
 */
function watchVitals() {
  const w = window as unknown as { __ksVitals?: { read(): Promise<unknown> } };
  if (window !== window.top || w.__ksVitals) return;
  const later = window.setTimeout.bind(window), frame = window.requestAnimationFrame.bind(window), doc = Math.random();
  type Entry = PerformanceEntry & { value?: number; hadRecentInput?: boolean; interactionId?: number };
  let lcp: number | undefined, inp: number | undefined, cls = 0, burst = 0, first = 0, last = 0, dom = 0;
  const seen: Array<[PerformanceObserver, (e: Entry) => void]> = [];
  const on = (type: string, f: (e: Entry) => void, o: Record<string, unknown> = {}) => {
    try {
      const p = new PerformanceObserver((l) => l.getEntries().forEach((e) => f(e)));
      p.observe({ type, buffered: true, ...o });
      seen.push([p, f]);
    } catch { /* a browser without this entry type measures the rest */ }
  };
  on('largest-contentful-paint', (e) => { lcp = e.startTime; });
  // CLS: the largest burst of shifts no input caused, each under 1 s from the one before and 5 s at most
  on('layout-shift', (e) => {
    if (e.hadRecentInput) return;
    burst = burst && e.startTime - last < 1000 && e.startTime - first < 5000 ? burst + (e.value ?? 0) : ((first = e.startTime), e.value ?? 0);
    last = e.startTime;
    cls = Math.max(cls, burst);
  });
  // ponytail: INP as the slowest interaction, not web-vitals' 98th percentile: a flow's few interactions make them one
  on('event', (e) => { if (e.interactionId) inp = Math.max(inp ?? 0, e.duration); }, { durationThreshold: 16 });
  const mine = (n: Node | null) => Boolean((n instanceof Element ? n : n?.parentElement)?.closest('#ks-caption,#ks-cursor'));
  const count = (rs: MutationRecord[]) => {
    // the cursor and its rings hang from <html>; the caption has its own id
    for (const r of rs) if (!(r.type === 'childList' && r.target === document.documentElement) && !mine(r.target) && ![...r.addedNodes, ...r.removedNodes].some(mine)) dom++;
  };
  const mo = new MutationObserver(count);
  mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  w.__ksVitals = {
    // two frames on: what the browser reports once it has painted (a load's LCP, a click's event timing) is in by then
    read: async () => {
      for (let i = 0; i < 2; i++) await new Promise((done) => { frame(() => later(done, 20)); later(done, 200); });
      for (const [p, f] of seen) p.takeRecords().forEach((e) => f(e));
      count(mo.takeRecords());
      const changed = dom;
      dom = 0;
      return { doc, lcp, cls, inp, changed };
    },
  };
}

/** axe-core in the runner's image (its Dockerfile installs it); KS_AXE names another copy. */
const AXE = process.env.KS_AXE ?? '/ks/node_modules/axe-core/axe.min.js';
let axeSource: string | null | undefined;
/** WCAG 2.x A and AA, only what fails; frames are not entered (axe would wait for each one to answer). */
const AXE_RUN = { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'], iframes: false };
type AxeResult = { violations: Array<{ id: string; impact?: string | null; help: string; helpUrl: string; nodes: Array<{ target: unknown[] }> }> };

/**
 * What a story's step left on its page: its Web Vitals and, when the step loaded or changed the page, what axe-core finds
 * there (Laru's caption and cursor left out). Nothing when the page has no vitals script (a closed page, the marker)
 * or does not answer in 1.5 s (its timers faked and paused before the script kept its own). A page axe does not answer
 * in 15 s keeps only its vitals.
 */
async function measure(page: Page): Promise<{ a11y?: unknown[]; vitals: Record<string, unknown> } | undefined> {
  const v = await within(page.evaluate(() => (window as unknown as { __ksVitals?: { read(): Promise<{ doc: number; lcp?: number; cls: number; inp?: number; changed: number }> } }).__ksVitals?.read()), 1500);
  if (!v) return undefined;
  const nav = v.doc !== current.doc;
  current.doc = v.doc;
  // a page's LCP on each step it changed on: the browser stops reporting larger ones at the first input
  const lcp = v.lcp !== undefined && current.lcpOf !== `${v.doc} ${v.lcp}` ? ((current.lcpOf = `${v.doc} ${v.lcp}`), v.lcp) : undefined;
  const vitals = { ...(lcp !== undefined ? { lcp } : {}), cls: v.cls, ...(v.inp !== undefined ? { inp: v.inp } : {}), ...(nav ? { nav: true } : {}) };
  axeSource ??= existsSync(AXE) ? readFileSync(AXE, 'utf8') : null;
  if ((!nav && !v.changed) || !axeSource) return { vitals };
  const run = async () => {
    if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(`${axeSource}\n;0`);
    return page.evaluate((o) => (window as unknown as { axe: { run(c: unknown, o: unknown): Promise<AxeResult> } }).axe.run({ exclude: [['#ks-caption'], ['#ks-cursor']] }, o)
      .then((r) => r.violations.map((x) => ({ id: x.id, impact: x.impact ?? 'minor', help: x.help, url: x.helpUrl, nodes: x.nodes.length, targets: x.nodes.slice(0, 5).map((n) => n.target.flat(3).join(' ')) }))), AXE_RUN);
  };
  const a11y = await within(run(), 15_000);
  return { ...(a11y ? { a11y } : {}), vitals };
}

/** What `p` gives in `ms`, or undefined when it fails or takes longer. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: number | undefined;
  return Promise.race([p, new Promise<undefined>((r) => { timer = setTimeout(r, ms); })]).catch(() => undefined).finally(() => clearTimeout(timer));
}

/** A recorded story's pages: a person's hand reaches what they act on first, and what they fill is typed key by key. */
const people = new WeakSet<Page>();
/** `storyPaceMs: 0` plays a story at machine speed, its hand too. */
const PACED = process.env.KS_STORY_PACE_MS !== '0';
/** A person's pause between two keys. */
const KEY_MS = 70;
/** The fields a person types into; any other (a date, a number, a disabled one) keeps Playwright's fill. */
const typeable = (el: Element) => (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && ['text', 'email', 'password', 'search', 'tel', 'url'].includes((el as HTMLInputElement).type)))
  && !(el as HTMLInputElement).disabled && !(el as HTMLInputElement).readOnly;

/** Glides the story's cursor to the middle of what the next action touches. Whether the page is a person's. */
async function reach(loc: Locator, opts: unknown): Promise<boolean> {
  const o = opts as { force?: boolean; timeout?: number } | undefined;
  if (!people.has(loc.page()) || o?.force) return false;
  try {
    const timeout = Math.min(o?.timeout || 5000, 5000);
    await loc.scrollIntoViewIfNeeded({ timeout });
    const b = await loc.boundingBox({ timeout });
    if (b) await loc.page().evaluate(([x, y]) => (window as unknown as { __ksCursor?: { to(x: number, y: number): Promise<void> } }).__ksCursor?.to(x, y), [b.x + b.width / 2, b.y + b.height / 2]);
  } catch { /* the action itself says what is wrong with its target */ }
  return true;
}

/**
 * Teaches Playwright's locators a person's hand, for a story's pages only (`people`): its clicks, hovers, checks and
 * selects glide there first, and its fills type key by key, unless the field is not one a person types into. What the
 * keys leave is what the person gets (a mask, a max length, a field that eats a character): never corrected with a fill,
 * which would hide from the story what a person cannot type.
 * ponytail: Playwright has no hook before an action, so its Locator's prototype is wrapped; page.click(selector) and an
 * ElementHandle's actions keep machine speed.
 */
let taught = false;
function teach(L: Record<string, (this: Locator, ...a: any[]) => Promise<unknown>>) {
  taught = true;
  // a failed action reports the spec's line, not this file's (a `// app:` mark is read on it), and the spec's own call:
  // Playwright names it after the call that reached it here (`locator.apply`)
  const own = (m: string, fn: (this: Locator, ...a: any[]) => Promise<unknown>) => async function (this: Locator, ...a: any[]) {
    try { return await fn.apply(this, a); } catch (e) {
      if (e instanceof Error) {
        e.message = e.message.replace(/^locator\.(apply|call):/, `locator.${m}:`);
        e.stack = e.stack?.replace(/locator\.(apply|call):/, `locator.${m}:`).split('\n').filter((l) => !(/^\s+at /.test(l) && /[\\/]flow\.ts:\d+/.test(l))).join('\n');
      }
      throw e;
    }
  };
  for (const m of ['click', 'dblclick', 'tap', 'hover', 'check', 'uncheck', 'selectOption']) {
    const act = L[m];
    L[m] = own(m, async function (this: Locator, ...a: any[]) { await reach(this, a.at(-1)); return act.apply(this, a); });
  }
  const fill = L.fill;
  L.fill = own('fill', async function (this: Locator, value: string, o?: { timeout?: number }) {
    if (!(await reach(this, o)) || !value || value.length > 120 || !(await this.evaluate(typeable, undefined, { timeout: 1000 }).catch(() => false))) return fill.call(this, value, o);
    if (await this.inputValue()) await this.selectText(o);
    await this.pressSequentially(value, { delay: KEY_MS, timeout: o?.timeout });
    return undefined;
  });
}

/** A story's context: its pages draw the cursor and, paced, are played as a person does. */
async function asPerson(context: BrowserContext) {
  await context.addInitScript(`(${drawCursor.toString()})()`);
  if (!PACED) return;
  context.on('page', (p) => { people.add(p); if (!taught) teach(Object.getPrototypeOf(p.locator('html'))); });
}

/** In a joint env each spec file starts on its own project's front: `KS_BASE_URLS_JSON` = slug → URL. */
const perFlow = JSON.parse(process.env.KS_BASE_URLS_JSON ?? '{}') as Record<string, string>;
/** A flow's own time limit (`timeout` in its flow.md), in ms, by the name of its spec file; the runner passes them. */
const limits = JSON.parse(process.env.KS_FLOW_TIMEOUTS_JSON ?? '{}') as Record<string, number>;
/** A flow's browser window (`screen` in its flow.md), by the name of its spec file: the page and its video take that size, whole. */
const screens = JSON.parse(process.env.KS_FLOW_SCREENS_JSON ?? '{}') as Record<string, { width: number; height: number }>;
/**
 * story and scenario declare their test in this file, so Playwright's `info.file` is flow.ts: each keeps the
 * name of the spec that called it as a `spec` annotation, read from the call's stack while the spec loads.
 */
const callerSpec = () => new Error().stack?.match(/([\w.-]+)\.spec\.ts:\d+/)?.[1];
/** A variant of a flow: its name and its data, as the runner hands over the flow's Variantes (its scenario, when it has one of its own, is applied before it and is what `given` says). */
export interface Variant { name: string; data: Record<string, string>; scenario?: string }
/** Each flow's variants, keyed by its spec's name (KS_VARIANTS_JSON, from the runner). */
const VARIANTS = JSON.parse(process.env.KS_VARIANTS_JSON ?? '{}') as Record<string, Variant[]>;
const specAnnotation = () => { const spec = callerSpec(); return spec ? [{ type: 'spec', description: spec }] : []; };
/** The flow a test belongs to: its spec's name. */
const specOf = (info: TestInfo) => info.annotations.find((a) => a.type === 'spec')?.description ?? (info.file.split('/').pop() ?? '').replace(/\.spec\.ts$/, '');

/**
 * The browser's own user agent without «Headless»: the Chrome it is, as the session's browser says it (sessions.ts). A bot
 * rule in front of an app (AWS WAF on CloudFront, Cloudflare) answers 403 to a browser that calls itself HeadlessChrome,
 * and lets the person's own through. Asked once per browser.
 */
const agents = new WeakMap<Browser, Promise<string>>();
const agentOf = (b: Browser) => {
  if (!agents.has(b)) agents.set(b, b.newBrowserCDPSession().then((s) => s.send('Browser.getVersion')).then((v) => v.userAgent.replace('HeadlessChrome/', 'Chrome/')));
  return agents.get(b)!;
};

export const test = base.extend<Fixtures>({
  _limit: [async ({}, use, info) => {
    const ms = limits[specOf(info)];
    if (ms) info.setTimeout(ms);
    await use();
  }, { auto: true }],
  baseURL: async ({ baseURL }, use, info) => {
    await use(perFlow[specOf(info)] ?? baseURL);
  },
  // every context of the test takes it, the other screens' too; a flow that sets its own keeps it
  userAgent: async ({ browser, userAgent }, use) => {
    await use(userAgent ?? (await agentOf(browser)));
  },
  viewport: async ({ viewport }, use, info) => {
    await use(screens[specOf(info)] ?? viewport);
  },
  // The test's browser, made here so a story's video is recorded at its window's size, whole: Playwright's own takes one
  // size for every test of the worker (the config's 1280x720 would scale a larger page down and leave a smaller one in a corner).
  // The rest of the options (base URL, locale, the window) Playwright fills in as for its own.
  context: async ({ browser, viewport }, use, info) => {
    const story = info.project.name === 'story';
    const context = await browser.newContext(story ? { recordVideo: { dir: info.outputPath('screen-main'), ...(viewport ? { size: viewport } : {}) } } : {});
    if (story) await asPerson(context);
    const pages: Page[] = [];
    context.on('page', (p) => pages.push(p));
    const flush = recording(context);
    await use(context);
    await flush();
    await context.close();
    let n = 0;
    for (const v of pages.map((p) => p.video()).filter((v) => v !== null)) {
      const path = info.outputPath(`video${n++ ? `-${n - 1}` : ''}.webm`);
      if (await v.saveAs(path).then(() => true, () => false)) info.attachments.push({ name: 'video', path, contentType: 'video/webm' });
    }
  },
  page: async ({ page }, use, info) => {
    // The page's video starts with the page: this instant is frame 0 for the trace.
    info.annotations.push({ type: 'videoT0', description: String(Date.now()) });
    // A recorded story opens with a marker: a ticking black page, then magenta at a known instant. The evidence
    // finds that frame in the video, so the trace and the video share one clock even when the video starts late.
    if (info.project.name === 'story') info.annotations.push({ type: 'marker', description: String(await drawMarker(page)) });
    await page.addInitScript(`(${drawCaption.toString()})(); document.addEventListener('DOMContentLoaded', () => (${drawCaption.toString()})());`);
    if (info.project.name === 'story') await page.addInitScript(`(${watchVitals.toString()})()`);
    const watch = watchExposure(page);
    current = { page, info, n: 0, watch };
    await use(page);
    current = { n: 0 };
    // what the API sent and the screen never showed nor the page sent back: its fields, for the trace (exposure.ts)
    await watch.look();
    const exposed = watch.fields();
    if (exposed.length) await info.attach('ks-exposure', { body: JSON.stringify(exposed), contentType: 'application/json' }).catch(() => undefined);
  },
  otherScreen: async ({ browser, baseURL, viewport }, use, info) => {
    const made: Array<{ name: string; page: Page; context: BrowserContext; t0: number; marker?: number; flush: () => Promise<unknown> }> = [];
    await use(async (name, kind = 'pc') => {
      // `all` is the joint video's name (video-all.mp4): a screen of that name would be lost under it
      if (!/^[\w-]{1,32}$/.test(name) || name === 'all') throw new Error(`a screen's name is letters, digits, _ and - (up to 32), never all: ${name}`);
      const size = kind === 'pc' ? viewport ?? undefined : typeof kind === 'string' ? SCREENS[kind] : kind;
      if (!size) throw new Error(`a screen is 'pc', 'phone' or 'tablet' (or a size of its own): ${String(kind)}`);
      const had = made.find((m) => m.name === name);
      if (had) return had.page;
      const story = info.project.name === 'story';
      const context = await browser.newContext({ baseURL, locale: 'es-ES', timezoneId: 'Europe/Madrid', viewport: size, ...(story ? { recordVideo: { dir: info.outputPath(`screen-${name}`), size } } : {}) });
      // The token that names the screen goes on the app's own requests only: on another origin it would turn each request into a preflight.
      // The tap reads it off and never forwards it. An env by URL has no tap to take it off: its browser says whose screen each request is.
      const own = baseURL ? new URL(baseURL).origin : '';
      if (!RECORD) await context.route('**/*', (route) => {
        const r = route.request();
        return own && new URL(r.url()).origin === own ? route.continue({ headers: { ...r.headers(), 'x-laru-screen': name } }) : route.continue();
      });
      if (story) await asPerson(context);
      const page = await context.newPage();
      const m: (typeof made)[number] = { name, page, context, t0: Date.now(), flush: recording(context, name) };
      if (story) m.marker = await drawMarker(page);
      await page.addInitScript(`(${drawCaption.toString()})(); document.addEventListener('DOMContentLoaded', () => (${drawCaption.toString()})());`);
      made.push(m);
      return page;
    });
    for (const m of made) {
      const video = m.page.video();
      await m.flush();
      await m.context.close();
      const path = await video?.path().catch(() => undefined);
      info.annotations.push({ type: 'screen', description: JSON.stringify({ name: m.name, t0: m.t0, marker: m.marker }) });
      if (path) await info.attach(`video:${m.name}`, { path, contentType: 'video/webm' }).catch(() => undefined);
    }
  },
  uniq: async ({}, use, info) => {
    // Playwright starts a new worker after a failed test, and the counter with it: the worker's index keeps them apart.
    // Known limit: a worker that makes more than 1000 values runs into the next one's.
    // runners playing at once each start at worker 0: the shard keeps their values apart
    await use((prefix) => `${prefix}-r${process.env.KS_RUN ?? 'x'}${process.env.KS_SHARD ? `s${process.env.KS_SHARD}` : ''}-${info.workerIndex * 1000 + ++uniqCount}`);
  },
  vars: async ({}, use) => {
    await use(JSON.parse(process.env.KS_FLOW_VARS_JSON ?? '{}') as Record<string, string>);
  },
  observed: async ({}, use) => {
    await use(observer());
  },
  mail: async ({}, use) => {
    await use(mailbox(Date.now()).mail);
  },
  sms: async ({}, use) => {
    await use(mailbox(Date.now()).sms);
  },
  variant: async ({}, use, info) => {
    const name = info.annotations.find((a) => a.type === 'variant')?.description;
    await use(VARIANTS[specOf(info)]?.find((v) => v.name === name) ?? { name: '', data: {} });
  },
  given: async ({}, use) => {
    const g = JSON.parse(process.env.KS_SCENARIO_JSON ?? '{"identities":[]}') as { scenario?: string; identities: Identity[] };
    await use({ ...g, identity: (name) => {
      const i = name ? g.identities.find((x) => x.name === name || x.username === name) : g.identities[0];
      if (!i) throw new Error(g.scenario ? `${g.scenario} names no identity ${name ?? ''}: it has ${g.identities.map((x) => x.name).join(', ') || 'none'}` : 'this flow has no scenario: name one in its flow.md (scenario: scn:…)');
      return i;
    } });
  },
  api: async ({ playwright }, use) => {
    const made: APIRequestContext[] = [];
    await use(async (service, port) => {
      const c = await playwright.request.newContext({ baseURL: `http://${service}${port ? `:${port}` : ''}` });
      made.push(c);
      return c;
    });
    for (const c of made) await c.dispose();
  },
});

/**
 * The recorded journey of a flow, tagged @story: the config's story project records its video. A flow with Variantes
 * plays it once for each, whole, as a test of its own (`<title> · <variant>`) with its own video and result; `variant`
 * says which.
 */
export function story(title: string, fn: Parameters<typeof test>[2]) {
  const spec = specAnnotation(), variants = VARIANTS[String(spec[0]?.description)] ?? [];
  if (!variants.length) { test(title, { tag: '@story', annotation: spec }, fn); return; }
  for (const v of variants) test(`${title} · ${v.name}`, { tag: '@story', annotation: [...spec, { type: 'variant', description: v.name }] }, fn);
}

/**
 * Data that exists before the journey, one row of the flow's Precondiciones (laru check holds it to the row).
 * Not a step: the recorded steps stay the Pasos.
 */
export async function prepare<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Error) e.message = `Precondiciones «${what}»: ${e.message}`;
    throw e;
  }
}

/** Who can sign in once a scenario is applied. The password should come from `vars` (the vault), so it is masked by value too. */
export interface Identity { name: string; username?: string; email?: string; password?: string }
/** What a scenario's setup leaves: who can sign in and, when its page ended signed in, that session for the person's browser. */
export interface ScenarioResult { identities?: Identity[]; signedIn?: boolean }

/**
 * A scenario's setup: one test, through the app's own API or its screen, that leaves the system in the state
 * its scenario.md names. Its result goes to /ks/out/scenario.json, the page's session (when `signedIn`) beside it.
 */
export function scenario(title: string, fn: (fx: { page: Page; api: Fixtures['api']; uniq: Fixtures['uniq']; vars: Fixtures['vars']; observed: Observed }) => Promise<ScenarioResult | void>) {
  test(title, { tag: '@scenario', annotation: specAnnotation() }, async ({ page, api, uniq, vars, observed }) => {
    const out = (await fn({ page, api, uniq, vars, observed })) ?? {};
    mkdirSync('/ks/out', { recursive: true });
    writeFileSync('/ks/out/scenario.json', JSON.stringify({ identities: out.identities ?? [] }));
    if (out.signedIn) await page.context().storageState({ path: '/ks/out/storage.json' });
  });
}

/** Shows text on the video until the next caption or step. */
export async function caption(text: string): Promise<void> {
  const page = current.page;
  if (!page || page.isClosed()) return;
  await page.evaluate(([t, f]) => { sessionStorage.setItem('ks-caption', t); new Function(`(${f})()`)(); }, [text, drawCaption.toString()]).catch(() => undefined);
}

const STEP_HOLD_MS = Math.max(0, Number(process.env.KS_STEP_HOLD_MS) || 0);
/**
 * What Laru draws over the page on the video: the caption, the cursor and a click's ring. A step's screenshot is taken
 * as the video shows it (a style or animations changed for it would change the recording too), naming these boxes in
 * the PNG, in device pixels, for the visual regression to leave out: a ring at its full size, which it grows to.
 */
const drawnBoxes = (page: Page) => page.evaluate((sel) => [...document.querySelectorAll(sel)].flatMap((el) => {
  const r = el.getBoundingClientRect(), k = devicePixelRatio, ring = el.classList.contains('ks-ring');
  const [x, y, w, h] = ring ? [r.left + r.width / 2 - 23, r.top + r.height / 2 - 23, 46, 46] : [r.left, r.top, r.width, r.height];
  return w && h ? [[Math.floor(x * k) - 2, Math.floor(y * k) - 2, Math.ceil(w * k) + 4, Math.ceil(h * k) + 4]] : [];
}), `#${CAPTION}, #ks-cursor, .ks-ring`).catch(() => [] as number[][]);
/** A PNG with those boxes in a `ks-drawn` text chunk before its end, as visual.ts reads them (this file imports nothing of its package). */
function withDrawn(png: Buffer, boxes: number[][]): Buffer {
  const end = png.length - 12;
  if (!boxes.length || png.toString('latin1', end + 4, end + 8) !== 'IEND') return png;
  const body = Buffer.from(`ks-drawn\0${JSON.stringify(boxes)}`, 'latin1'), head = Buffer.alloc(8), crc = Buffer.alloc(4);
  head.writeUInt32BE(body.length, 0);
  head.write('tEXt', 4, 'latin1');
  crc.writeUInt32BE(crc32(body, crc32(head.subarray(4))), 0);
  return Buffer.concat([png.subarray(0, end), head, body, crc, png.subarray(end)]);
}
/**
 * One row of the flow's Pasos table. A failure leaves `s<n>.png` next to the run's output; a recorded story leaves it at
 * the end of every step, its screen as the visual regression compares it with the approved one.
 */
export async function step<T>(title: string, fn: () => Promise<T>): Promise<T> {
  const n = ++current.n;
  return test.step(title, async () => {
    await caption(`${n}. ${title}`);
    const shot = async () => {
      const { page, info } = current;
      if (page && info && !page.isClosed()) {
        const path = info.outputPath(`s${n}.png`), drawn = await drawnBoxes(page);
        const png = await page.screenshot({ path }).catch(() => undefined);
        if (png && drawn.length) writeFileSync(path, withDrawn(png, drawn));
        await info.attach(`s${n}`, { path, contentType: 'image/png' }).catch(() => undefined);
      }
    };
    const softBefore = current.info?.errors.length ?? 0;
    try {
      const out = await fn();
      // expect.soft does not throw: a step it failed still leaves its screenshot.
      if ((current.info?.errors.length ?? 0) > softBefore || current.info?.project.name === 'story') await shot();
      // what the step left on the page: its vitals and accessibility, for the reporter to put on the step's end
      const { page, info } = current;
      const q = page && info?.project.name === 'story' && !page.isClosed() ? await measure(page) : undefined;
      if (q) await info!.attach('ks-quality', { body: JSON.stringify(q), contentType: 'application/json' });
      // what the screen shows now, against the API's answers so far
      await current.watch?.look();
      // a recorded story can hold each step's last screen still (stepHoldMs in ~/.laru/config.yaml), so its video can be followed
      if (STEP_HOLD_MS && current.info?.project.name === 'story') await new Promise((r) => setTimeout(r, STEP_HOLD_MS));
      return out;
    } catch (e) {
      await shot();
      throw e;
    }
  });
}

/** How the app signs in by its API (an abuse case's SIGN_IN, read off the flows' own sign-in): the request with «user» and «password» in its body, and how the session travels after. */
export interface SignInRecipe { service: string; port?: number; method: string; path: string; body: string; type?: string; carry: { header: string; prefix: string } | 'cookie' }
/** `who` signed in by the API the way the app's own sign-in does: the headers that carry its session, to send with each request made as them. */
export async function signIn(api: Fixtures['api'], how: SignInRecipe, who: Identity): Promise<Record<string, string>> {
  const esc = (v = '') => (/form/.test(how.type ?? '') ? encodeURIComponent(v) : JSON.stringify(v).slice(1, -1));
  const body = how.body.split('«user»').join(esc(who.email ?? who.username)).split('«password»').join(esc(who.password));
  const res = await (await api(how.service, how.port)).fetch(how.path, { method: how.method, data: body, headers: how.type ? { 'content-type': how.type } : {} });
  const failed = `${who.name} debe poder iniciar sesión (respondió ${res.status()})`;
  if (how.carry === 'cookie') {
    const cookie = res.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value.split(';')[0]).join('; ');
    expect(cookie, failed).not.toBe('');
    return { cookie };
  }
  const text = await res.text(), token = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/.exec(text)?.[0] ?? /"(?:access_?|id_?)?token"\s*:\s*"([^"]+)"/i.exec(text)?.[1];
  expect(token, failed).toBeTruthy();
  return { [how.carry.header]: `${how.carry.prefix}${token}` };
}

/** A step the scaffold wrote and nobody filled yet. */
export function todo(): never {
  throw new Error('step not written yet');
}

export const kx = { todo };
