import { describe, expect, it } from 'vitest';
import type { Day, DayOption, DaySlot, DaySlotState, DaySlotSummary, OptionalNumber } from './day';
import {
  dayCaption,
  derivedModeShares,
  leadChart,
  leadTableRows,
  modalSplitColumns,
  modalTableRows,
  selectedSlot,
  slotDetailLine,
} from './day-chart';

// ---- a day as `GET …/day` answers it (the domain's tests build their own; the fakes live in application) ----

const opt = (value: number | null, unit: string): OptionalNumber => ({
  value,
  unit,
  source: 'derived',
  group: 'headline',
});

const option = (price: number, overrides: Partial<DayOption> = {}): DayOption => ({
  arcId: 'arc-1',
  originHub: 'H12',
  destinationHub: 'H31',
  originName: 'Cornavin',
  destinationName: 'Carouge',
  bikePrice: opt(price, 'chf_per_bike_leg'),
  legs: [
    { mode: 'TRAM', line: '12', distance: opt(4400, 'm') },
    { mode: 'BICYCLE', line: null, distance: opt(2400, 'm') },
  ],
  bikeLegDistance: opt(2400, 'm'),
  tripDistance: opt(6800, 'm'),
  duration: opt(1440, 's'),
  bikeLegs: opt(1, 'bike_legs'),
  optionsAtPrice: opt(1, 'options'),
  ...overrides,
});

function summary(mean: number | null, low = 0.6, high = 2, car = [375, 410]): DaySlotSummary {
  const [carModel = 0, carFlat = 0] = car;
  return {
    numbers: {
      mean_bike_price: opt(mean, 'chf_per_bike_leg'),
      bike_price_min: opt(mean === null ? null : low, 'chf_per_bike_leg'),
      bike_price_max: opt(mean === null ? null : high, 'chf_per_bike_leg'),
      mean_bike_leg_distance: opt(mean === null ? null : 1600, 'm'),
      mean_trip_distance: opt(mean === null ? null : 5300, 'm'),
      model_prices_travellers_pt_bike: opt(625 - carModel, 'travellers'),
      model_prices_travellers_pt_only: opt(375, 'travellers'),
      model_prices_travellers_car: opt(carModel, 'travellers'),
      flat_travellers_pt_bike: opt(625 - carFlat, 'travellers'),
      flat_travellers_pt_only: opt(375, 'travellers'),
      flat_travellers_car: opt(carFlat, 'travellers'),
    },
    lowestOption:
      mean === null
        ? null
        : option(low, {
            originHub: 'H4',
            destinationHub: 'H9',
            legs: [
              { mode: 'BUS', line: '3', distance: opt(2600, 'm') },
              { mode: 'BICYCLE', line: null, distance: opt(800, 'm') },
            ],
            bikeLegDistance: opt(800, 'm'),
            tripDistance: opt(3400, 'm'),
            optionsAtPrice: opt(160, 'options'),
          }),
    highestOption: mean === null ? null : option(high),
  };
}

const MEANS: Readonly<Record<string, number | null>> = {
  '0600': 1,
  '0700': 1.5,
  '0800': 1.25,
  '1000': 0.75,
  '1100': null,
  '1200': 1,
};

function day(states: Readonly<Record<string, DaySlotState>>, overrides: Partial<Day> = {}): Day {
  // "1000" is an integer key and comes first in an object: slots go in time order.
  const times = Object.keys(states).sort();
  const slots = times.map((slot, index): DaySlot => ({
    slot,
    level: slot === '0700' ? 150 : 100,
    isLast: index === times.length - 1,
    state: states[slot] ?? 'summarised',
    failure: null,
    summary:
      states[slot] === 'summarised' ? summary(slot in MEANS ? (MEANS[slot] ?? null) : 1) : null,
  }));
  return {
    pricingVersionId: 'geneva-3km.v1.C',
    letter: 'C',
    name: 'Day, incentive',
    origin: 'day',
    day: { date: '2025-03-11', from: times[0] ?? '0600', to: times.at(-1) ?? '0600', every: 60 },
    flatPrice: 1,
    lowestPriceAllowed: 0.6,
    slots,
    dayFigures: null,
    computeTime: null,
    ...overrides,
  };
}

const FULL = day({
  '0600': 'summarised',
  '0700': 'summarised',
  '0800': 'summarised',
  '0900': 'not_priced',
  '1000': 'summarised',
  '1100': 'summarised',
  '1200': 'summarised',
});

const column = (chart: ReturnType<typeof leadChart>, slot: string) => {
  const found = chart.columns.find((item) => item.slot === slot);
  if (found === undefined) throw new Error(`no column ${slot}`);
  return found;
};

