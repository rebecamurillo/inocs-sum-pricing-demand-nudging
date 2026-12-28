import { describe, expect, it } from 'vitest';
import type {
  Figure,
  OtherOption,
  PairOffer,
  PlayCity,
  PlayDayFigures,
  PlayDays,
  PlayManifest,
  PlayPairs,
  PlayStepFigures,
} from './play-bundle';
import {
  demonstratorCarTripCost,
  demonstratorLossAtFloor,
  flatDayFacts,
  flatDayIdOf,
  p1Direction,
  reckoningPrice,
  stationStates,
  stepIndex,
  travellerStop,
  workedExample,
} from './play-city';

const sim = (value: number | null): Figure => ({
  value,
  producer: 'simulation',
  rule: 'balanced-score v1',
});
const lab = (value: number | null): Figure => ({ value, producer: 'lab_input', rule: null });

function step(
  time: string,
  demand: number,
  [emptyStart, fullStart, emptyEnd, fullEnd]: readonly number[],
): PlayStepFigures {
  return {
    time,
    ridersOf100: sim(20),
    demandLevel: demand,
    stationsEmptyStart: sim(emptyStart ?? 0),
    stationsFullStart: sim(fullStart ?? 0),
    stationsEmptyEnd: sim(emptyEnd ?? 0),
    stationsFullEnd: sim(fullEnd ?? 0),
  };
}

const byMode = (ptBike: number, ptOnly: number, car: number) => ({
  ptBike: sim(ptBike),
  ptOnly: sim(ptOnly),
  car: sim(car),
});

const flat: PlayDayFigures = {
  kind: 'flat',
  flatDayId: null,
  totals: {
    shareOf100: byMode(18, 47, 35),
    ridersOf100: sim(18),
    tillChf: sim(1850),
    travellers: byMode(1800, 4700, 3500),
  },
  steps: [
    step('0600', 50, [2, 2, 3, 1]),
    step('0700', 140, [3, 1, 6, 5]),
    step('0800', 90, [1, 1, 10, 11]),
  ],
};

const days: PlayDays<PlayDayFigures> = {
  days: {
    flat,
    ref: { ...flat, kind: 'extra', flatDayId: 'flat' },
  },
};

const manifest: Pick<PlayManifest, 'steps' | 'stops' | 'referenceDayId'> = {
  steps: ['0600', '0700', '0800'],
  stops: [
    {
      kind: 'quiet',
      time: '0600',
      pair: { originHub: 'H1', originName: 'A', destinationHub: 'H2', destinationName: 'B' },
    },
    {
      kind: 'traveller',
      time: '0700',
      pair: { originHub: 'H1', originName: 'A', destinationHub: 'H2', destinationName: 'B' },
    },
    { kind: 'evening', time: '0800', pair: null },
  ],
  referenceDayId: 'ref',
};

describe('travellerStop and stepIndex', () => {
  it('finds the traveller stop and the index of a step time', () => {
    expect(travellerStop(manifest)?.time).toBe('0700');
    expect(travellerStop({ stops: [] })).toBeNull();
    expect(stepIndex(manifest, '0800')).toBe(2);
    expect(stepIndex(manifest, '0900')).toBeNull();
  });
});

describe('flatDayIdOf', () => {
  it("is the reference day's flat day, else the first flat day", () => {
    expect(flatDayIdOf(days, 'ref')).toBe('flat');
    expect(flatDayIdOf(days, 'none')).toBe('flat');
    expect(flatDayIdOf({ days: { ref: { ...flat, kind: 'cell', flatDayId: null } } }, 'x')).toBe(
      null,
    );
  });
});

