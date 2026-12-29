import type { PlayCity } from '../../domain/play-bundle';
import type { GaugeState, Mode } from '../../domain/play-marks';
import type { MapDeclaration, ScreenPoint } from './map-factory';
import { PLAY_IDS, playLayers } from './play-layers';

// S-5's map (story p3-3): the GL layers are S-3's lines between hubs and the hubs; the marks,
// the station gauges, the reduced-motion flows and the line targets are an overlay positioned
// through `MapHandle.project`, drawn from the data below.

export const DAY_LAYER_IDS: readonly string[] = [PLAY_IDS.lines, PLAY_IDS.hubs];

/** The lines between hubs and the hubs of `playLayers`, without its stations. */
export function dayLayers(city: PlayCity): MapDeclaration {
  const declaration = playLayers(city, null);
  return {
    sources: Object.fromEntries(
      Object.entries(declaration.sources).filter(([id]) => DAY_LAYER_IDS.includes(id)),
    ),
    layers: declaration.layers.filter((layer) => DAY_LAYER_IDS.includes(layer.id)),
  };
}

export type MarkShape = 'circle-bar' | 'square' | 'triangle';

/** The modes as the mockup's legend draws them: a colour and a second cue, the shape. */
export const MODE_STYLE: Readonly<Record<Mode, { shape: MarkShape; colour: string }>> = {
  ptBike: { shape: 'circle-bar', colour: '#1baf7a' },
  ptOnly: { shape: 'square', colour: '#8a6fb0' },
  car: { shape: 'triangle', colour: '#eb6834' },
};

/** Station states are the simulation's, ink and grey (G-15): a triangle empty, a square full. */
export const GAUGE_GLYPH: Readonly<Record<GaugeState, 'triangle' | 'square' | null>> = {
  empty: 'triangle',
  full: 'square',
  other: null,
};

const FLOW_BASE_PX = 1;
const FLOW_MAX_PX = 14;

/** Under reduced motion, a flow's line thickness: 1 px per mark from 2 px, none for none. */
export function flowWidth(marks: number): number {
  if (marks <= 0) return 0;
  return Math.min(FLOW_MAX_PX, FLOW_BASE_PX + marks);
}

/**
 * The offset of `px` pixels to the right of the way from `a` to `b` (screen y points down), so
 * that the two directions of a pair are drawn apart.
 */
export function sideOffset(a: ScreenPoint, b: ScreenPoint, px: number): ScreenPoint {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return { x: 0, y: 0 };
  return { x: (-dy / length) * px, y: (dx / length) * px };
}
