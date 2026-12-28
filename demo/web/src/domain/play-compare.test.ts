import { describe, expect, it } from 'vitest';
import type {
  Board,
  Figure,
  PairOfferRecord,
  PlayDays,
  PlayIndexEntry,
  PlayPairsRecord,
} from './play-bundle';
import {
  cityCards,
  d2Research,
  deeperDots,
  deeperTable,
  extremes,
  heldDecisions,
  integratedTicketBundle,
  leverRows,
  moreBikes,
  p2Answer,
  r2Variant,
  referenceExtra,
  ridersAgainstProfit,
  sameDay,
  scenarioPartner,
  spans,
  travellerTrips,
  type CompareDay,
} from './play-compare';

// The committed sample bundle, read through Vite as raw text (the domain imports no adapter):
// the fields S-6 reads are mapped here as the adapter maps them.
const raw = import.meta.glob<string>('../../public/play/*/{manifest,days}.json', {
  query: '?raw',
  import: 'default',
  eager: true,
});

interface WireFigure {
  readonly value: number | null;
  readonly producer: Figure['producer'];
  readonly rule?: string | null;
}
interface WireDay {
  readonly kind: CompareDay['kind'];
  readonly flat_day_id?: string | null;
  readonly more_bikes?: { added: WireFigure; not_fit: WireFigure } | null;
  readonly totals: {
    readonly riders_of_100: WireFigure;
    readonly till_chf: WireFigure;
    readonly mean_bike_price_chf: WireFigure;
    readonly share_of_100: Readonly<Record<'pt_bike' | 'pt_only' | 'car', WireFigure>>;
  };
}
interface WireManifest {
  readonly reference_day_id: string;
  readonly board: {
    readonly decisions: readonly {
      id: string;
      label_key: string;
      options: readonly { id: string; value: number }[];
    }[];
    readonly cells: readonly { day_id: string; options: Record<string, string> }[];
  };
  readonly extra_days: readonly {
    id: string;
    kind: 'model_default' | 'city_card';
    label_key: string;
  }[];
}

const fig = (wire: WireFigure): Figure => ({
  value: wire.value,
  producer: wire.producer,
  rule: wire.rule ?? null,
});

function sampleFile(name: string): unknown {
  const entry = Object.entries(raw).find(([path]) => path.endsWith(`/${name}`));
  if (entry === undefined) throw new Error(`the sample bundle has no ${name}`);
  return JSON.parse(entry[1]);
}

const wireManifest = sampleFile('manifest.json') as WireManifest;
const sampleBoard: Board = {
  decisions: wireManifest.board.decisions.map((decision) => ({
    id: decision.id,
    labelKey: decision.label_key,
    options: decision.options.map((option) => ({ id: option.id, value: option.value })),
  })),
  cells: wireManifest.board.cells.map((cell) => ({ dayId: cell.day_id, options: cell.options })),
};
const sampleDays: PlayDays<CompareDay> = {
  days: Object.fromEntries(
    Object.entries((sampleFile('days.json') as { days: Record<string, WireDay> }).days).map(
      ([id, day]) => [
        id,
        {
          kind: day.kind,
          flatDayId: day.flat_day_id ?? null,
          steps: [],
          moreBikes:
            day.more_bikes == null
              ? null
              : { added: fig(day.more_bikes.added), notFit: fig(day.more_bikes.not_fit) },
          totals: {
            ridersOf100: fig(day.totals.riders_of_100),
            tillChf: fig(day.totals.till_chf),
            meanBikePriceChf: fig(day.totals.mean_bike_price_chf),
            shareOf100: {
              ptBike: fig(day.totals.share_of_100.pt_bike),
              ptOnly: fig(day.totals.share_of_100.pt_only),
              car: fig(day.totals.share_of_100.car),
            },
          },
        },
      ],
    ),
  ),
};

