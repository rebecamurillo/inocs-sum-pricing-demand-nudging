import { describe, expect, it } from 'vitest';
import type { OptionalNumber } from './day';
import {
  HUB_PAIR_SLOT_LOADING,
  NO_BIKE_OPTION,
  hubPairSlotError,
  hubPairSlotHeadings,
  hubPairSlotLabel,
  hubPairSlotRows,
  type HubPairSlotPrices,
} from './hub-pair-slot-table';
import { nextSort, sortRows } from './hub-pair-table';

const price = (value: number | null): OptionalNumber => ({
  value,
  unit: 'chf_per_bike_leg',
  source: 'derived',
  group: 'advanced',
});

const PRICES: HubPairSlotPrices = {
  slots: ['0600', '0700', '0800'],
  pairs: [
    {
      origin: { id: 'H12', name: 'Cornavin' },
      destination: { id: 'H31', name: 'Carouge' },
      cells: [
        { slot: '0600', state: 'priced', meanBikePrice: price(1.2) },
        { slot: '0700', state: 'not_priced', meanBikePrice: null },
        { slot: '0800', state: 'priced', meanBikePrice: price(0.9) },
      ],
    },
    {
      origin: { id: 'H4', name: 'Bel-Air' },
      destination: { id: 'H9', name: 'Plainpalais' },
      cells: [
        { slot: '0600', state: 'no_bike_option', meanBikePrice: null },
        { slot: '0700', state: 'not_priced', meanBikePrice: null },
        { slot: '0800', state: 'priced', meanBikePrice: price(1.456) },
      ],
    },
    {
      origin: { id: 'H9', name: 'Plainpalais' },
      destination: { id: 'H4', name: 'Bel-Air' },
      cells: [
        { slot: '0600', state: 'priced', meanBikePrice: price(0.6) },
        { slot: '0700', state: 'not_priced', meanBikePrice: null },
        { slot: '0800', state: 'priced', meanBikePrice: price(null) },
      ],
    },
  ],
};

describe('the hub pair × slot table', () => {
  it('labels a row "hub {a} {name} → hub {b} {name}" and heads one column per slot by its time', () => {
    expect(
      hubPairSlotLabel({
        origin: { id: 'H12', name: 'Cornavin' },
        destination: { id: 'H31', name: 'Carouge' },
      }),
    ).toBe('hub H12 Cornavin → hub H31 Carouge');
    expect(hubPairSlotHeadings(PRICES)).toEqual([
      { column: 'label', text: 'Hub pair' },
      { column: '0600', text: '06:00' },
      { column: '0700', text: '07:00' },
      { column: '0800', text: '08:00' },
    ]);
  });

  it('reads the mean bike price, "not priced", "no bike option", and "—" for a priced cell with no mean', () => {
    expect(NO_BIKE_OPTION).toBe('no bike option');
    const rows = hubPairSlotRows(PRICES);
    expect(rows.map((row) => [row.label, ...row.cells.map((item) => item.text)])).toEqual([
      ['hub H12 Cornavin → hub H31 Carouge', '1.20', 'not priced', '0.90'],
      ['hub H4 Bel-Air → hub H9 Plainpalais', 'no bike option', 'not priced', '1.46'],
      ['hub H9 Plainpalais → hub H4 Bel-Air', '0.60', 'not priced', '—'],
    ]);
    expect(rows.map((row) => row.key)).toEqual(['H12>H31', 'H4>H9', 'H9>H4']);
  });

  it('reads "—" for a slot a pair has no cell for', () => {
    const rows = hubPairSlotRows({ ...PRICES, slots: [...PRICES.slots, '0900'] });
    expect(rows[0]?.cells.map((item) => item.text)).toEqual(['1.20', 'not priced', '0.90', '—']);
  });

  it('sorts by the row label and by a slot column with the generic sortRows and nextSort, cells without a price last', () => {
    const rows = hubPairSlotRows(PRICES);
    const byLabel = nextSort(null, 'label');
    expect(sortRows(rows, byLabel.column, byLabel.direction).map((row) => row.key)).toEqual([
      'H12>H31',
      'H4>H9',
      'H9>H4',
    ]);
    const labelDown = nextSort(byLabel, 'label');
    expect(labelDown.direction).toBe('desc');
    expect(sortRows(rows, labelDown.column, labelDown.direction).map((row) => row.key)).toEqual([
      'H9>H4',
      'H4>H9',
      'H12>H31',
    ]);
    expect(sortRows(rows, '0600', 'asc').map((row) => row.key)).toEqual([
      'H9>H4',
      'H12>H31',
      'H4>H9',
    ]);
    expect(sortRows(rows, '0600', 'desc').map((row) => row.key)).toEqual([
      'H12>H31',
      'H9>H4',
      'H4>H9',
    ]);
    expect(sortRows(rows, '0800', 'desc').map((row) => row.key)).toEqual([
      'H4>H9',
      'H12>H31',
      'H9>H4',
    ]);
  });

  it('words its loading and error lines', () => {
    expect(HUB_PAIR_SLOT_LOADING).toBe('Reading the mean bike price per hub pair and slot.');
    expect(hubPairSlotError('no stored result')).toBe(
      'Mean bike price per hub pair and slot could not be read: no stored result.',
    );
  });
});
