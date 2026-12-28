import { describe, expect, it } from 'vitest';
import type { Board, Figure, HubPays, PlayDays, PlayWhoPays } from './play-bundle';
import { leverRows, type CompareDay } from './play-compare';
import {
  POLL_CHF,
  REPORT_C4_FLOOR_CHF,
  TOP_PLACES,
  c3Seen,
  c4Seen,
  limitB,
  menuSeen,
  p3DayResult,
  p3Result,
  p3Tone,
  placeSigns,
  places,
  researchGroups,
  ticketDayCells,
  whoPaysDay,
  type HubsDay,
} from './play-debrief';

const sim = (value: number | null): Figure => ({
  value,
  producer: 'simulation',
  rule: 'balanced-score v1',
});

const hub = (name: string, mean: number | null, more: number | null, less: number | null) =>
  ({
    name,
    meanDiffVsFlatChf: sim(mean),
    payMore: sim(more),
    payLess: sim(less),
  }) satisfies HubPays;

const hubs = (entries: Record<string, HubPays>): HubsDay => ({ kind: 'hubs', hubs: entries });

describe('whoPaysDay', () => {
  const whoPays: PlayWhoPays = {
    days: {
      flat: { kind: 'not_separable' },
      mine: hubs({ H1: hub('Cornavin', 0.2, 3, 4) }),
    },
  };

  it("reads the visitor's own day", () => {
    expect(whoPaysDay(whoPays, 'mine')).toBe(whoPays.days.mine);
  });

  it('reads a not separable day, and a day missing from the file as not separable', () => {
    expect(whoPaysDay(whoPays, 'flat')).toEqual({ kind: 'not_separable' });
    expect(whoPaysDay(whoPays, 'other')).toEqual({ kind: 'not_separable' });
    expect(whoPaysDay(whoPays, 'hasOwnProperty')).toEqual({ kind: 'not_separable' });
  });
});

describe('places', () => {
  const day = hubs({
    H1: hub('One', -0.5, 0, 10),
    H2: hub('Two', 0.3, 9, 31),
    H3: hub('Three', 0.1, 6, 22),
    H4: hub('Four', -0.2, 1, 27),
    H5: hub('Five', -0.4, 0, 18),
    H6: hub('Six', -0.3, 2, 25),
    H7: hub('Seven', -0.3, 2, 8),
  });

  it('sorts the hubs by riders, most first, ties by hub id, and keeps five', () => {
    const found = places(day);

    expect(TOP_PLACES).toBe(5);
    expect(found.rows.map((row) => row.id)).toEqual(['H2', 'H3', 'H4', 'H6', 'H5']);
    expect(found.rows[0]).toMatchObject({ name: 'Two', more: 9, less: 31, riders: 40 });
  });

  it('sums the rows shown only', () => {
    const found = places(day);

    expect(found.more).toBe(18);
    expect(found.less).toBe(123);
    expect(found.riders).toBe(141);
  });

  it('breaks ties by hub id and keeps fewer than five when the day has fewer', () => {
    const found = places(hubs({ B: hub('B', 0, 1, 1), A: hub('A', 0, 2, 0) }));

    expect(found.rows.map((row) => row.id)).toEqual(['A', 'B']);
    expect(found.rows).toHaveLength(2);
  });

  it('gives no sum when a shown figure is missing, and puts that hub last', () => {
    const found = places(hubs({ H1: hub('One', 0, null, 3), H2: hub('Two', 0, 1, 1) }));

    expect(found.rows.map((row) => row.id)).toEqual(['H2', 'H1']);
    expect(found.rows[1]?.riders).toBeNull();
    expect(found.more).toBeNull();
    expect(found.riders).toBeNull();
    expect(found.less).toBe(4);
  });
});

