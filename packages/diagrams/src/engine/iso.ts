/**
 * A scene seen from a corner: each frame a slab on the one that holds it, each piece a block with its icon on top, and
 * the arrows running along the ground. The same scene as the flat one, with the same `data-*`, so a viewer lights it the same.
 */
import { LABEL, labelSize } from './build.ts';
import { iconOf } from './icons.ts';
import { BADGE, cOf, edgeOf, GROUND, n1, Painter, STYLE, txt, type PaintOptions } from './paint.ts';
import type { Box, Point, Scene, SceneGroup, SceneNode } from './scene.ts';
import { esc, textWidth, wrap } from './text.ts';

const CX = 0.866, CY = 0.5, SLAB = 12, SIDE = 70;
/** A point of the ground, `z` over it, on the screen. */
export const project = (x: number, y: number, z = 0): Point => ({ x: (x - y) * CX, y: (x + y) * CY - z });
const ground = (z: number, x = 0, y = 0) => { const p = project(x, y, z); return `matrix(${CX} ${CY} ${-CX} ${CY} ${n1(p.x)} ${n1(p.y)})`; };
const poly = (...ps: Point[]) => `M${ps.map((p) => `${n1(p.x)} ${n1(p.y)}`).join('L')}Z`;

const CSS = `
.dg-iso .slab{stroke:color-mix(in srgb,var(--c) 55%,var(--dg-line));stroke-width:1.1}
.dg-iso .side{stroke:color-mix(in srgb,var(--c) 34%,var(--dg-line));stroke-width:.8}
.dg-iso .dg-n{cursor:pointer}.dg-iso .dg-n .body{transition:transform .25s cubic-bezier(.2,.9,.3,1.2)}
.dg-iso .dg-n:hover .body,.dg-iso .dg-n.lit .body,.dg-iso .dg-n:focus-visible .body{transform:translateY(-9px)}
.dg-iso .cast{fill:#000;opacity:.34}.dg-iso .dg-n:hover .ring,.dg-iso .dg-n.lit .ring,.dg-iso .dg-n:focus-visible .ring{opacity:1}
.dg-iso .ring{fill:none;stroke:var(--c);stroke-width:2.4;opacity:0;transition:opacity .2s}
.dg-iso .plate{fill:var(--dg-label);fill-opacity:.9;stroke:color-mix(in srgb,var(--c) 40%,var(--dg-line))}
.dg-iso .dg-e .line{stroke-width:2.4}.dg-iso .dg-e .flow{stroke-width:5.5;stroke-dasharray:0 34;animation-name:dg-flow2;filter:drop-shadow(0 0 3px var(--c))}
.dg-iso .dg-l{opacity:0}.dg-iso .dg-l.lit{opacity:1}
@keyframes dg-flow2{to{stroke-dashoffset:-34}}
@keyframes dg-drop{from{opacity:0;transform:translateY(-46px)}}
@keyframes dg-rise{from{opacity:0;transform:translateY(26px)}}
.dg-iso.in .dg-g{animation:dg-rise .6s cubic-bezier(.2,.8,.3,1) backwards;animation-delay:calc(var(--i)*90ms)}
.dg-iso.in .dg-n{animation:dg-drop .55s cubic-bezier(.2,.9,.3,1.15) backwards;animation-delay:calc(380ms + var(--i)*55ms)}
.dg-iso.in .dg-e,.dg-iso.in .dg-l{animation-delay:calc(760ms + var(--i)*40ms)}
`.replace(/\n/g, '');

const HEIGHT: Partial<Record<SceneNode['tone'], number>> = { store: 44, channel: 30, runtime: 40, subject: 44, gate: 34, external: 22, actor: 22 };

