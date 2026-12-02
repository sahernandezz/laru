/** A piece's card in the deployment layer: what it runs, how it is declared, and what is wrong with it. */
import type { Deployed } from '../api.ts';
import { firstChips, type CardModel } from './cards.ts';
import { fitText } from './MapCanvas.tsx';
import { iacText, plural } from '../lib/es.ts';
import { href } from '../lib/route.ts';
import { tr } from '../lib/i18n.ts';

export const DEPLOYED_BY: Record<Deployed['by'], string> = { kubernetes: 'Kubernetes', terraform: 'Terraform', compose: 'Docker Compose' };
const BIG_FONT = '13px Geist, ui-sans-serif, system-ui, sans-serif';
const grave = (d: Deployed) => d.issues.filter((i) => i.severity === 'CRITICAL' || i.severity === 'HIGH');
/** How many copies it runs, and what it may use. */
const size = (d: Deployed) => [d.replicas !== undefined && (d.replicas > 1 || d.by === 'kubernetes') && plural(d.replicas, tr('copia'), tr('copias')), d.memory ?? (d.by === 'terraform' ? '' : tr('sin límites'))].filter(Boolean).join(' · ');
/** Its deployment in lines: what a phone shows under its card, and its card's words. */
export function deployLines(d: Deployed): string[] {
  return [
    `${DEPLOYED_BY[d.by]}${d.kind ? ` ${d.kind}` : ''} · ${d.file}`,
    d.image ?? d.build ?? '',
    size(d),
    d.ports.length ? tr('publica {ports}', { ports: d.ports.join(', ') }) + (d.exposed ? ` · ${tr('no debería, por su zona')}` : '') : '',
    d.local.length ? tr('{ports} solo en esta máquina', { ports: d.local.join(', ') }) : '',
    ...grave(d).map((i) => iacText(i).title),
  ].filter(Boolean);
}

/** The card's model with its deployment in place of its tests and flows; a piece nothing deploys says so. */
export function deployModel(m: CardModel, d: Deployed | undefined): CardModel {
  const base = { ...m, compact: true, ring: undefined, shield: undefined, key: undefined, env: undefined, stride: [], pill: undefined, flows: { ...m.flows, failed: 0 }, bigTo: href('infra', 'config') };
  if (!d) {
    const outside = m.node.type === 'external';
    return { ...base, blank: !outside, flag: undefined, big: outside ? tr('fuera del despliegue') : tr('sin despliegue declarado'), bigTip: undefined, extra: undefined, chips: { a: [], q: [], d: [] }, words: `${m.node.name}: ${outside ? tr('fuera del despliegue') : tr('sin despliegue declarado')}` };
  }
  const bad = grave(d), critical = d.issues.filter((i) => i.severity === 'CRITICAL'), runs = d.image ?? d.build ?? d.kind ?? '', lines = deployLines(d);
  return {
    ...base, blank: false,
    flag: critical.length ? critical.map((i) => iacText(i).title).join(' · ') : undefined,
    big: d.build && !d.image ? tr('su Dockerfile') : fitText(runs, BIG_FONT, 160), bigTip: runs,
    extra: [d.by === 'compose' ? 'Compose' : DEPLOYED_BY[d.by], size(d)].filter(Boolean).join(' · '),
    chips: { a: [], q: [], d: firstChips([
      ...(bad.length ? [{ label: plural(bad.length, tr('fallo grave'), tr('fallos graves')), tone: 'err' as const }] : []),
      ...(d.health === false ? [{ label: tr('sin healthcheck'), tone: 'idle' as const }] : []),
    ]) },
    words: [m.node.name, ...lines].join(', '),
  };
}
