/**
 * «Código»: what changed in a piece's anchored code, as a pull request shows it. The files beside, each one's hunks with
 * its line before and after, the words that changed inside a changed line. A file marked as seen folds, and opens again
 * when it changes after. A line's number copies `repo:path:line`, for an agent. A ticket's piece reads its own branch, and
 * when this machine lacks it the tab says where the linked copy is and the commands that bring the branch.
 */
import { Check, ChevronDown, ChevronRight, FileDiff as Changed, FileMinus, FilePlus, RefreshCw } from 'lucide-react';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useApi, type CodeReview, type DiffLine, type DocPiece, type FileDiff, type ReviewSide } from '../api.ts';
import { plural } from '../lib/es.ts';
import { tr } from '../lib/i18n.ts';
import { fromService } from '../lib/service-es.ts';
import { highlight, langOfPath, toLines, type Lang, type Token } from '../lib/syntax.ts';
import { copy, CopyButton, PathChip, Skeleton, slashed, tokenClass } from './ui.tsx';

const STATUS = { M: [tr('Modificado'), Changed], A: [tr('Nuevo'), FilePlus], D: [tr('Borrado'), FileMinus] } as const;
const keyOf = (f: FileDiff) => `${f.repo}:${f.path}`;
const idOf = (f: FileDiff) => `diff-${keyOf(f).replace(/[^\w-]/g, '-')}`;
/** What a file looked like when it was marked seen: a change after that opens it again. */
const sigOf = (f: FileDiff) => { let h = 7; for (const c of f.status + JSON.stringify(f.hunks)) h = (h * 31 + c.charCodeAt(0)) | 0; return String(h); };
const SEEN = 'laru.review.seen';
const readSeen = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(SEEN) ?? '{}') as Record<string, string>; } catch { return {}; } };

/** The part of each line of a replaced pair that changed: what is left between their common start and end. */
function wordsOf(lines: DiffLine[]): Map<DiffLine, [number, number]> {
  const out = new Map<DiffLine, [number, number]>();
  for (let i = 0; i < lines.length;) {
    if (lines[i].t !== '-') { i++; continue; }
    let j = i; while (lines[j]?.t === '-') j++;
    let k = j; while (lines[k]?.t === '+') k++;
    for (let n = 0; n < Math.min(j - i, k - j); n++) {
      const a = lines[i + n].s, b = lines[j + n].s;
      let pre = 0; while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
      let suf = 0; while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
      if (pre + suf) { out.set(lines[i + n], [pre, a.length - suf]); out.set(lines[j + n], [pre, b.length - suf]); }
    }
    i = k;
  }
  return out;
}

/**
 * Each line of a hunk in its language's colours: the lines as they were and as they are, read as two texts, so a
 * comment or a string across lines keeps its colour.
 */
function colours(lines: DiffLine[], lang: Lang): Map<DiffLine, Token[]> {
  const out = new Map<DiffLine, Token[]>();
  if (lang === 'text') return out;
  for (const side of ['-', '+'] as const) {
    const these = lines.filter((l) => l.t !== (side === '-' ? '+' : '-'));
    const lns = toLines(highlight(these.map((l) => l.s).join('\n'), lang));
    these.forEach((l, i) => { if (side === '-' ? l.t === '-' : l.t !== '-') out.set(l, lns[i]?.toks ?? []); });
  }
  return out;
}

/** A line's tokens as spans, with the part of a replaced pair that changed marked across them. */
function painted(toks: Token[], w?: [number, number]): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  toks.forEach((t, k) => {
    const end = at + t.v.length;
    let from = at;
    for (const to of [...(w ? w.filter((x) => x > at && x < end) : []), end]) {
      const v = t.v.slice(from - at, to - at), node = t.t ? <span key={`${k}.${from}`} className={tokenClass(t)}>{v}</span> : v;
      out.push(w && from >= w[0] && to <= w[1] ? <span key={`w${k}.${from}`} className="wd">{node}</span> : node);
      from = to;
    }
    at = end;
  });
  return out;
}

