import { describe, expect, it } from 'vitest';
import type { Board, BoardDecision } from './play-bundle';
import {
  DRAWN_ORDER,
  GREYED_D1_OPTION,
  boardState,
  cellFor,
  greyedDecisions,
  isD1Greyed,
  planEntries,
  resolveOptions,
  shownDecisions,
} from './play-board';

const RIDE_COST = 0.6;

const decision = (id: string, options: readonly [string, number][]): BoardDecision => ({
  id,
  labelKey: `board.${id}`,
  options: options.map(([option, value]) => ({ id: option, value })),
});

const D1 = decision('d1', [
  ['0', 0],
  ['0p5', 0.5],
  ['8', 8],
]);
const D2 = decision('d2', [
  ['0', 0],
  ['0p5', 0.5],
  ['1', 1],
]);
const D3 = decision('d3', [
  ['no', 0],
  ['yes', 0.5],
]);
const D4 = decision('d4', [
  ['1', 1],
  ['3', 3],
  ['10', 10],
]);

/** Every combination of the decisions, each a cell named as the sample bundle names its days. */
function fullBoard(decisions: readonly BoardDecision[]): Board {
  let combos: Record<string, string>[] = [{}];
  for (const item of decisions) {
    combos = combos.flatMap((combo) =>
      item.options.map((option) => ({ ...combo, [item.id]: option.id })),
    );
  }
  return {
    decisions,
    cells: combos.map((options) => ({
      dayId: Object.entries(options)
        .map(([id, option]) => `${id}-${option}`)
        .join('_'),
      options,
    })),
  };
}

const SAMPLE = fullBoard([D1, D2, D3, D4]);

describe('shownDecisions', () => {
  it('draws D2, D1, D3, D4 whatever the manifest order', () => {
    expect(DRAWN_ORDER).toEqual(['d2', 'd1', 'd3', 'd4', 'd5']);
    expect(shownDecisions(SAMPLE).map((item) => item.id)).toEqual(['d2', 'd1', 'd3', 'd4']);
  });

  it('leaves out a decision the manifest does not hold, and draws D5 last of the known ones', () => {
    const D5 = decision('d5', [
      ['today', 0],
      ['more', 1.5],
    ]);
    const other = decision('dx', [['a', 1]]);
    const board: Board = { decisions: [other, D5, D4, D2, D1], cells: [] };

    expect(shownDecisions(board).map((item) => item.id)).toEqual(['d2', 'd1', 'd4', 'd5', 'dx']);
  });
});

describe('isD1Greyed', () => {
  it('greys D1 when the lowest price chosen is not below the cost of a ride', () => {
    expect(isD1Greyed(SAMPLE, { d2: '1' }, RIDE_COST)).toBe(true);
    expect(isD1Greyed(SAMPLE, { d2: '0p5' }, RIDE_COST)).toBe(false);
    expect(isD1Greyed(SAMPLE, { d2: '0' }, RIDE_COST)).toBe(false);
    expect(isD1Greyed(SAMPLE, {}, RIDE_COST)).toBe(false);
    expect(isD1Greyed(SAMPLE, { d2: '1' }, 1)).toBe(true);
  });

  it('never greys without a ride cost, a D1 or a known D2 option', () => {
    expect(isD1Greyed(SAMPLE, { d2: '1' }, null)).toBe(false);
    expect(isD1Greyed(fullBoard([D2, D3]), { d2: '1' }, RIDE_COST)).toBe(false);
    expect(isD1Greyed(SAMPLE, { d2: 'x' }, RIDE_COST)).toBe(false);
    expect(isD1Greyed(fullBoard([D1, D3]), { d2: '1' }, RIDE_COST)).toBe(false);
  });
});

describe('greyedDecisions (fix list item 5)', () => {
  it('names D1 while it is greyed, and nothing otherwise', () => {
    expect(greyedDecisions(SAMPLE, { d2: '1' }, RIDE_COST)).toEqual(['d1']);
    expect(greyedDecisions(SAMPLE, { d2: '0p5' }, RIDE_COST)).toEqual([]);
    expect(greyedDecisions(SAMPLE, { d2: '1' }, null)).toEqual([]);
  });
});