describe('p3Result and p3Tone', () => {
  const of = (entries: Record<string, HubPays>) => places(hubs(entries));

  it('gives nobody when no one pays more and some pay less', () => {
    expect(p3Result(of({ H1: hub('One', -0.4, 0, 12) }))).toBe('nobody');
  });

  it('gives everyone when no one pays less and some pay more', () => {
    expect(p3Result(of({ H1: hub('One', 0.4, 12, 0) }))).toBe('everyone');
  });

  it('gives some when both are above zero', () => {
    expect(p3Result(of({ H1: hub('One', 0.4, 2, 0), H2: hub('Two', -0.4, 0, 5) }))).toBe('some');
  });

  it('gives no answer when both are zero or a figure is missing', () => {
    expect(p3Result(of({ H1: hub('One', 0, 0, 0) }))).toBeNull();
    expect(p3Result(of({ H1: hub('One', 0, null, 4) }))).toBeNull();
  });

  it("gives the day's result over every hub, not only the five shown", () => {
    const entries: Record<string, HubPays> = {};
    for (let at = 1; at <= 6; at += 1) entries[`H${String(at)}`] = hub('x', -0.2, 0, 50);
    entries.H9 = hub('Last', 0.2, 1, 0);

    expect(p3Result(places(hubs(entries)))).toBe('nobody');
    expect(p3DayResult(hubs(entries))).toBe('some');
    expect(limitB(hubs(entries))).toBe(true);
  });

  it('is close when the answer equals the result, else something else', () => {
    expect(p3Tone('some', 'some')).toBe('close');
    expect(p3Tone('nobody', 'some')).toBe('else');
    expect(p3Tone('nobody', null)).toBeNull();
  });
});

describe('placeSigns', () => {
  it('splits the shown places by the sign of their stored mean at display precision', () => {
    const found = places(
      hubs({
        H1: hub('Up', 0.3, 5, 5),
        H2: hub('Down', -0.6, 0, 9),
        H3: hub('Nearly', 0.004, 1, 1),
        H4: hub('Gap', null, 0, 1),
      }),
    );
    const signs = placeSigns(found);

    expect(signs.more.map((row) => row.name)).toEqual(['Up']);
    expect(signs.less.map((row) => row.name)).toEqual(['Down']);
  });
});

describe('limitB', () => {
  it('holds only on a separable day where someone pays more', () => {
    expect(limitB(hubs({ H1: hub('One', 0.2, 1, 9) }))).toBe(true);
    expect(limitB(hubs({ H1: hub('One', -0.2, 0, 9) }))).toBe(false);
    expect(limitB(hubs({ H1: hub('One', -0.2, null, 9) }))).toBe(false);
    expect(limitB({ kind: 'not_separable' })).toBe(false);
  });

  it('counts every hub of the day, not only the five shown', () => {
    const entries: Record<string, HubPays> = {};
    for (let at = 1; at <= 6; at += 1) entries[`H${String(at)}`] = hub('x', -0.2, 0, 50);
    entries.H9 = hub('Last', 0.2, 1, 0);

    expect(places(hubs(entries)).rows.some((row) => row.id === 'H9')).toBe(false);
    expect(limitB(hubs(entries))).toBe(true);
  });
});

// A board with D2 (lowest price) and D4 (trips shown); each cell a stored day.
const board: Board = {
  decisions: [
    {
      id: 'd2',
      labelKey: 'board.d2',
      options: [
        { id: '0', value: 0 },
        { id: '0p5', value: 0.5 },
        { id: '1', value: 1 },
      ],
    },
    {
      id: 'd4',
      labelKey: 'board.d4',
      options: [
        { id: '1', value: 1 },
        { id: '3', value: 3 },
      ],
    },
  ],
  cells: ['0', '0p5', '1'].flatMap((d2) =>
    ['1', '3'].map((d4) => ({ dayId: `d2-${d2}_d4-${d4}`, options: { d2, d4 } })),
  ),
};

function day(riders: number, till: number): CompareDay {
  return {
    kind: 'cell',
    flatDayId: 'flat',
    steps: [],
    moreBikes: null,
    totals: {
      ridersOf100: sim(riders),
      tillChf: sim(till),
      meanBikePriceChf: sim(1),
      shareOf100: { ptBike: sim(riders), ptOnly: sim(50), car: sim(50 - riders) },
    },
  };
}