/** Five squares, as many green as the share of lines added. */
const Squares = ({ f }: { f: FileDiff }) => {
  const all = f.added + f.removed, plus = all ? Math.round((f.added / all) * 5) : 0;
  return <span className="dsquares" aria-hidden="true">{[0, 1, 2, 3, 4].map((i) => <i key={i} className={!all ? '' : i < plus ? 'add' : 'del'} />)}</span>;
};

function Body({ f }: { f: FileDiff }) {
  const words = useMemo(() => new Map(f.hunks.flatMap((h) => [...wordsOf(h.lines)])), [f]);
  const lang = langOfPath(f.path);
  const tinted = useMemo(() => new Map(f.hunks.flatMap((h) => [...colours(h.lines, lang)])), [f, lang]);
  if (f.secret) return <p className="diff-note">{tr('Es un fichero de secretos: cambió, y lo que guarda no se muestra.')}</p>;
  if (f.binary) return <p className="diff-note">{tr('Fichero binario: no se muestra.')}</p>;
  if (!f.hunks.length) return <p className="diff-note">{f.cut ? tr('Demasiado grande para mostrarlo aquí.') : tr('Sin líneas que mostrar: cambió solo su modo, o está vacío.')}</p>;
  const said = (l: DiffLine) => { const w = words.get(l), toks = tinted.get(l); return toks ? painted(toks, w) : w ? <>{l.s.slice(0, w[0])}<span className="wd">{l.s.slice(w[0], w[1])}</span>{l.s.slice(w[1])}</> : l.s; };
  const ref = (n: string | undefined) => n && copy(`${f.repo}:${f.path}:${n}`, tr('Copiado: {ref}', { ref: `${f.path}:${n}` }));
  return (
    <div className="diff-scroll">
      <table className="diff" data-lang={lang} onClick={(e) => ref((e.target as HTMLElement).dataset.n)}>
        <tbody>{f.hunks.map((h, i) => (
          <Fragment key={i}>
            <tr className="diff-hunk"><td colSpan={3}>{h.at}</td></tr>
            {h.lines.map((l, n) => (
              <tr key={n} className={l.t === '+' ? 'add' : l.t === '-' ? 'del' : undefined}>
                <td className="dn" data-n={l.a} />
                <td className="dn" data-n={l.b} />
                <td className="code"><span className="mk">{l.t}</span>{said(l)}</td>
              </tr>
            ))}
          </Fragment>
        ))}</tbody>
      </table>
      {f.cut && <p className="diff-note">{tr('Sigue más abajo: aquí se muestran sus primeras 3000 líneas.')}</p>}
    </div>
  );
}

/** The linked copy, when it stands in for the piece's branch or that branch is missing: where it is, and whose work it holds. */
function Copy({ s }: { s: ReviewSide }) {
  return (
    <>
      {s.on ? tr('La copia enlazada está en {on}', { on: s.on }) : tr('La copia enlazada no tiene ninguna rama')}
      {s.behind ? tr(', {n} commits detrás de {ref}', { n: s.behind, ref: s.ref ?? '' }) : ''}.
      {s.other && <>{' '}{tr('Es la rama de otro ticket: lo que ves es su trabajo.')}</>}
      {s.managed && <>{' '}{tr('Es el clon de Laru, que no tiene el trabajo de nadie: si la rama ya está en el remoto, sincronizar la trae; si está en tu equipo, enlaza una vez tu clon y Laru encontrará el worktree de cada ticket.')}</>}
    </>
  );
}

/** The commands that bring the piece's branch here, each to copy: the person's clone in the interface's words. */
function Fix({ s }: { s: ReviewSide }) {
  if (!s.fix?.length) return null;
  return (
    <div className="review-fix">{s.fix.map((c) => {
      const cmd = c.replace('<folder>', tr('<carpeta de tu clon>'));
      return <div key={c} className="fix-line"><code>{cmd}</code><CopyButton value={cmd} label={tr('Copiar el comando')} /></div>;
    })}</div>
  );
}

