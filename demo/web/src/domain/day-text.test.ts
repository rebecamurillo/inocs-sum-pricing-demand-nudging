import { describe, expect, it } from 'vitest';
import {
  AC14_SENTENCE,
  BOUNDS_SENTENCE,
  COMMANDS_FROM,
  COPIED_LABEL,
  COPY_LABEL,
  DATES_REFUSAL_CODES,
  DAY_PANEL_TEXT,
  DEMAND_HEADER,
  EVERY_OPTIONS,
  HOW_TO_FIX,
  NOT_COPIED_LABEL,
  TIME_OPTIONS,
  TO_MESSAGE,
  baselineLine,
  dateOption,
  datesHint,
  dayDuration,
  datesRefusal,
  heldSelection,
  isOffGrid,
  lastCellTooltip,
  levelFactor,
  noDatesText,
  rangeBetween,
  runLabel,
  slotLine,
  steppedLevel,
  thisRunText,
  travellersLine,
  warningText,
} from './day-text';
import type { PricingDay, PricingSlot } from './pricing-version';

const travellers = { perPairLow: 10, perPairHigh: 70, total: 72240 };

/** The slots of a day, from `from` by `every` minutes up to the last time not after `to`. */
function slotsOf(day: Pick<PricingDay, 'from' | 'to' | 'every'>): PricingSlot[] {
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(2, 4));
  const start = minutes(day.from);
  const end = Math.max(minutes(day.to), start);
  const times: string[] = [];
  for (let at = start; at <= end; at += day.every) {
    times.push(
      `${String(Math.floor(at / 60)).padStart(2, '0')}${String(at % 60).padStart(2, '0')}`,
    );
  }
  return times.map((slot, index) => ({
    slot,
    level: 100,
    isLast: index === times.length - 1,
    travellers,
  }));
}

const day = (from: string, to: string, every: number): PricingDay => ({
  date: '2025-03-11',
  from,
  to,
  every,
});

describe('the slot line', () => {
  it('writes 13 slots on the grid', () => {
    const d = day('0600', '1800', 60);
    expect(slotLine(d, slotsOf(d))).toBe(
      '13 time slots · 06:00, 07:00 … 18:00 · each slot is a departure time; its prices hold until the next slot, and the 18:00 slot covers departures at 18:00 only.',
    );
  });

  it('writes 25 slots every 30 min', () => {
    const d = day('0600', '1800', 30);
    expect(slotLine(d, slotsOf(d))).toBe(
      '25 time slots · 06:00, 06:30 … 18:00 · each slot is a departure time; its prices hold until the next slot, and the 18:00 slot covers departures at 18:00 only.',
    );
  });

  it('lists two slots as first and last', () => {
    const d = day('0800', '0900', 60);
    expect(slotLine(d, slotsOf(d))).toBe(
      '2 time slots · 08:00, 09:00 · each slot is a departure time; its prices hold until the next slot, and the 09:00 slot covers departures at 09:00 only.',
    );
  });

  it('writes one slot in its own form', () => {
    const d = day('0800', '0800', 60);
    expect(slotLine(d, slotsOf(d))).toBe(
      '1 time slot · 08:00 · it covers departures at 08:00 only.',
    );
  });

  it('says when the to-time is off the grid', () => {
    const d = day('0600', '1815', 60);
    expect(isOffGrid(d, slotsOf(d))).toBe(true);
    expect(slotLine(d, slotsOf(d))).toBe(
      '13 time slots · 06:00, 07:00 … 18:00 · 18:15 is not on the 1 h grid: the last slot is 18:00, and it covers departures at 18:00 only.',
    );
  });

  it('gives a one-slot day off the grid the one-slot form only', () => {
    const d = day('0800', '0830', 60);
    expect(slotLine(d, slotsOf(d))).toBe(
      '1 time slot · 08:00 · it covers departures at 08:00 only.',
    );
  });

  it('heads the demand levels', () => {
    expect(DEMAND_HEADER).toBe(
      "Demand level of each slot · in percent of each hub pair's baseline. 100% everywhere is a flat day. Select a slot to change it.",
    );
  });
});

describe('the pickers', () => {
  it('offers the times every 15 min from 00:00 to 23:45', () => {
    expect(TIME_OPTIONS).toHaveLength(96);
    expect(TIME_OPTIONS[0]).toEqual({ value: '0000', label: '00:00' });
    expect(TIME_OPTIONS[1]).toEqual({ value: '0015', label: '00:15' });
    expect(TIME_OPTIONS[95]).toEqual({ value: '2345', label: '23:45' });
  });

  it('offers four frequencies', () => {
    expect(EVERY_OPTIONS.map((option) => option.label)).toEqual(['15 min', '30 min', '1 h', '2 h']);
    expect(EVERY_OPTIONS.map((option) => option.every)).toEqual([15, 30, 60, 120]);
  });

  it('words the to-time message', () => {
    expect(TO_MESSAGE).toBe('The to-time must be after the from-time.');
  });
});

