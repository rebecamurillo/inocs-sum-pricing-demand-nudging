import { describe, expect, it } from 'vitest';
import { dayRows, goalRows, levelRows } from './run-parameters-text';

const goals = {
  cost_bike_chf: 0.6,
  lowest_price_chf: 0.6,
  ridership_weight: 8,
  station_balance_weight: 0.5,
  pt_fare_chf: 2,
  car_parking_fee_chf: 2.8,
  max_displayed_options: 10,
  flat_price_per_ride_chf: 1,
};

describe('run parameters', () => {
  it('reads the day as entered, and a day without a date as not set', () => {
    expect(dayRows({ date: '2025-03-10', from: '0600', to: '0900', every: 60 })).toEqual([
      { label: 'Date', value: 'Mon 10 Mar 2025' },
      { label: 'From', value: '06:00' },
      { label: 'To', value: '09:00' },
      { label: 'Every', value: '1 h' },
    ]);
    expect(dayRows({ date: null, from: '0600', to: '0900', every: 30 })[0]).toEqual({
      label: 'Date',
      value: 'not set',
    });
  });

  it('reads every goal in the form order with its unit, the fixed profit weight after the station balance', () => {
    expect(goalRows(goals)).toEqual([
      { label: 'Cost of one ride for the operator', value: '0.60 CHF' },
      { label: 'Lowest price of a ride', value: '0.60 CHF' },
      { label: 'Ridership', value: '8.0' },
      { label: 'Station balance', value: '0.5' },
      { label: 'Profit', value: '1 · fixed' },
      { label: 'Public transport fare, CHF', value: '2.00' },
      { label: 'Car parking fee, CHF', value: '2.80' },
      { label: 'Bike options shown per hub pair', value: '10' },
      { label: 'Flat price for the comparison, CHF per ride', value: '1.00' },
    ]);
  });

  it('reads each slot with its level, in slot order', () => {
    expect(
      levelRows([
        { slot: '0600', level: 100 },
        { slot: '0700', level: 150 },
      ]),
    ).toEqual(['06:00 · 100%', '07:00 · 150%']);
  });
});
