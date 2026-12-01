/** Small pieces shared by every screen. The vocabulary — origin marks, status dots — is the one the reference fixed. */
import { Activity, ChevronRight, Copy, Ellipsis, Eye, FolderOpen, PencilLine, ScanText, Sigma, type LucideIcon } from 'lucide-react';
import { Fragment, memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { api, WS, type ApiError, type Fact } from '../api.ts';
import { Cancelled, setAskHost } from '../lib/ask.ts';
import { writeLater } from '../lib/clipboard.ts';
import { highlight, statusClass, toLines, type Lang, type Token } from '../lib/syntax.ts';
import { tr } from '../lib/i18n.ts';

export const ORIGIN: Record<Fact['origin'], { icon: LucideIcon; label: string }> = {
  declared: { icon: PencilLine, label: tr('Declarado') },
  extracted: { icon: ScanText, label: tr('Extraído') },
  observed: { icon: Activity, label: tr('Observado') },
  derived: { icon: Sigma, label: tr('Derivado') },
};

export function Origin({ of, label = true }: { of: Fact['origin']; label?: boolean }) {
  const { icon: Icon, label: text } = ORIGIN[of];
  return <span className="origin" title={text}><Icon />{label ? text : <span className="sr-only">{text}</span>}</span>;
}

export type DotState = 'ok' | 'err' | 'run' | 'warn' | 'idle' | 'queue';
export const Dot = ({ state }: { state: DotState }) => <span className={`dot ${state}`} aria-hidden="true" />;
export const Status = ({ state, children }: { state: DotState; children: ReactNode }) => <span className="status"><Dot state={state} />{children}</span>;

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(message: string) {
  let el = document.querySelector<HTMLDivElement>('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el?.remove(), 2600);
}

export const copy = (value: string, done = tr('Copiado')) => navigator.clipboard.writeText(value).then(() => toast(done), () => toast(tr('No se pudo copiar')));
/** Copies what is still being fetched (call it within the click, before any await): the fetch's error is the service's. */
export const copyLater = (value: Promise<string>, done = tr('Copiado')) => writeLater(value).then((ok) => toast(ok ? done : tr('No se pudo copiar')));

export function CopyButton({ value, label = tr('Copiar'), done }: { value: string; label?: string; done?: string }) {
  return <button className="copy" aria-label={label} title={label} onClick={() => copy(value, done)}><Copy /></button>;
}

/** Laru's mark: a small wave with a face, white on its cyan square. */
export const Logo = () => (
  <svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="15" fill="#22D3EE" /><path d="M7 40 C7 23 20 9 36 9 C47 9 55 16 57 24 C50 20 42 22 40 30 C38 38 46 44 57 42 C55 53 44 59 32 59 C17 59 7 52 7 40 Z" fill="#fff" transform="translate(6.4 6.4) scale(.8)" /><rect x="20" y="33" width="5" height="10" rx="2.5" fill="#0E3B45" /><rect x="29" y="33" width="5" height="10" rx="2.5" fill="#0E3B45" /></svg>
);

/** A path as people read it: the home folder as ~. Copying always gives the absolute path. */
export const tilde = (p: string) => p.replace(/^(\/Users\/[^/]+|\/home\/[^/]+)(?=\/|$)/, '~');
export const FINDER = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? tr('Mostrar en Finder') : tr('Abrir la carpeta');

/**
 * A path on this machine with «Mostrar en Finder» and «Copiar ruta». Showing sends a key (`{what, id}`), never the path:
 * the service builds it. `ws` is another workspace's id (the home page lists them all); by default the page's own.
 */
export function PathChip({ path, reveal, ws, hide }: { path: string; reveal?: { what: string; id?: string }; ws?: string | null; hide?: boolean }) {
  const open = () => api(ws ? `/api/w/${encodeURIComponent(ws)}/reveal` : reveal?.what === 'home' && !WS ? '/api/machine/reveal' : '/api/reveal', { method: 'POST', body: reveal })
    .catch((e: ApiError) => toast(e.status === 404 ? tr('Ya no existe: {path}', { path }) : e.message));
  return (
    <span className="pathchip">
      {!hide && <code title={path}>{tilde(path)}</code>}
      {reveal && <button className="copy" aria-label={`${FINDER}: ${tilde(path)}`} title={FINDER} onClick={open}><FolderOpen /></button>}
      <CopyButton value={path} label={tr('Copiar ruta: {tilde}', { tilde: tilde(path) })} done={tr('Ruta copiada')} />
    </span>
  );
}

/** A connection line: its label, the value in one line, and a button that copies it whole. */
export function Field({ label, value }: { label: string; value?: string }) {
  return (
    <>
      <span className="lbl">{label}</span>
      <div className="f">{value ? <><code title={value}>{value}</code><CopyButton value={value} label={tr('Copiar {toLowerCase}', { toLowerCase: label.toLowerCase() })} /></> : <span className="faint">—</span>}</div>
    </>
  );
}

/** What a panel is for, in one short line; the rest of its explanation one click away, behind ⓘ. */
export function Lead({ short, children, className }: { short: ReactNode; children?: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={className ? `lead ${className}` : 'lead'}>
      <p className="lead-short"><span>{short}</span>
        {children != null && <button type="button" className="lead-i" aria-expanded={open} aria-controls={id} aria-label={tr('Más detalle')} title={tr('Más detalle')} onClick={() => setOpen((o) => !o)}>ⓘ</button>}
      </p>
      {children != null && <div id={id} className="lead-full" hidden={!open}>{children}</div>}
    </div>
  );
}

/** How a jump to a section moves: smooth, unless the person asks for less motion. */
export const glide = (): ScrollBehavior => (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');
/** The section an address points at, as its last part (`…/f-rules`) or a bare `#f-rules`. */
const aimed = () => location.hash.match(/(?:^#|\/)(f-[\w-]+)$/)?.[1];
/** Opens the folded section with this id, or the one that holds it, and brings it into sight. */
export function reveal(id: string) {
  dispatchEvent(new CustomEvent('laru:fold', { detail: id }));
  requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: glide(), block: 'start' }));
}

/**
 * A section that folds when it is long: its title and one line of what it holds (a count, its first sentence), and the
 * rest a click away. A short one stays open, with no button. Open or closed is kept per kind of section (`keep`), in
 * this browser; the section the address points at opens. `bare`: a toggle under a panel's own head, not a heading.
 */
export function Fold({ id, keep, short, title, digest, bare, children }: { id?: string; keep: string; short: boolean; title: ReactNode; digest?: ReactNode; bare?: boolean; children: ReactNode }) {
  const key = `laru.fold.${keep}`;
  const [open, setOpen] = useState(() => {
    if (short || (id && aimed() === id)) return true;
    try { const v = localStorage.getItem(key); if (v) return v === '1'; } catch { /* not kept */ }
    return false;
  });
  const body = useRef<HTMLDivElement>(null), bodyId = useId();
  useEffect(() => {
    if (short) return;
    const toAimed = () => { if (id && aimed() === id) { setOpen(true); requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' })); } };
    toAimed();
    const on = (e: Event) => { const at = (e as CustomEvent<string>).detail; if (at === id || body.current?.querySelector(`[id="${CSS.escape(at)}"]`)) setOpen(true); };
    addEventListener('laru:fold', on);
    addEventListener('hashchange', toAimed);
    return () => { removeEventListener('laru:fold', on); removeEventListener('hashchange', toAimed); };
  }, [id, short]);
  const toggle = () => { const next = !open; setOpen(next); try { localStorage.setItem(key, next ? '1' : '0'); } catch { /* not kept */ } };
  const button = (
    <button type="button" className="fold-btn" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
      <ChevronRight aria-hidden="true" /><span className="fold-t">{title}</span>{!open && digest && <span className="fold-digest">{digest}</span>}
    </button>
  );
  if (bare) return short ? <>{children}</> : <div id={id} className="fold-bare">{button}<div id={bodyId} ref={body} hidden={!open}>{children}</div></div>;
  return (
    <section id={id} className={`field-view${short ? '' : ' folds'}`}>
      <h3>{short ? title : button}</h3>
      {short ? children : <div id={bodyId} ref={body} hidden={!open}>{children}</div>}
    </section>
  );
}

export function Skeleton({ lines = 4 }: { lines?: number }) {
  return <div className="panel"><div className="body" style={{ display: 'grid', gap: 10 }}>{Array.from({ length: lines }, (_, i) => <div key={i} className="sk" style={{ height: 14, width: `${[62, 90, 76, 84, 70][i % 5]}%` }} />)}</div></div>;
}

/**
 * A button that runs an async action, shows it is running and reports the result. Busy or unavailable, it stays
 * focusable (aria-disabled): disabling the button that has the focus would drop the focus to the page.
 */
export function ActionButton({ icon: Icon, children, run, primary, sm, disabled, label, done, title }: { icon: LucideIcon; children: ReactNode; run: () => Promise<unknown>; primary?: boolean; sm?: boolean; disabled?: boolean; label?: string; done?: (r: unknown) => string; title?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button className={`btn${primary ? ' primary' : ''}${sm ? ' sm' : ''}`} aria-disabled={busy || disabled || undefined} aria-busy={busy || undefined} aria-label={label} title={title} onClick={async () => {
      if (busy || disabled) return;
      setBusy(true);
      try { const r = await run(); if (done) toast(done(r)); } catch (e) { if (!(e instanceof Cancelled)) toast((e as Error).message); } finally { setBusy(false); }
    }}>
      <Icon className={busy ? 'spin' : undefined} />{children}
    </button>
  );
}

export interface MoreItem { icon: LucideIcon; label: string; run: () => unknown; disabled?: boolean; title?: string; done?: string; danger?: boolean }
/**
 * «Más»: the actions a row of buttons keeps out of sight, in a menu at its end, the destructive one last and apart. The
 * arrows move through it; Escape, or the focus leaving it, closes it and the focus goes back to its button.
 */
export function MoreMenu({ items }: { items: MoreItem[] }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null), list = useRef<HTMLUListElement>(null);
  useEffect(() => { if (open) list.current?.querySelector<HTMLElement>('button')?.focus(); }, [open]);
  const close = () => { setOpen(false); btn.current?.focus(); };
  const pick = async (x: MoreItem) => {
    if (x.disabled) return;
    close();
    try { await x.run(); if (x.done) toast(x.done); } catch (e) { if (!(e instanceof Cancelled)) toast((e as Error).message); }
  };
  return (
    <span className="menu-wrap" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button ref={btn} type="button" className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Ellipsis />{tr('Más')}</button>
      {open && (
        <ul className="menu end" role="menu" ref={list} onKeyDown={(e) => {
          const all = [...(list.current?.querySelectorAll<HTMLElement>('button') ?? [])], i = all.indexOf(document.activeElement as HTMLElement);
          if (e.key === 'Escape') { e.preventDefault(); close(); }
          if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length]?.focus(); }
          if (e.key === 'ArrowUp') { e.preventDefault(); all[(i - 1 + all.length) % all.length]?.focus(); }
        }}>
          {items.map((x) => (
            <li key={x.label} role="none" className={x.danger ? 'apart' : undefined}>
              <button type="button" role="menuitem" className={x.danger ? 'danger' : undefined} aria-disabled={x.disabled || undefined} title={x.title} onClick={() => void pick(x)}><x.icon />{x.label}</button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

/**
 * A modal on the native <dialog>: showModal() makes the page behind inert (the focus trap) and Escape closes it.
 * Mount it to open it; `onClose` unmounts it, and focus goes back to what opened it (or to the page, when that is gone).
 */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef(document.activeElement as HTMLElement | null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      const o = opener.current;
      if (o?.isConnected && !o.matches(':disabled')) o.focus();
      else document.getElementById('main')?.focus();
    };
  }, []);
  return (
    <dialog ref={ref} className={`dlg${wide ? ' wide' : ''}`} aria-labelledby={id} onClose={onClose} onMouseDown={(e) => {
      // Only a press outside the box closes it: the dialog's own scrollbar is the dialog too.
      if (e.target !== e.currentTarget) return;
      const r = e.currentTarget.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) ref.current?.close();
    }}>
      <div className="dlg-in"><h2 id={id}>{title}</h2>{children}</div>
    </dialog>
  );
}

/**
 * The question `askFirst` puts to the person, once for the whole page: what the call would delete, and «Cancelar»
 * first (the safe answer has the focus). Escape and a press outside are a no.
 */
export function AskHost() {
  const [q, setQ] = useState<{ text: string; label: string; title?: string; answer: (yes: boolean) => void }>();
  useEffect(() => { setAskHost((x) => new Promise((answer) => setQ({ ...x, answer }))); return () => setAskHost(undefined); }, []);
  if (!q) return null;
  const reply = (yes: boolean) => { q.answer(yes); setQ(undefined); };
  return (
    <Dialog title={q.title ?? tr('Antes de seguir')} onClose={() => reply(false)}>
      <div className="dlg-body" aria-live="polite"><p className="pre-line">{q.text}</p></div>
      <footer>
        <button type="button" className="btn" data-autofocus onClick={() => reply(false)}>{tr('Cancelar')}</button>
        <button type="button" className="btn destroy" onClick={() => reply(true)}>{q.label}</button>
      </footer>
    </Dialog>
  );
}

const REVEAL_MS = 10_000;

/**
 * A secret shown on demand for 10 s. Focus moves to «Ocultar» when the value appears and back to «Ver» when it goes
 * (only if it was inside), and a live region says both, so nobody loses their place in a long table.
 * `load` returns null when there is nothing to show, and says why itself.
 */
export function Reveal({ name, load, masked }: { name: string; load: () => Promise<string | null>; masked?: boolean }) {
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const box = useRef<HTMLSpanElement>(null);
  const refocus = useRef(false);
  const Name = name.charAt(0).toUpperCase() + name.slice(1);
  const hide = () => {
    refocus.current = Boolean(box.current?.contains(document.activeElement));
    setValue(null);
    setSaid(`${Name}: oculto`);
  };
  useEffect(() => {
    if (value === null) return;
    const t = setTimeout(hide, REVEAL_MS);
    return () => clearTimeout(t);
  }, [value]);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    box.current?.querySelector<HTMLElement>('[data-focus]')?.focus();
  }, [value]);
  const show = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const v = await load();
      if (v !== null) { refocus.current = true; setValue(v); setSaid(tr('{Name}: visible durante 10 segundos', { Name })); }
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <span className="revealed" ref={box}>
      <span className="sr-only" aria-live="polite">{said}</span>
      {value === null ? (
        <>{masked && <code className="faint" aria-hidden="true">••••••••••</code>}<button className="btn sm" data-focus aria-disabled={busy || undefined} aria-label={tr('Ver {name} durante 10 segundos', { name })} onClick={show}><Eye className={busy ? 'spin' : undefined} />{tr('Ver')}</button></>
      ) : (
        <>
          <code title={value}>{value === '' ? tr('(vacío)') : value}</code>
          <CopyButton value={value} label={tr('Copiar {name}', { name })} />
          <button className="btn sm" data-focus onClick={hide}>{tr('Ocultar')}</button>
        </>
      )}
    </span>
  );
}

/** Tabs with arrow-key movement; the page renders one panel with `id={`${id}-panel`}` labelled by the selected tab. */
export function Tabs<K extends string>({ id, label, tabs: every, value, onChange, className = 'tabs' }: { id: string; label: string; tabs: Array<{ key: K; label: ReactNode; n?: number; icon?: LucideIcon; italic?: boolean; group?: string }>; value: K; onChange: (k: K) => void; className?: string }) {
  // tabs in groups: the groups as a row of big buttons, and only the open group's tabs under them, as pills
  const groups = [...new Set(every.map((t) => t.group).filter((x): x is string => Boolean(x)))];
  const open = every.find((t) => t.key === value)?.group ?? groups[0];
  const tabs = groups.length > 1 ? every.filter((t) => t.group === open) : every;
  const list = useRef<HTMLDivElement>(null);
  // A section opened from a menu while the page is scrolled past its tabs starts at them, not halfway down the new one.
  // Scrolled on the old section, still in the page, before the new one commits: one still loading is short, the scroll
  // is clamped to it and the browser puts it back where it was once the data arrives.
  const shown = useRef(value);
  if (shown.current !== value) {
    shown.current = value;
    // the tabs, or the start of their panel when the side menu stands for them (the tabs hidden on a wide window)
    const t = list.current, box = t?.closest('.sheet, main'), at = t?.offsetParent ? t : document.getElementById(`${id}-panel`);
    const by = at && box ? at.getBoundingClientRect().top - box.getBoundingClientRect().top : 0;
    if (box && by < 0) box.scrollTop += by;
  }
  const key = (e: KeyboardEvent, i: number) => {
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    onChange(next.key);
    list.current?.querySelector<HTMLElement>(`[data-tab="${next.key}"]`)?.focus();
  };
  const bar = (
    <div className={groups.length > 1 ? `${className} pills` : className} role="tablist" aria-label={label} ref={list}>
      {tabs.map((t, i) => (
        <button key={t.key} type="button" id={`${id}-tab-${t.key}`} data-tab={t.key} role="tab" aria-selected={t.key === value} aria-controls={`${id}-panel`}
          tabIndex={t.key === value ? 0 : -1} className={t.italic ? 'preview' : undefined} onClick={() => onChange(t.key)} onKeyDown={(e) => key(e, i)}>
          {t.icon && <t.icon />}{t.label}{t.n !== undefined && <span className="n num">{t.n}</span>}
        </button>
      ))}
    </div>
  );
  if (groups.length < 2) return bar;
  return (
    <div className="tab-groups">
      <div className="tab-group-row" role="group" aria-label={label}>
        {groups.map((gname) => {
          const mine = every.filter((t) => t.group === gname), n = mine.reduce((s, t) => s + (t.n ?? 0), 0);
          return (
            <button key={gname} type="button" className="tab-group" aria-pressed={gname === open} onClick={() => { if (gname !== open) onChange(mine[0].key); }}>
              <span className="tg-name">{gname}</span><span className="tg-sub num">{mine.length === 1 ? tr('1 sección') : tr('{n} secciones', { n: mine.length })}{n ? ` · ${n}` : ''}</span>
            </button>
          );
        })}
      </div>
      {bar}
    </div>
  );
}

/**
 * One choice among a few, as a radio group: one tab stop, arrows move the choice (and the focus) like any radio
 * group. For filters only: a choice that changes something outside the page is a button, not this.
 */
export function Segmented<K extends string>({ label, options, value, onChange, className = 'seg' }: { label: string; options: Array<{ key: K; label: ReactNode; title?: string }>; value: K; onChange: (k: K) => void; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const key = (e: KeyboardEvent, i: number) => {
    const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = options[(to + options.length) % options.length];
    onChange(next.key);
    box.current?.querySelectorAll<HTMLElement>('[role="radio"]')[(to + options.length) % options.length]?.focus();
  };
  const current = options.some((o) => o.key === value) ? value : options[0]?.key;
  // Many choices, or long ones (a workspace's projects): a list to pick from, not a row that wraps into a wall of buttons.
  const crowded = options.every((o) => typeof o.label === 'string') && (options.length > 6 || options.reduce((n, o) => n + String(o.label).length, 0) > 90);
  if (crowded) return (
    <select className="seg-select" aria-label={label} title={label} value={current} onChange={(e) => onChange(e.target.value as K)}>
      {options.map((o) => <option key={o.key} value={o.key} title={o.title}>{o.label as string}</option>)}
    </select>
  );
  return (
    <div className={className} role="radiogroup" aria-label={label} ref={box}>
      {options.map((o, i) => (
        <button key={o.key} type="button" role="radio" aria-checked={o.key === value} tabIndex={o.key === current ? 0 : -1} title={o.title} onClick={() => onChange(o.key)} onKeyDown={(e) => key(e, i)}>{o.label}</button>
      ))}
    </div>
  );
}

export const shortPath = (p: string) => p.split('/').pop() ?? p;

// ---------- code, and the colour language ----------

/** A token's class: its colour in the theme. */
export const tokenClass = (t: Token) => (t.t === 'method' ? `m-${t.x}` : t.t === 'status' ? `st-${t.x}` : t.t === 'level' ? `syn-lv lv-${t.x}` : `syn-${t.t}`);

const span = (t: Token, key: number | string) => (!t.t ? t.v : <span key={key} className={tokenClass(t)} title={t.t === 'mask' ? tr('Enmascarado al capturar') : undefined}>{t.v}</span>);

/** Code as coloured spans. The characters are the text's own; `format` only re-indents JSON and SQL. */
export const Code = memo(function Code({ text, lang, format = false }: { text: string; lang: Lang; format?: boolean }) {
  const toks = useMemo(() => highlight(text, lang, format), [text, lang, format]);
  return <>{toks.map(span)}</>;
});

/** Code line by line: a line too long for the block wraps past its own indentation, so the shape shown is the text's. */
const Lines = memo(function Lines({ text, lang, format = false }: { text: string; lang: Lang; format?: boolean }) {
  const lines = useMemo(() => toLines(highlight(text, lang, format)), [text, lang, format]);
  return <>{lines.map((l, i) => (
    // the line keeps its \n, so a selection copies the text as shown, line ends included
    <span key={i} className="ln" style={{ '--in': l.indent } as CSSProperties}>{l.toks.map(span)}{i < lines.length - 1 ? '\n' : null}</span>
  ))}</>;
});

/**
 * A block of code. A selection copies what is seen: formatting only moves whitespace outside quotes, so it is the same
 * statement or document. The button copies the original text exactly as it came.
 */
export function CodeBlock({ text, lang, format, className = 'json', label, autoFocus }: { text: string; lang: Lang; format?: boolean; className?: string; label?: string; autoFocus?: boolean }) {
  return (
    <div className="code-block">
      <pre className={className} data-lang={lang} tabIndex={0} aria-label={label} data-autofocus={autoFocus || undefined}><Lines text={text} lang={lang} format={format} /></pre>
      <CopyButton value={text} label={tr('Copiar el original')} done={tr('Copiado el original')} />
    </div>
  );
}

/** http, sql, kafka…: always written, the colour only repeats it. */
export const Kind = ({ k }: { k: string }) => <span className={`kind k-${k}`}>{k}</span>;
export const Method = ({ m }: { m: string }) => <span className={`method m-${m.toLowerCase()}`}>{m}</span>;
/** A path that breaks between its parts when it does not fit, never inside one (where it must, `overflow-wrap: break-word`). */
export const slashed = (path: string) => path.split('/').map((x, i, all) => (i < all.length - 1 ? <Fragment key={i}>{x}/<wbr /></Fragment> : x));
export const HttpStatus = ({ n }: { n: number }) => <span className={`mono num st-${statusClass(n)}`}>{n}</span>;
/** ERROR, WARN, INFO, DEBUG as a small tag. */
export const Level = ({ lv }: { lv: string }) => <span className="lv">{lv && <span className={`lv-tag lv-${lv.toLowerCase()}`}>{lv.toUpperCase()}</span>}</span>;