describe('the dates', () => {
  const window = { start: '2024-12-15', end: '2025-12-13' };

  it('writes a date with its weekday', () => {
    expect(dateOption('2025-03-11')).toBe('Tue 11 Mar 2025');
  });

  it('writes the window in the hint and in the empty list', () => {
    expect(datesHint(window)).toBe('Dates with service: 15 Dec 2024 to 13 Dec 2025');
    expect(noDatesText(window)).toBe(
      "No date with service in the trip planner's window (15 Dec 2024 to 13 Dec 2025).",
    );
  });

  const graphSteps = [
    {
      text: "Rebuild the trip planner's graph from this city data:",
      command: 'make otp-graph DATASET=geneva-2026-11-30',
    },
    {
      text: 'Restart the trip planner, so that it serves the new graph:',
      command: 'docker compose --profile otp restart otp',
    },
  ];
  const reload = {
    text: "Reload this page after the worker's next report (every 30 s by default).",
    command: null,
  };
  const graphNote =
    'Do it while no pricing run is running: a slot still to run fails on a new graph or a restarting trip planner. The next run then asks the trip planner for the routes of every hub pair again, once.';

  // The bug: "Rebuild its graph (make otp-graph), then reload" left the running trip planner on
  // its old graph, so the dates stayed refused.
  it('gives the cause and the steps that let the dates be offered, for a graph on the live bike feed', () => {
    expect(datesRefusal('bike_feed_live', 'geneva-2026-11-30')).toEqual({
      cause:
        "The trip planner's graph was built before the frozen bike feed and reads the live one: dates cannot be offered.",
      steps: [...graphSteps, reload],
      note: graphNote,
    });
  });

  it('gives the cause and the steps for a graph of another timetable', () => {
    expect(datesRefusal('timetable_mismatch', 'geneva-2026-11-30')).toEqual({
      cause:
        "The trip planner's graph was built from another timetable than this city data's: dates cannot be offered.",
      steps: [...graphSteps, reload],
      note: graphNote,
    });
  });

  it('gives the cause and the steps for a graph or service dates not ready', () => {
    expect(datesRefusal('dates_unavailable', 'geneva-2026-11-30')).toEqual({
      cause:
        "The trip planner's graph has no manifest or no service window, or this city data's service dates are not stored yet: dates cannot be offered.",
      steps: [
        ...graphSteps,
        {
          text: 'Restart the worker, which stores the service dates of every city data set when it starts: under make dev, stop it with Ctrl-C and run make dev again; under make up, run:',
          command: 'docker compose restart worker',
        },
        reload,
      ],
      note: graphNote,
    });
  });

  it('gives the cause and the steps for a trip planner that does not answer', () => {
    expect(datesRefusal('trip_planner_unavailable', 'geneva-2026-11-30')).toEqual({
      cause: 'The trip planner does not answer, or no worker reports it: dates cannot be offered.',
      steps: [
        {
          text: 'Start the trip planner. It needs otp/data/graph.obj, which make otp-graph builds.',
          command: 'docker compose --profile otp up --detach otp',
        },
        { text: 'If no worker runs, start one on this machine:', command: 'make worker' },
        reload,
      ],
      note: null,
    });
  });

  it('knows no other code', () => {
    expect(datesRefusal('version_sealed', 'geneva-2026-11-30')).toBeNull();
    expect([...DATES_REFUSAL_CODES].sort()).toEqual([
      'bike_feed_live',
      'dates_unavailable',
      'timetable_mismatch',
      'trip_planner_unavailable',
    ]);
  });

  it('names the block and where the commands run', () => {
    expect(HOW_TO_FIX).toBe('How to fix');
    expect(COMMANDS_FROM).toBe('Run the commands from the demo/ folder.');
    expect([COPY_LABEL, COPIED_LABEL, NOT_COPIED_LABEL]).toEqual([
      'Copy',
      'Copied',
      'Not copied: the browser refused it',
    ]);
  });
});

