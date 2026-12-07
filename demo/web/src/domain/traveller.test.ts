import { describe, expect, it } from 'vitest';
import type { InstanceMenuEntry } from './city-instance';
import type { PricingVersion } from './pricing-version';
import {
  CHOOSE_A_TRIP,
  OPTION_CARDS,
  ROW_TITLES,
  cardPrices,
  fieldForClick,
  finishedVersionChoices,
  firstFinished,
  instanceSentence,
  leaveAtRows,
  leaveAtSentence,
  nextPrevious,
  noHubMessage,
  placeLine,
  pointFieldText,
  priceText,
  slotScope,
  struckPrice,
  travellerCrumb,
  tripPriceSentence,
  type DaySlotQuote,
  type QuotedPoint,
  type QuotedOption,
  type TripDayQuote,
  type TripQuote,
} from './traveller';
import * as traveller from './traveller';

const blankOption: QuotedOption = {
  mode: 'car',
  mostTaken: true,
  price: 0,
  arcId: 'a',
  durationS: 0,
  transfers: 0,
  bikeLegs: 0,
  bikePrice: null,
  ptFare: null,
  carCost: null,
  carParkingFee: null,
  flow: null,
  legs: [],
};
const blankQuote: TripQuote = {
  status: 'priced',
  fromPoint: null,
  toPoint: null,
  originHub: null,
  destinationHub: null,
  minTripDistanceM: null,
  noCarOption: null,
  options: [],
};

const menu: InstanceMenuEntry[] = [
  {
    id: 'geneva-3km',
    name: 'Geneva 3 km',
    datasetId: 'd',
    versions: [
      {
        id: 'geneva-3km.v1',
        number: 1,
        status: 'sealed',
        state: 'ready',
        pricingVersionCount: 0,
        pricingVersionLetters: [],
      },
      {
        id: 'geneva-3km.v2',
        number: 2,
        status: 'draft',
        state: 'draft',
        pricingVersionCount: 0,
        pricingVersionLetters: [],
      },
    ],
  },
  {
    id: 'geneva-2km',
    name: 'Geneva 2 km',
    datasetId: 'd',
    versions: [
      {
        id: 'geneva-2km.v1',
        number: 1,
        status: 'sealed',
        state: 'ready',
        pricingVersionCount: 0,
        pricingVersionLetters: [],
      },
    ],
  },
];

const pricing = (
  instanceVersionId: string,
  letter: string,
  state: PricingVersion['state'],
  name = `Version ${letter}`,
  origin: PricingVersion['origin'] = 'one_period',
): PricingVersion =>
  ({
    id: `${instanceVersionId}.${letter}`,
    instanceVersionId,
    letter,
    name,
    state,
    origin,
    goals: { pt_fare_chf: 2 },
    day: { date: '2025-03-10', from: '0830', to: '0830', every: 60 },
    slots: [{ slot: '0830', level: 100, isLast: true }],
  }) as unknown as PricingVersion;

describe('finishedVersionChoices', () => {
  const byVersion = {
    'geneva-3km.v1': [
      pricing('geneva-3km.v1', 'A', 'draft'),
      pricing('geneva-3km.v1', 'B', 'result', 'Incentive'),
      pricing('geneva-3km.v1', 'C', 'running'),
      pricing('geneva-3km.v1', 'D', 'failed'),
      pricing('geneva-3km.v1', 'E', 'cancelled'),
      pricing('geneva-3km.v1', 'F', 'queued'),
      pricing('geneva-3km.v1', 'G', 'result'),
    ],
    'geneva-2km.v1': [pricing('geneva-2km.v1', 'A', 'result')],
  };

  it('lists the finished versions only, named with their instance, in the menu order', () => {
    const choices = finishedVersionChoices(menu, byVersion);
    expect(choices.map((choice) => choice.label)).toEqual([
      'Geneva 3 km v1 · Version B · Incentive · Mon 10 Mar 2025',
      'Geneva 3 km v1 · Version G · Version G · Mon 10 Mar 2025',
      'Geneva 2 km v1 · Version A · Version A · Mon 10 Mar 2025',
    ]);
    expect(choices[0]).toMatchObject({
      id: 'geneva-3km.v1.B',
      instanceVersionId: 'geneva-3km.v1',
      instanceId: 'geneva-3km',
      instanceVersionName: 'Geneva 3 km v1',
      number: 1,
      letter: 'B',
      date: '2025-03-10',
      origin: 'one_period',
      day: { every: 60, from: '0830', to: '0830' },
      fare: 2,
    });
  });

  it('orders the versions of one instance version by letter', () => {
    const choices = finishedVersionChoices(menu, {
      'geneva-3km.v1': [
        pricing('geneva-3km.v1', 'C', 'result'),
        pricing('geneva-3km.v1', 'A', 'result'),
      ],
    });
    expect(choices.map((choice) => choice.letter)).toEqual(['A', 'C']);
  });

  it('offers the versions set up as a day beside the migrated ones', () => {
    const choices = finishedVersionChoices(menu, {
      'geneva-3km.v1': [
        pricing('geneva-3km.v1', 'A', 'result', 'Day', 'day'),
        pricing('geneva-3km.v1', 'B', 'result'),
      ],
    });
    expect(choices.map((choice) => [choice.letter, choice.origin])).toEqual([
      ['A', 'day'],
      ['B', 'one_period'],
    ]);
    expect(choices[0]?.label).toBe('Geneva 3 km v1 · Version A · Day · Mon 10 Mar 2025');
  });

  it('offers nothing without a finished version', () => {
    expect(
      finishedVersionChoices(menu, { 'geneva-3km.v1': [pricing('geneva-3km.v1', 'A', 'draft')] }),
    ).toEqual([]);
    expect(firstFinished([])).toBeNull();
  });

  it('finds the first finished version', () => {
    expect(firstFinished(finishedVersionChoices(menu, byVersion))?.id).toBe('geneva-3km.v1.B');
  });
});

