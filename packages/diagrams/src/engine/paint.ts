/**
 * A scene as an SVG that stands on its own: its colours are variables with a value of their own (a page overrides them
 * by its theme), its motion is CSS that stops when the reader asks for less of it, and every piece says what it is
 * (`data-id`, `data-from`, `data-to`) for a viewer to light it.
 */
import { LABEL, labelSize, NAME, NOTE, SUB } from './build.ts';
import { iconOf, type Logo } from './icons.ts';
import { pathOf } from './route.ts';
import type { GroupStyle, Mark, Point, Scene, SceneEdge, SceneGroup, SceneNode, Tone } from './scene.ts';
import { esc, textWidth } from './text.ts';

export interface PaintOptions {
  /** two drawings on one page keep their gradients apart */
  id?: string;
  /** the logo of a technology, when there is one */
  logo?: (name: string) => Logo | undefined;
  /** writes the title over the drawing: a file that travels alone */
  titled?: boolean;
  /** no motion: a picture of it */
  still?: boolean;
}

const TONES: Record<Tone, string> = { subject: '#2dd4bf', actor: '#b794f6', external: '#8b98a8', runtime: '#4ade80', part: '#60a5fa', store: '#22d3ee', channel: '#fbbf24', step: '#7dd3fc', gate: '#fb7185', frame: '#94a3b8', zone: '#818cf8' };
export const GROUND: Record<GroupStyle, { color: string; dash?: string; fill?: number; label?: 'tab' | 'chip' }> = {
  zone: { color: 'var(--dg-zone)', fill: 5 }, frame: { color: 'var(--dg-frame)', dash: '5 5', fill: 2 }, lane: { color: 'var(--dg-frame)', fill: 4 },
  aws: { color: '#f59e0b', fill: 3, label: 'tab' }, 'aws-region': { color: '#22b8cf', dash: '6 5', fill: 3, label: 'tab' }, 'aws-vpc': { color: '#a678ff', fill: 5, label: 'tab' }, 'aws-public': { color: '#84cc16', fill: 8, label: 'tab' }, 'aws-private': { color: '#38bdf8', fill: 8, label: 'tab' }, 'aws-cluster': { color: '#f59e0b', dash: '4 4', fill: 5, label: 'tab' },
  azure: { color: '#38a5ff', dash: '6 5', fill: 3, label: 'tab' }, 'azure-group': { color: '#7dd3fc', dash: '3 4', fill: 4, label: 'tab' }, 'azure-vnet': { color: '#22c3e6', fill: 5, label: 'tab' }, 'azure-subnet': { color: '#5ec7ff', fill: 8, label: 'tab' }, 'azure-cluster': { color: '#b08cff', dash: '4 4', fill: 5, label: 'tab' },
  gcp: { color: '#8ab4f8', dash: '6 5', fill: 3, label: 'tab' }, 'gcp-project': { color: '#4285f4', fill: 4, label: 'tab' }, 'gcp-vpc': { color: '#34a853', fill: 5, label: 'tab' }, 'gcp-subnet': { color: '#fbbc04', fill: 6, label: 'tab' }, 'gcp-cluster': { color: '#8ab4f8', dash: '4 4', fill: 6, label: 'tab' },
  k8s: { color: '#6f9bff', fill: 5, label: 'tab' }, 'k8s-namespace': { color: '#6f9bff', dash: '4 4', fill: 6, label: 'tab' }, host: { color: '#9fb0c6', fill: 7, label: 'tab' }, docker: { color: '#38a5ef', dash: '6 4', fill: 5, label: 'tab' }, site: { color: '#94a3b8', fill: 5, label: 'tab' },
};

