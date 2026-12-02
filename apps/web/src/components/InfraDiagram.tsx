/**
 * The infrastructure drawn as what it is: the cloud its code deploys to (AWS, Azure, Google Cloud or several), a
 * Kubernetes, or the machines and containers of an on-premise one; with the code it was read from, and that code's
 * other sources when there are more.
 */
import { useState, type ReactNode } from 'react';
import { useApi, type InfraDiagram as Data } from '../api.ts';
import { tr } from '../lib/i18n.ts';
import { DiagramStage } from './DiagramStage.tsx';
import { Origin, Segmented, Skeleton } from './ui.tsx';

/** What is drawn, and from what. `over`: the same deployment over the map, to switch to. */
export function InfraDiagram({ height = 600, over }: { height?: number; over?: ReactNode }) {
  const [source, setSource] = useState<string>(), [view, setView] = useState<'infra' | 'map'>('infra');
  const d = useApi<Data>(`/api/infra/diagram${source ? `?source=${encodeURIComponent(source)}` : ''}`);
  const views = over && <Segmented label={tr('Cómo verlo')} value={view} onChange={setView} options={[{ key: 'infra', label: tr('Infraestructura') }, { key: 'map', label: tr('Sobre el mapa') }]} />;
  if (over && view === 'map') return <><div className="infra-views">{views}</div>{over}</>;
  if (d.error) return <div className="notice" role="alert">{d.error}</div>;
  if (!d.data) return <section className="panel"><div className="body"><Skeleton lines={8} /></div></section>;
  const { mode, model, sources, shown } = d.data, at = sources.find((s) => s.id === shown);
  const what = { aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud', multi: tr('Varias nubes'), kubernetes: 'Kubernetes', onprem: 'On-premise', none: '' }[mode];
  return (
    <>
      {views && <div className="infra-views">{views}</div>}
      {!model ? <section className="panel"><div className="empty">{tr('Ningún repo declara cómo se despliega. Laru lo dibuja en cuanto encuentra Terraform, CloudFormation, SAM, Bicep, ARM, CDK, Pulumi, manifiestos de Kubernetes, charts de Helm, un inventario de Ansible o un compose.')}</div></section> : (
        <section className="panel viewer infra-dg">
          <DiagramStage key={shown} model={model} title={d.data.title} height={height} full iso
            head={<><h3>{what}</h3><span className="faint"><Origin of="extracted" /> {model.nodes.filter((n) => n.shape !== 'group').length}{' '}{tr('piezas ·')}{' '}{model.edges.length}{' '}{tr('flechas')}</span>
              {sources.length > 1 ? <select className="seg-select" aria-label={tr('De dónde se lee')} value={shown} onChange={(e) => setSource(e.target.value)}>{sources.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select> : at && <code className="faint">{at.label}</code>}</>} />
        </section>
      )}
    </>
  );
}