const days: PlayDays<CompareDay> = {
  days: {
    flat: { ...day(18, 1800), kind: 'flat', flatDayId: null },
    'd2-0_d4-3': day(30, 1900),
    'd2-0p5_d4-3': day(27, 2150),
    'd2-1_d4-3': day(22, 2050),
    'd2-0_d4-1': day(28, 1950),
    'd2-0p5_d4-1': day(24, 2100),
    // d2-1_d4-1 is not stored.
  },
};

const rowsOf = (options: Record<string, string>, leverId: string, stored = days) => {
  const dayId = `d2-${options.d2 ?? ''}_d4-${options.d4 ?? ''}`;
  return leverRows(board, options, dayId, stored, 'flat', leverId);
};

describe('c4Seen', () => {
  it("holds when the D2 rows' highest till is at the report's floor", () => {
    expect(REPORT_C4_FLOOR_CHF).toBe(0.5);
    expect(c4Seen(board, rowsOf({ d2: '0', d4: '3' }, 'd2'))).toBe(true);
  });

  it('does not hold when the most profit came at another option', () => {
    const richer: PlayDays<CompareDay> = {
      days: { ...days.days, 'd2-1_d4-3': day(22, 2300) },
    };

    expect(c4Seen(board, rowsOf({ d2: '0', d4: '3' }, 'd2', richer))).toBe(false);
  });

  it('does not hold without D2 on the board or without stored rows', () => {
    const noD2: Board = { ...board, decisions: board.decisions.filter((item) => item.id !== 'd2') };

    expect(c4Seen(noD2, rowsOf({ d2: '0', d4: '3' }, 'd2'))).toBe(false);
    expect(c4Seen(board, [])).toBe(false);
    expect(c4Seen(board, rowsOf({ d2: '0', d4: '3' }, 'd2', { days: {} }))).toBe(false);
  });
});

describe('menuSeen', () => {
  it('holds when the D4 rows give different days', () => {
    expect(menuSeen(board, rowsOf({ d2: '0', d4: '3' }, 'd4'))).toBe(true);
  });

  it('does not hold when the D4 rows all give the same day', () => {
    const same: PlayDays<CompareDay> = {
      days: { ...days.days, 'd2-0_d4-1': day(30, 1900) },
    };

    expect(menuSeen(board, rowsOf({ d2: '0', d4: '3' }, 'd4', same))).toBe(false);
  });

  it('does not hold with fewer than two stored rows or without D4 on the board', () => {
    const noD4: Board = { ...board, decisions: board.decisions.filter((item) => item.id !== 'd4') };

    expect(menuSeen(board, rowsOf({ d2: '1', d4: '3' }, 'd4'))).toBe(false);
    expect(menuSeen(noD4, rowsOf({ d2: '0', d4: '3' }, 'd4'))).toBe(false);
  });
});

describe('c4Seen on a tie', () => {
  it("does not hold when another option earns as much as the report's floor", () => {
    const tied: PlayDays<CompareDay> = {
      days: { ...days.days, 'd2-1_d4-3': day(22, 2150.4) },
    };

    expect(c4Seen(board, rowsOf({ d2: '0', d4: '3' }, 'd2', tied))).toBe(false);
  });
});