/** Where each project is compared from and to, in words; a ticket's branch, or why it is not there and how to bring it. */
function Ends({ r, p }: { r: CodeReview; p: DocPiece }) {
  return (
    <ul className="review-ends">{r.sides.map((s) => {
      if (s.since === 'branch' && s.missing) return (
        <li key={s.repo} className="notice warn review-miss">
          <div><b>{s.repo}</b>{': '}{tr('su rama {branch} no está en esta máquina, así que no se compara nada.', { branch: s.missing })}{' '}<Copy s={s} /><Fix s={s} /></div>
        </li>
      );
      if (s.since === 'branch') return (
        <li key={s.repo}><code>{s.repo}</code> <span className="mono">{s.base} → {s.to === 'work' ? tr('su worktree') : s.head}</span>{' · '}
          {tr('La rama {branch}, desde donde salió de {ref}.', { branch: s.branch ?? '', ref: s.ref ?? tr('su rama de referencia') })}
          {s.key && <>{' '}{tr('La encontró la clave {key} de su ticket.', { key: s.key })}</>}
          {s.to === 'branch' && <>{' '}{tr('Se compara lo que tienen sus commits: esta máquina no tiene ningún worktree con ella.')}</>}
          {s.at && <> {tr('Su trabajo está en')} <PathChip path={s.at} /></>}
        </li>
      );
      return (
        <li key={s.repo}><code>{s.repo}</code> <span className="mono">{s.base} → {s.to === 'map' ? s.head : s.laru ? tr('el clon de Laru') : tr('tu copia de trabajo')}</span>{' · '}
          {s.since === 'verified' ? tr('Desde el código contra el que se verificó la pieza, el {at}.', { at: p.verified?.at ?? '' })
            : p.verified ? tr('Desde lo que leyó el mapa: esta copia no tiene el código de la verificación ({sha}).', { sha: p.verified.commits[s.repo] ?? '' })
            : tr('Desde lo que leyó el mapa: la pieza no está verificada.')}
          {s.from && <>{' '}{tr('Tu rama se separó de él antes, en {base}.', { base: s.base })}</>}
          {s.to === 'map' && <>{' '}{tr('Hasta lo que leyó el mapa: el clon de Laru no tiene trabajo encima.')}</>}
          {s.laru && <>{' '}{tr('Hay trabajo en el clon de Laru: se compara lo que tiene ahora.')}</>}
          {s.missing && (
            <div className="notice warn review-miss"><div>{tr('Ninguna rama de {repo} lleva {key} en esta máquina, así que se compara la copia enlazada.', { repo: s.repo, key: s.missing })}{' '}<Copy s={s} /><Fix s={s} /></div></div>
          )}
        </li>
      );
    })}</ul>
  );
}