const sim = (value: number | null): Figure => ({
  value,
  producer: 'simulation',
  rule: 'balanced-score v1',
});

/** A built day: riders of 100 (= bike + PT share), the till and the mean bike price. */
function built(riders: number | null, till = 1000, price = 1.5): CompareDay {
  return {
    kind: 'cell',
    flatDayId: 'flat',
    steps: [],
    moreBikes: null,
    totals: {
      ridersOf100: sim(riders),
      tillChf: sim(till),
      meanBikePriceChf: sim(price),
      shareOf100: {
        ptBike: sim(riders),
        ptOnly: sim(riders === null ? null : 100 - riders),
        car: sim(0),
      },
    },
  };
}

// A small board: two levers, every combination a cell but one.
const board: Board = {
  decisions: [
    {
      id: 'd1',
      labelKey: 'board.d1',
      options: [
        { id: 'a', value: 0 },
        { id: 'b', value: 1 },
        { id: 'c', value: 2 },
      ],
    },
    {
      id: 'd2',
      labelKey: 'board.d2',
      options: [
        { id: 'x', value: 0 },
        { id: 'y', value: 1 },
      ],
    },
  ],
  cells: [
    { dayId: 'ax', options: { d1: 'a', d2: 'x' } },
    { dayId: 'bx', options: { d1: 'b', d2: 'x' } },
    { dayId: 'cx', options: { d1: 'c', d2: 'x' } },
    { dayId: 'ay', options: { d1: 'a', d2: 'y' } },
    // `by` has a cell but no stored day; `cy` has no cell.
    { dayId: 'by', options: { d1: 'b', d2: 'y' } },
  ],
};

const days = (entries: Record<string, CompareDay>): PlayDays<CompareDay> => ({ days: entries });

describe('leverRows', () => {
  it('lists the flat day, the visitor’s day, then the lever’s other options held at the visitor’s', () => {
    const stored = days({ flat: built(18), ax: built(20), bx: built(25), cx: built(30) });
    const rows = leverRows(board, { d1: 'a', d2: 'x' }, 'ax', stored, 'flat', 'd1');

    expect(rows.map((row) => [row.kind, row.optionId, row.dayId])).toEqual([
      ['flat', null, 'flat'],
      ['yours', 'a', 'ax'],
      ['option', 'b', 'bx'],
      ['option', 'c', 'cx'],
    ]);
    expect(heldDecisions(board, { d1: 'a', d2: 'x' }, 'd1')).toEqual([{ id: 'd2', option: 'x' }]);
  });

  it('keeps a row whose cell or day is missing as a gap', () => {
    const stored = days({ flat: built(18), ay: built(20) });
    const rows = leverRows(board, { d1: 'a', d2: 'y' }, 'ay', stored, 'flat', 'd1');

    expect(rows.map((row) => [row.optionId, row.dayId, row.day === null])).toEqual([
      [null, 'flat', false],
      ['a', 'ay', false],
      ['b', null, true],
      ['c', null, true],
    ]);
  });

  it('names no row for a lever not on the board (PA-16)', () => {
    expect(leverRows(board, { d1: 'a', d2: 'x' }, 'ax', days({}), 'flat', 'd5')).toEqual([]);
  });
});