describe('the lead chart', () => {
  it('gives each slot its kind and the gap label of a slot without a mean, never a zero', () => {
    const chart = leadChart(
      day({
        '0600': 'summarised',
        '0700': 'not_summarised',
        '0800': 'not_priced',
        '0900': 'waiting_again',
        '1000': 'running_again',
        '1100': 'summarised',
        '1200': 'summarised',
      }),
    );
    expect(chart.columns.map((item) => [item.slot, item.kind, item.gapLabel])).toEqual([
      ['0600', 'priced', null],
      ['0700', 'not_computed', 'not computed yet'],
      ['0800', 'not_priced', 'not priced'],
      ['0900', 'waiting', '○ waiting'],
      ['1000', 'running', '● running again'],
      ['1100', 'no_ride', null],
      ['1200', 'priced', null],
    ]);
    for (const slot of ['0700', '0800', '0900', '1000', '1100']) {
      expect(column(chart, slot).meanY).toBeNull();
      expect(column(chart, slot).band).toBeNull();
      expect(column(chart, slot).meanText).toBe('—');
    }
    expect(chart.columns.map((item) => item.selectable)).toEqual([
      true,
      true,
      false,
      false,
      false,
      true,
      true,
    ]);
    expect(chart.columns.map((item) => item.demandText)).toEqual([
      '100%',
      '150%',
      '100%',
      '100%',
      '100%',
      '100%',
      '100%',
    ]);
  });

  it('draws a step from each slot with a mean to the next, none across a gap, and a riser only between two means', () => {
    const chart = leadChart(FULL);
    expect(chart.columns.map((item) => item.segment)).toEqual([
      true,
      true,
      true,
      false,
      true,
      false,
      false,
    ]);
    expect(column(chart, '0600').riser).toBeNull();
    expect(column(chart, '0700').riser).toEqual({
      from: column(chart, '0600').meanY,
      to: column(chart, '0700').meanY,
    });
    expect(column(chart, '1000').riser).toBeNull();
    expect(column(chart, '1100').riser).toBeNull();
    // The axis holds every price and the flat price: 0.50 to 2.00 here.
    expect(chart.ticks.map((tick) => tick.label)).toEqual(['0.50', '1.00', '1.50', '2.00']);
    expect(chart.flatY).toBeCloseTo(((2 - 1) / 1.5) * 100);
    expect(column(chart, '0700').meanY).toBeCloseTo(((2 - 1.5) / 1.5) * 100);
    expect(column(chart, '0700').band).toEqual({
      top: 0,
      bottom: expect.closeTo(((2 - 0.6) / 1.5) * 100) as number,
    });
    expect(column(chart, '0700').meanText).toBe('1.50');
  });

  it('draws the last slot as a dot with "{time} only", and no last-slot text for a migrated version', () => {
    const chart = leadChart(FULL);
    expect(column(chart, '1200')).toMatchObject({
      dot: true,
      segment: false,
      onlyLabel: '12:00 only',
    });
    expect(chart.columns.filter((item) => item.dot)).toHaveLength(1);
    const migrated = leadChart(day({ '0830': 'summarised' }, { origin: 'one_period' }));
    expect(column(migrated, '0830')).toMatchObject({ dot: true, onlyLabel: null });
  });

  it('draws a last slot without a mean as a gap, with no dot', () => {
    const chart = leadChart(day({ '0600': 'summarised', '0700': 'not_priced' }));
    expect(column(chart, '0700')).toMatchObject({
      dot: false,
      onlyLabel: null,
      kind: 'not_priced',
    });
  });
});

describe('the selected slot', () => {
  it('is the link slot when it names a priced slot, else the first summarised, else the first priced', () => {
    expect(selectedSlot(FULL.slots, '0800')).toBe('0800');
    expect(selectedSlot(FULL.slots, '0900')).toBe('0600');
    expect(selectedSlot(FULL.slots, 'nope')).toBe('0600');
    expect(selectedSlot(FULL.slots, null)).toBe('0600');
    const later = day({ '0600': 'not_summarised', '0700': 'summarised' });
    expect(selectedSlot(later.slots, null)).toBe('0700');
    expect(selectedSlot(later.slots, '0600')).toBe('0600');
    const none = day({ '0600': 'not_priced', '0700': 'not_summarised', '0800': 'not_summarised' });
    expect(selectedSlot(none.slots, null)).toBe('0700');
    expect(selectedSlot(day({ '0600': 'not_priced' }).slots, null)).toBeNull();
  });
});

describe('the slot detail line', () => {
  it('names the selected slot with its mean, its lowest and its highest option', () => {
    expect(slotDetailLine(FULL, '0700')).toBe(
      '07:00 · Mean 1.50 · bike leg 1.6 km · trip 5.3 km · Lowest 0.60 · hub H4 → hub H9 · bike 0.8 km · trip 3.4 km · 160 options at this price · Highest 2.00 · hub H12 → hub H31 · Tram 12, then bike 2.4 km · trip 6.8 km',
    );
  });

  it('reads "{slot} · not computed yet" for a slot without a summary, and the mean "—" without a bike ride', () => {
    const mixed = day({ '0600': 'not_summarised', '1100': 'summarised' });
    expect(slotDetailLine(mixed, '0600')).toBe('06:00 · not computed yet');
    expect(slotDetailLine(mixed, '1100')).toBe('11:00 · Mean —');
    expect(slotDetailLine(mixed, null)).toBeNull();
    expect(slotDetailLine(mixed, '2300')).toBeNull();
  });
});