export function Review({ p }: { p: DocPiece }) {
  const r = useApi<CodeReview>(`/api/changes?id=${encodeURIComponent(p.id)}`);
  const [seen, setSeen] = useState(readSeen);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const files = r.data?.files ?? [];
  const sigs = useMemo(() => new Map(files.map((f) => [keyOf(f), sigOf(f)])), [files]);
  if (r.loading && !r.data) return <section className="panel"><div className="body"><Skeleton lines={6} /></div></section>;
  if (r.error || !r.data) return <section className="panel"><div className="empty">{r.error ?? tr('No se pudo leer qué cambió en su código.')}</div></section>;
  const isSeen = (f: FileDiff) => seen[keyOf(f)] === sigs.get(keyOf(f));
  // folded or not as this version of the file: one that changes after is open again
  const fk = (f: FileDiff) => `${keyOf(f)}@${sigs.get(keyOf(f))}`;
  const mark = (f: FileDiff, on: boolean) => {
    const next = { ...readSeen() };
    if (on) next[keyOf(f)] = sigs.get(keyOf(f))!; else delete next[keyOf(f)];
    try { localStorage.setItem(SEEN, JSON.stringify(next)); } catch { /* not kept */ }
    setSeen(next);
    setFolded((x) => ({ ...x, [fk(f)]: on }));
  };
  const open = (f: FileDiff) => !(folded[fk(f)] ?? isSeen(f));
  const go = (f: FileDiff) => { setFolded((x) => ({ ...x, [fk(f)]: false })); requestAnimationFrame(() => document.getElementById(idOf(f))?.scrollIntoView({ block: 'start', behavior: 'smooth' })); };
  const added = files.reduce((n, f) => n + f.added, 0), removed = files.reduce((n, f) => n + f.removed, 0);
  const dirs = [...new Set(files.map((f) => `${f.repo}:${f.path.slice(0, f.path.lastIndexOf('/') + 1)}`))];
  return (
    <section className="review" aria-labelledby="review-h">
      <header className="review-bar">
        <h2 id="review-h" className="section-h">{files.length ? plural(files.length, tr('fichero cambiado'), tr('ficheros cambiados')) : tr('Sin cambios en su código')}</h2>
        {files.length > 0 && <span className="num"><span className="ok-ink">+{added}</span> <span className="err-ink">−{removed}</span></span>}
        <span className="grow" />
        {files.length > 0 && <span className="faint num">{tr('{n} de {total} vistos', { n: files.filter(isSeen).length, total: files.length })}</span>}
        <button type="button" className="icon-btn" onClick={r.reload} title={tr('Volver a leer los cambios')} aria-label={tr('Volver a leer los cambios')}><RefreshCw /></button>
      </header>
      <Ends r={r.data} p={p} />
      {files.length > 0 && <p className="review-hint">{tr('El número de una línea copia su referencia (proyecto:ruta:línea), la que entiende un agente.')}</p>}
      {r.data.problems.map((x) => <p key={x} className="notice warn">{fromService(x)}</p>)}
      {files.length > 0 && (
        <div className="review-body">
          <nav className="review-files" aria-label={tr('Ficheros cambiados')}>
            {dirs.map((d) => (
              <div key={d}>
                <div className="rf-dir mono" title={d}><bdi>{d.replace(/^[^:]+:/, '') || d}</bdi></div>
                {files.filter((f) => `${f.repo}:${f.path.slice(0, f.path.lastIndexOf('/') + 1)}` === d).map((f) => {
                  const Icon = STATUS[f.status][1];
                  return (
                    <button key={keyOf(f)} type="button" className={`rf-file st-${f.status}`} onClick={() => go(f)} title={`${f.path} · ${STATUS[f.status][0]}`}>
                      <Icon aria-hidden="true" /><span className="name">{f.path.slice(f.path.lastIndexOf('/') + 1)}</span>
                      {isSeen(f) ? <Check className="seen" aria-label={tr('Visto')} /> : <span className="num faint">{f.added + f.removed || ''}</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          <div className="review-diffs">{files.map((f) => {
            const at = f.path.lastIndexOf('/') + 1, on = open(f);
            return (
              <article key={keyOf(f)} id={idOf(f)} className={`diff-file${isSeen(f) ? ' seen' : ''}`}>
                <header className="diff-h">
                  <button type="button" className="icon-btn" aria-expanded={on} onClick={() => setFolded((x) => ({ ...x, [fk(f)]: on }))} aria-label={on ? tr('Plegar {path}', { path: f.path }) : tr('Desplegar {path}', { path: f.path })}>{on ? <ChevronDown /> : <ChevronRight />}</button>
                  {/* a long path breaks between its folders, never inside a name */}
                  <span className="diff-path mono" title={`${f.repo}:${f.path}`}><span className="faint">{slashed(f.path.slice(0, at))}</span>{f.path.slice(at)}</span>
                  <CopyButton value={f.path} label={tr('Copiar la ruta')} />
                  <span className="diff-meta">
                    <span className={`diff-st st-${f.status}`}>{STATUS[f.status][0]}</span>
                    <span className="num"><span className="ok-ink">+{f.added}</span> <span className="err-ink">−{f.removed}</span></span><Squares f={f} />
                    <label className="diff-seen"><input type="checkbox" checked={isSeen(f)} onChange={(e) => mark(f, e.target.checked)} />{tr('Visto')}</label>
                  </span>
                </header>
                {on && <Body f={f} />}
              </article>
            );
          })}</div>
        </div>
      )}
    </section>
  );
}
