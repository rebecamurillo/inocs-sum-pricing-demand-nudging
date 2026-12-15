import { describe, expect, it } from 'vitest';
import {
  identicalPair,
  topPairDifferences,
  type PairDifference,
  comparisonColumns,
  initialLetters,
  olderRuleOf,
  packageSourceHashes,
  pricedVersions,
  versionsWithoutSlot,
  type Comparison,
  type ComparedVersion,
  type FlatReference,
} from './comparison';
import type { ResultNumber } from './pricing-result';

const version = (letter: string, over: Partial<ComparedVersion> = {}): ComparedVersion => ({
  id: `geneva-3km.v1.${letter}`,
  letter,
  name: `Version ${letter}`,
  origin: 'day',
  date: '2025-03-10',
  every: 60,
  goals: {},
  slotPresent: true,
  slotState: 'priced',
  levelPercent: 100,
  nearestSlots: { before: null, after: null },
  dayLine: [],
  flatReference: 'flat-1',
  packageCommit: 'abcdef0123',
  packageFingerprint: 'fp',
  simulations: [
    { priceScheme: 'model_prices', ruleCurrent: true, ruleVersion: 1 },
    { priceScheme: 'flat', ruleCurrent: true, ruleVersion: 1 },
  ],
  solveKey: `solve-${letter}`,
  ...over,
});

const flat = (id: string, letters: string[]): FlatReference => ({
  id,
  letters,
  flatPrice: 1,
  fare: 2,
  parkingFee: 2.8,
  costBike: 0.6,
  ruleCurrent: true,
  ruleVersion: 1,
});

const comparison = (over: Partial<Comparison>): Comparison => ({
  instanceVersion: { id: 'geneva-3km.v1', name: 'Geneva 3 km v1' },
  slot: '0830',
  date: '2025-03-10',
  slotDefaulted: false,
  versions: [],
  flatReferences: [],
  groups: [],
  identicalSolves: [],
  pairDifferences: { a: 'B', b: 'C', pairs: [] },
  hubDifferences: [],
  ...over,
});

describe('the columns of a comparison', () => {
  it('puts each flat column first, then the versions it serves', () => {
    const columns = comparisonColumns(
      comparison({
        versions: [
          version('A', { flatReference: 'f1' }),
          version('B', { flatReference: 'f2' }),
          version('C', { flatReference: 'f1' }),
        ],
        flatReferences: [flat('f1', ['A', 'C']), flat('f2', ['B'])],
      }),
    );
    expect(
      columns.map((column) =>
        column.kind === 'flat' ? `flat ${column.reference.id}` : column.version.letter,
      ),
    ).toEqual(['flat f1', 'A', 'C', 'flat f2', 'B']);
  });

  it('gives a column only to the versions priced at the slot', () => {
    const found = comparison({
      versions: [
        version('A', { flatReference: 'f1' }),
        version('B', { slotPresent: false, slotState: null, flatReference: null }),
        version('C', { slotState: 'not_priced', flatReference: null }),
      ],
      flatReferences: [flat('f1', ['A'])],
    });
    expect(
      comparisonColumns(found).map((column) =>
        column.kind === 'flat' ? `flat ${column.reference.id}` : column.version.letter,
      ),
    ).toEqual(['flat f1', 'A']);
    expect(pricedVersions(found).map((item) => item.letter)).toEqual(['A']);
    expect(versionsWithoutSlot(found).map((item) => item.letter)).toEqual(['B', 'C']);
  });
});

describe('the letters ticked when L-4 opens', () => {
  it('takes the first four finished letters in letter order', () => {
    expect(initialLetters(['C', 'A', 'B', 'E', 'D'], null)).toEqual(['A', 'B', 'C', 'D']);
    expect(initialLetters(['A', 'B', 'C'], 'B')).toEqual(['A', 'B', 'C']);
  });

  it('gives the open version the fourth place when it is not among the first four', () => {
    expect(initialLetters(['A', 'B', 'C', 'D', 'E'], 'E')).toEqual(['A', 'B', 'C', 'E']);
  });

  it('ignores an open letter that is not finished', () => {
    expect(initialLetters(['A', 'B', 'C', 'D', 'E'], 'Z')).toEqual(['A', 'B', 'C', 'D']);
  });
});