export const STYLE = `
:where(.dg){--dg-ink:#e6edf3;--dg-ink2:#a8b5c2;--dg-ink3:#7f8d9b;--dg-card:#151c26;--dg-card2:#1b2431;--dg-line:#34404f;--dg-paper:#0d131b;--dg-dot:#ffffff12;--dg-label:#10171f;${Object.entries(TONES).map(([k, v]) => `--dg-${k}:${v}`).join(';')}}
.dg{font-family:Geist,Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
.dg text{fill:var(--dg-ink)}
.dg .g{fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.dg .g .t{fill:currentColor;fill-opacity:.2}
.dg .nm{font-weight:600}.dg .sb{fill:var(--dg-ink2)}.dg .nt{fill:var(--dg-ink3)}
.dg .halo{paint-order:stroke;stroke:var(--dg-paper);stroke-width:5px;stroke-linejoin:round}.dg .mono{font-family:"Geist Mono",ui-monospace,"SF Mono",Menlo,monospace}
.dg-n{cursor:default}.dg-n .face{fill:var(--dg-card);stroke:color-mix(in srgb,var(--c) 46%,var(--dg-line));stroke-width:1.25;transition:stroke .18s,stroke-width .18s}
.dg-n .wash{fill:var(--c);opacity:.07}.dg-n .shade{fill:#000;opacity:.22}
.dg-n .tile{fill:color-mix(in srgb,var(--c) 17%,transparent)}.dg-n .mark{color:var(--c)}
.dg-n.dash .face{stroke-dasharray:5 4}
.dg-n.lit .face,.dg-n:hover .face,.dg-n:focus-visible .face{stroke:var(--c);stroke-width:2}
.dg-n:focus{outline:none}
.dg-n.em .face{stroke:var(--c);stroke-width:2}
.dg-n .glow{opacity:0;transition:opacity .2s}.dg-n:hover .glow,.dg-n.lit .glow{opacity:.5}
.dg-n .lift{transition:transform .22s cubic-bezier(.2,.9,.3,1.2);transform-box:fill-box;transform-origin:center}
.dg-n:hover .lift,.dg-n.lit .lift{transform:translateY(-3px) scale(1.06)}
.dg-e .hit{fill:none;stroke:transparent;stroke-width:16}
.dg-e .line{fill:none;stroke:color-mix(in srgb,var(--c) 62%,var(--dg-line));stroke-width:1.6;transition:stroke .18s,stroke-width .18s,opacity .18s}
.dg-e.dash .line{stroke-dasharray:6 5}
.dg-e .head{fill:color-mix(in srgb,var(--c) 78%,var(--dg-line));stroke:none;transition:fill .18s}
.dg-e .head.open{fill:var(--dg-card);stroke:color-mix(in srgb,var(--c) 70%,var(--dg-line));stroke-width:1.5}
.dg-e .card{fill:none;stroke:color-mix(in srgb,var(--c) 78%,var(--dg-line));stroke-width:1.6}
.dg-e .flow{fill:none;stroke:var(--c);stroke-width:3.2;stroke-linecap:round;stroke-dasharray:0 26;opacity:.75;animation:dg-flow 1.7s linear infinite;pointer-events:none}
.dg-e.lit .line,.dg-e:hover .line{stroke:var(--c);stroke-width:2.4}.dg-e.lit .head{fill:var(--c)}
.dg-e.lit .flow{opacity:1;stroke-width:4;animation-duration:1s}
.dg-l{pointer-events:none}.dg-l rect{fill:var(--dg-label);stroke:color-mix(in srgb,var(--c) 34%,var(--dg-line));stroke-width:1}.dg-l text{fill:var(--dg-ink2)}
.dg-l.lit text{fill:var(--dg-ink)}.dg-l.lit rect{stroke:var(--c)}
.dg-g .ground{stroke-width:1.3}.dg-g .back{fill:var(--dg-paper);fill-opacity:.72}.dg-g.top{pointer-events:none}.dg-g .tag{fill:var(--c)}.dg-g text.gn{font-weight:600;letter-spacing:.02em;fill:color-mix(in srgb,var(--c) 72%,var(--dg-ink))}
.dg-g .mark{color:color-mix(in srgb,var(--c) 85%,var(--dg-ink))}
.dg.dim .dg-n:not(.lit),.dg.dim .dg-e:not(.lit),.dg.dim .dg-l:not(.lit){opacity:.16}
.dg-n,.dg-e,.dg-l,.dg-g{transition:opacity .22s}
.dg-m{fill:none;stroke:var(--dg-line);stroke-width:1.2}.dg-m.life{stroke-dasharray:4 5}.dg-m.block{fill:color-mix(in srgb,var(--dg-zone) 5%,transparent);stroke:color-mix(in srgb,var(--dg-zone) 50%,var(--dg-line))}.dg-m.part{stroke-dasharray:5 5;stroke:color-mix(in srgb,var(--dg-zone) 50%,var(--dg-line))}.dg-m.tab{fill:color-mix(in srgb,var(--dg-zone) 24%,var(--dg-card));stroke:color-mix(in srgb,var(--dg-zone) 50%,var(--dg-line))}.dg-m.act{fill:color-mix(in srgb,var(--dg-runtime) 26%,var(--dg-card));stroke:color-mix(in srgb,var(--dg-runtime) 60%,var(--dg-line))}.dg-m.note{fill:color-mix(in srgb,var(--dg-channel) 14%,var(--dg-card));stroke:color-mix(in srgb,var(--dg-channel) 50%,var(--dg-line))}.dg-m.grid{stroke:var(--dg-dot)}.dg-m.today{stroke:var(--dg-gate);stroke-width:1.6}.dg-m.step{fill:var(--dg-label);stroke:var(--dg-zone)}.dg text.mk.stepn{font-size:9.5px;font-weight:700;fill:var(--dg-ink)}
.dg text.mk{font-size:11px;fill:var(--dg-ink3)}.dg text.mk.strong{font-weight:600;fill:var(--dg-ink2)}.dg text.mk.today{fill:var(--dg-gate);font-weight:600}
.dg text.key{font-size:9px;font-weight:700;letter-spacing:.04em}
@keyframes dg-flow{to{stroke-dashoffset:-26}}
@keyframes dg-in{from{opacity:0;transform:translateY(10px) scale(.97)}}
@keyframes dg-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
@keyframes dg-fade{from{opacity:0}}
.dg.in .dg-g{animation:dg-fade .5s backwards;animation-delay:calc(var(--i)*30ms)}
.dg.in .dg-n{animation:dg-in .5s cubic-bezier(.2,.8,.3,1) backwards;animation-delay:calc(120ms + var(--i)*38ms);transform-box:fill-box;transform-origin:center}
.dg.in .dg-e,.dg.in .dg-l{animation:dg-fade .6s backwards;animation-delay:calc(360ms + var(--i)*40ms)}
.dg.still *{animation:none!important}.dg.still .flow{display:none}
@media (prefers-reduced-motion:reduce){.dg *{animation:none!important;transition:none!important}.dg .flow{display:none}}
`.replace(/\n/g, '');