describe('the instance sentence, the top bar and row 3', () => {
  it('writes the counts of the instance version', () => {
    expect(instanceSentence(14, 22)).toBe(
      'Gives the city instance (its 14 hubs and 22 bike stations, on the map) and the time slots that have prices.',
    );
  });

  it('titles row 3 "Leave at" and has no fixed day or hour cells', () => {
    expect(ROW_TITLES.slot).toBe('Leave at');
    for (const name of [
      'DAY_NAME',
      'timeSlots',
      'scopeLine',
      'NEXT_VERSION_TAG',
      'NEXT_VERSION_TEXT',
    ]) {
      expect(name in traveller).toBe(false);
    }
  });

  it('names the version and its date in the top bar', () => {
    expect(travellerCrumb('C', '2025-03-11')).toBe('Traveller view › Version C · Tue 11 Mar 2025');
    expect(travellerCrumb('C', null)).toBe('Traveller view › Version C');
  });

  it('opens row 3 of a day with its date in full, its step and its first and last slot', () => {
    expect(
      leaveAtSentence({
        date: '2025-03-11',
        origin: 'day',
        day: { every: 60 },
        slots: [
          { slot: '0600', isLast: false },
          { slot: '1800', isLast: true },
        ],
      }),
    ).toBe(
      'Tuesday 11 March 2025 · every 1 h from 06:00 to 18:00. Price of the trip by public transport + shared bike at each time:',
    );
    expect(
      leaveAtSentence({
        date: '2025-03-15',
        origin: 'day',
        day: { every: 30 },
        slots: [
          { slot: '0700', isLast: false },
          { slot: '1200', isLast: true },
        ],
      }),
    ).toBe(
      'Saturday 15 March 2025 · every 30 min from 07:00 to 12:00. Price of the trip by public transport + shared bike at each time:',
    );
  });

  it('opens row 3 of a migrated version with the earlier one-period line', () => {
    expect(
      leaveAtSentence({
        date: '2025-03-10',
        origin: 'one_period',
        day: { every: 60 },
        slots: [{ slot: '0830', isLast: true }],
      }),
    ).toBe(
      'Earlier one-period result · routes asked as arriving by 08:30 · travellers drawn by the package. Price of the trip by public transport + shared bike at each time:',
    );
  });

  it('writes the trip price sentence with the version fare', () => {
    expect(tripPriceSentence(2)).toBe(
      "Trip price = public transport fare 2.00 + the pricing model's bike price for the cheapest public transport + bike option, computed by the demonstrator.",
    );
    expect(CHOOSE_A_TRIP).toBe('Choose a trip to see its price at each time.');
  });
});