describe('flatDayFacts', () => {
  it("reads the flat day's shares, till and stations empty or full at the stops", () => {
    const facts = flatDayFacts(days, manifest);

    expect(facts?.dayId).toBe('flat');
    expect(facts?.shares.ptBike.value).toBe(18);
    expect(facts?.ridersOf100.value).toBe(18);
    expect(facts?.till.value).toBe(1850);
    expect(facts?.travellers).toEqual(sim(10000));
    expect(facts?.atTraveller).toEqual({ time: '0700', emptyOrFull: sim(11) });
    expect(facts?.atStart).toEqual({ time: '0600', emptyOrFull: sim(4) });
    expect(facts?.atEvening).toEqual({ time: '0800', emptyOrFull: sim(21) });
    expect(facts?.busiest).toBe(true);
    expect(facts?.demand).toEqual([50, 140, 90]);
  });

  it('leaves a gap for a missing step, never 0, and is not the busiest then', () => {
    const gapped: PlayDays<PlayDayFigures> = {
      days: { flat: { ...flat, steps: [flat.steps[0] ?? null, null, flat.steps[2] ?? null] } },
    };
    const facts = flatDayFacts(gapped, manifest);

    expect(facts?.atTraveller).toBeNull();
    expect(facts?.busiest).toBe(false);
    expect(facts?.demand).toEqual([50, null, 90]);
  });

  it('is not the busiest when another step has more demand, and a null figure sums to null', () => {
    const quiet: PlayDayFigures = {
      ...flat,
      steps: [
        step('0600', 150, [0, 0, 0, 0]),
        { ...step('0700', 140, [0, 0, 0, 0]), stationsFullEnd: sim(null) },
        null,
      ],
    };
    const facts = flatDayFacts({ days: { flat: quiet } }, manifest);

    expect(facts?.busiest).toBe(false);
    expect(facts?.atTraveller?.emptyOrFull.value).toBeNull();
    expect(facts?.atEvening).toBeNull();
  });

  it('is null without a flat day, and has no stop figures without stops', () => {
    expect(flatDayFacts({ days: {} }, manifest)).toBeNull();
    const inherited: PlayDays<PlayDayFigures> = {
      days: { ref: { ...flat, kind: 'extra', flatDayId: 'constructor' } },
    };
    expect(flatDayFacts(inherited, manifest)).toBeNull();
    const facts = flatDayFacts(days, { ...manifest, stops: [] });
    expect(facts?.atTraveller).toBeNull();
    expect(facts?.atEvening).toBeNull();
    expect(facts?.busiest).toBe(false);
  });

  it('gives a gap for the travellers when one mode has no value', () => {
    const facts = flatDayFacts(
      {
        days: {
          flat: {
            ...flat,
            totals: { ...flat.totals, travellers: { ...byMode(1, 2, 3), car: sim(null) } },
          },
        },
      },
      manifest,
    );
    expect(facts?.travellers.value).toBeNull();
  });
});

describe('stationStates', () => {
  const city: PlayCity = {
    hubs: [],
    lines: [],
    stations: [
      { id: 'a', lat: 0, lon: 0, capacity: lab(20) },
      { id: 'b', lat: 0, lon: 0, capacity: lab(20) },
      { id: 'c', lat: 0, lon: 0, capacity: lab(20) },
      { id: 'd', lat: 0, lon: 0, capacity: lab(null) },
      { id: 'e', lat: 0, lon: 0, capacity: lab(10) },
    ],
  };
  const dayFile = {
    steps: [
      {
        stationsEnd: [
          { id: 'a', bikes: sim(0) },
          { id: 'b', bikes: sim(20) },
          { id: 'c', bikes: sim(7) },
          { id: 'd', bikes: sim(5) },
        ],
      },
      null,
    ],
  };

  it('classes a station empty at 0 bikes, full exactly at capacity, else other', () => {
    expect(stationStates(city, dayFile, 0)).toEqual({
      empty: ['a'],
      full: ['b'],
      other: ['c', 'd', 'e'],
    });
  });

  it('is null for a missing step', () => {
    expect(stationStates(city, dayFile, 1)).toBeNull();
    expect(stationStates(city, dayFile, null)).toBeNull();
  });
});

const option = (arcId: string, minutes: number | null, cost: number): OtherOption => ({
  arcId,
  minutes: lab(minutes),
  costChf: lab(cost),
});

const offer = (
  status: PairOffer['status'],
  tipping: number | null,
  bestOther: PairOffer['bestOther'] = 'pt_only',
): PairOffer => ({
  arcId: `${status}-arc`,
  tripKey: status,
  status,
  bestOther,
  bikePrice: lab(2),
  minutes: lab(15),
  minutesSaved: { value: 11, producer: 'demonstrator', rule: 'minutes-saved v1' },
  tippingPrice: { value: tipping, producer: 'model', rule: 'tipping-price v1' },
});

function pairs(offers: readonly PairOffer[]): PlayPairs {
  return {
    workedExample: {
      originHub: 'H1',
      destinationHub: 'H2',
      steps: {
        '0700': {
          car: [option('car_2', null, 9), option('car_1', 24, 1.5), option('car_3', 30, 1)],
          ptOnly: [option('p2', 30, 2), option('p1', 26, 2)],
        },
      },
      days: { flat: { '0700': offers } },
    },
  };
}