export const n1 = (x: number) => Math.round(x * 10) / 10;
export const cOf = (tone: Tone) => `var(--dg-${tone})`;
export const txt = (x: number, y: number, s: string, size: number, cls: string, anchor: 'start' | 'middle' | 'end' = 'start') => `<text x="${n1(x)}" y="${n1(y)}" font-size="${size}" class="${cls}"${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}>${esc(s)}</text>`;

export class Painter {
  readonly defs = new Map<string, string>();
  readonly id: string;
  readonly o: PaintOptions;
  constructor(id: string, o: PaintOptions) { this.id = id; this.o = o; }
  /** A tile's gradient, once. */
  gradient([a, b]: [string, string]): string {
    const key = `${this.id}-${a}${b}`.replace(/#/g, '');
    this.defs.set(key, `<linearGradient id="${key}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`);
    return `url(#${key})`;
  }
  glyph(body: string, x: number, y: number, size: number, cls = 'mark', color?: string): string {
    return `<svg x="${n1(x)}" y="${n1(y)}" width="${size}" height="${size}" viewBox="0 0 24 24" class="${cls}"${color ? ` style="color:${color}"` : ''}><g class="g">${body}</g></svg>`;
  }
  /** A piece's icon in a tile of `size`: a cloud's service in its dress, a technology's logo, or a glyph on the tone. */
  icon(name: string | undefined, x: number, y: number, size: number, wears?: string): string {
    if (!name) return '';
    const own = wears && this.o.logo?.(wears);
    if (own) return `<rect x="${n1(x)}" y="${n1(y)}" width="${size}" height="${size}" rx="${n1(size * 0.22)}" fill="#f3f6fa" stroke="${iconOf(name)?.tile?.[1] ?? '#8392a8'}" stroke-width="1.5"/><svg x="${n1(x + size * 0.17)}" y="${n1(y + size * 0.17)}" width="${n1(size * 0.66)}" height="${n1(size * 0.66)}" viewBox="${own.v}" style="color:#1c2530">${own.s}</svg>`;
    const i = iconOf(name);
    if (i?.tile) {
      const fill = this.gradient(i.tile), r = size * 0.22;
      if (i.shape === 'hepta') { const c = size / 2, pts = Array.from({ length: 7 }, (_, k) => { const a = -Math.PI / 2 + (k * 2 * Math.PI) / 7; return `${n1(x + c + c * Math.cos(a))} ${n1(y + c + c * Math.sin(a))}`; }); return `<path d="M${pts.join('L')}Z" fill="${fill}" stroke="${fill}" stroke-width="4" stroke-linejoin="round"/>${this.glyph(i.body, x + size * 0.21, y + size * 0.21, size * 0.58, 'mark', '#fff')}`; }
      if (i.shape === 'bare') return `<rect x="${n1(x)}" y="${n1(y)}" width="${size}" height="${size}" rx="${n1(r)}" fill="${i.tile[1]}" fill-opacity=".16" stroke="${i.tile[0]}" stroke-opacity=".35"/>${this.painted(i.body, x + size * 0.14, y + size * 0.14, size * 0.72, i.tile)}`;
      return `<rect x="${n1(x)}" y="${n1(y)}" width="${size}" height="${size}" rx="${n1(r)}" fill="${fill}"/><path d="M${n1(x + r)} ${n1(y + 0.8)}H${n1(x + size - r)}" stroke="#fff" stroke-opacity=".45" stroke-linecap="round"/>${this.glyph(i.body, x + size * 0.17, y + size * 0.17, size * 0.66, 'mark', '#fff')}`;
    }
    const logo = this.o.logo?.(name);
    if (logo) return `<rect x="${n1(x)}" y="${n1(y)}" width="${size}" height="${size}" rx="${n1(size * 0.26)}" class="tile"/><svg x="${n1(x + size * 0.18)}" y="${n1(y + size * 0.18)}" width="${n1(size * 0.64)}" height="${n1(size * 0.64)}" viewBox="${logo.v}" style="color:var(--dg-ink)">${logo.s}</svg>`;
    const g = i ?? iconOf('generic')!;
    return `<rect x="${n1(x)}" y="${n1(y)}" width="${size}" height="${size}" rx="${n1(size * 0.26)}" class="tile"/>${this.glyph(g.body, x + size * 0.19, y + size * 0.19, size * 0.62)}`;
  }
  /** A glyph filled with its gradient, with no tile under it (Azure's way). */
  painted(body: string, x: number, y: number, size: number, tile: [string, string]): string {
    const f = this.gradient(tile);
    return `<svg x="${n1(x)}" y="${n1(y)}" width="${n1(size)}" height="${n1(size)}" viewBox="0 0 24 24"><g fill="none" stroke="${tile[0]}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body.replaceAll('class="t"', `fill="${f}" fill-opacity=".85"`)}</g></svg>`;
  }
}

/* ------------------------------------------------------------------ pieces */

/** The outline of a piece, by its form. */
export function outline(n: Pick<SceneNode, 'form' | 'x' | 'y' | 'w' | 'h' | 'down'>): string {
  const { x, y, w, h } = n, r = x + w, b = y + h;
  const rect = (k: number) => `M${x + k} ${y}H${r - k}Q${r} ${y} ${r} ${y + k}V${b - k}Q${r} ${b} ${r - k} ${b}H${x + k}Q${x} ${b} ${x} ${b - k}V${y + k}Q${x} ${y} ${x + k} ${y}Z`;
  switch (n.form) {
    case 'pill': case 'bar': return rect(Math.min(h / 2, 22));
    case 'diamond': { const cx = x + w / 2, cy = y + h / 2, k = 9; return `M${cx - k} ${y + k * h / w}Q${cx} ${y} ${cx + k} ${y + k * h / w}L${r - k} ${cy - k * h / w}Q${r} ${cy} ${r - k} ${cy + k * h / w}L${cx + k} ${b - k * h / w}Q${cx} ${b} ${cx - k} ${b - k * h / w}L${x + k} ${cy + k * h / w}Q${x} ${cy} ${x + k} ${cy - k * h / w}Z`; }
    case 'hexagon': { const k = 16, cy = y + h / 2; return `M${x + k} ${y}H${r - k}L${r} ${cy}L${r - k} ${b}H${x + k}L${x} ${cy}Z`; }
    case 'chevron': {
      if (n.down) { const k = 12, cx = x + w / 2; return `M${x + 9} ${y + 2}L${cx} ${y + k}L${r - 9} ${y + 2}Q${r} ${y} ${r} ${y + 8}V${b - k}L${cx} ${b}L${x} ${b - k}V${y + 8}Q${x} ${y} ${x + 9} ${y + 2}Z`; }
      const k = 18, cy = y + h / 2;
      return `M${x + 8} ${y}H${r - k}L${r} ${cy}L${r - k} ${b}H${x + 8}Q${x} ${b} ${x + 3} ${b - 7}L${x + k - 3} ${cy}L${x + 3} ${y + 7}Q${x} ${y} ${x + 8} ${y}Z`;
    }
    case 'document': { const k = 16; return `M${x + 10} ${y}H${r - k}L${r} ${y + k}V${b - 10}Q${r} ${b} ${r - 10} ${b}H${x + 10}Q${x} ${b} ${x} ${b - 10}V${y + 10}Q${x} ${y} ${x + 10} ${y}Z`; }
    case 'cylinder': { const k = 10; return `M${x} ${y + k}C${x} ${y - k / 3} ${r} ${y - k / 3} ${r} ${y + k}V${b - k}C${r} ${b + k / 3} ${x} ${b + k / 3} ${x} ${b - k}Z`; }
    case 'pipe': { const k = 12; return `M${x + k} ${y}H${r - k}C${r + k / 3} ${y} ${r + k / 3} ${b} ${r - k} ${b}H${x + k}C${x - k / 3} ${b} ${x - k / 3} ${y} ${x + k} ${y}Z`; }
    case 'person': return (() => { const t = y + 22; return `M${x + 16} ${t}H${r - 16}Q${r} ${t} ${r} ${t + 16}V${b - 14}Q${r} ${b} ${r - 14} ${b}H${x + 14}Q${x} ${b} ${x} ${b - 14}V${t + 16}Q${x} ${t} ${x + 16} ${t}Z`; })();
    case 'dot': { const c = x + w / 2; return `M${c - 13} ${y + 17}a13 13 0 1 0 26 0a13 13 0 1 0 -26 0Z`; }
    case 'host': return `M${x + 12} ${y + 7}H${r - 19}Q${r - 7} ${y + 7} ${r - 7} ${y + 19}V${b - 12}Q${r - 7} ${b} ${r - 19} ${b}H${x + 12}Q${x} ${b} ${x} ${b - 12}V${y + 19}Q${x} ${y + 7} ${x + 12} ${y + 7}Z`;
    case 'card': case 'table': case 'service': case 'actor': return rect(12);
  }
}

function words(n: SceneNode, x: number, top: number, anchor: 'start' | 'middle', size = NAME): string {
  let y = top, s = '';
  for (const l of n.lines) { y += 19; s += txt(x, y - 5, l, size, 'nm', anchor); }
  if (n.sub) { y += 16; s += txt(x, y - 5, n.sub, SUB, 'sb', anchor); }
  if (n.noteLines) { y += 3; for (const l of n.noteLines) { y += 16; s += txt(x, y - 5, l, NOTE, 'nt', anchor); } }
  return s;
}
const textHeight = (n: SceneNode) => n.lines.length * 19 + (n.sub ? 16 : 0) + (n.noteLines ? n.noteLines.length * 16 + 3 : 0);

function nodeOf(p: Painter, n: SceneNode): string {
  const { x, y, w, h } = n, cx = x + w / 2, d = outline(n);
  const face = `<path class="shade" d="${d}" transform="translate(0 4)"/><path class="face" d="${d}"/><path class="wash" d="${d}"/>`;
  switch (n.form) {
    case 'service': {
      const size = 56, ix = cx - size / 2, i = iconOf(n.icon), glow = i?.tile?.[0] ?? 'var(--c)';
      let t = y + size + 10, s = '';
      for (const l of n.lines) { t += 17; s += txt(cx, t - 4, l, 13, 'nm', 'middle'); }
      if (n.sub) s += txt(cx, t + 12, n.sub, 11, 'sb', 'middle');
      return `<rect class="hitbox" x="${x}" y="${y}" width="${w}" height="${h}" fill="transparent"/><ellipse class="glow" cx="${cx}" cy="${y + size / 2}" rx="${size * 0.72}" ry="${size * 0.72}" fill="${glow}" filter="url(#${p.id}-blur)"/><g class="lift">${p.icon(n.icon, ix, y, size, n.logo)}</g>${s}`;
    }
    case 'person': {
      const t = y + 22;
      return `${face}<circle cx="${cx}" cy="${y + 20}" r="20" class="face"/><circle cx="${cx}" cy="${y + 20}" r="20" class="wash"/>${p.glyph(iconOf(n.icon && iconOf(n.icon) ? n.icon : 'user')!.body, cx - 12, y + 8, 24)}${words(n, cx, t + 22, 'middle')}`;
    }
    case 'dot': return `<circle class="face" cx="${cx}" cy="${y + 17}" r="14"/><circle cx="${cx}" cy="${y + 17}" r="7" fill="var(--c)"/>${n.lines.map((l, i) => txt(cx, y + 47 + i * 13, l, 11, 'nm halo', 'middle')).join('')}`;
    case 'diamond': return `${face}${n.lines.map((l, i) => txt(cx, y + h / 2 + 5 + (i - (n.lines.length - 1) / 2) * 18, l, 13, 'nm', 'middle')).join('')}`;
    case 'pill': { const t = y + (h - textHeight(n)) / 2, icon = n.icon ? 28 : 0; return `${face}${n.icon ? p.icon(n.icon, x + 14, y + h / 2 - 11, 22) : ''}${words(n, cx + icon / 2, t, 'middle')}`; }
    case 'table': {
      const rows = n.rows ?? [];
      const head = `<path d="M${x} ${y + 34}V${y + 12}Q${x} ${y} ${x + 12} ${y}H${x + w - 12}Q${x + w} ${y} ${x + w} ${y + 12}V${y + 34}Z" fill="var(--c)" fill-opacity=".2"/><path d="M${x} ${y + 34}H${x + w}" stroke="var(--c)" stroke-opacity=".4"/>${p.glyph(iconOf(n.icon ?? 'table')!.body, x + 10, y + 8, 18)}${txt(x + 35, y + 22, n.name, 13, 'nm')}`;
      return `${face}${head}${rows.map((r, i) => {
        const t = y + 36 + i * 24;
        return `${i % 2 ? `<rect x="${x + 1}" y="${t}" width="${w - 2}" height="24" fill="var(--dg-ink)" fill-opacity=".025"/>` : ''}${r.key ? `<rect x="${x + 10}" y="${t + 6}" width="24" height="13" rx="3.5" fill="${r.key === 'PK' ? 'var(--dg-channel)' : r.key === 'FK' ? 'var(--dg-part)' : 'var(--dg-zone)'}" fill-opacity=".22"/><text class="key" x="${x + 22}" y="${t + 15.8}" text-anchor="middle" style="fill:${r.key === 'PK' ? 'var(--dg-channel)' : r.key === 'FK' ? 'var(--dg-part)' : 'var(--dg-zone)'}">${r.key}</text>` : ''}${txt(x + (r.key ? 42 : 14), t + 16, r.name, 12, r.key === 'PK' ? 'nm' : '')}${r.right ? txt(x + w - 12, t + 16, r.right, 11, 'nt mono', 'end') : ''}`;
      }).join('')}`;
    }
    case 'bar': { const t = textWidth(n.name, 12, true), out = t + 20 > w; return `${face}${n.badge ? `<circle cx="${x + 13}" cy="${y + h / 2}" r="4" fill="var(--c)"/>` : ''}${out ? txt(x + w + 9, y + h / 2 + 4, n.name, 12, 'nm') : txt(x + (n.badge ? 24 : 12), y + h / 2 + 4, n.name, 12, 'nm')}`; }
    case 'actor': return `${face}${p.icon(n.icon, x + 12, y + h / 2 - 14, 28)}${words(n, x + 50, y + (h - textHeight(n)) / 2, 'start')}`;
    case 'card': case 'cylinder': case 'pipe': case 'hexagon': case 'chevron': case 'document': case 'host': {
      const left = n.icon ? 48 : 0, side = n.form === 'chevron' ? (n.down ? 0 : 22) : n.form === 'hexagon' ? 16 : n.form === 'pipe' ? 16 : 0, drop = n.form === 'cylinder' ? 8 : n.down ? 12 : 0;
      const t = y + drop + (h - drop - textHeight(n)) / 2, extra = n.form === 'cylinder' ? `<path d="M${x} ${y + 10}C${x} ${y + 23} ${x + w} ${y + 23} ${x + w} ${y + 10}" fill="none" stroke="var(--c)" stroke-opacity=".45"/>`
        : n.form === 'document' ? `<path d="M${x + w - 16} ${y}V${y + 16}H${x + w}" fill="var(--c)" fill-opacity=".25" stroke="var(--c)" stroke-opacity=".5"/>`
        : n.form === 'pipe' ? `<path d="M${x + w - 12} ${y}C${x + w - 24} ${y} ${x + w - 24} ${y + h} ${x + w - 12} ${y + h}" fill="none" stroke="var(--c)" stroke-opacity=".45"/>`
        : n.form === 'host' ? `<path d="M${x + 12} ${y + 7}l8 -7H${x + w - 4}l-9 7zM${x + w - 7} ${y + 17}l7 -11V${y + h - 17}l-7 8z" fill="var(--c)" fill-opacity=".22" stroke="var(--c)" stroke-opacity=".4"/>` : '';
      const alone = !n.icon && n.form !== 'card';
      return `${n.form === 'host' ? extra : ''}${face}${n.form === 'host' ? '' : extra}${n.icon ? p.icon(n.icon, x + 14 + side, y + drop + (h - drop) / 2 - 18, 36) : ''}${alone || (!n.icon && !n.noteLines) ? words(n, cx, t, 'middle') : words(n, x + 14 + side + left, t, 'start')}`;
    }
  }
}

export const BADGE = { ok: 'var(--dg-runtime)', warn: 'var(--dg-channel)', err: 'var(--dg-gate)', idle: 'var(--dg-frame)' };
function badgeOf(n: SceneNode): string {
  if (!n.badge || n.form === 'bar') return '';
  const w = textWidth(n.badge.text, 10, true) + 12, x = n.form === 'dot' ? n.x + n.w / 2 - w / 2 : n.form === 'service' ? n.x + n.w / 2 + 20 : n.x + n.w - w + 6, y = n.form === 'dot' ? n.y - 18 : n.y - 8, c = BADGE[n.badge.tone];
  return `<g class="bd"><rect x="${n1(x)}" y="${y}" width="${n1(w)}" height="16" rx="8" fill="var(--dg-card)" stroke="${c}"/><rect x="${n1(x)}" y="${y}" width="${n1(w)}" height="16" rx="8" fill="${c}" fill-opacity=".2"/><text x="${n1(x + w / 2)}" y="${y + 11.700}" font-size="10" text-anchor="middle" class="nm" style="fill:${c}">${esc(n.badge.text)}</text></g>`;
}

/* ------------------------------------------------------------------ arrows */

export const unit = (a: Point, b: Point): Point => { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
export function headAt(tip: Point, from: Point, kind: SceneEdge['head'] | NonNullable<SceneEdge['tail']>): string {
  const u = unit(from, tip), v = { x: -u.y, y: u.x }, at = (f: number, s: number) => `${n1(tip.x - u.x * f + v.x * s)} ${n1(tip.y - u.y * f + v.y * s)}`;
  if (kind === 'triangle') return `<path class="head open" d="M${at(0, 0)}L${at(13, 7)}L${at(13, -7)}Z"/>`;
  if (kind === 'hollow') return `<path class="head open" d="M${at(0, 0)}L${at(8, 5)}L${at(16, 0)}L${at(8, -5)}Z"/>`;
  if (kind === 'diamond') return `<path class="head" d="M${at(0, 0)}L${at(8, 5)}L${at(16, 0)}L${at(8, -5)}Z"/>`;
  if (kind === 'open') return `<path class="card" d="M${at(10, 5)}L${at(0, 0)}L${at(10, -5)}"/>`;
  return `<path class="head" d="M${at(0, 0)}L${at(11, 5.4)}Q${at(8.500, 0)} ${at(11, -5.4)}Z"/>`;
}
/** The end of a relation: one, none or one, many (the crow's foot). */
function cardAt(tip: Point, from: Point, card: string): string {
  const u = unit(from, tip), v = { x: -u.y, y: u.x }, at = (f: number, s: number) => `${n1(tip.x - u.x * f + v.x * s)} ${n1(tip.y - u.y * f + v.y * s)}`;
  const bar = (f: number) => `M${at(f, 6)}L${at(f, -6)}`, foot = `M${at(0, 7)}L${at(12, 0)}L${at(0, -7)}`;
  const ring = (f: number) => { const c = { x: tip.x - u.x * f, y: tip.y - u.y * f }; return `<circle class="card" cx="${n1(c.x)}" cy="${n1(c.y)}" r="4.500" style="fill:var(--dg-paper)"/>`; };
  if (card === 'one') return `<path class="card" d="${bar(6)}${bar(11)}"/>`;
  if (card === 'zero-one') return `<path class="card" d="${bar(6)}"/>${ring(16)}`;
  if (card === 'many') return `<path class="card" d="${foot}${bar(15)}"/>`;
  if (card === 'zero-many') return `<path class="card" d="${foot}"/>${ring(18)}`;
  // a class's (`0..*`) is written
  return `<text class="mk strong halo" x="${n1(tip.x - u.x * 20 + (u.x ? 0 : 7))}" y="${n1(tip.y - u.y * 18 + (u.y ? 4 : -7))}"${u.x ? ' text-anchor="middle"' : ''}>${esc(card)}</text>`;
}

export function edgeOf(e: SceneEdge, tone: string, i: number): string {
  if (e.points.length < 2) return '';
  const d = pathOf(e.points), last = e.points.at(-1)!, before = e.points.at(-2)!, first = e.points[0], second = e.points[1];
  return `<g class="dg-e${e.dashed ? ' dash' : ''}" data-id="${esc(e.id)}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" style="--c:${tone};--i:${i}"><path class="hit" d="${d}"/><path class="line" d="${d}"/><path class="flow" d="${d}"/>${e.head === 'none' ? '' : headAt(last, before, e.head)}${e.tail ? headAt(first, second, e.tail) : ''}${e.toCard ? cardAt(last, before, e.toCard) : ''}${e.fromCard ? cardAt(first, second, e.fromCard) : ''}</g>`;
}
export function labelOf(e: SceneEdge, tone: string, i: number): string {
  if (!e.label || !e.at) return '';
  const s = labelSize(e.label);
  return `<g class="dg-l" data-id="${esc(e.id)}" style="--c:${tone};--i:${i}"><rect x="${n1(e.at.x - s.w / 2)}" y="${n1(e.at.y - s.h / 2)}" width="${n1(s.w)}" height="${s.h}" rx="${Math.min(s.h / 2, 11)}"/>${s.lines.map((l, k) => txt(e.at!.x, e.at!.y - s.h / 2 + 15 + k * 15, l, LABEL, '', 'middle')).join('')}</g>`;
}

/* ------------------------------------------------------------------ grounds and marks */

function groupOf(p: Painter, g: SceneGroup, i: number): [string, string] {
  const s = GROUND[g.style], r = g.style === 'lane' ? 10 : 16;
  const tab = s.label === 'tab';
  const name = tab
    ? `<path d="M${g.x} ${g.y + 16}Q${g.x} ${g.y} ${g.x + 16} ${g.y}H${n1(g.x + textWidth(g.name, 11.5, true) + 50)}l-10 30H${g.x}Z" fill="color-mix(in srgb,var(--c) 20%,var(--dg-paper))"/>${g.icon ? p.glyph(iconOf(g.icon)!.body, g.x + 10, g.y + 6, 18) : ''}${txt(g.x + (g.icon ? 34 : 14), g.y + 19, g.name, 11.5, 'gn')}`
    : `<rect class="back" x="${g.x + 10}" y="${g.y + 9}" width="${n1(textWidth(g.name, 11.5, true) + 34)}" height="20" rx="6"/><rect class="tag" x="${g.x + 16}" y="${g.y + 15}" width="8" height="8" rx="2.500"/>${txt(g.x + 31, g.y + 23, g.name, 11.5, 'gn')}`;
  return [`<g class="dg-g" data-id="${esc(g.id)}" style="--c:${s.color};--i:${i}"><rect class="ground" x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="${r}" fill="var(--c)" fill-opacity="${(s.fill ?? 4) / 100}" stroke="color-mix(in srgb,var(--c) 58%,var(--dg-line))"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/></g>`, `<g class="dg-g top" style="--c:${s.color};--i:${i}">${name}</g>`];
}
const markOf = (m: Mark): string => {
  if (m.text !== undefined && m.at) return `<text class="mk ${m.cls}" x="${n1(m.at.x)}" y="${n1(m.at.y)}"${m.anchor && m.anchor !== 'start' ? ` text-anchor="${m.anchor}"` : ''}>${esc(m.text)}</text>`;
  if (m.box) return `<rect class="dg-m ${m.cls}" x="${n1(m.box.x)}" y="${n1(m.box.y)}" width="${n1(m.box.w)}" height="${n1(m.box.h)}" rx="${m.box.r ?? 6}"/>`;
  return `<path class="dg-m ${m.cls}" d="${m.d}"/>`;
};

/** One piece on its own, for a page that places it itself (the map of a flow). */
export function piece(n: SceneNode, o: PaintOptions = {}): string {
  const p = new Painter(o.id ?? 'dg', o), body = nodeOf(p, n);
  return `${p.defs.size ? `<defs>${[...p.defs.values()].join('')}</defs>` : ''}${body}${badgeOf(n)}`;
}

/** The whole drawing. */
export function paint(scene: Scene, o: PaintOptions = {}): string {
  const p = new Painter(o.id ?? 'dg', o), top = o.titled && scene.title ? 52 : 0;
  const tone = new Map(scene.nodes.map((n) => [n.id, n.form === 'service' ? iconOf(n.icon)?.tile?.[0] ?? cOf(n.tone) : cOf(n.tone)]));
  const groups = [...scene.groups].sort((a, b) => a.depth - b.depth), color = (e: SceneEdge) => tone.get(e.from) ?? GROUND[scene.groups.find((g) => g.id === e.from)?.style ?? 'zone'].color;
  const drawn = groups.map((g, i) => groupOf(p, g, i));
  const parts = [
    ...drawn.map((g) => g[0]),
    ...(scene.under ?? []).map(markOf),
    ...scene.edges.map((e, i) => edgeOf(e, color(e), i)),
    ...drawn.map((g) => g[1]),
    ...scene.nodes.map((n, i) => `<g class="dg-n${n.dashed ? ' dash' : ''}${n.emphasis ? ' em' : ''}" data-id="${esc(n.id)}"${n.ref ? ` data-ref="${esc(n.ref)}"` : ''} tabindex="0" role="button" aria-label="${esc([n.name, n.sub, n.note].filter(Boolean).join(', '))}" style="--c:${tone.get(n.id)};--i:${i}">${nodeOf(p, n)}${badgeOf(n)}</g>`),
    ...scene.edges.map((e, i) => labelOf(e, color(e), i)),
    ...(scene.over ?? []).map(markOf),
  ];
  const h = scene.h + top;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="dg dg-${scene.kind}${o.still ? ' still' : ' in'}" viewBox="0 ${-top} ${scene.w} ${h}" width="${scene.w}" height="${h}" role="group" aria-label="${esc(scene.title || scene.kind)}"><style>${STYLE}</style><defs><pattern id="${p.id}-dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1.200" cy="1.200" r="1.100" fill="var(--dg-dot)"/></pattern><filter id="${p.id}-blur" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="13"/></filter>${[...p.defs.values()].join('')}</defs>${o.titled ? `<rect x="0" y="${-top}" width="${scene.w}" height="${h}" fill="var(--dg-paper)"/>` : ''}<rect class="paper" x="0" y="${-top}" width="${scene.w}" height="${h}" fill="url(#${p.id}-dots)"/>${top ? txt(28, -18, scene.title, 20, 'nm') : ''}${parts.join('')}</svg>`;
}