describe('what the notices read', () => {
  it('lists the distinct package fingerprints in letter order, eight characters each', () => {
    const found = comparison({
      versions: [
        version('A', { packageFingerprint: '11111111aaaa' }),
        version('B', { packageFingerprint: '22222222bbbb' }),
        version('C', { packageFingerprint: '11111111aaaa' }),
      ],
    });
    expect(packageSourceHashes(found)).toEqual(['11111111', '22222222']);
  });

  it('finds two source hashes when one commit ran different sources', () => {
    const found = comparison({
      versions: [
        version('A', { packageCommit: 'abcdef0123', packageFingerprint: '11111111aaaa' }),
        version('B', { packageCommit: 'abcdef0123', packageFingerprint: '22222222bbbb' }),
      ],
    });
    expect(packageSourceHashes(found)).toEqual(['11111111', '22222222']);
  });

  it('finds two source hashes when no commit was recorded', () => {
    const found = comparison({
      versions: [
        version('A', { packageCommit: null, packageFingerprint: '11111111aaaa' }),
        version('B', { packageCommit: null, packageFingerprint: '22222222bbbb' }),
      ],
    });
    expect(packageSourceHashes(found)).toEqual(['11111111', '22222222']);
  });

  it('finds one source hash when the commits differ and the fingerprint is the same', () => {
    const found = comparison({
      versions: [
        version('A', { packageCommit: '1111111aaaa', packageFingerprint: '11111111aaaa' }),
        version('B', { packageCommit: '2222222bbbb', packageFingerprint: '11111111aaaa' }),
      ],
    });
    expect(packageSourceHashes(found)).toEqual(['11111111']);
  });

  it('leaves out a version without a fingerprint', () => {
    const found = comparison({
      versions: [
        version('A', { packageFingerprint: '11111111aaaa' }),
        version('B', { slotState: 'not_priced', packageFingerprint: null }),
        version('C', { packageFingerprint: '' }),
      ],
    });
    expect(packageSourceHashes(found)).toEqual(['11111111']);
  });

  it('keeps two fingerprints that start with the same eight characters apart', () => {
    const found = comparison({
      versions: [
        version('A', { packageFingerprint: '11111111aaaa' }),
        version('B', { packageFingerprint: '11111111bbbb' }),
      ],
    });
    expect(packageSourceHashes(found)).toEqual(['11111111', '11111111']);
  });

  it('finds the rule version of an older simulation', () => {
    expect(olderRuleOf(version('A'))).toBeNull();
    expect(
      olderRuleOf(
        version('A', {
          simulations: [{ priceScheme: 'flat', ruleCurrent: false, ruleVersion: 1 }],
        }),
      ),
    ).toBe(1);
  });
});

const num = (value: number): ResultNumber => ({
  value,
  unit: 'chf',
  source: 'derived',
  group: 'headline',
});
const pairOf = (at: number): PairDifference => ({
  originHub: `H${String(at)}`,
  destinationHub: 'H9',
  meanPriceA: num(1),
  meanPriceB: num(1.5),
  priceDifference: num(0.5),
  travellersA: num(10),
  travellersB: num(12),
  travellersDifference: num(2),
});

describe('the difference table', () => {
  it('lists the first ten hub pairs in the API order', () => {
    const pairs = Array.from({ length: 12 }, (_, at) => pairOf(at));
    const found = topPairDifferences(comparison({ pairDifferences: { a: 'B', b: 'C', pairs } }));
    expect(found.map((pair) => pair.originHub)).toEqual(pairs.slice(0, 10).map((p) => p.originHub));
    expect(
      topPairDifferences(comparison({ pairDifferences: { a: 'B', b: 'C', pairs } }), 3),
    ).toHaveLength(3);
  });
});

describe('versions with the same solve', () => {
  it('takes the group holding both compared versions, in letter order', () => {
    expect(
      identicalPair(
        comparison({
          pairDifferences: { a: 'B', b: 'D', pairs: [] },
          identicalSolves: [
            ['A', 'C'],
            ['B', 'D'],
          ],
        }),
      ),
    ).toEqual({ letters: ['B', 'D'], coversAB: true });
  });

  it('falls back to the first two letters of the first group when it does not hold both', () => {
    expect(identicalPair(comparison({ identicalSolves: [['A', 'B', 'D']] }))).toEqual({
      letters: ['A', 'B'],
      coversAB: false,
    });
  });

  it('is null when no versions share a solve', () => {
    expect(identicalPair(comparison({}))).toBeNull();
  });
});

describe('fewer than two versions priced at the slot', () => {
  it('finds no pair of identical versions without the letters a and b', () => {
    const found = comparison({
      identicalSolves: [],
      pairDifferences: { a: null, b: null, pairs: [] },
    });
    expect(identicalPair(found)).toBeNull();
    expect(identicalPair({ ...found, identicalSolves: [['A', 'B']] })).toEqual({
      letters: ['A', 'B'],
      coversAB: false,
    });
  });
});