describe('c3Seen', () => {
  it('holds when the lowest floor has the most riders and the highest floor has fewer', () => {
    expect(c3Seen(board, rowsOf({ d2: '0', d4: '3' }, 'd2'))).toBe(true);
  });

  it('does not hold when every floor gives as many riders, or a higher floor gives more', () => {
    const level: PlayDays<CompareDay> = {
      days: { ...days.days, 'd2-0p5_d4-3': day(30, 2150), 'd2-1_d4-3': day(30, 2050) },
    };
    const reversed: PlayDays<CompareDay> = {
      days: { ...days.days, 'd2-0p5_d4-3': day(31, 2150) },
    };

    expect(c3Seen(board, rowsOf({ d2: '0', d4: '3' }, 'd2', level))).toBe(false);
    expect(c3Seen(board, rowsOf({ d2: '0', d4: '3' }, 'd2', reversed))).toBe(false);
  });

  it('does not hold without D2 on the board or with fewer than two stored rows', () => {
    const noD2: Board = { ...board, decisions: board.decisions.filter((item) => item.id !== 'd2') };
    const one: PlayDays<CompareDay> = { days: { 'd2-0_d4-3': day(30, 1900) } };

    expect(c3Seen(noD2, rowsOf({ d2: '0', d4: '3' }, 'd2'))).toBe(false);
    expect(c3Seen(board, rowsOf({ d2: '0', d4: '3' }, 'd2', one))).toBe(false);
  });
});

// Fix list item 4: C-1, C-6 and C-3 were fixed under "seen"; each now stands there only when the
// stored days show it, so these cases name them (true keeps the groups these cases asserted).
describe('researchGroups', () => {
  const shown = { c1: true, c6: true, c3: true };

  it('puts C-4 and the menu line under "seen" when Play saw them', () => {
    expect(researchGroups({ ...shown, c4: true, menu: true })).toEqual({
      seen: ['c1', 'c6', 'c3', 'c4', 'menu'],
      notShown: ['c2', 'c7', 'c5'],
      open: ['c8'],
    });
  });

  it('moves them under "not shown" when it did not', () => {
    expect(researchGroups({ ...shown, c4: false, menu: false })).toEqual({
      seen: ['c1', 'c6', 'c3'],
      notShown: ['c2', 'c4', 'c7', 'c5', 'menu'],
      open: ['c8'],
    });
    expect(researchGroups({ ...shown, c4: true, menu: false }).notShown).toEqual([
      'c2',
      'c7',
      'c5',
      'menu',
    ]);
  });

  it('keeps C-1, C-6 and C-3 out of "seen" on a play that does not show them', () => {
    expect(researchGroups({ c1: false, c6: false, c3: false, c4: false, menu: false })).toEqual({
      seen: [],
      notShown: ['c1', 'c6', 'c3', 'c2', 'c4', 'c7', 'c5', 'menu'],
      open: ['c8'],
    });
    expect(researchGroups({ c1: false, c6: true, c3: false, c4: false, menu: false }).seen).toEqual(
      ['c6'],
    );
  });
});

describe('ticketDayCells', () => {
  it("gives each other option of a lever with its riders and till, and the visitor's day", () => {
    const cells = ticketDayCells(rowsOf({ d2: '0p5', d4: '3' }, 'd2'));

    expect(cells.yours).toEqual({ riders: 27, till: 2150 });
    expect(cells.options).toEqual([
      { optionId: '0', riders: 30, till: 1900, same: false, missing: false },
      { optionId: '1', riders: 22, till: 2050, same: false, missing: false },
    ]);
  });

  it('marks a row with no stored day as missing', () => {
    const cells = ticketDayCells(rowsOf({ d2: '0p5', d4: '1' }, 'd2'));

    expect(cells.options.find((item) => item.optionId === '1')).toEqual({
      optionId: '1',
      riders: null,
      till: null,
      same: false,
      missing: true,
    });
  });

  it("marks an option that gives the same day as the visitor's", () => {
    const same: PlayDays<CompareDay> = {
      days: { ...days.days, 'd2-0_d4-3': day(27, 2150) },
    };
    const cells = ticketDayCells(rowsOf({ d2: '0p5', d4: '3' }, 'd2', same));

    expect(cells.options[0]).toMatchObject({ optionId: '0', same: true, missing: false });
  });

  it("has no visitor's figures when the visitor's day is not stored", () => {
    expect(ticketDayCells(rowsOf({ d2: '1', d4: '1' }, 'd2')).yours).toBeNull();
  });
});

describe('POLL_CHF', () => {
  it('offers CHF 0, 1 and 8', () => {
    expect(POLL_CHF).toEqual([0, 1, 8]);
  });
});