describe('P-2', () => {
  it('P-2 answer from the bundle: the decision whose options span most riders, with its two values', () => {
    // A visitor's cell of the sample board, its options read from the manifest.
    const cell = sampleBoard.cells.find(
      (item) =>
        item.options.d1 === '0p5' &&
        item.options.d2 === '0p5' &&
        item.options.d3 === 'yes' &&
        item.options.d4 === '3',
    );
    if (cell === undefined) throw new Error('the sample board has no such cell');
    const riders = (options: Record<string, string>) => {
      const found = sampleBoard.cells.find((item) =>
        Object.entries(options).every(([id, option]) => item.options[id] === option),
      );
      return sampleDays.days[found?.dayId ?? '']?.totals.ridersOf100.value ?? null;
    };
    // The expected spans, read from days.json: each lever's options, the others held.
    const expected = sampleBoard.decisions.map((decision) => {
      const values = decision.options
        .map((option) => riders({ ...cell.options, [decision.id]: option.id }))
        .filter((value) => value !== null);
      return { id: decision.id, min: Math.min(...values), max: Math.max(...values) };
    });
    const widest = [...expected].sort((a, b) => b.max - b.min - (a.max - a.min))[0];

    const answer = p2Answer(sampleBoard, cell.options, cell.dayId, sampleDays, 'd4');
    expect(answer?.winner).toBe(widest?.id);
    expect([answer?.x1, answer?.x2]).toEqual([widest?.min, widest?.max]);
    expect(answer?.spans.map((span) => span.id).sort()).toEqual(
      sampleBoard.decisions.map((decision) => decision.id).sort(),
    );
    expect(answer?.tone).toBe(answer?.winner === 'd4' ? 'close' : 'else');
    expect(
      p2Answer(sampleBoard, cell.options, cell.dayId, sampleDays, widest?.id ?? '')?.tone,
    ).toBe('close');
  });

  it('P-2 answer from a built case: tone close for the winner, else for another and for none', () => {
    const stored = days({ ax: built(20), bx: built(26), cx: built(23), ay: built(21) });
    const options = { d1: 'a', d2: 'x' };

    expect(p2Answer(board, options, 'ax', stored, 'd1')).toMatchObject({
      winner: 'd1',
      x1: 20,
      x2: 26,
      tone: 'close',
    });
    expect(p2Answer(board, options, 'ax', stored, 'd2')?.tone).toBe('else');
    expect(p2Answer(board, options, 'ax', stored, 'none')?.tone).toBe('else');
    expect(spans(board, options, 'ax', stored)).toEqual([
      { id: 'd1', min: 20, max: 26, span: 6 },
      { id: 'd2', min: 20, max: 21, span: 1 },
    ]);
  });

  it('P-2 tie and missing row: equal spans name the first decision of the board; a gap is left out', () => {
    // d1's rows: ax 20, bx 22, cx missing (no day) → span 2; d2's: ax 20, ay 22 → span 2.
    const stored = days({ flat: built(5), ax: built(20), bx: built(22), ay: built(22) });
    const answer = p2Answer(board, { d1: 'a', d2: 'x' }, 'ax', stored, 'd2');

    // Fix list item 7: d2 moved riders as much as d1, so answering d2 is close (it was 'else').
    expect(answer).toMatchObject({ winner: 'd1', x1: 20, x2: 22, tone: 'close' });
    expect(answer?.spans.map((span) => span.id)).toEqual(['d1', 'd2']);
    // The flat day is never a row of a span, the gap is not 0.
    expect(answer?.x1).not.toBe(5);
    const rows = leverRows(board, { d1: 'a', d2: 'x' }, 'ax', stored, 'flat', 'd1');
    expect(rows[3]).toEqual({ kind: 'option', optionId: 'c', dayId: null, day: null });
  });

  it('names every decision of a tie, and none when no decision moved riders (fix list item 7)', () => {
    // d1's rows: ax 20, bx 22 → span 2; d2's: ax 20, ay 22 → span 2.
    const stored = days({ ax: built(20), bx: built(22), ay: built(22) });
    const tied = p2Answer(board, { d1: 'a', d2: 'x' }, 'ax', stored, 'd2');
    expect(tied?.tied).toEqual(['d1', 'd2']);
    // Either decision of the tie is a close answer; "none" is not.
    expect(tied?.tone).toBe('close');
    expect(p2Answer(board, { d1: 'a', d2: 'x' }, 'ax', stored, 'none')?.tone).toBe('else');

    const one = days({ ax: built(20), bx: built(26), ay: built(21) });
    expect(p2Answer(board, { d1: 'a', d2: 'x' }, 'ax', one, 'd1')?.tied).toEqual(['d1']);

    const flatOut = days({ ax: built(20), bx: built(20), cx: built(20), ay: built(20) });
    const none = p2Answer(board, { d1: 'a', d2: 'x' }, 'ax', flatOut, 'd1');
    expect(none?.tied).toEqual([]);
    expect(none?.tone).toBe('else');
  });

  it('leaves a skipped decision (a greyed D1) out of the spans and of the answer (fix list item 5)', () => {
    const stored = days({ ax: built(20), bx: built(26), cx: built(23), ay: built(21) });
    const options = { d1: 'a', d2: 'x' };

    expect(spans(board, options, 'ax', stored, ['d1'])).toEqual([
      { id: 'd2', min: 20, max: 21, span: 1 },
    ]);
    const answer = p2Answer(board, options, 'ax', stored, 'd1', ['d1']);
    expect(answer).toMatchObject({ winner: 'd2', x1: 20, x2: 21, tone: 'else', tied: ['d2'] });
    expect(deeperDots(board, options, 'ax', stored, null, ['d1']).map((dot) => dot.dayId)).toEqual([
      'ax',
      'ay',
    ]);
  });

  it('gives "none" the close tone when every span is 0, and no answer without two stored rows', () => {
    const flatOut = days({ ax: built(20), bx: built(20), cx: built(20), ay: built(20) });
    expect(p2Answer(board, { d1: 'a', d2: 'x' }, 'ax', flatOut, 'none')?.tone).toBe('close');
    expect(p2Answer(board, { d1: 'a', d2: 'x' }, 'ax', days({ ax: built(20) }), 'd1')).toBeNull();
  });
});