describe('the baseline and the selected slot', () => {
  it('writes the baseline with its total, or without it while it is null', () => {
    expect(baselineLine('Geneva 3 km v1', { lowest: 10, highest: 70, total: 72240 })).toBe(
      "100% = the baseline of city instance Geneva 3 km v1: 10 to 70 travellers per hub pair, drawn once for this city instance version, 72 240 in all. Each slot scales every hub pair's travellers by its level; a hub pair with no trip at that time is left out of the slot.",
    );
    expect(baselineLine('Geneva 3 km v1', { lowest: 10, highest: 70, total: null })).toBe(
      "100% = the baseline of city instance Geneva 3 km v1: 10 to 70 travellers per hub pair, drawn once for this city instance version. Each slot scales every hub pair's travellers by its level; a hub pair with no trip at that time is left out of the slot.",
    );
  });

  it('writes the travellers at 150 %', () => {
    expect(travellersLine(150, { perPairLow: 15, perPairHigh: 105, total: 108360 }, 72240)).toBe(
      "each hub pair's baseline × 1.5: 15 to 105 travellers per hub pair, 108 360 in all (72 240 at 100%)",
    );
  });

  it('leaves the totals out while they are null', () => {
    expect(travellersLine(150, { perPairLow: 15, perPairHigh: 105, total: null }, null)).toBe(
      "each hub pair's baseline × 1.5: 15 to 105 travellers per hub pair",
    );
  });

  it('writes the factor with the decimals it needs', () => {
    expect(levelFactor(150)).toBe('1.5');
    expect(levelFactor(200)).toBe('2');
    expect(levelFactor(10)).toBe('0.1');
    expect(levelFactor(110)).toBe('1.1');
    expect(levelFactor(300)).toBe('3');
  });

  it('steps a level by 10 within 10 and 300', () => {
    expect(steppedLevel(150, 10)).toBe(160);
    expect(steppedLevel(150, -10)).toBe(140);
    expect(steppedLevel(300, 10)).toBe(300);
    expect(steppedLevel(10, -10)).toBe(10);
  });

  it('names the bounds, the rounding, the warning and the last cell', () => {
    expect(BOUNDS_SENTENCE).toBe(
      'From 10% to 300%, in steps of 10%. Travellers are rounded to whole numbers, at least 1 per hub pair.',
    );
    expect(warningText(20)).toBe(
      'Results do not scale with the demand level. The docks (20 per station) and the bikes at the stations at the start of each slot stay the same at every level, so at high levels the bike share and the prices change by more or less than the demand.',
    );
    expect(lastCellTooltip('1800')).toBe('Covers departures at 18:00 only.');
  });
});

describe('the selection', () => {
  const grid = slotsOf(day('0600', '1000', 60));

  it('selects the range between two cells in either direction', () => {
    expect(rangeBetween(grid, '0700', '0900')).toEqual(['0700', '0800', '0900']);
    expect(rangeBetween(grid, '0900', '0700')).toEqual(['0700', '0800', '0900']);
    expect(rangeBetween(grid, '0800', '0800')).toEqual(['0800']);
  });

  it('holds a selection by its time span on a new grid', () => {
    const fine = slotsOf(day('0600', '1000', 30));
    expect(heldSelection(['0700', '0800', '0900'], fine)).toEqual([
      '0700',
      '0730',
      '0800',
      '0830',
      '0900',
    ]);
    expect(heldSelection(['0700'], fine)).toEqual(['0700']);
    expect(heldSelection(['0700'], slotsOf(day('1200', '1400', 60)))).toEqual(['1200']);
  });
});

describe('this run', () => {
  it('writes the duration of the day from the last slot duration', () => {
    expect(thisRunText(13, 67 * 60)).toBe(
      '13 slots · about 14 h 30 min · last time on this instance: 67 min per slot',
    );
    expect(thisRunText(13, null)).toBe(
      '13 slots · first run on this instance: no duration measured yet',
    );
  });

  it('rounds the day to 10 min from an hour, to the minute below', () => {
    expect(dayDuration(13, 67 * 60)).toBe('14 h 30 min');
    expect(dayDuration(2, 30 * 60)).toBe('1 h');
    expect(dayDuration(3, 15 * 60)).toBe('45 min');
    expect(dayDuration(25, 67 * 60)).toBe('28 h');
  });

  it('names the run by its slots', () => {
    expect(runLabel(13)).toBe('Run the pricing model · 13 slots');
    expect(runLabel(1)).toBe('Run the pricing model · 1 slot');
  });

  it('says each slot is priced alone, here and in the details panel', () => {
    expect(AC14_SENTENCE).toBe(
      'Each time slot is priced alone: its bikes are drawn at random, not carried from the slot before.',
    );
    expect(DAY_PANEL_TEXT).toBe(
      "A day is priced slot by slot. Each slot is one run of the pricing model: its routes are asked of the trip planner at that time on the chosen date, its travellers are each hub pair's baseline, drawn once for this city instance version, times the slot's demand level, and its bikes are one random draw, the same at every slot. Nothing carries from one slot to the next. The date changes only the timetable the trip options are queried on; demand comes from the levels you set, not from the weekday.",
    );
  });
});
