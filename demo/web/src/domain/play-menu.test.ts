import { describe, expect, it } from 'vitest';
import type {
  Figure,
  PairModes,
  PairOfferRecord,
  PlayPairsRecord,
  PlayStopRecord,
} from './play-bundle';
import {
  DECLINED_PICK,
  consequence,
  declinedMode,
  integratedFare,
  menuAt,
  pickLabel,
  pickedOffer,
  r1,
  r3,
  r4,
  sameTripAt,
  simulatedTravellers,
  splitByMode,
  stopPick,
  travellerStop,
  tripName,
} from './play-menu';

// Play's dictionaries, read as raw text: the domain imports no presentation module.
const dictionaries = Object.values(
  import.meta.glob<string>('../presentation/play/i18n/{en,fr}.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
);

const lab = (value: number | null): Figure => ({ value, producer: 'lab_input', rule: null });
const model = (value: number | null): Figure => ({ value, producer: 'model', rule: null });
const sim = (value: number | null): Figure => ({
  value,
  producer: 'simulation',
  rule: 'balanced-score v1',
});

const KEY_A = 'BICYCLE:H1>stop|TRAM:stop>H2';
const KEY_B = 'TRAM:H1>stop|BICYCLE:stop>H2';

function offer(
  tripKey: string,
  status: PairOfferRecord['status'],
  price: number,
  extra: Partial<PairOfferRecord> = {},
): PairOfferRecord {
  return {
    arcId: tripKey === KEY_A ? '1b' : '2b',
    tripKey,
    status,
    bestOther: 'pt_only',
    bikePrice: model(price),
    minutes: lab(15),
    minutesSaved: { value: 11, producer: 'demonstrator', rule: 'minutes-saved v1' },
    tippingPrice: { value: 1.25, producer: 'model', rule: 'tipping-price v1' },
    legs: [
      { mode: 'BICYCLE', fromName: 'H1', toName: 'stop' },
      { mode: 'TRAM', fromName: 'stop', toName: 'H2' },
    ],
    ...extra,
  };
}

const MODES: PairModes = {
  car: [
    { arcId: 'car_2', minutes: lab(30), costChf: lab(0.4) },
    { arcId: 'car_1', minutes: lab(24), costChf: lab(0.5) },
  ],
  ptOnly: [
    { arcId: '2p', minutes: lab(31), costChf: lab(2.4) },
    { arcId: '1p', minutes: lab(26), costChf: lab(2) },
  ],
};

function pairs(days: Record<string, Record<string, readonly PairOfferRecord[]>>): PlayPairsRecord {
  const block = {
    originHub: 'H1',
    destinationHub: 'H2',
    steps: { '0800': MODES, '1100': MODES },
    days,
    split: {
      cell: {
        '0800': [
          { arcId: '1b', mode: 'pt_bike' as const, travellers: sim(80), travellersFlat: sim(0) },
          { arcId: '2b', mode: 'pt_bike' as const, travellers: sim(60), travellersFlat: sim(0) },
          { arcId: '1p', mode: 'pt_only' as const, travellers: sim(200), travellersFlat: sim(280) },
        ],
      },
    },
  };
  return { workedExample: block, traveller: block };
}

const CARRIED = pairs({
  cell: {
    '0800': [
      offer(KEY_A, 'carried', 1.2),
      offer(KEY_B, 'carried', 0.6),
      offer('BICYCLE:H1>H2', 'offered_nobody', 1.9),
      offer('RAIL:H1>H2', 'not_offered', 0.4),
    ],
    '1100': [offer(KEY_A, 'carried', 1.2)],
    '1400': [offer(KEY_A, 'not_offered', 0.9)],
  },
  flat: { '0800': [offer(KEY_A, 'offered_nobody', 2, { bestOther: 'car' })] },
});

function stop(
  kind: PlayStopRecord['kind'],
  time: string,
  inputs: PlayStopRecord['inputs'] = {},
): PlayStopRecord {
  return { kind, time, pair: null, inputs, stations: {} };
}

describe('play-menu', () => {
  it('traveller stop time from manifest', () => {
    const manifest = {
      stops: [stop('quiet', '0900'), stop('traveller', '0730'), stop('evening', '1700')],
    };
    expect(travellerStop(manifest)?.time).toBe('0730');
    expect(travellerStop({ stops: [] })).toBeNull();
    // A pair block stored at 07:30 on 30-minute steps is read at the stop's time.
    const half = pairs({ cell: { '0730': [offer(KEY_A, 'carried', 0.8)] } });
    const menu = menuAt(half, 'cell', '0730');
    expect(menu.kind).toBe('menu');
    expect(menuAt(half, 'cell', '0800').kind).toBe('missing');
    // No text key holds a fixed clock time.
    expect(dictionaries).toHaveLength(2);
    for (const text of dictionaries) {
      expect(text).not.toMatch(/08:00/);
    }
  });

  it('lists only the carried offers of the day at the stop, in stored order (BR-7)', () => {
    const menu = menuAt(CARRIED, 'cell', '0800');
    if (menu.kind !== 'menu') throw new Error('no menu');
    expect(menu.offers.map((item) => item.tripKey)).toEqual([KEY_A, KEY_B]);
    expect(pickedOffer(menu, KEY_B)?.bikePrice.value).toBe(0.6);
    expect(pickedOffer(menu, 'RAIL:H1>H2')).toBeNull();
    expect(pickedOffer(menu, null)).toBeNull();
  });

  it('no carried offer', () => {
    const none = pairs({ cell: { '0800': [offer(KEY_A, 'offered_nobody', 1.5)] } });
    expect(menuAt(none, 'cell', '0800')).toEqual({ kind: 'no-offer', time: '0800' });
    expect(menuAt(none, 'other', '0800')).toEqual({ kind: 'missing', time: '0800' });
    expect(menuAt(none, 'cell', '0900')).toEqual({ kind: 'missing', time: '0900' });
    // The pick is skipped: R-1 and the ticket say so.
    const menu = menuAt(none, 'cell', '0800');
    expect(r1(null, menu, none, 'flat', undefined)).toEqual({
      kind: 'skipped',
      reason: 'no-offer',
    });
    expect(r1(null, menuAt(none, 'other', '0800'), none, 'flat', undefined)).toEqual({
      kind: 'skipped',
      reason: 'missing',
    });
    expect(pickLabel(menu, null)).toEqual({ kind: 'skipped' });
    const carried = menuAt(CARRIED, 'cell', '0800');
    expect(pickLabel(carried, null)).toEqual({ kind: 'none' });
    expect(pickLabel(carried, KEY_A)).toMatchObject({ kind: 'picked', offer: { tripKey: KEY_A } });
  });

  it('tipping price absent', () => {
    const menu = menuAt(
      pairs({
        cell: {
          '0800': [
            offer(KEY_A, 'carried', 1, { tippingPrice: model(null) }),
            offer(KEY_B, 'carried', 1, { tippingPrice: model(-0.3) }),
            offer('C', 'carried', 1, { bestOther: null }),
            offer('D', 'carried', 1),
          ],
        },
      }),
      'cell',
      '0800',
    );
    if (menu.kind !== 'menu') throw new Error('no menu');
    expect(menu.offers.map((item) => item.beats)).toEqual([
      null,
      null,
      null,
      { price: 1.25, other: 'pt_only' },
    ]);
  });

  it('names a trip by its legs and its minutes', () => {
    const words = { BICYCLE: 'Bike', BUS: 'Bus', TRAM: 'Tram', RAIL: 'Train' };
    expect(
      tripName(
        [
          { mode: 'BICYCLE', fromName: 'a', toName: 'b' },
          { mode: 'TRAM', fromName: 'b', toName: 'c' },
          { mode: 'FERRY', fromName: 'c', toName: 'd' },
        ],
        words,
      ),
    ).toBe('Bike → Tram → Ferry');
    expect(tripName([{ mode: 'RAIL', fromName: 'a', toName: 'b' }], words)).toBe('Train');
  });

  it('consequence uses fastest PT and car', () => {
    const picked = offer(KEY_A, 'carried', 1.2);
    const result = consequence(picked, MODES, lab(2.8), 2);
    expect(result.ptOnly?.arcId).toBe('1p');
    expect(result.car?.option.arcId).toBe('car_1');
    expect(result.car?.cost).toEqual({ value: 3.3, producer: 'demonstrator', rule: null });
    expect(result).toMatchObject({ total: 3.2, flatTotal: 4, difference: -0.8 });
    // A missing fare drops the sums; nothing is invented.
    const noFare = consequence(
      picked,
      { car: [], ptOnly: [{ arcId: '1p', minutes: lab(null), costChf: lab(null) }] },
      undefined,
      null,
    );
    expect(noFare).toMatchObject({ total: null, flatTotal: null, difference: null, car: null });
    expect(consequence(picked, undefined, undefined, 2)).toMatchObject({ ptOnly: null, car: null });
  });

  it('adds the integrated fare, not the plain one, to a bike + public transport trip (p5 B1)', () => {
    const picked = offer(KEY_A, 'carried', 1.2);
    // The bundle's integrated fare is CHF 1.50; public transport alone stays at CHF 2.
    const result = consequence(picked, MODES, lab(2.8), 2, 1.5);
    expect(result.fare).toBe(1.5);
    expect(result).toMatchObject({ total: 2.7, flatTotal: 3.5, difference: -0.8 });
    expect(result.ptOnly?.costChf.value).toBe(2);
    // Without one, the trip's ticket is the fare of public transport alone.
    expect(consequence(picked, MODES, lab(2.8), 2, null).fare).toBe(2);
    expect(consequence(picked, MODES, lab(2.8), 2).total).toBe(3.2);
    expect(integratedFare({ ptFareIntermodal: lab(1.5) })).toBe(1.5);
    expect(integratedFare({ ptFareIntermodal: null })).toBeNull();
    expect(integratedFare({ ptFareIntermodal: lab(null) })).toBeNull();
    // An integrated fare stands even where the step stores no public transport alone.
    expect(consequence(picked, undefined, undefined, 2, 1.5)).toMatchObject({
      ptOnly: null,
      fare: 1.5,
      total: 2.7,
    });
  });

  it('reads a pick that declines the bike: public transport alone or the car (fix list item 6)', () => {
    const menu = menuAt(CARRIED, 'cell', '0800');
    expect(declinedMode(DECLINED_PICK.pt_only)).toBe('pt_only');
    expect(declinedMode(DECLINED_PICK.car)).toBe('car');
    expect(declinedMode(KEY_A)).toBeNull();
    expect(declinedMode(null)).toBeNull();
    expect(stopPick(menu, DECLINED_PICK.pt_only)).toEqual({ kind: 'declined', mode: 'pt_only' });
    expect(stopPick(menu, DECLINED_PICK.car)).toEqual({ kind: 'declined', mode: 'car' });
    expect(stopPick(menu, KEY_B)).toMatchObject({ kind: 'bike', offer: { tripKey: KEY_B } });
    expect(stopPick(menu, null)).toBeNull();
    expect(stopPick(menu, 'another trip')).toBeNull();
    // Without a menu there is nothing to decline.
    expect(stopPick(menuAt(CARRIED, 'cell', '1400'), DECLINED_PICK.car)).toBeNull();
    // The ticket's pick line names the mode taken; a declined pick is not a bike trip.
    expect(pickLabel(menu, DECLINED_PICK.car)).toEqual({ kind: 'declined', mode: 'car' });
    expect(pickedOffer(menu, DECLINED_PICK.car)).toBeNull();
    // No stored trip key reads as a declined pick.
    expect(Object.values(DECLINED_PICK).some((key) => key.includes('>'))).toBe(false);
  });

  it('splits the simulated travellers of the pair by what they took', () => {
    expect(splitByMode(CARRIED, 'cell', '0800')).toEqual({
      ptBike: 140,
      ptOnly: 200,
      car: 0,
      figure: sim(80),
    });
    expect(splitByMode(CARRIED, 'cell', '1100')).toBeNull();
    expect(splitByMode(CARRIED, 'other', '0800')).toBeNull();
  });

  it('states no minutes saved when the trip saves none (fix list item 6)', () => {
    const none = { value: 0.03, producer: 'demonstrator' as const, rule: 'minutes-saved v1' };
    const slower = { value: -4, producer: 'demonstrator' as const, rule: 'minutes-saved v1' };
    for (const minutesSaved of [none, slower]) {
      const stored = pairs({ cell: { '0800': [offer(KEY_A, 'carried', 1.5, { minutesSaved })] } });
      const menu = menuAt(stored, 'cell', '0800');
      expect(r1(pickedOffer(menu, KEY_A), menu, stored, null, undefined)).toMatchObject({
        kind: 'default',
        minutes: null,
        other: 'pt_only',
        price: 1.5,
      });
    }
  });

  it('counts the simulated travellers of the pair at the step', () => {
    expect(simulatedTravellers(CARRIED, 'cell', '0800')).toEqual(sim(340));
    expect(simulatedTravellers(CARRIED, 'cell', '1100')).toBeNull();
  });

  it('R-1 flat-loss variant', () => {
    const menu = menuAt(CARRIED, 'cell', '0800');
    const picked = pickedOffer(menu, KEY_A);
    const inputs = { bikePriceMin: model(0.6), bikePriceMax: model(1.2) };
    expect(r1(picked, menu, CARRIED, 'flat', inputs)).toEqual({
      kind: 'flat-loss',
      minutes: 11,
      other: 'car',
      worth: 1.25,
      price: 1.2,
      lo: 0.6,
      hi: 1.2,
    });
  });

  it('R-1 flat-loss variant absent or not_offered', () => {
    const menu = menuAt(CARRIED, 'cell', '0800');
    const picked = pickedOffer(menu, KEY_B);
    expect(r1(picked, menu, CARRIED, 'flat', undefined)).toEqual({
      kind: 'default',
      minutes: 11,
      other: 'pt_only',
      worth: 1.25,
      price: 0.6,
      lo: null,
      hi: null,
    });
    const notOffered = pairs({
      cell: { '0800': [offer(KEY_A, 'carried', 1.2)] },
      flat: { '0800': [offer(KEY_A, 'not_offered', 2, { bestOther: 'car' })] },
    });
    const own = menuAt(notOffered, 'cell', '0800');
    expect(r1(pickedOffer(own, KEY_A), own, notOffered, 'flat', undefined)).toMatchObject({
      kind: 'default',
      other: 'pt_only',
    });
    // A flat day the pair block does not hold.
    expect(r1(pickedOffer(own, KEY_A), own, notOffered, null, undefined).kind).toBe('default');
  });

  it('gives the same trip at the other steps, a price only where it is offered (D-2)', () => {
    expect(sameTripAt(CARRIED, 'cell', KEY_A, ['0800', '1100', '1400', '1700'], '0800')).toEqual([
      { time: '1100', price: model(1.2) },
      { time: '1400', price: null },
      { time: '1700', price: null },
    ]);
  });

  it('picked trip absent at quiet step', () => {
    const quiet = { stationsShortAtTraveller: sim(5) };
    expect(r3(CARRIED, 'cell', KEY_B, '1100', '0800', quiet, 60, 140)).toEqual({
      price: null,
      k: 5,
      fewer: true,
    });
    // No pick: the price clause goes, the {k} sentence stays.
    expect(r3(CARRIED, 'cell', null, '1100', '0800', quiet, 60, 140).price).toBeNull();
    expect(r3(CARRIED, 'cell', KEY_A, '1100', '0800', quiet, 60, 140)).toEqual({
      price: { kind: 'same', price: 1.2 },
      k: 5,
      fewer: true,
    });
    // A different price at the quiet step; a null {k} drops its sentence.
    const moved = pairs({
      cell: { '0800': [offer(KEY_A, 'carried', 1.2)], '1100': [offer(KEY_A, 'carried', 0.9)] },
    });
    expect(r3(moved, 'cell', KEY_A, '1100', '0800', undefined, 140, 140)).toEqual({
      price: { kind: 'different', now: 0.9, then: 1.2 },
      k: null,
      fewer: false,
    });
  });

  it('picked trip not_offered at quiet step', () => {
    for (const status of ['not_offered', 'offered_nobody'] as const) {
      const quietOffer = pairs({
        cell: {
          '0800': [offer(KEY_A, 'carried', 1.2)],
          '1100': [offer(KEY_A, status, 1.2)],
        },
      });
      expect(
        r3(
          quietOffer,
          'cell',
          KEY_A,
          '1100',
          '0800',
          { stationsShortAtTraveller: sim(3) },
          60,
          140,
        ),
      ).toEqual({ price: null, k: 3, fewer: true });
    }
  });

  const evening = (inputs: PlayStopRecord['inputs']): PlayStopRecord => ({
    ...stop('evening', '1700', inputs),
    stations: { 'city-parking-5': [{ id: 's-1', state: 'empty' }] },
  });

  it("R-4 k0 from the visitor's flat day", () => {
    const stored = evening({
      'city-parking-5': { stationsShortStart: sim(4) },
      'flat-city-parking-5': { stationsShortStart: sim(7) },
      flat: { stationsShortStart: sim(9) },
    });
    expect(r4(stored, 'city-parking-5', 'flat-city-parking-5')).toEqual({
      kind: 'full',
      k: 4,
      k0: 7,
      ringed: ['s-1'],
    });
  });

  it('R-4 with a gap in the flat day', () => {
    const gap = evening({
      'city-parking-5': { stationsShortStart: sim(4) },
      'flat-city-parking-5': { stationsShortStart: sim(null) },
    });
    expect(r4(gap, 'city-parking-5', 'flat-city-parking-5')).toEqual({
      kind: 'no-k0',
      k: 4,
      ringed: ['s-1'],
    });
    // A flat day the stop does not hold is a gap too.
    expect(r4(gap, 'city-parking-5', null).kind).toBe('no-k0');
  });

  it('R-4 with a gap in the flat day shows no no-result line', () => {
    const gap = evening({
      'city-parking-5': { stationsShortStart: sim(4) },
      'flat-city-parking-5': { stationsShortStart: sim(null) },
    });
    // Only a gap in {k} gives the no-stored-result sentence.
    expect(r4(gap, 'city-parking-5', 'flat-city-parking-5').kind).not.toBe('missing');
  });

  it("R-4 with a gap in the visitor's day", () => {
    const gap = evening({
      'city-parking-5': { stationsShortStart: sim(null) },
      'flat-city-parking-5': { stationsShortStart: sim(7) },
    });
    expect(r4(gap, 'city-parking-5', 'flat-city-parking-5')).toEqual({
      kind: 'missing',
      ringed: ['s-1'],
    });
    expect(r4(gap, 'other', 'flat-city-parking-5').kind).toBe('missing');
  });
});