describe('R-2', () => {
  it('R-2 keys: one variant per lever of the sample, D1 same only from stored equality', () => {
    for (const decision of sampleBoard.decisions) {
      const cell = sampleBoard.cells[0];
      if (cell === undefined) throw new Error('the sample board has no cell');
      const rows = leverRows(
        sampleBoard,
        cell.options,
        cell.dayId,
        sampleDays,
        'flat',
        decision.id,
      );
      const variant = r2Variant(sampleBoard, decision.id, rows);
      const stored = rows.filter((row) => row.kind !== 'flat' && row.day !== null);
      const anySame = stored.some((a, i) =>
        stored.slice(i + 1).some((b) => a.day !== null && b.day !== null && sameDay(a.day, b.day)),
      );
      expect(variant.kind).toBe(anySame ? 'same' : 'default');
    }
  });

  it('chooses D1 same for the first pair in board order whose days coincide, default otherwise', () => {
    const stored = days({
      ax: built(20, 1500, 1.2),
      bx: built(20, 1500.4, 1.204),
      cx: built(20, 1500.4, 1.204),
    });
    const rows = leverRows(board, { d1: 'a', d2: 'x' }, 'ax', stored, null, 'd1');
    expect(r2Variant(board, 'd1', rows)).toEqual({ kind: 'same', a: 'a', b: 'b' });

    const apart = days({ ax: built(20, 1500), bx: built(20, 1501), cx: built(21, 1500) });
    const other = leverRows(board, { d1: 'a', d2: 'x' }, 'ax', apart, null, 'd1');
    expect(r2Variant(board, 'd1', other)).toEqual({ kind: 'default' });
  });

  it('tells two days apart at the display precision, and never calls a missing value the same', () => {
    expect(sameDay(built(20, 1500, 1.2), built(20, 1500, 1.21))).toBe(false);
    expect(sameDay(built(20, 1500.2), built(20, 1499.8))).toBe(true);
    expect(sameDay(built(null), built(null))).toBe(false);
  });

  // Fix list item 7: a tie crowns no option, so the clause's options are a list (it gave the
  // first on ties, and `null` without a stored row).
  it("gives D2's Play clause every option with the highest till, a tie named whole, gaps left out", () => {
    const stored = days({ ax: built(20, 1800), ay: built(22, 2000) });
    const rows = leverRows(board, { d1: 'a', d2: 'x' }, 'ax', stored, null, 'd2');
    expect(d2Research(board, 'd2', rows)).toEqual(['y']);

    const tied = days({ ax: built(20, 2000), ay: built(22, 2000) });
    expect(
      d2Research(board, 'd2', leverRows(board, { d1: 'a', d2: 'x' }, 'ax', tied, null, 'd2')),
    ).toEqual(['x', 'y']);
    // Equal in whole francs, as shown, is a tie too.
    const near = days({ ax: built(20, 2000.4), ay: built(22, 1999.6) });
    expect(
      d2Research(board, 'd2', leverRows(board, { d1: 'a', d2: 'x' }, 'ax', near, null, 'd2')),
    ).toEqual(['x', 'y']);
    expect(
      d2Research(board, 'd2', leverRows(board, { d1: 'b', d2: 'y' }, 'by', days({}), null, 'd2')),
    ).toEqual([]);
    expect(d2Research(board, 'd9', rows)).toEqual([]);
  });

  it("reads D4's trips of the traveller's pair at the stop's time per day, null when not stored", () => {
    const offer = (status: PairOfferRecord['status']) =>
      ({ arcId: status, tripKey: status, status }) as unknown as PairOfferRecord;
    const pairs = {
      traveller: {
        days: { ax: { '0800': [offer('carried'), offer('offered_nobody'), offer('not_offered')] } },
      },
    } as unknown as PlayPairsRecord;

    expect(travellerTrips(pairs, 'ax', '0800')?.map((item) => item.status)).toEqual([
      'carried',
      'offered_nobody',
      'not_offered',
    ]);
    expect(travellerTrips(pairs, 'ax', '0900')).toBeNull();
    expect(travellerTrips(pairs, 'bx', '0800')).toBeNull();
    expect(travellerTrips(pairs, null, '0800')).toBeNull();
  });
});

