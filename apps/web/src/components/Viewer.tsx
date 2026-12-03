/** A derived diagram on its stage: read from the map and the documentation, placed and drawn here. */
import { useApi } from '../api.ts';
import type { DiagramModel } from '@laru/diagrams';
import { DiagramStage } from './DiagramStage.tsx';
import { Origin, Skeleton } from './ui.tsx';
import { tr } from '../lib/i18n.ts';

export interface DiagramData { id: string; kind: string; title: string; model: DiagramModel; mermaid: string; pieces: number; links: number }

export function DiagramViewer({ id, height = 560, iso }: { id: string; height?: number; iso?: boolean }) {
  const d = useApi<DiagramData>(`/api/diagram?id=${encodeURIComponent(id)}`);
  if (d.loading && !d.data) return <section className="panel"><div className="body"><Skeleton lines={6} /></div></section>;
  if (d.error || !d.data) return <section className="panel"><div className="empty">{d.error ?? tr('No hay con qué dibujarlo: lee el código primero (Proyectos › Releer el código).')}</div></section>;
  if (d.data.pieces <= 1 && d.data.links === 0 && d.data.kind !== 'data-model') return <section className="panel"><div className="empty">{tr('Sin relaciones declaradas todavía: se dibujan cuando una pieza nombra a otra.')}</div></section>;
  return (
    <section className="panel viewer">
      <DiagramStage key={id} model={d.data.model} title={d.data.title} height={height} full iso={iso}
        head={<><h3>{d.data.title}</h3><span className="faint"><Origin of="derived" /> {d.data.pieces}{' '}{tr('piezas ·')}{' '}{d.data.links}{' '}{tr('flechas')}</span></>} />
    </section>
  );
}
