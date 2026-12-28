import { describe, expect, it } from 'vitest';
import {
  compareRoute,
  dayRoute,
  parseRoute,
  serialiseAppRoute,
  serialiseRoute,
  travellerRoute,
  type LabRoute,
} from './route';

const instance = { instanceId: 'geneva-3km', version: 2 };

const valid: readonly [string, LabRoute][] = [
  ['#/lab', { kind: 'lab', period: null }],
  ['#/lab/geneva-3km.v2', { kind: 'instance', instance, period: null }],
  ['#/lab/geneva-3km.v2/pricing/B', { kind: 'pricing', instance, letter: 'B', period: null }],
  ['#/lab/geneva-3km.v2/result/AB', { kind: 'result', instance, letter: 'AB', period: null }],
  ['#/lab/geneva-3km.v2/day/C', { kind: 'day', instance, letter: 'C', period: null }],
  [
    '#/lab/geneva-3km.v2/compare/A,B,C',
    { kind: 'compare', instance, letters: ['A', 'B', 'C'], period: null },
  ],
  ['#/lab/traveller/geneva-3km.v2/B', { kind: 'traveller', instance, letter: 'B', period: null }],
];

describe('parseRoute and serialiseRoute', () => {
  it.each(valid)('%s round-trips', (hash, route) => {
    expect(parseRoute(hash)).toEqual(route);
    expect(serialiseRoute(route)).toBe(hash);
  });

  it.each(valid)('%s keeps an optional period', (hash, route) => {
    const withPeriod = `${hash}?period=mon-08:00`;
    expect(parseRoute(withPeriod)).toEqual({ ...route, period: 'mon-08:00' });
    expect(serialiseRoute(parseRoute(withPeriod) as LabRoute)).toBe(withPeriod);
  });

  it.each([
    '#/lab/',
    '#/lab/geneva-3km',
    '#/lab/geneva-3km.v0',
    '#/lab/geneva-3km.v01',
    '#/lab/geneva-3km.v1/pricing/b',
    '#/lab/geneva-3km.v1/compare/A',
    '#/lab/geneva-3km.v1/compare/A,A',
    '#/lab/geneva-3km.v1/compare/A,B,C,D,E',
    '#/lab?other=1',
    '#/lab?period=',
    '#/lab?period=a&period=b',
    '#/lab/geneva-3km.v1/result/A/extra',
    '#/lab/Geneva.v1',
    '#/lab?period=a?period=b',
    '#/lab/geneva-3km.v1/pricing',
    '#/lab/geneva-3km.v1/pricing/b',
    '#/lab/geneva-3km.v1/other/B',
    '#/lab/geneva-3km.v1/compare/a,b',
    '#/lab/traveller',
    '#/lab/traveller/geneva-3km.v1',
    '#/lab/traveller/geneva-3km.v1/b',
    '#/lab/traveller/nope/B',
    '#/lab/traveller/geneva-3km.v1/B/x',
  ])('reads %j as unparsable', (hash) => {
    expect(parseRoute(hash)).toEqual({ kind: 'unparsable' });
  });

  it.each(['', '#', '#/', 'lab', '#/labx', '#/lab-x', '#/unknown/link'])(
    'reads %j as Home',
    (hash) => {
      expect(parseRoute(hash)).toEqual({ kind: 'home' });
    },
  );

  it.each([
    ['#/play', 0],
    ['#/play/3', 3],
  ] as const)('reads %j as Play step %i and writes it back', (hash, step) => {
    const route = parseRoute(hash);
    expect(route).toEqual({ kind: 'play', step });
    if (route.kind === 'play') expect(serialiseAppRoute(route)).toBe(hash);
  });

  it.each(['#/play/6', '#/play/later'])('reads %j as Home, not Play', (hash) => {
    expect(parseRoute(hash)).toEqual({ kind: 'home' });
  });

  it('writes Home as #/ and a Lab route as its Lab hash', () => {
    expect(serialiseAppRoute({ kind: 'home' })).toBe('#/');
    const route = parseRoute('#/lab/geneva-3km.v1/result/B?period=mon-08') as LabRoute;
    expect(serialiseAppRoute(route)).toBe('#/lab/geneva-3km.v1/result/B?period=mon-08');
    expect(serialiseAppRoute({ kind: 'lab', period: null })).toBe('#/lab');
  });
});

describe('the compare route', () => {
  it('writes its letters in letter order, each once, for two to four versions', () => {
    for (const [given, written] of [
      [['B', 'A'], '#/lab/geneva-3km.v2/compare/A,B'],
      [['C', 'A', 'B'], '#/lab/geneva-3km.v2/compare/A,B,C'],
      [['D', 'B', 'C', 'A'], '#/lab/geneva-3km.v2/compare/A,B,C,D'],
      [['B', 'A', 'B'], '#/lab/geneva-3km.v2/compare/A,B'],
    ] as const) {
      expect(serialiseRoute(compareRoute(instance, given, null))).toBe(written);
    }
  });

  it('keeps the period and parses back what it wrote', () => {
    const route = compareRoute(instance, ['C', 'A'], 'monday');
    expect(serialiseRoute(route)).toBe('#/lab/geneva-3km.v2/compare/A,C?period=monday');
    expect(parseRoute(serialiseRoute(route))).toEqual(route);
  });
});

describe('travellerRoute', () => {
  it('builds the link L-5 opens at, with or without a period', () => {
    expect(
      serialiseRoute(travellerRoute({ instanceId: 'geneva-3km', version: 1 }, 'B', null)),
    ).toBe('#/lab/traveller/geneva-3km.v1/B');
    expect(
      serialiseRoute(travellerRoute({ instanceId: 'geneva-3km', version: 1 }, 'C', 'mon-08')),
    ).toBe('#/lab/traveller/geneva-3km.v1/C?period=mon-08');
  });
});

describe('the day route', () => {
  it('parses and writes Results for full day, with and without its slot', () => {
    expect(parseRoute('#/lab/geneva-3km.v1/day/C')).toEqual({
      kind: 'day',
      instance: { instanceId: 'geneva-3km', version: 1 },
      letter: 'C',
      period: null,
    });
    expect(parseRoute('#/lab/geneva-3km.v1/day/C?period=0900')).toEqual({
      kind: 'day',
      instance: { instanceId: 'geneva-3km', version: 1 },
      letter: 'C',
      period: '0900',
    });
    expect(serialiseRoute(dayRoute({ instanceId: 'geneva-3km', version: 1 }, 'C', null))).toBe(
      '#/lab/geneva-3km.v1/day/C',
    );
    expect(serialiseRoute(dayRoute({ instanceId: 'geneva-3km', version: 1 }, 'C', '0900'))).toBe(
      '#/lab/geneva-3km.v1/day/C?period=0900',
    );
  });

  it('reads a day link with a lower-case letter, no letter or an extra segment as unparsable', () => {
    for (const hash of [
      '#/lab/geneva-3km.v1/day',
      '#/lab/geneva-3km.v1/day/c',
      '#/lab/geneva-3km.v1/day/C/x',
    ]) {
      expect(parseRoute(hash)).toEqual({ kind: 'unparsable' });
    }
  });
});