describe('D5', () => {
  const demonstrated = (value: number): Figure => ({ value, producer: 'demonstrator', rule: null });

  it('D5 sentence: the bikes added and those that would not fit, from more_bikes', () => {
    const day = { ...built(20), moreBikes: { added: demonstrated(56), notFit: demonstrated(4) } };
    expect(moreBikes(day)).toEqual({ n: 56, m: 4, figure: demonstrated(56) });
    const fits = { ...built(20), moreBikes: { added: demonstrated(56), notFit: demonstrated(0) } };
    expect(moreBikes(fits)).toMatchObject({ n: 56, m: 0 });
    expect(moreBikes(built(20))).toBeNull();
    expect(moreBikes(null)).toBeNull();
  });

  it('a D5 lever is compared like any other on a test bundle with D5', () => {
    const withD5: Board = {
      decisions: [
        ...board.decisions,
        {
          id: 'd5',
          labelKey: 'board.d5',
          options: [
            { id: 'today', value: 1 },
            { id: 'more', value: 1.5 },
          ],
        },
      ],
      cells: [
        { dayId: 'ax', options: { d1: 'a', d2: 'x', d5: 'today' } },
        { dayId: 'ax-more', options: { d1: 'a', d2: 'x', d5: 'more' } },
      ],
    };
    const stored = days({
      ax: built(20),
      'ax-more': { ...built(22), moreBikes: { added: demonstrated(6), notFit: demonstrated(1) } },
    });
    const rows = leverRows(withD5, { d1: 'a', d2: 'x', d5: 'today' }, 'ax', stored, null, 'd5');

    expect(rows.map((row) => row.dayId)).toEqual([null, 'ax', 'ax-more']);
    expect(moreBikes(rows[2]?.day ?? null)).toMatchObject({ n: 6, m: 1 });
  });
});

