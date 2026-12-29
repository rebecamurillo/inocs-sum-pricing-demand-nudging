import { describe, expect, it } from 'vitest';
import type {
  DayPair,
  Figure,
  PlayCityRecord,
  PlayDayFileRecord,
  PlayDayFileStepRecord,
} from './play-bundle';
import {
  MODES,
  lineFlows,
  linePopover,
  markCount,
  marksFor,
  stationHistory,
  stockAt,
} from './play-marks';

const sim = (value: number | null): Figure => ({
  value,
  producer: 'simulation',
  rule: 'balanced-score v1',
});
const real = (value: number | null): Figure => ({ value, producer: 'real_city', rule: null });
const model = (value: number | null): Figure => ({ value, producer: 'model', rule: null });

const city: PlayCityRecord = {
  hubs: [
    { id: 'H1', name: 'Gare', lat: 46.0, lon: 6.0 },
    { id: 'H2', name: 'Lac', lat: 46.2, lon: 6.4 },
  ],
  stations: [
    { id: 's-1', lat: 46, lon: 6, capacity: real(10), seededStock: real(4) },
    { id: 's-2', lat: 46.2, lon: 6.4, capacity: real(20), seededStock: real(20) },
  ],
  lines: [{ originHub: 'H1', destinationHub: 'H2' }],
};

function pair(origin: string, destination: string, [b, p, c]: readonly number[]): DayPair {
  return {
    originHub: origin,
    destinationHub: destination,
    travellers: { ptBike: sim(b ?? 0), ptOnly: sim(p ?? 0), car: sim(c ?? 0) },
    offers: [
      { arcId: 'a', status: 'carried', bikePrice: model(1.2) },
      { arcId: 'b', status: 'offered_nobody', bikePrice: model(0.8) },
      { arcId: 'c', status: 'not_offered', bikePrice: model(3) },
    ],
  };
}

function step(time: string, bikes: readonly [number, number], pairs: DayPair[]) {
  return {
    time,
    stationsEnd: [
      { id: 's-1', bikes: sim(bikes[0]) },
      { id: 's-2', bikes: sim(bikes[1]) },
    ],
    pairs,
  } satisfies PlayDayFileStepRecord;
}

const yours: PlayDayFileRecord = {
  steps: [
    step('0600', [0, 12], [pair('H1', 'H2', [14, 5, 0]), pair('H2', 'H1', [0, 0, 15])]),
    null,
    step('0800', [3, 20], [pair('H1', 'H2', [25, 1, 4])]),
  ],
};

describe('markCount', () => {
  it('one mark per 10 travellers, half up, at least one for a flow', () => {
    expect(markCount(5)).toBe(1);
    expect(markCount(14)).toBe(1);
    expect(markCount(15)).toBe(2);
    expect(markCount(0)).toBe(0);
    expect(markCount(1)).toBe(1);
    expect(markCount(null)).toBe(0);
    expect(markCount(-3)).toBe(0);
  });
});

describe('marksFor', () => {
  it('draws round half up(travellers ÷ 10) marks per pair and mode', () => {
    const marks = marksFor(yours.steps[0] ?? null, city.hubs, 0);
    const count = (mode: string, origin: string) =>
      marks.filter((mark) => mark.mode === mode && mark.origin === origin).length;
    expect(count('ptBike', 'H1')).toBe(1);
    expect(count('ptOnly', 'H1')).toBe(1);
    expect(count('car', 'H1')).toBe(0);
    expect(count('car', 'H2')).toBe(2);
    expect(marks).toHaveLength(4);
    expect(marksFor(yours.steps[2] ?? null, city.hubs, 0)).toHaveLength(3 + 1 + 1);
  });

  it('places the k-th of n marks at (k + fraction) / n of the way', () => {
    const at0 = marksFor(yours.steps[0] ?? null, city.hubs, 0).filter((m) => m.mode === 'car');
    expect(at0.map((m) => [m.lat, m.lon])).toEqual([
      [46.2, 6.4],
      [46.1, 6.2],
    ]);
    const half = marksFor(yours.steps[0] ?? null, city.hubs, 0.5).filter((m) => m.mode === 'car');
    expect(half[0]?.lat).toBeCloseTo(46.15);
    expect(half[0]?.lon).toBeCloseTo(6.3);
    expect(half[1]?.lat).toBeCloseTo(46.05);
  });

  it('draws nothing for a missing step or a pair whose hub is unknown', () => {
    expect(marksFor(null, city.hubs, 0)).toEqual([]);
    const lost = step('0600', [1, 1], [pair('H1', 'H9', [30, 30, 30])]);
    expect(marksFor(lost, city.hubs, 0)).toEqual([]);
  });

  it('lists the modes in the legend order', () => {
    expect(MODES).toEqual(['ptBike', 'ptOnly', 'car']);
  });
});

