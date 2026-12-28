import { circlePolygon, type GeoBounds, type GeoPoint } from '../../domain/map';
import type { PlayCity } from '../../domain/play-bundle';
import type { StationStates } from '../../domain/play-city';
import { MAP_COLOURS } from './basemap-style';
import type { GeoJsonFeature, MapDeclaration } from './map-factory';

export const PLAY_IDS = {
  lines: 'play-lines',
  hubs: 'play-hubs',
  stations: 'play-stations',
  emptyRings: 'play-station-empty',
  fullRings: 'play-station-full',
} as const;

/** Station states are the simulation's: ink and grey, never blue (G-15). */
const INK = '#2e2d29';
const RING_M = 45;

const collection = (features: readonly GeoJsonFeature[]) =>
  ({ type: 'FeatureCollection', features }) as const;

const position = (point: GeoPoint) => [point.lon, point.lat];

function ring(point: GeoPoint): GeoJsonFeature {
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates: circlePolygon(point, RING_M, 24) },
  };
}

/**
 * The layers of Play's map: the city's lines between hub centres, its hubs, and its stations
 * coloured empty, full or other; empty stations carry a dashed ring, full ones a solid ring.
 * Without states (a missing step) every station is other.
 */
export function playLayers(city: PlayCity, states: StationStates | null): MapDeclaration {
  const hubs = new Map(city.hubs.map((hub) => [hub.id, hub]));
  const empty = new Set(states?.empty ?? []);
  const full = new Set(states?.full ?? []);
  const lines: GeoJsonFeature[] = city.lines.flatMap((line) => {
    const origin = hubs.get(line.originHub);
    const destination = hubs.get(line.destinationHub);
    if (origin === undefined || destination === undefined) return [];
    return [
      {
        type: 'Feature',
        properties: { origin: line.originHub, destination: line.destinationHub },
        geometry: { type: 'LineString', coordinates: [position(origin), position(destination)] },
      } satisfies GeoJsonFeature,
    ];
  });
  const stateOf = (id: string) => (empty.has(id) ? 'empty' : full.has(id) ? 'full' : 'other');
  const stations: GeoJsonFeature[] = city.stations.map((station) => ({
    type: 'Feature',
    properties: { id: station.id, state: stateOf(station.id) },
    geometry: { type: 'Point', coordinates: position(station) },
  }));
  return {
    sources: {
      [PLAY_IDS.lines]: { type: 'geojson', data: collection(lines) },
      [PLAY_IDS.hubs]: {
        type: 'geojson',
        data: collection(
          city.hubs.map((hub) => ({
            type: 'Feature',
            properties: { id: hub.id, name: hub.name },
            geometry: { type: 'Point', coordinates: position(hub) },
          })),
        ),
      },
      [PLAY_IDS.stations]: { type: 'geojson', data: collection(stations) },
      [PLAY_IDS.emptyRings]: {
        type: 'geojson',
        data: collection(city.stations.filter((item) => empty.has(item.id)).map(ring)),
      },
      [PLAY_IDS.fullRings]: {
        type: 'geojson',
        data: collection(city.stations.filter((item) => full.has(item.id)).map(ring)),
      },
    },
    layers: [
      {
        id: PLAY_IDS.lines,
        type: 'line',
        source: PLAY_IDS.lines,
        paint: { 'line-color': MAP_COLOURS.ref, 'line-width': 1.5 },
      },
      {
        id: PLAY_IDS.hubs,
        type: 'circle',
        source: PLAY_IDS.hubs,
        paint: {
          'circle-radius': 7,
          'circle-color': MAP_COLOURS.street,
          'circle-stroke-color': MAP_COLOURS.ref,
          'circle-stroke-width': 2,
        },
      },
      {
        id: PLAY_IDS.stations,
        type: 'circle',
        source: PLAY_IDS.stations,
        paint: {
          'circle-radius': 5,
          'circle-color': [
            'match',
            ['get', 'state'],
            'empty',
            '#ffffff',
            'full',
            INK,
            MAP_COLOURS.ref,
          ],
          'circle-stroke-color': INK,
          'circle-stroke-width': 1,
        },
      },
      {
        id: PLAY_IDS.emptyRings,
        type: 'line',
        source: PLAY_IDS.emptyRings,
        paint: { 'line-color': INK, 'line-width': 2, 'line-dasharray': [2, 1.5] },
      },
      {
        id: PLAY_IDS.fullRings,
        type: 'line',
        source: PLAY_IDS.fullRings,
        paint: { 'line-color': INK, 'line-width': 2 },
      },
    ],
  };
}

/** The box around every hub and station, `null` for a city with none. */
export function playBounds(city: PlayCity): GeoBounds | null {
  const points = [...city.hubs, ...city.stations];
  if (points.length === 0) return null;
  const lons = points.map((point) => point.lon);
  const lats = points.map((point) => point.lat);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}