describe('city cards and Go deeper', () => {
  const entry = (id: string, scenario: 1 | 2, pairsWith: string | null): PlayIndexEntry => ({
    id,
    data: 'sample',
    exportedAt: '2026-12-28T05:21:56Z',
    scenario,
    pairsWith,
  });

  it("lists the sample's city cards from extra_days and its reference day, no id written in code", () => {
    const manifest = {
      referenceDayId: wireManifest.reference_day_id,
      extraDays: wireManifest.extra_days.map((extra) => ({
        id: extra.id,
        kind: extra.kind,
        labelKey: extra.label_key,
      })),
    };
    const expected = wireManifest.extra_days.filter((extra) => extra.kind === 'city_card');

    expect(cityCards(manifest).map((card) => card.id)).toEqual(expected.map((extra) => extra.id));
    expect(cityCards(manifest).length).toBeGreaterThan(0);
    expect(referenceExtra(manifest)?.id).toBe(wireManifest.reference_day_id);
    expect(referenceExtra({ referenceDayId: 'none', extraDays: [] })).toBeNull();
  });

  it('shows the integrated-ticket card only for a scenario-2 entry pairing with the bundle on screen', () => {
    expect(integratedTicketBundle([entry('s1', 1, null)], 's1')).toBeNull();
    expect(
      integratedTicketBundle([entry('s1', 1, 's2'), entry('s2', 2, 'other')], 's1'),
    ).toBeNull();
    expect(integratedTicketBundle([entry('s1', 1, 's2'), entry('s2', 2, 's1')], 's1')?.id).toBe(
      's2',
    );
    // The scenario-2 bundle itself is not paired with itself.
    expect(integratedTicketBundle([entry('s2', 2, 's1')], 's2')).toBeNull();
  });

  describe('scenarioPartner', () => {
    const paired = (
      id: string,
      scenario: 1 | 2 | undefined,
      pairsWith: string | null,
      boardHash = '219e3f241e3d',
      data: 'sample' | 'computed' = 'sample',
    ): PlayIndexEntry => ({
      id,
      data,
      exportedAt: '2026-12-28T05:21:56Z',
      ...(scenario === undefined ? {} : { scenario }),
      pairsWith,
      boardHash,
    });
    const s1 = paired('s1', 1, 's2');
    const s2 = paired('s2', 2, 's1');

    it('pairs a scenario-1 bundle with the scenario-2 bundle naming it, and back', () => {
      expect(scenarioPartner([s1, s2], s1)?.id).toBe('s2');
      expect(scenarioPartner([s1, s2], s2)?.id).toBe('s1');
      // A scenario absent reads as 1.
      const plain = paired('s1', undefined, null);
      expect(scenarioPartner([plain, s2], plain)?.id).toBe('s2');
      expect(scenarioPartner([plain, s2], s2)?.id).toBe('s1');
    });

    it('offers nothing for a scenario-2 bundle with pairs_with null', () => {
      const lone = paired('s2', 2, null);
      expect(scenarioPartner([s1, lone], s1)).toBeNull();
      expect(scenarioPartner([s1, lone], lone)).toBeNull();
    });

    it('offers nothing for a scenario-2 bundle naming another bundle', () => {
      const foreign = paired('s2', 2, 'other');
      expect(scenarioPartner([s1, foreign], s1)).toBeNull();
      expect(scenarioPartner([s1, foreign, paired('other', 1, null)], foreign)?.id).toBe('other');
      // Its way back names a scenario-1 bundle only.
      expect(scenarioPartner([paired('x', 2, 's2'), s2], paired('x', 2, 's2'))).toBeNull();
    });

    it('offers nothing when the board hash differs', () => {
      const other = paired('s2', 2, 's1', 'ffffffffffff');
      expect(scenarioPartner([s1, other], s1)).toBeNull();
      expect(scenarioPartner([s1, other], other)).toBeNull();
      // An entry on another board listed first does not hide the pair on the same board.
      expect(scenarioPartner([s1, paired('s2x', 2, 's1', 'ffffffffffff'), s2], s1)?.id).toBe('s2');
    });

    it('offers nothing when the data differs', () => {
      const computed = paired('s2', 2, 's1', '219e3f241e3d', 'computed');
      expect(scenarioPartner([s1, computed], s1)).toBeNull();
      expect(scenarioPartner([s1, computed], computed)).toBeNull();
    });

    it('names the integrated-ticket bundle only from the scenario-1 side', () => {
      expect(integratedTicketBundle([s1, s2], 's1')?.id).toBe('s2');
      expect(integratedTicketBundle([s1, s2], 's2')).toBeNull();
      expect(integratedTicketBundle([s1, paired('s2', 2, 's1', 'other')], 's1')).toBeNull();
    });
  });

  it('names every day of a tie for the most riders and for the most profit (fix list item 7)', () => {
    const stored = days({
      flat: built(31, 4326),
      ax: built(31, 1074.2),
      bx: built(27, 1074),
      ay: built(31, 4325.6),
    });
    const ends = extremes(deeperDots(board, { d1: 'a', d2: 'x' }, 'ax', stored, 'flat'));

    expect(ends?.ridersTied.map((dot) => dot.dayId)).toEqual(['flat', 'ax', 'ay']);
    // The till ties in whole francs, as shown.
    expect(ends?.profitTied.map((dot) => dot.dayId)).toEqual(['flat', 'ay']);
    expect(ends?.riders.dayId).toBe('flat');
    // A day with both is not riders against profit.
    expect(ridersAgainstProfit(ends)).toBe(false);
  });

  it('draws one dot per stored day one decision away, and names the extremes', () => {
    const stored = days({
      flat: built(18, 1850),
      ax: built(20, 2000),
      bx: built(26, 1900),
      cx: built(23, 2100),
      ay: built(21, 1700),
      'model-default': built(19, 2200),
    });
    const dots = deeperDots(board, { d1: 'a', d2: 'x' }, 'ax', stored, 'flat');

    expect(dots.map((dot) => [dot.kind, dot.decisionId, dot.optionId, dot.dayId])).toEqual([
      ['flat', null, null, 'flat'],
      ['yours', null, null, 'ax'],
      ['option', 'd1', 'b', 'bx'],
      ['option', 'd1', 'c', 'cx'],
      ['option', 'd2', 'y', 'ay'],
    ]);
    expect(extremes(dots)).toMatchObject({ riders: { dayId: 'bx' }, profit: { dayId: 'cx' } });
    const one = extremes([dots[1]].filter((dot) => dot !== undefined));
    expect(one?.riders.dayId).toBe(one?.profit.dayId);
    // No tie here: one day has the most riders, another the most profit (C-6 is seen).
    const ends = extremes(dots);
    expect(ends?.ridersTied.map((dot) => dot.dayId)).toEqual(['bx']);
    expect(ends?.profitTied.map((dot) => dot.dayId)).toEqual(['cx']);
    expect(ridersAgainstProfit(ends)).toBe(true);
    expect(ridersAgainstProfit(one)).toBe(false);
    expect(ridersAgainstProfit(null)).toBe(false);

    const table = deeperTable(
      dots,
      {
        referenceDayId: 'model-default',
        extraDays: [
          { id: 'model-default', kind: 'model_default', labelKey: 'extra.model_default' },
          { id: 'city-x', kind: 'city_card', labelKey: 'extra.city_x' },
        ],
      },
      stored,
    );
    expect(table.map((row) => [row.kind, row.dayId, row.day === null])).toEqual([
      ['flat', 'flat', false],
      ['yours', 'ax', false],
      ['option', 'bx', false],
      ['option', 'cx', false],
      ['option', 'ay', false],
      ['reference', 'model-default', false],
      ['city', 'city-x', true],
    ]);
  });
});