function block(p: Painter, n: SceneNode, z: number, i: number): string {
  const svc = iconOf(n.icon), tile = svc?.tile, c = tile?.[0] ?? cOf(n.tone), c2 = tile?.[1] ?? cOf(n.tone);
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2, half = SIDE / 2, h = HEIGHT[n.tone] ?? 34, x0 = cx - half, y0 = cy - half, x1 = cx + half, y1 = cy + half, top = z + h;
  const round = n.form === 'cylinder' || svc?.round, at = project(cx, cy, z), foot = project(x1, y1, z);
  const tone = (k: number) => `color-mix(in srgb,${c} ${k}%,#0b0f15)`;
  const fill = n.logo && p.o.logo?.(n.logo) ? '#eef2f7' : tile ? p.gradient([c, c2]) : `color-mix(in srgb,${c} 62%,#141b24)`;
  const e = { rx: half * 1.2247, ry: half * 0.7071 };
  const body = round
    ? `<path d="M${n1(at.x - e.rx)} ${n1(at.y - h)}V${n1(at.y)}A${n1(e.rx)} ${n1(e.ry)} 0 0 0 ${n1(at.x + e.rx)} ${n1(at.y)}V${n1(at.y - h)}Z" fill="url(#${p.id}-tube-${i})"/><ellipse cx="${n1(at.x)}" cy="${n1(at.y - h)}" rx="${n1(e.rx)}" ry="${n1(e.ry)}" fill="${fill}" stroke="#fff" stroke-opacity=".3"/>${[0.36, 0.7].map((k) => `<path d="M${n1(at.x - e.rx)} ${n1(at.y - h * k)}A${n1(e.rx)} ${n1(e.ry)} 0 0 0 ${n1(at.x + e.rx)} ${n1(at.y - h * k)}" fill="none" stroke="#fff" stroke-opacity=".18"/>`).join('')}`
    : `<path d="${poly(project(x0, y1, top), project(x1, y1, top), project(x1, y1, z), project(x0, y1, z))}" fill="${tone(58)}"/><path d="${poly(project(x1, y0, top), project(x1, y1, top), project(x1, y1, z), project(x1, y0, z))}" fill="${tone(38)}"/><path d="M${n1(project(x0, y1, top).x)} ${n1(project(x0, y1, top).y)}L${n1(project(x1, y1, top).x)} ${n1(project(x1, y1, top).y)}L${n1(project(x1, y0, top).x)} ${n1(project(x1, y0, top).y)}" fill="none" stroke="#fff" stroke-opacity=".28"/><path d="${poly(project(x0, y0, top), project(x1, y0, top), project(x1, y1, top), project(x0, y1, top))}" fill="${fill}"/>`;
  if (round) p.defs.set(`tube-${i}`, `<linearGradient id="${p.id}-tube-${i}" x1="0" x2="1"><stop offset="0" stop-color="${tone(62)}"/><stop offset=".45" stop-color="${tone(48)}"/><stop offset="1" stop-color="${tone(28)}"/></linearGradient>`);
  const size = 46, logo = p.o.logo?.(n.logo ?? n.icon ?? '');
  const face = logo && (n.logo || !tile) ? `<svg x="${-size / 2}" y="${-size / 2}" width="${size}" height="${size}" viewBox="${logo.v}" style="color:${n.logo ? '#1c2530' : '#fff'}">${logo.s}</svg>` : p.glyph((svc ?? iconOf('generic')!).body, -size / 2, -size / 2, size, 'mark', '#fff');
  const lines = wrap(n.name, 128, 12.5, true, 2), w = Math.max(...lines.map((l) => textWidth(l, 12.5, true)), textWidth(n.sub ?? '', 10.5)) + 18, lh = lines.length * 15 + (n.sub ? 14 : 0) + 9, ly = foot.y + 7;
  const plate = `<rect class="plate" x="${n1(at.x - w / 2)}" y="${n1(ly)}" width="${n1(w)}" height="${lh}" rx="7"/>${lines.map((l, k) => txt(at.x, ly + 16 + k * 15, l, 12.5, 'nm', 'middle')).join('')}${n.sub ? txt(at.x, ly + 16 + lines.length * 15 - 1, n.sub, 10.5, 'sb', 'middle') : ''}`;
  const bw = n.badge ? textWidth(n.badge.text, 10, true) + 14 : 0, by = at.y - h - e.ry - 14;
  const badge = n.badge?.text ? `<rect x="${n1(at.x - bw / 2)}" y="${n1(by)}" width="${n1(bw)}" height="17" rx="8.500" fill="var(--dg-label)" stroke="${BADGE[n.badge.tone]}"/><text x="${n1(at.x)}" y="${n1(by + 12)}" font-size="10" text-anchor="middle" class="nm" style="fill:${BADGE[n.badge.tone]}">${esc(n.badge.text)}</text>` : '';
  const ring = round ? `<circle class="ring" r="${half + 10}"/>` : `<rect class="ring" x="${-half - 9}" y="${-half - 9}" width="${SIDE + 18}" height="${SIDE + 18}" rx="10"/>`;
  return `<g class="dg-n" data-id="${esc(n.id)}"${n.ref ? ` data-ref="${esc(n.ref)}"` : ''} tabindex="0" role="button" aria-label="${esc([n.name, n.sub, n.note].filter(Boolean).join(', '))}" style="--c:${c};--i:${i}"><g transform="${ground(z, cx, cy)}"><rect class="cast" x="${-half + 8}" y="${-half + 8}" width="${SIDE + 4}" height="${SIDE + 4}" rx="${round ? SIDE / 2 : 8}"/>${ring}</g><g class="body">${body}<g transform="${ground(top, cx, cy)}">${face}</g>${badge}</g>${plate}</g>`;
}