describe('workedExample', () => {
  const parking = lab(2.8);

  it('takes the fastest car and public transport options and the first offered bike trip', () => {
    const example = workedExample(
      pairs([offer('not_offered', 1), offer('offered_nobody', 1.25), offer('carried', 1)]),
      manifest,
      'flat',
      parking,
    );

    expect(example?.time).toBe('0700');
    expect(example?.originHub).toBe('H1');
    expect(example?.car?.option.arcId).toBe('car_1');
    expect(example?.car?.cost).toEqual({ value: 4.3, producer: 'demonstrator', rule: null });
    expect(example?.ptOnly?.arcId).toBe('p1');
    expect(example?.bike?.status).toBe('offered_nobody');
    expect(example?.bikeTrips).toBe(2);
  });

  it('falls back to the first offer when none is offered, and has no car or tram without options', () => {
    const block = pairs([offer('not_offered', 1)]);
    const example = workedExample(
      {
        workedExample: {
          ...block.workedExample,
          steps: { '0700': { car: [], ptOnly: [] } },
        },
      },
      manifest,
      'flat',
      undefined,
    );

    expect(example?.bike?.status).toBe('not_offered');
    expect(example?.bikeTrips).toBe(0);
    expect(example?.car).toBeNull();
    expect(example?.ptOnly).toBeNull();
  });

  it('is null without the traveller stop, its step or the flat day', () => {
    expect(workedExample(pairs([]), { ...manifest, stops: [] }, 'flat', parking)).toBeNull();
    expect(workedExample(pairs([]), manifest, 'other', parking)).toBeNull();
    const block = pairs([]);
    expect(
      workedExample(
        { workedExample: { ...block.workedExample, steps: {} } },
        manifest,
        'flat',
        parking,
      ),
    ).toBeNull();
    expect(workedExample(pairs([]), manifest, null, parking)).toBeNull();
  });

  it('has no bike trip when the step has no offer', () => {
    expect(workedExample(pairs([]), manifest, 'flat', parking)?.bike).toBeNull();
  });
});

describe('demonstratorCarTripCost', () => {
  it("adds the trip's fuel cost and the day's parking fee, as the demonstrator's arithmetic", () => {
    expect(demonstratorCarTripCost(option('c', 10, 0.5), lab(2.8))).toEqual({
      value: 3.3,
      producer: 'demonstrator',
      rule: null,
    });
  });

  it('is a gap without a parking fee or a fuel cost', () => {
    expect(demonstratorCarTripCost(option('c', 10, 0.5), undefined).value).toBeNull();
    expect(demonstratorCarTripCost(option('c', 10, 0.5), lab(null)).value).toBeNull();
    expect(
      demonstratorCarTripCost({ ...option('c', 10, 0.5), costChf: lab(null) }, lab(1)).value,
    ).toBeNull();
  });
});

describe('reckoningPrice', () => {
  it('is the tipping price when it is positive and the trip has a best other option', () => {
    expect(reckoningPrice(offer('offered_nobody', 1.25))).toBe(1.25);
    expect(reckoningPrice(offer('offered_nobody', 0))).toBeNull();
    expect(reckoningPrice(offer('offered_nobody', -0.55))).toBeNull();
    expect(reckoningPrice(offer('offered_nobody', null))).toBeNull();
    expect(reckoningPrice(offer('offered_nobody', 1.25, null))).toBeNull();
    expect(reckoningPrice(null)).toBeNull();
  });
});

describe('p1Direction', () => {
  it('is the sign of the answer against today', () => {
    expect(p1Direction(25, 18)).toBe('more');
    expect(p1Direction(18, 18)).toBe('same');
    expect(p1Direction(10, 18)).toBe('fewer');
  });
});

describe('demonstratorLossAtFloor', () => {
  it('is the cost of a ride less the floor, when the floor is under it', () => {
    expect(demonstratorLossAtFloor(0.6, 0.5)).toBe(0.1);
    expect(demonstratorLossAtFloor(0.6, 0)).toBe(0.6);
    expect(demonstratorLossAtFloor(0.6, 1)).toBeNull();
    expect(demonstratorLossAtFloor(null, 0.5)).toBeNull();
  });
});
