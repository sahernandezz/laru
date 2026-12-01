/**
 * The architecture's numbers, six per layer, over its drawing: each one a link to where it lives, each lighting the
 * pieces it is about on hover or focus. What Laru could not measure says why, with its command and, when the service can
 * measure it here, its button. A failing number has a still red dot; nothing in the band moves but the numbers.
 */
import { CircleDashed } from 'lucide-react';
import { GapButton } from './Live.tsx';
import { authTile, dastTile, endpointsTile, imagesTile, rulesTile, secretsTile, traceTile } from './kpiLayers.tsx';
import {
  coverageTile,
  envsTile,
  flowsTile,
  testsTile,
  threatsTile,
  vulnsTile,
  type BandData,
  type Tile,
} from './kpiTiles.tsx';
import type { Spot } from './SystemMap.tsx';
import { CopyButton, Dot, Origin } from './ui.tsx';
import type { Capa } from '../lib/system.ts';
import { tr } from '../lib/i18n.ts';

export type { BandData } from './kpiTiles.tsx';

/** The six numbers of each layer. */
export function tilesOf(capa: Capa, d: BandData): Tile[] {
  if (capa === 'calidad')
    return [flowsTile(d), testsTile(d), coverageTile(d, true), traceTile(d), rulesTile(d), endpointsTile(d)];
  if (capa === 'seguridad')
    return [vulnsTile(d), threatsTile(d), dastTile(d), authTile(d), secretsTile(d), imagesTile(d)];
  return [flowsTile(d), coverageTile(d, false), testsTile(d), vulnsTile(d), threatsTile(d), envsTile(d)];
}

/** What a tile could not measure: its command to copy, and its button when the service can measure it here. */
function TileAct({ t, onEnd }: { t: Tile; onEnd: () => void }) {
  const cmd = t.gap?.command,
    auto = t.gap?.auto;
  if (!cmd && !auto && !t.act) return null;
  return (
    <div className="mc-tile-act">
      {cmd && (
        <span className="mc-cmd">
          <code>{cmd}</code>
          <CopyButton value={cmd} label={tr('Copiar el comando')} />
        </span>
      )}
      {t.gap && auto && <GapButton g={{ ...t.gap, auto }} onEnd={onEnd} />}
      {t.act}
    </div>
  );
}

/** One number: a link to where it lives over the whole tile, its figure, its picture and its words. */
function TileView({ t, onSpot, onEnd }: { t: Tile; onSpot: (s: Spot | null) => void; onEnd: () => void }) {
  const light = () => t.spot && onSpot({ nodes: t.spot });
  const shown = !t.blank && t.figure !== undefined;
  return (
    <div
      role="listitem"
      className={`mc-tile${t.blank ? ' blank' : ''}${t.bad ? ' bad' : ''}`}
      onPointerEnter={light}
      onPointerLeave={() => onSpot(null)}
      onFocus={light}
      onBlur={() => onSpot(null)}
    >
      <a className="mc-tile-link" href={t.to} aria-describedby={`mc-t-${t.key}-f mc-t-${t.key}-s`}>
        <span className="mc-tile-k">
          {t.bad && <Dot state="err" />}
          {t.label}
          {t.origin && <Origin of={t.origin} label={false} />}
        </span>
      </a>
      <b className="mc-tile-fig num" id={`mc-t-${t.key}-f`}>
        {shown ? t.figure : <span className="faint">—</span>}
      </b>
      {t.viz && !t.blank && <div className="mc-tile-viz">{t.viz}</div>}
      <p className="mc-tile-sub" id={`mc-t-${t.key}-s`} title={typeof t.sub === 'string' ? t.sub : undefined}>
        {t.blank && <CircleDashed className="mc-tile-i" aria-hidden="true" />}
        {t.sub}
      </p>
      <TileAct t={t} onEnd={onEnd} />
    </div>
  );
}

/** The band: the same tile stays mounted across layers, so its number counts from where it was. */
export function KpiBand({ capa, data, onSpot }: { capa: Capa; data: BandData; onSpot: (s: Spot | null) => void }) {
  return (
    <div className="mc-band" role="list" aria-label={tr('Las cifras de la arquitectura')}>
      {tilesOf(capa, data).map((t) => (
        <TileView key={t.key} t={t} onSpot={onSpot} onEnd={data.reloadSystem} />
      ))}
    </div>
  );
}
