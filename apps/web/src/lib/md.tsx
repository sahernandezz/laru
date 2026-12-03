/**
 * The Markdown a piece's fields hold, as React elements (see Markdown), and the inline form for one-line texts.
 */
import { readDiagram, type DiagramKind } from '@laru/diagrams';
import { createContext, isValidElement, useContext, useMemo, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { DiagramStage } from '../components/DiagramStage.tsx';
import { CodeBlock } from '../components/ui.tsx';
import { pageOf } from './route.ts';
import { codeBreaks, inlineParts, refLinks, titles, type Part } from './titles.ts';
import { langNamed, langOf } from './syntax.ts';
import { tr } from './i18n.ts';

const ref = (id: string, key: string, shown: ReactNode = titles.get(id) ?? id) => <a key={key} className={titles.has(id) ? 'rowlink pref' : 'rowlink mono'} href={pageOf(id)} title={titles.has(id) ? id : undefined}>{shown}</a>;

const broken = (text: string) => codeBreaks(text).flatMap((s, i) => (i ? [<wbr key={i} />, s] : [s]));
/** Code that may break only where codeBreaks says, with <wbr>: a long path wraps at its slashes in a narrow cell. A piece's id written as code (`mod:x`) is that piece, as [[mod:x]] is. */
const Code = ({ text }: { text: string }) => (titles.has(text) ? ref(text, text) : <code>{broken(text)}</code>);
/** A text's bare URLs break at their slashes as code does: `http://frontend.ecommerce.localhost:4180` never sets a column's width. */
const urlBreaks = (text: string, key: string): ReactNode[] => text.split(/(https?:\/\/\S+)/).map((x, i) => (i % 2 ? <span key={`${key}-u${i}`}>{broken(x)}</span> : x));
const parts = (ps: Part[], key = '0'): ReactNode[] => ps.flatMap((p, i): ReactNode[] => (typeof p === 'string' ? urlBreaks(p, `${key}-${i}`) : 'code' in p ? [<Code key={`${key}-${i}`} text={p.code} />] : 'bold' in p ? [<b key={`${key}-${i}`}>{parts(p.bold, `${key}-${i}`)}</b>] : [ref(p.ref, `${key}-${i}`)]));

/** The classes of diagram a text's place takes: a section of a piece says which, and a flowchart in it is read as one of them. */
const Expected = createContext<string[] | undefined>(undefined);
/** The classes a section of a piece is drawn with: its own, else the ones its kind of piece suggests. */
export const drawnIn = (shape: { diagrams: { suggested: Array<{ kind: string }> } }, f: { suggested?: string[] }): string[] => f.suggested ?? shape.diagrams.suggested.map((d) => d.kind);
/** A written diagram on its stage; what the engine cannot draw shows its text and says why. The source stays one click away. */
export function Diagram({ code, kind, kinds }: { code: string; kind?: DiagramKind; kinds?: string[] }) {
  const here = useContext(Expected), wanted = kinds ?? here;
  const read = useMemo(() => readDiagram(code, kind ? { kind } : { kinds: wanted as DiagramKind[] | undefined }), [code, kind, wanted]), error = read.error;
  if (error) return <div><p className="faint">{tr('No se puede dibujar:')}{' '}{error}</p><CodeBlock className="md-code" text={code} lang="text" /></div>;
  return (
    <figure className="diagram">
      <DiagramStage code={code} kind={kind ?? read.kind} />
      <details><summary>{tr('Ver el texto del diagrama')}</summary><CodeBlock className="md-code" text={code} lang="text" /></details>
    </figure>
  );
}

/** `[[id]]`, and the id of a piece written bare, as a link Laru opens, outside code: the renderer sees a link of its own scheme. */
const wikiLinks = (text: string) => text.split(/(```[\s\S]*?```|`[^`\n]*`)/g).map((part, i) => (i % 2 ? part : refLinks(part))).join('');
const decoded = (s: string) => { try { return decodeURIComponent(s); } catch { return null; } };
const plain = (n: ReactNode): string => (typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(plain).join('') : isValidElement<{ children?: ReactNode }>(n) ? plain(n.props.children) : '');
/** A heading's anchor, so an index can point at it. */
export const anchorOf = (text: string) => `h-${text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
const heading = (Tag: 'h3' | 'h4' | 'h5') => ({ children }: { children?: ReactNode }) => <Tag className="md-h" id={anchorOf(plain(children))}>{children}</Tag>;

const COMPONENTS: Components = {
  // a fenced block: a diagram when it is mermaid, else code with its language
  pre: ({ children }) => {
    const c = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children : null;
    const named = /language-(\S+)/.exec(c?.props.className ?? '')?.[1]?.toLowerCase() ?? '';
    const code = plain(c?.props.children).replace(/\n$/, '');
    if (named === 'mermaid') return <Diagram code={code} />;
    // the language its fence names (```java, ```yml…); without one, JSON when it looks like it
    return <CodeBlock className="md-code" text={code} lang={langNamed(named) ?? langOf(code)} />;
  },
  a: ({ href, children }) => {
    if (!href?.startsWith('laru:')) return <a href={href} target="_blank" rel="noreferrer noopener">{typeof children === 'string' && children === href ? broken(children) : children}</a>;
    // a piece's id; one written by hand that does not decode stays text, never breaking the page around it
    const id = decoded(href.slice(5));
    // written as its id, it reads as its title; a link with words of its own keeps them
    return id ? ref(id, id, plain(children) === id ? undefined : children) : <span>{children}</span>;
  },
  table: ({ children }) => <div className="scroll-x"><table className="t md-table">{children}</table></div>,
  td: ({ children, style }) => <td className="wrap" style={style}>{children}</td>,
  // inline code (a fenced block's is read by pre above, from these same props)
  code: ({ className, children }) => (className || typeof children !== 'string' ? <code className={className}>{children}</code> : <Code text={children} />),
  blockquote: ({ children }) => <blockquote className="md-quote">{children}</blockquote>,
  // a field's own headings sit under its section's title
  h1: heading('h3'), h2: heading('h3'), h3: heading('h4'), h4: heading('h5'), h5: heading('h5'), h6: heading('h5'),
};
const urls = (url: string) => (url.startsWith('laru:') ? url : defaultUrlTransform(url));

/**
 * A field's Markdown as GitHub writes it (tables, numbered and nested lists, headings, quotes, emphasis, links), as
 * React elements: raw HTML in it is never rendered and a link's address is sanitised, so a field cannot carry markup or
 * a script into the page. A mermaid block is drawn; `[[id]]` opens that piece.
 */
export function Markdown({ text, kinds }: { text: string; kinds?: string[] }) {
  return <Expected value={kinds}><div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS} urlTransform={urls}>{wikiLinks(text)}</ReactMarkdown></div></Expected>;
}

export const Inline = ({ text }: { text: string }) => <>{parts(inlineParts(text))}</>;