describe('the Leave at rows', () => {
  const slots = [
    { slot: '0600', isLast: false },
    { slot: '0700', isLast: false },
    { slot: '0900', isLast: false },
    { slot: '1200', isLast: false },
    { slot: '1500', isLast: false },
    { slot: '1800', isLast: true },
  ];
  const priced = new Set(['0600', '0700', '1200', '1500', '1800']);
  const at = (
    slot: string,
    state: DaySlotQuote['state'],
    price: number | null,
    cheapest = false,
  ): DaySlotQuote => ({ slot, isLast: slot === '1800', state, price, cheapest });
  const day: TripDayQuote = {
    status: 'hub_pair',
    date: '2025-03-11',
    fromPoint: null,
    toPoint: null,
    originHub: { hubId: 'H4', hubName: 'Plainpalais' },
    destinationHub: { hubId: 'H18', hubName: 'Eaux-Vives' },
    minTripDistanceM: null,
    slots: [
      at('0600', 'priced', 2.7),
      at('0700', 'priced', 3.1),
      at('0900', 'not_priced', null),
      at('1200', 'no_bike_option', null),
      at('1500', 'priced', 2.6, true),
      at('1800', 'priced', 2.6, true),
    ],
  };

  it('shows each slot with its price, a bar on one scale and every cheapest slot', () => {
    const rows = leaveAtRows(slots, priced, day, 'day');
    expect(rows.map((row) => [row.time, row.priceText, row.cheapest])).toEqual([
      ['06:00', '2.70 CHF', false],
      ['07:00', '3.10 CHF', false],
      ['09:00', null, false],
      ['12:00', '—', false],
      ['15:00', '2.60 CHF', true],
      ['18:00', '2.60 CHF', true],
    ]);
    expect(rows[1]?.barShare).toBe(1);
    expect(rows[0]?.barShare).toBeCloseTo(2.7 / 3.1);
    expect(rows[4]?.barShare).toBeCloseTo(2.6 / 3.1);
    expect(rows[2]?.barShare).toBeNull();
    expect(rows[3]?.barShare).toBeNull();
  });

  it('writes the slot without a bike option and keeps it choosable, never cheapest', () => {
    const row = leaveAtRows(slots, priced, day, 'day')[3];
    expect(row).toMatchObject({
      slot: '1200',
      state: 'no_bike_option',
      note: 'no bike option at this time',
      choosable: true,
      cheapest: false,
    });
  });

  it('writes the slot not priced and disables it, before and after a trip', () => {
    const before = leaveAtRows(slots, priced, null, 'day')[2];
    const after = leaveAtRows(slots, priced, day, 'day')[2];
    for (const row of [before, after]) {
      expect(row).toMatchObject({
        state: 'not_priced',
        note: 'not priced in this version',
        choosable: false,
      });
    }
  });

  it('shows the times only before a trip or without a hub pair', () => {
    for (const quote of [null, { ...day, status: 'same_hub' as const, slots: [] }]) {
      const rows = leaveAtRows(slots, priced, quote, 'day');
      expect(rows.map((row) => row.priceText)).toEqual([null, null, null, null, null, null]);
      expect(rows.some((row) => row.cheapest || row.barShare !== null)).toBe(false);
      expect(rows.map((row) => row.choosable)).toEqual([true, true, false, true, true, true]);
    }
  });

  it('reads "departures at 18:00 only" under the last slot, none on a migrated version', () => {
    expect(leaveAtRows(slots, priced, day, 'day').map((row) => row.lastNote)).toEqual([
      null,
      null,
      null,
      null,
      null,
      'departures at 18:00 only',
    ]);
    expect(
      leaveAtRows([{ slot: '0830', isLast: true }], new Set(['0830']), null, 'one_period')[0]
        ?.lastNote,
    ).toBeNull();
  });

  it('chooses no row while the priced slots are not read', () => {
    expect(leaveAtRows(slots, null, null, 'day').map((row) => row.choosable)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe('points and messages', () => {
  const matched: QuotedPoint = {
    status: 'matched',
    hubId: 'H4',
    nearestStopName: 'Plainpalais',
    nearestHubId: null,
    distanceFromOutlineM: null,
  };
  const noHub: QuotedPoint = {
    status: 'no_hub_here',
    hubId: null,
    nearestStopName: null,
    nearestHubId: 'H7',
    distanceFromOutlineM: 412.6,
  };

  it('writes the field of a matched point and leaves the others empty', () => {
    expect(pointFieldText(matched)).toBe('hub H4 · Plainpalais');
    expect(pointFieldText(noHub)).toBe('');
    expect(pointFieldText({ ...noHub, status: 'outside_zone' })).toBe('');
    expect(pointFieldText(null)).toBe('');
  });

  it('writes the no-hub message with the distance in whole metres', () => {
    expect(noHubMessage(noHub)).toBe(
      'No hub here: the nearest hub, H7, is 413 m away. Click closer to a stop or a bike station.',
    );
    expect(noHubMessage(matched)).toBeNull();
    expect(noHubMessage({ ...noHub, status: 'outside_zone' })).toBeNull();
  });

  it('writes a place line', () => {
    expect(placeLine({ name: 'Plainpalais', kind: 'stop', hubId: 'H4', lat: 1, lon: 2 })).toBe(
      'Plainpalais · stop · hub H4',
    );
    expect(
      placeLine({ name: 'Rond-Point', kind: 'bike_station', hubId: 'H9', lat: 1, lon: 2 }),
    ).toBe('Rond-Point · bike station · hub H9');
  });

  it('sets the focused field on a click, else A when it is empty, else B', () => {
    const point = { lat: 1, lon: 2 };
    expect(fieldForClick('a', point)).toBe('a');
    expect(fieldForClick('b', null)).toBe('b');
    expect(fieldForClick(null, null)).toBe('a');
    expect(fieldForClick(null, point)).toBe('b');
  });
});

describe('prices', () => {
  const option = (mode: QuotedOption['mode'], price: number, mostTaken: boolean): QuotedOption => ({
    ...blankOption,
    mode,
    price,
    mostTaken,
  });
  const quote = (options: QuotedOption[]): TripQuote => ({
    ...blankQuote,
    status: 'priced',
    options,
  });

  it('writes the scope of a slot, of the last slot and of a migrated version, and the price', () => {
    expect(slotScope('2025-03-11', '0700', 'C', '0800', false, 'day')).toBe(
      'Tue 11 Mar 2025 · 07:00 · Version C · prices hold until 08:00',
    );
    expect(slotScope('2025-03-11', '1800', 'C', null, true, 'day')).toBe(
      'Tue 11 Mar 2025 · 18:00 · Version C · departures at 18:00 only',
    );
    expect(slotScope('2025-03-10', '0830', 'B', null, true, 'one_period')).toBe(
      'Mon 10 Mar 2025 · 08:30 · Version B',
    );
    expect(priceText(2.5)).toBe('2.50 CHF');
  });

  it('writes the struck price of the previous slot with its time', () => {
    expect(struckPrice('0600', 2.7)).toBe('06:00: 2.70');
  });

  it('orders the cards car, public transport + shared bike, public transport', () => {
    expect(OPTION_CARDS.map((card) => card.mode)).toEqual(['car', 'pt_bike', 'pt_only']);
    expect(OPTION_CARDS.map((card) => card.label)).toEqual([
      'Car',
      'Public transport + shared bike',
      'Public transport',
    ]);
  });

  it('takes the most taken option of each mode and none for an absent mode', () => {
    const prices = cardPrices(
      quote([
        option('pt_only', 2, true),
        option('pt_bike', 3.1, false),
        option('pt_bike', 2.9, true),
      ]),
    );
    expect(prices.get('pt_bike')).toBe(2.9);
    expect(prices.get('pt_only')).toBe(2);
    expect(prices.has('car')).toBe(false);
  });
});

describe('the struck-through previous quote', () => {
  const shown = (
    pricingVersionId: string,
    instanceVersionId: string,
    points = 'p1',
    price = 2,
    slot: string | null = '0700',
  ) => ({
    pricingVersionId,
    instanceVersionId,
    points,
    slot,
    quote: {
      ...blankQuote,
      status: 'priced' as const,
      options: [{ ...blankOption, mode: 'car' as const, price, mostTaken: true }],
    } satisfies TripQuote,
  });

  it('keeps the previous quote of another version of the same instance version and the same points', () => {
    const b = shown('v1.B', 'v1');
    const c = shown('v1.C', 'v1', 'p1', 3);
    expect(nextPrevious(b, null, c)).toBe(b);
  });

  it('keeps no previous quote across instance versions', () => {
    expect(nextPrevious(shown('v1.B', 'v1'), null, shown('w1.A', 'w1'))).toBeNull();
  });

  it('drops it when the points change and keeps it when the same quote is read again', () => {
    const b = shown('v1.B', 'v1');
    const c = shown('v1.C', 'v1');
    expect(nextPrevious(b, null, shown('v1.B', 'v1', 'p2'))).toBeNull();
    expect(nextPrevious(c, b, shown('v1.C', 'v1'))).toBe(b);
    expect(nextPrevious(null, null, c)).toBeNull();
  });

  it('keeps the quote of the previous slot of the same version and the same points', () => {
    const six = shown('v1.B', 'v1', 'p1', 2, '0600');
    const seven = shown('v1.B', 'v1', 'p1', 3, '0700');
    expect(nextPrevious(six, null, seven)).toBe(six);
    expect(nextPrevious(six, null, shown('v1.B', 'v1', 'p2', 3, '0700'))).toBeNull();
  });
});