describe('the caption', () => {
  it('names the last slot, and leaves the last-slot text out for a migrated version', () => {
    expect(dayCaption(FULL)).toBe(
      'Each price holds from its slot to the next; the 12:00 slot covers departures at 12:00 only. Select a slot for its lowest and highest option; open it to see its results per time slot.',
    );
    expect(dayCaption(day({ '0830': 'summarised' }, { origin: 'one_period' }))).toBe(
      'Each price holds from its slot to the next. Select a slot for its lowest and highest option; open it to see its results per time slot.',
    );
  });
});

describe('the modal split per slot', () => {
  const withChanges = (base: Day): Day => ({
    ...base,
    dayFigures: {
      runs: 5,
      ruleName: 'balanced-score v1',
      meanBikePrice: { ...opt(1, 'chf_per_bike_leg'), runs: 5 },
      meanBikeLegDistance: { ...opt(1600, 'm'), runs: 5 },
      meanTripDistance: { ...opt(5300, 'm'), runs: 5 },
      lowest: {
        price: { ...opt(0.6, 'chf'), runs: 5 },
        slot: null,
        atLowestAllowed: true,
        option: null,
        floor: null,
      },
      highest: {
        price: { ...opt(2, 'chf'), runs: 5 },
        slot: null,
        option: null,
        otherOptionsAtPrice: null,
      },
      carShareChange: { ...opt(-3.5, 'points'), runs: 5 },
      modalSplitModel: { carShare: { ...opt(0.375, 'share'), runs: 5 } },
      modalSplitFlat: { carShare: { ...opt(0.41, 'share'), runs: 5 } },
      profit: {
        model: { ...opt(1, 'chf'), runs: 5 },
        flat: { ...opt(1, 'chf'), runs: 5 },
        change: { ...opt(0, 'chf'), runs: 5 },
      },
      slots: [
        { slot: '0600', carShareChange: opt(-4.2, 'points') },
        { slot: '0700', carShareChange: opt(0.04, 'points') },
        { slot: '0800', carShareChange: opt(1.25, 'points') },
      ],
    },
  });

  it('derives each scheme shares from the stored travellers per mode', () => {
    const shares = derivedModeShares(summary(1), 'model_prices');
    expect(shares).toEqual({ ptBike: 25, ptOnly: 37.5, car: 37.5 });
    expect(derivedModeShares(summary(1), 'flat')).toEqual({ ptBike: 21.5, ptOnly: 37.5, car: 41 });
    expect(derivedModeShares(null, 'flat')).toBeNull();
    expect(
      derivedModeShares({ numbers: {}, lowestOption: null, highestOption: null }, 'flat'),
    ).toBeNull();
  });

  it('pairs the flat and the model bars per slot with the change in car share, and a gap for a slot not priced', () => {
    const columns = modalSplitColumns(withChanges(FULL));
    expect(columns.map((item) => [item.slot, item.kind, item.gapLabel, item.changeText])).toEqual([
      ['0600', 'priced', null, '−4.2'],
      ['0700', 'priced', null, '0.0'],
      ['0800', 'priced', null, '+1.3'],
      ['0900', 'not_priced', 'not priced', null],
      ['1000', 'priced', null, null],
      ['1100', 'no_ride', null, null],
      ['1200', 'priced', null, null],
    ]);
    expect(columns[0]?.model).toEqual({ ptBike: 25, ptOnly: 37.5, car: 37.5 });
    expect(columns[3]?.model).toBeNull();
    expect(columns[3]?.flat).toBeNull();
  });
});

describe('the Tables', () => {
  it('lists each slot of the lead chart with its demand, mean, lowest, highest and the flat price', () => {
    expect(leadTableRows(FULL).slice(0, 4)).toEqual([
      ['06:00', '100%', '1.00', '0.60', '2.00', '1.00'],
      ['07:00', '150%', '1.50', '0.60', '2.00', '1.00'],
      ['08:00', '100%', '1.25', '0.60', '2.00', '1.00'],
      ['09:00', '100%', 'not priced', '', '', '1.00'],
    ]);
    expect(leadTableRows(FULL)[5]).toEqual(['11:00', '100%', '—', '—', '—', '1.00']);
  });

  it('lists each slot of the modal split with the three shares of each bar and the change', () => {
    const rows = modalTableRows(FULL);
    expect(rows[0]).toEqual([
      '06:00',
      '21.5 %',
      '37.5 %',
      '41.0 %',
      '25.0 %',
      '37.5 %',
      '37.5 %',
      '—',
    ]);
    expect(rows[3]).toEqual(['09:00', 'not priced', '', '', '', '', '', '']);
  });
});