function slab(p: Painter, g: SceneGroup, z: number, i: number): string {
  const s = GROUND[g.style], { x, y, w, h } = g, t = SLAB - 2;
  const wall = (k: number) => `color-mix(in srgb,${'var(--c)'} ${k}%,var(--dg-paper))`;
  return `<g class="dg-g" data-id="${esc(g.id)}" style="--c:${s.color};--i:${i}"><path class="side" d="${poly(project(x, y + h, z), project(x + w, y + h, z), project(x + w, y + h, z - t), project(x, y + h, z - t))}" fill="${wall(30)}"/><path class="side" d="${poly(project(x + w, y, z), project(x + w, y + h, z), project(x + w, y + h, z - t), project(x + w, y, z - t))}" fill="${wall(20)}"/><path class="slab" d="${poly(project(x, y, z), project(x + w, y, z), project(x + w, y + h, z), project(x, y + h, z))}" fill="${wall(8 + (s.fill ?? 4))}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/><g transform="${ground(z, x, y)}">${g.icon ? p.glyph(iconOf(g.icon)!.body, 16, h - 34, 22) : ''}${txt(g.icon ? 46 : 18, h - 18, g.name, 15, 'gn')}</g></g>`;
}

export function paintIso(scene: Scene, o: PaintOptions = {}): string {
  const p = new Painter(o.id ?? 'dg', o), byId = new Map(scene.groups.map((g) => [g.id, g]));
  const level = (id: string | undefined): number => { let z = 0; for (let g = id ? byId.get(id) : undefined, k = 0; g && k < 20; k++) { z += SLAB; g = g.parent ? byId.get(g.parent) : undefined; } return z; };
  const zOf = new Map<string, number>([...scene.groups.map((g) => [g.id, level(g.id)] as const), ...scene.nodes.map((n) => [n.id, level(n.parent)] as const)]);
  const tone = new Map(scene.nodes.map((n) => [n.id, iconOf(n.icon)?.tile?.[0] ?? cOf(n.tone)])), color = (id: string) => tone.get(id) ?? GROUND[byId.get(id)?.style ?? 'zone'].color;
  const groups = [...scene.groups].sort((a, b) => a.depth - b.depth || a.x + a.y - b.x - b.y), nodes = [...scene.nodes].sort((a, b) => a.x + a.y - b.x - b.y);
  const edges = scene.edges.map((e, i) => { const z = Math.max(zOf.get(e.from) ?? 0, zOf.get(e.to) ?? 0) + 1; return `<g transform="${ground(z)}">${edgeOf(e, color(e.from), i)}</g>`; });
  const labels = scene.edges.map((e, i) => {
    if (!e.label || !e.at) return '';
    const s = labelSize(e.label), q = project(e.at.x, e.at.y, Math.max(zOf.get(e.from) ?? 0, zOf.get(e.to) ?? 0) + 10);
    return `<g class="dg-l" data-id="${esc(e.id)}" style="--c:${color(e.from)};--i:${i}"><rect x="${n1(q.x - s.w / 2)}" y="${n1(q.y - s.h / 2)}" width="${n1(s.w)}" height="${s.h}" rx="${Math.min(s.h / 2, 11)}"/>${s.lines.map((l, k) => txt(q.x, q.y - s.h / 2 + 15 + k * 15, l, LABEL, '', 'middle')).join('')}</g>`;
  });
  // what the projection takes of the screen
  const xs: number[] = [], ys: number[] = [];
  const see = (b: Box, up: number, below: number) => { for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) { const q = project(x, y); xs.push(q.x); ys.push(q.y - up, q.y + below); } };
  scene.groups.forEach((g) => see(g, zOf.get(g.id)!, 0));
  scene.nodes.forEach((n) => see(n, (zOf.get(n.id) ?? 0) + 70, 40));
  if (!xs.length) { xs.push(0, 300); ys.push(0, 120); }
  const m = 34, x0 = Math.round(Math.min(...xs) - m - 24), y0 = Math.round(Math.min(...ys) - m), w = Math.round(Math.max(...xs) + m + 24 - x0), h = Math.round(Math.max(...ys) + m - y0);
  const parts = [...groups.map((g, i) => slab(p, g, zOf.get(g.id)!, i)), ...edges, ...nodes.map((n, i) => block(p, n, zOf.get(n.id) ?? 0, i)), ...labels];
  return `<svg xmlns="http://www.w3.org/2000/svg" class="dg dg-iso dg-${scene.kind}${o.still ? ' still' : ' in'}" viewBox="${x0} ${y0} ${w} ${h}" width="${w}" height="${h}" role="group" aria-label="${esc(scene.title || scene.kind)}"><style>${STYLE}${CSS}</style><defs><pattern id="${p.id}-iso" width="40" height="40" patternUnits="userSpaceOnUse" patternTransform="matrix(${CX} ${CY} ${-CX} ${CY} 0 0)"><path d="M0 0H40M0 0V40" fill="none" stroke="var(--dg-dot)" stroke-width="1"/></pattern>${[...p.defs.values()].join('')}</defs><rect class="paper" x="${x0}" y="${y0}" width="${w}" height="${h}" fill="url(#${p.id}-iso)"/>${parts.join('')}</svg>`;
}