describe('greyed D1 picks its cell', () => {
  it(`uses D1 option ${GREYED_D1_OPTION} for each D3 × D4 combination`, () => {
    expect(GREYED_D1_OPTION).toBe('0');
    for (const d3 of D3.options) {
      for (const d4 of D4.options) {
        const decisions = { d2: '1', d3: d3.id, d4: d4.id };
        const resolved = resolveOptions(SAMPLE, decisions, RIDE_COST);

        expect(resolved).toEqual({ d1: '0', d2: '1', d3: d3.id, d4: d4.id });
        expect(boardState(SAMPLE, decisions, 25, RIDE_COST)).toEqual({
          kind: 'ready',
          dayId: `d1-0_d2-1_d3-${d3.id}_d4-${d4.id}`,
        });
      }
    }
  });

  it('ignores a stored D1 choice while greyed, and uses it again once D2 is lowered', () => {
    const greyed = { d1: '8', d2: '1', d3: 'yes', d4: '3' };
    expect(resolveOptions(SAMPLE, greyed, RIDE_COST)).toMatchObject({ d1: '0' });
    expect(boardState(SAMPLE, greyed, 25, RIDE_COST)).toEqual({
      kind: 'ready',
      dayId: 'd1-0_d2-1_d3-yes_d4-3',
    });

    const lowered = { ...greyed, d2: '0p5' };
    expect(resolveOptions(SAMPLE, lowered, RIDE_COST)).toMatchObject({ d1: '8' });
    expect(boardState(SAMPLE, lowered, 25, RIDE_COST)).toEqual({
      kind: 'ready',
      dayId: 'd1-8_d2-0p5_d3-yes_d4-3',
    });
  });

  it('treats the combination as absent when D1 has no option 0', () => {
    const d1WithoutZero = decision('d1', [
      ['0p5', 0.5],
      ['8', 8],
    ]);
    const board = fullBoard([d1WithoutZero, D2, D3, D4]);

    expect(boardState(board, { d2: '1', d3: 'no', d4: '1' }, 25, RIDE_COST)).toEqual({
      kind: 'missing-cell',
    });
  });

  it('shows no option for a greyed D1 in the plan', () => {
    expect(planEntries(SAMPLE, { d1: '8', d2: '1', d4: '3' }, RIDE_COST)).toEqual([
      { id: 'd2', option: '1', greyed: false },
      { id: 'd1', option: null, greyed: true },
      { id: 'd3', option: null, greyed: false },
      { id: 'd4', option: '3', greyed: false },
    ]);
    expect(planEntries(SAMPLE, { d1: '8', d2: '0' }, RIDE_COST)[1]).toEqual({
      id: 'd1',
      option: '8',
      greyed: false,
    });
  });
});

describe('missing cell', () => {
  it('stays without a day when the resolved combination has no cell', () => {
    const board: Board = {
      decisions: SAMPLE.decisions,
      cells: SAMPLE.cells.filter((cell) => cell.dayId !== 'd1-0p5_d2-0_d3-no_d4-1'),
    };
    const decisions = { d1: '0p5', d2: '0', d3: 'no', d4: '1' };

    expect(cellFor(board, { d1: '0p5', d2: '0', d3: 'no', d4: '1' })).toBeNull();
    expect(boardState(board, decisions, 25, RIDE_COST)).toEqual({ kind: 'missing-cell' });
    // Missing before the prediction too: the sentence names the decisions, not P-1.
    expect(boardState(board, decisions, undefined, RIDE_COST)).toEqual({ kind: 'missing-cell' });
  });

  it('finds no cell for an option the board does not have, nor for a cell of other decisions', () => {
    expect(cellFor(SAMPLE, { d1: '9', d2: '0', d3: 'no', d4: '1' })).toBeNull();
    expect(cellFor(SAMPLE, { d1: '0', d2: '0', d3: 'no' })).toBeNull();
    const extra: Board = {
      decisions: [D1],
      cells: [{ dayId: 'x', options: { d1: '0', d2: '0' } }],
    };
    expect(cellFor(extra, { d1: '0' })).toBeNull();
  });
});

describe('day id from cells', () => {
  it('reads the day id of the cell, never builds it from the decisions', () => {
    const board: Board = {
      decisions: [D2, D3],
      cells: [
        { dayId: 'x-17', options: { d2: '0', d3: 'no' } },
        { dayId: 'evening-run-3', options: { d2: '1', d3: 'yes' } },
      ],
    };

    expect(boardState(board, { d2: '0', d3: 'no' }, 0, RIDE_COST)).toEqual({
      kind: 'ready',
      dayId: 'x-17',
    });
    expect(cellFor(board, { d2: '1', d3: 'yes' })?.dayId).toBe('evening-run-3');
  });
});

describe('boardState', () => {
  it('is incomplete while a shown decision has no option, or before P-1', () => {
    expect(boardState(SAMPLE, {}, 25, RIDE_COST)).toEqual({ kind: 'incomplete' });
    expect(boardState(SAMPLE, { d1: '0', d2: '0', d3: 'no' }, 25, RIDE_COST)).toEqual({
      kind: 'incomplete',
    });
    const all = { d1: '0', d2: '0', d3: 'no', d4: '1' };
    expect(boardState(SAMPLE, all, undefined, RIDE_COST)).toEqual({ kind: 'incomplete' });
    expect(boardState(SAMPLE, all, 'many', RIDE_COST)).toEqual({ kind: 'incomplete' });
    expect(boardState(SAMPLE, all, 0, RIDE_COST)).toEqual({
      kind: 'ready',
      dayId: 'd1-0_d2-0_d3-no_d4-1',
    });
  });

  it('is incomplete on an option the board does not have', () => {
    expect(resolveOptions(SAMPLE, { d1: '0', d2: '0', d3: 'maybe', d4: '1' }, RIDE_COST)).toBe(
      null,
    );
  });

  it('resolves a board without D3 from its own cells, and one with D5', () => {
    const noD3 = fullBoard([D1, D2, D4]);
    expect(boardState(noD3, { d1: '0', d2: '0', d4: '1' }, 10, RIDE_COST)).toEqual({
      kind: 'ready',
      dayId: 'd1-0_d2-0_d4-1',
    });
    const D5 = decision('d5', [
      ['today', 0],
      ['more', 1.5],
    ]);
    const withD5 = fullBoard([D1, D2, D3, D4, D5]);
    const four = { d1: '0', d2: '0', d3: 'no', d4: '1' };
    expect(boardState(withD5, four, 10, RIDE_COST)).toEqual({ kind: 'incomplete' });
    expect(boardState(withD5, { ...four, d5: 'more' }, 10, RIDE_COST)).toEqual({
      kind: 'ready',
      dayId: 'd1-0_d2-0_d3-no_d4-1_d5-more',
    });
  });
});
