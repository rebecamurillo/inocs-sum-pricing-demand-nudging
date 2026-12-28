import { describe, expect, it } from 'vitest';
import type { PlayCity } from '../../domain/play-bundle';
import {
  DAY_LAYER_IDS,
  GAUGE_GLYPH,
  MODE_STYLE,
  dayLayers,
  flowWidth,
  sideOffset,
} from './play-day-layers';
import { PLAY_IDS } from './play-layers';

const city: PlayCity = {
  hubs: [
    { id: 'H1', name: 'Gare', lat: 46.2, lon: 6.1 },
    { id: 'H2', name: 'Lac', lat: 46.21, lon: 6.15 },
  ],
  stations: [
    { id: 's-1', lat: 46.2, lon: 6.1, capacity: { value: 10, producer: 'real_city', rule: null } },
  ],
  lines: [{ originHub: 'H1', destinationHub: 'H2' }],
};

describe('dayLayers', () => {
  it("draws S-3's lines between hubs and the hubs, and leaves the stations to the overlay", () => {
    const declaration = dayLayers(city);
    expect(Object.keys(declaration.sources)).toEqual([PLAY_IDS.lines, PLAY_IDS.hubs]);
    expect(declaration.layers.map((layer) => layer.id)).toEqual([PLAY_IDS.lines, PLAY_IDS.hubs]);
    expect(DAY_LAYER_IDS).toEqual([PLAY_IDS.lines, PLAY_IDS.hubs]);
    const lines = declaration.sources[PLAY_IDS.lines];
    expect(lines?.type === 'geojson' ? lines.data.features : []).toHaveLength(1);
  });
});

describe('the overlay as data', () => {
  it('gives each mode its shape and colour, and the gauge states their glyph (G-15)', () => {
    expect(MODE_STYLE.ptBike).toEqual({ shape: 'circle-bar', colour: '#1baf7a' });
    expect(MODE_STYLE.ptOnly).toEqual({ shape: 'square', colour: '#8a6fb0' });
    expect(MODE_STYLE.car).toEqual({ shape: 'triangle', colour: '#eb6834' });
    expect(GAUGE_GLYPH).toEqual({ empty: 'triangle', full: 'square', other: null });
  });

  it('draws a flow 1 px per mark from 2 px, none for no flow, at most 14 px', () => {
    expect(flowWidth(0)).toBe(0);
    expect(flowWidth(1)).toBe(2);
    expect(flowWidth(5)).toBe(6);
    expect(flowWidth(40)).toBe(14);
  });

  it('offsets a directed line to its right, so A → B and B → A are apart', () => {
    const east = sideOffset({ x: 0, y: 0 }, { x: 10, y: 0 }, 6);
    expect(east.x).toBeCloseTo(0);
    expect(east.y).toBeCloseTo(6);
    const west = sideOffset({ x: 10, y: 0 }, { x: 0, y: 0 }, 6);
    expect(west.y).toBeCloseTo(-6);
    expect(sideOffset({ x: 3, y: 3 }, { x: 3, y: 3 }, 6)).toEqual({ x: 0, y: 0 });
  });
});