describe('lineFlows', () => {
  it('gives each pair and mode its marks as a width under reduced motion, 0 for none', () => {
    expect(lineFlows(yours.steps[0] ?? null)).toEqual([
      { origin: 'H1', destination: 'H2', mode: 'ptBike', marks: 1 },
      { origin: 'H1', destination: 'H2', mode: 'ptOnly', marks: 1 },
      { origin: 'H1', destination: 'H2', mode: 'car', marks: 0 },
      { origin: 'H2', destination: 'H1', mode: 'ptBike', marks: 0 },
      { origin: 'H2', destination: 'H1', mode: 'ptOnly', marks: 0 },
      { origin: 'H2', destination: 'H1', mode: 'car', marks: 2 },
    ]);
    expect(lineFlows(null)).toEqual([]);
  });
});

describe('stockAt', () => {
  it('each gauge equals the step’s stations_end.bikes', () => {
    expect(stockAt(yours, city, 0)).toEqual({
      missing: false,
      stations: [
        { id: 's-1', bikes: 0, capacity: 10, state: 'empty' },
        { id: 's-2', bikes: 12, capacity: 20, state: 'other' },
      ],
    });
    expect(stockAt(yours, city, 2).stations.map((item) => item.state)).toEqual(['other', 'full']);
  });

  it('shows the seeded stock before the start', () => {
    expect(stockAt(yours, city, null)).toEqual({
      missing: false,
      stations: [
        { id: 's-1', bikes: 4, capacity: 10, state: 'other' },
        { id: 's-2', bikes: 20, capacity: 20, state: 'full' },
      ],
    });
  });

  it('keeps the last stock with `missing` on a null step', () => {
    const at1 = stockAt(yours, city, 1);
    expect(at1.missing).toBe(true);
    expect(at1.stations.map((item) => item.bikes)).toEqual([0, 12]);
    const firstMissing: PlayDayFileRecord = { steps: [null, ...yours.steps] };
    expect(stockAt(firstMissing, city, 0)).toMatchObject({
      missing: true,
      stations: [{ bikes: 4 }, { bikes: 20 }],
    });
  });

  it('has no value for a station the step does not name', () => {
    const partial: PlayDayFileRecord = {
      steps: [{ time: '0600', stationsEnd: [{ id: 's-1', bikes: sim(10) }], pairs: [] }],
    };
    expect(stockAt(partial, city, 0).stations).toEqual([
      { id: 's-1', bikes: 10, capacity: 10, state: 'full' },
      { id: 's-2', bikes: null, capacity: 20, state: 'other' },
    ]);
  });
});

describe('stationHistory', () => {
  it('gives the stock at the end of each step so far, a gap at a missing step', () => {
    expect(stationHistory(yours, 's-1', 2)).toEqual([0, null, 3]);
    expect(stationHistory(yours, 's-2', 0)).toEqual([12]);
    expect(stationHistory(yours, 's-2', null)).toEqual([]);
    expect(stationHistory(yours, 's-9', 0)).toEqual([null]);
  });
});

describe('linePopover', () => {
  const flat: PlayDayFileRecord = {
    steps: [step('0600', [1, 1], [pair('H1', 'H2', [3, 20, 7])]), null, null],
  };

  it('gives the pair’s travellers by mode in both days and the offered prices', () => {
    const popover = linePopover(yours, flat, 'H1', 'H2', 0);
    expect(popover.yours).toEqual({ ptBike: 14, ptOnly: 5, car: 0 });
    expect(popover.flat).toEqual({ ptBike: 3, ptOnly: 20, car: 7 });
    expect(popover.offers.map((offer) => offer.arcId)).toEqual(['a', 'b']);
    expect(popover.offers[0]?.bikePrice).toEqual(model(1.2));
    expect(popover.missing).toBe(false);
  });

  it('has no value on a missing step and for a pair the step does not hold', () => {
    expect(linePopover(yours, flat, 'H1', 'H2', 1)).toEqual({
      yours: null,
      flat: null,
      offers: [],
      missing: true,
    });
    const away = linePopover(yours, flat, 'H2', 'H1', 0);
    expect(away.yours).toEqual({ ptBike: 0, ptOnly: 0, car: 15 });
    expect(away.flat).toBeNull();
    expect(linePopover(yours, flat, 'H1', 'H2', 2).flat).toBeNull();
    expect(linePopover(yours, flat, 'H1', 'H2', null).missing).toBe(false);
  });
});
