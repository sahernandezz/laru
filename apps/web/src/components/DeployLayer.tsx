/**
 * How the architecture is deployed, drawn under its cards in «Infraestructura»: what is deployed together (what declares
 * it, and the pipelines that deploy it), what lies outside, and under each card the ports it publishes, in red when by
 * its zone it should not.
 */
import type { DeployMap } from '../api.ts';
import type { Layout, MapEdge } from '../lib/sysmap.ts';
import { DEPLOYED_BY } from './deployCards.ts';
import { SEC_ROOM } from './SecurityLayer.tsx';
import { tr } from '../lib/i18n.ts';

type Lay = Layout<MapEdge>;
/** Room a label of 12px takes. */
const wide = (s: string) => s.length * 6.4 + 14;

/** The wall around what is deployed: the columns of the system, with a bay for each external piece deployed with it. */
function wallOf(lay: Lay, deployed: (id: string) => boolean, top: number, bottom: number) {
  const inside = lay.nodes.filter((p) => p.node.type !== 'external'), bays = lay.nodes.filter((p) => p.node.type === 'external' && deployed(p.node.id)).sort((a, b) => a.y - b.y);
  const x0 = Math.min(...inside.map((p) => p.x)) - 22, ex = lay.nodes.some((p) => p.node.type === 'external') ? Math.min(...lay.nodes.filter((p) => p.node.type === 'external').map((p) => p.x)) : undefined;
  const x1 = ex !== undefined ? ex - 22 : Math.max(...inside.map((p) => p.x)) + lay.nw + 16;
  const right = (p: Lay['nodes'][number]) => p.x + lay.nw + 10;
  const steps = bays.map((p) => `V${p.y - 12}H${right(p)}V${p.y + lay.nh + 24}H${x1}`).join('');
  return { x0, x1, d: `M${x0} ${top}H${x1}${steps}V${bottom}H${x0}Z` };
}

export function DeployLayer({ lay, deploy }: { lay: Lay; deploy: DeployMap }) {
  const on = (id: string) => Boolean(deploy.nodes[id]);
  if (!lay.nodes.some((p) => p.node.type !== 'external')) return null;
  const top = 32, bottom = lay.height - 8 - SEC_ROOM, { x0, d } = wallOf(lay, on, top, bottom);
  const outside = lay.nodes.filter((p) => p.node.type === 'external' && !on(p.node.id));
  // what declares the deployment, by its kind: one file said by its name, several counted
  const by = [...Map.groupBy(Object.values(deploy.nodes), (x) => x.by)].map(([k, xs]) => { const files = [...new Set(xs.map((x) => x.file.replace(/:\d+$/, '')))]; return `${DEPLOYED_BY[k]} · ${files.length === 1 ? files[0] : tr('{n} ficheros', { n: files.length })}`; });
  const name = by.length ? by.join(', ') : tr('Ningún despliegue declarado');
  const ship = deploy.pipelines.length ? deploy.pipelines.map((p) => tr('Lo despliega {file}', { file: p.file }) + (p.tested ? '' : ` · ${tr('sin pruebas')}`)).join(', ') : tr('Ningún pipeline lo despliega');
  const bad = !deploy.pipelines.length || deploy.pipelines.some((p) => !p.tested);
  return (
    <g className="mc-sec mc-dep" aria-hidden="true">
      <defs>
        <pattern id="mc-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V8" /></pattern>
      </defs>
      {outside.map((p) => <g key={p.node.id} className="mc-outside"><rect x={p.x - 14} y={p.y - 14} width={lay.nw + 28} height={lay.nh + 28} rx={12} /></g>)}
      <g className="mc-perim">
        <path className="wall" d={d} />
        <rect className="tag" x={x0 + 10} y={bottom - 8} width={wide(name)} height={16} rx={4} />
        <text x={x0 + 16} y={bottom + 4}>{name}</text>
        <rect className="tag" x={x0 + 22 + wide(name)} y={bottom - 8} width={wide(ship)} height={16} rx={4} />
        <text className={bad ? 'bad' : undefined} x={x0 + 28 + wide(name)} y={bottom + 4}>{ship}</text>
      </g>
    </g>
  );
}

/** Under each card, the ports it publishes: red when by its zone it should not, dashed when only this machine reaches it. */
export function Ports({ lay, deploy }: { lay: Lay; deploy: DeployMap }) {
  return (
    <g className="mc-sec mc-ports" aria-hidden="true">
      {lay.nodes.flatMap((p) => {
        const d = deploy.nodes[p.node.id];
        if (!d) return [];
        let x = p.x + 10;
        return [...d.ports.map((n) => ({ n, local: false })), ...d.local.map((n) => ({ n, local: true }))].map(({ n, local }) => {
          const label = `:${n}`, w = label.length * 7 + 12, at = x;
          x += w + 4;
          return (
            <g key={`${p.node.id}:${n}`} className={`mc-port${local ? ' local' : d.exposed ? ' err' : ''}`} transform={`translate(${at} ${p.y + lay.nh + 4})`}>
              <title>{local ? tr('{port} solo en esta máquina', { port: n }) : d.exposed ? tr('Publica {port} y por su zona no debería', { port: n }) : tr('Publica {port}', { port: n })}</title>
              <rect width={w} height={16} rx={8} /><text x={w / 2} y={12} textAnchor="middle">{label}</text>
            </g>
          );
        });
      })}
    </g>
  );
}
