/** The architecture as «Mapa y estado» draws it, with one layer fixed, inside a section's Summary: a piece opens its sheet there. */
import { useState } from 'react';
import { useApi, type DeployMap, type EnvSummary, type FlowInfo, type Indexed, type Seen, type SystemHealth } from '../api.ts';
import type { Capa } from '../lib/system.ts';
import { SystemMap, type Spot } from './SystemMap.tsx';

const NONE = new Set<string>(), NO_PROJECTS: string[] = [], nothing = () => undefined;

export function SectionMap({ g, sys, capa, title, deploy }: { g: Indexed; sys: SystemHealth; capa: Capa; title: string; deploy?: DeployMap }) {
  const flows = useApi<FlowInfo[]>('/api/flows'), seen = useApi<Seen>('/api/seen'), envs = useApi<EnvSummary[]>('/api/envs');
  const [spot, setSpot] = useState<Spot | null>(null);
  return (
    <div className="mc sec-map" data-capa={capa}>
      <h2 className="section-h">{title}</h2>
      <SystemMap g={g} capa={capa} sys={sys} deploy={deploy} flows={flows.data} seen={seen.data} envs={envs.data} live={NONE} spot={spot} onSpot={setSpot} projects={NO_PROJECTS} project="" onProject={nothing} onClose={nothing} intro={false} />
    </div>
  );
}
