import { describe, expect, it } from 'vitest';
import { sampleCity } from '../../application/ports/fake-play-bundle-source';
import type { GeoJsonCollection } from './map-factory';
import { PLAY_IDS, playBounds, playLayers } from './play-layers';

const states = { empty: ['s-1'], full: ['s-2'], other: [] };

const data = (id: string, declaration = playLayers(sampleCity, states)): GeoJsonCollection => {
  const source = declaration.sources[id];
  if (source?.type !== 'geojson') throw new Error(`no data source ${id}`);
  return source.data;
};

describe('playLayers', () => {
  it('declares the lines, the hubs, the stations and their empty and full rings, in that order', () => {
    const { layers } = playLayers(sampleCity, states);

    expect(layers.map((layer) => layer.id)).toEqual([
      PLAY_IDS.lines,
      PLAY_IDS.hubs,
      PLAY_IDS.stations,
      PLAY_IDS.emptyRings,
      PLAY_IDS.fullRings,
    ]);
    // Empty is dashed, full is solid: a second cue besides the colour.
    expect(layers[3]?.paint['line-dasharray']).toEqual([2, 1.5]);
    expect(layers[4]?.paint['line-dasharray']).toBeUndefined();
  });

  it('draws one line per city line between its hub centres, and every hub', () => {
    expect(data(PLAY_IDS.lines).features.map((feature) => feature.geometry)).toEqual([
      {
        type: 'LineString',
        coordinates: [
          [6.142, 46.21],
          [6.141, 46.198],
        ],
      },
    ]);
    expect(data(PLAY_IDS.hubs).features).toHaveLength(2);
  });

  it('skips a line whose hub the city does not list', () => {
    const city = { ...sampleCity, lines: [{ originHub: 'H1', destinationHub: 'H9' }] };
    expect(data(PLAY_IDS.lines, playLayers(city, states)).features).toEqual([]);
  });

  it("writes each station's state, and draws a ring for the empty and the full ones", () => {
    expect(data(PLAY_IDS.stations).features.map((feature) => feature.properties)).toEqual([
      { id: 's-1', state: 'empty' },
      { id: 's-2', state: 'full' },
    ]);
    expect(data(PLAY_IDS.emptyRings).features).toHaveLength(1);
    expect(data(PLAY_IDS.fullRings).features).toHaveLength(1);
    expect(data(PLAY_IDS.emptyRings).features[0]?.geometry.type).toBe('LineString');
  });

  it('draws every station as other without states', () => {
    const declaration = playLayers(sampleCity, null);
    expect(
      data(PLAY_IDS.stations, declaration).features.map((feature) => feature.properties.state),
    ).toEqual(['other', 'other']);
    expect(data(PLAY_IDS.emptyRings, declaration).features).toEqual([]);
  });
});

describe('playBounds', () => {
  it('holds every hub and station', () => {
    expect(playBounds(sampleCity)).toEqual([6.141, 46.198, 6.142, 46.21]);
  });

  it('is null for a city with no place', () => {
    expect(playBounds({ hubs: [], stations: [], lines: [] })).toBeNull();
  });
});
