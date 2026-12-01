import { describe, expect, it } from 'vitest';
import { metricRows } from './package-metrics-text';
import type { PackageMetric } from './pricing-result';

const metric = (name: string, value: number | null, unit: string): PackageMetric => ({
  name,
  number: value === null ? null : { value, unit, source: 'package_summary', group: 'advanced' },
});
const value = (number: number | null, unit: string) =>
  metricRows([metric('Revenue', number, unit)])[0]?.value;

describe('metricRows', () => {
  it('keeps the names and the order it is given', () => {
    const rows = metricRows([metric('z_max', 1, 'chf'), metric('Revenue', 2, 'package_money')]);

    expect(rows.map((row) => row.name)).toEqual(['z_max', 'Revenue']);
  });

  it('groups thousands and gives each unit its decimals', () => {
    expect(value(94631.28, 'package_money')).toBe('94 631.28');
    expect(value(20149, 'hub_pairs')).toBe('20 149');
    expect(value(0.7574297, 'chf_per_bike_leg')).toBe('0.757');
    expect(value(0.0232559, 'ratio')).toBe('0.0233');
    expect(value(4.46229, 'minutes')).toBe('4.46');
  });

  it('keeps the sign, writes no minus zero, carries a rounding and shows no value as a dash', () => {
    expect(value(-353.77, 'package_money')).toBe('-353.77');
    expect(value(-0.0000001, 'chf')).toBe('0.00');
    expect(value(999.999, 'chf')).toBe('1 000.00');
    expect(value(0, 'chf')).toBe('0.00');
    expect(value(null, 'chf')).toBe('—');
  });

  it('shows a metric it does not know, without a meaning', () => {
    expect(metricRows([metric('New', 1, 'other')])).toEqual([
      { name: 'New', value: '1.00', meaning: '' },
    ]);
  });
});
