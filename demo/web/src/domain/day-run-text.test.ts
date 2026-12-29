import { describe, expect, it } from 'vitest';
import {
  CANCEL_DAY_RUN,
  DAY_RUN_BRIEF,
  DAY_RUN_NOTE,
  FULL_DAY_OPENS,
  GRAPH_CHANGED_LINE,
  NO_SOLUTION_AGAIN,
  NOT_COMPUTED_YET,
  OPEN_FULL_DAY,
  PRICING_AND_RUN,
  REUSED,
  RUN_THIS_SLOT_AGAIN,
  STRIP_CAPTION,
  cardFailedLine,
  cellLabel,
  cellPrice,
  currentSlot,
  dayCancelQuestion,
  dayRunSentence,
  endedFailedLine,
  endedHeading,
  endedLine,
  firstPricedSlot,
  menuDayLine,
  offersSlotRerun,
  panelHeading,
  panelStepLabels,
  progressLine,
  rerunNote,
  runLineDay,
  runLineDayReady,
  runSlotAgainLabel,
  runStartedAt,
  runningAgainHeading,
  runSlotsAgainLabel,
  runSlotsAgainNote,
  runningFailedLine,
  runningSlotsAgainHeading,
  SLOTS_IN_TURN,
  slotFailureReason,
  slotHeading,
  slotsStayOpenLine,
  slotsToRunAgain,
  stayOpenLine,
  stepInWords,
  stepTimeText,
  unservedDateLine,
} from './day-run-text';
import type { PricingVersion } from './pricing-version';
import type { RunSlotState, RunStep, SlotFailure } from './run';

const slots = (...states: RunSlotState[]) =>
  states.map((state, at) => ({ slot: `${String(8 + at).padStart(2, '0')}00`, state }));

const failure = (code: string, overrides: Partial<SlotFailure> = {}): SlotFailure => ({
  step: 'pricing_model',
  code,
  reason: '',
  hubPairs: null,
  ...overrides,
});

const step = (overrides: Partial<RunStep>): RunStep => ({
  step: 'routes',
  number: 1,
  state: 'pending',
  startedAt: null,
  finishedAt: null,
  counts: {},
  progress: null,
  lastDurationS: null,
  ...overrides,
});

const version = (overrides: Partial<PricingVersion>): PricingVersion =>
  ({
    letter: 'C',
    state: 'result',
    origin: 'day',
    day: { date: '2025-03-11', from: '0600', to: '1800', every: 60 },
    ...overrides,
  }) as unknown as PricingVersion;

describe('S-2 brief and note', () => {
  it('writes the brief, the day sentence and the note box verbatim', () => {
    expect(DAY_RUN_BRIEF).toBe('Pricing version · running');
    expect(dayRunSentence({ date: '2025-03-11', from: '0600', to: '1800', every: 60 })).toBe(
      'The pricing model runs once for every time slot of Tue 11 Mar 2025, 06:00 to 18:00, every 1 h. You can open other views: the run continues.',
    );
    expect(DAY_RUN_NOTE).toBe(
      'Each time slot is priced alone: its bikes are drawn at random, not carried from the slot before. The date changes only the timetable the trip options are queried on; demand comes from the levels set for each slot.',
    );
  });
});

describe('runStartedAt', () => {
  it('is the earliest step start, else the run start, else none', () => {
    const early = new Date('2026-11-27T09:00:00Z');
    const late = new Date('2026-11-27T10:00:00Z');
    expect(
      runStartedAt({
        startedAt: late,
        steps: [step({ startedAt: late }), step({ startedAt: early }), step({})],
      }),
    ).toEqual(early);
    expect(runStartedAt({ startedAt: late, steps: [step({})] })).toEqual(late);
    expect(runStartedAt({ startedAt: null, steps: [step({})] })).toBeNull();
  });
});

describe('the heading of a running day', () => {
  it('names the running slot, its place and the time left', () => {
    const day = slots('done', 'failed', 'running', 'waiting');
    expect(currentSlot(day)).toEqual({ k: 3, slot: '1000' });
    expect(slotHeading(day, 3600)).toBe('Slot 3 of 4 · 10:00 · about 2 h 00 min left');
  });

  it('leaves the time left out on a first run', () => {
    expect(slotHeading(slots('done', 'running', 'waiting'), null)).toBe('Slot 2 of 3 · 09:00');
  });

  it('takes the first waiting slot between two slots', () => {
    expect(slotHeading(slots('done', 'waiting', 'waiting'), 600)).toBe(
      'Slot 2 of 3 · 09:00 · about 20 min 0 s left',
    );
  });

  it('reads slot N of N of the last slot, no time left, when every slot has ended while the run is still running', () => {
    expect(slotHeading(slots('done', 'failed', 'done'), 600)).toBe('Slot 3 of 3 · 10:00');
  });
});

describe('the progress line', () => {
  it('leaves a count of 0 out, except done, and the last time when none is measured', () => {
    expect(progressLine(slots('running', 'waiting'), 125, null)).toBe(
      '0 done · 1 running · 1 waiting · running for 2 min 5 s',
    );
  });

  it('writes every count, the clock and the last time per slot', () => {
    expect(progressLine(slots('done', 'failed', 'running', 'waiting'), 3600, 400)).toBe(
      '1 done · 1 failed · 1 running · 1 waiting · running for 1 h 00 min · last time on this instance: 6 min 40 s per slot',
    );
  });

  it('leaves the clock out for a run never started', () => {
    expect(progressLine(slots('waiting'), null, null)).toBe('0 done · 1 waiting');
  });
});

describe('slotFailureReason', () => {
  it('writes the five slot codes', () => {
    expect(slotFailureReason(failure('trip_planner_failures', { hubPairs: 7 }), null)).toBe(
      'the trip planner did not answer for 7 hub pairs',
    );
    expect(slotFailureReason(failure('solver_no_solution'), null)).toBe(
      'the pricing model found no solution',
    );
    expect(slotFailureReason(failure('stopped'), null)).toBe('the run stopped');
    expect(slotFailureReason(failure('baseline_missing', { hubPairs: 3 }), null)).toBe(
      'the city instance has no baseline for 3 hub pairs',
    );
    expect(slotFailureReason(failure('graph_changed'), null)).toBe(
      "the trip planner's graph changed during the day run",
    );
  });

  it('writes the slot of a chained day whose previous slot left no end stock', () => {
    expect(slotFailureReason(failure('previous_slot_missing'), null)).toBe(
      'the previous slot of the chained day has no end stock',
    );
  });

  it('writes the first clause of the built reason of a slot stopped by its own step', () => {
    const stopped = failure('stopped', {
      reason: 'the traveller simulation broke its check: the travellers of a pair do not add up',
    });
    expect(slotFailureReason(stopped, 'solver_size_limited')).toBe(
      "Gurobi's size-limited licence cannot solve this instance",
    );
    expect(slotFailureReason(stopped, 'instance_unbalanced')).toBe(
      "the model's package could not balance the bike options of this instance",
    );
    expect(slotFailureReason(stopped, 'simulation_check_failed')).toBe(
      'the traveller simulation broke its check (the travellers of a pair do not add up)',
    );
    expect(slotFailureReason(stopped, 'stage_error')).toBe('an error stopped the step');
    expect(slotFailureReason(stopped, 'killed')).toBe(
      'the process was stopped by the system; the machine may be out of memory',
    );
  });

  it('says the run stopped for an interrupted or cancelled run, a stop and no code', () => {
    for (const code of ['interrupted', 'run_cancelled', null]) {
      expect(slotFailureReason(failure('stopped'), code)).toBe('the run stopped');
    }
    expect(slotFailureReason(null, null)).toBe('the run stopped');
  });
});

describe('the failed slot messages', () => {
  it('writes the running, the ended and the card messages', () => {
    expect(runningFailedLine('0900', 'the pricing model found no solution')).toBe(
      '09:00 failed: the pricing model found no solution. The other slots go on; you can run 09:00 again alone when the day has ended.',
    );
    expect(endedFailedLine('0900', 'the run stopped')).toBe(
      '09:00 failed: the run stopped. The day is a result without 09:00: it is a gap on the charts and cannot be chosen in the traveller view.',
    );
    expect(cardFailedLine('0900', 'the run stopped')).toBe('09:00 failed: the run stopped.');
  });
});

describe('the ended day', () => {
  it('writes the heading and the line, counts of 0 left out except done', () => {
    expect(endedHeading(12, 13)).toBe('The day has ended · 12 of 13 slots priced');
    expect(endedLine(slots('done', 'failed', 'done'), 4 * 3600 + 31 * 60)).toBe(
      '2 done · 1 failed · 4 h 31 min',
    );
    expect(endedLine(slots('done', 'done'), null)).toBe('2 done');
  });

  it('writes the run-again button and its note with and without a duration', () => {
    expect(runSlotAgainLabel('0900')).toBe('Run 09:00 again');
    expect(RUN_THIS_SLOT_AGAIN).toBe('Run this slot again');
    expect(OPEN_FULL_DAY).toBe('Open the results for full day');
    expect(rerunNote(4020)).toBe('About 1 h 07 min · the other slots are kept.');
    expect(rerunNote(null)).toBe('the other slots are kept.');
    expect(NO_SOLUTION_AGAIN).toBe(
      'Same routes and travellers: the model may again find no solution.',
    );
    expect(GRAPH_CHANGED_LINE).toBe(
      "The trip planner's graph changed since this day ran: run the day again as a new version.",
    );
  });

  it('finds the first priced slot', () => {
    const answer = [
      { slot: '0800', priced: false },
      { slot: '0900', priced: true },
    ];
    expect(firstPricedSlot(answer)).toBe('0900');
    expect(firstPricedSlot([{ slot: '0800', priced: false }])).toBeNull();
  });
});

describe('one slot running again', () => {
  it('writes the heading with and without time left, and the stay-open line', () => {
    expect(runningAgainHeading('0900', 3000)).toBe('Running 09:00 again · about 50 min 0 s left');
    expect(runningAgainHeading('0900', 0)).toBe('Running 09:00 again');
    expect(runningAgainHeading('0900', null)).toBe('Running 09:00 again');
    expect(stayOpenLine(12, '0900')).toBe(
      'The results for full day stay open on the 12 priced slots; 09:00 joins it when this run ends.',
    );
  });
});

describe('cancelling a day run', () => {
  it("asks the running day run's question, with the note", () => {
    expect(CANCEL_DAY_RUN).toBe('Cancel the run…');
    expect(dayCancelQuestion('C')).toBe(
      'Cancel this run? The running slot stops and is not stored; slots already ended are kept. Version C keeps them: you can run each slot not priced again, or duplicate it.',
    );
    expect(FULL_DAY_OPENS).toBe('The results for full day open when the last slot has ended.');
  });
});

describe('the slot strip and the panel', () => {
  it('writes each cell with its symbol and word, the step in words and the price', () => {
    expect(
      ['done', 'running', 'waiting', 'failed', 'not_run'].map((s) => cellLabel(s as RunSlotState)),
    ).toEqual(['✓ done', '● running', '○ waiting', '✕ failed', '○ not priced · the run stopped']);
    expect(stepInWords('travellers_and_bikes')).toBe('travellers and bikes');
    expect(stepInWords('traveller_simulation')).toBe('traveller simulation');
    expect(cellPrice({ value: 1.214, unit: 'chf_per_bike_leg', source: 'derived' })).toBe('1.21');
    expect(cellPrice({ value: null, unit: 'chf_per_bike_leg', source: 'derived' })).toBe('—');
    expect(cellPrice(null)).toBe(NOT_COMPUTED_YET);
    expect(NOT_COMPUTED_YET).toBe('not computed yet');
    expect(STRIP_CAPTION).toBe(
      "Under a done slot: its mean bike price, CHF per ride, computed from the model's flows",
    );
  });

  it('writes the panel heading and its four steps', () => {
    expect(panelHeading('1000')).toBe('10:00 · in progress');
    expect(
      panelStepLabels('1000', '2025-03-11', {
        level: 100,
        travellers: { perPairLow: 10, perPairHigh: 70, total: null },
      }),
    ).toEqual([
      'Routes at 10:00 on Tue 11 Mar 2025 (trip planner)',
      'Travellers and bikes · demand 100% · 10 to 70 per hub pair · bikes: one random draw, the same at every slot',
      'Pricing model',
      'Traveller simulation, with these prices and with the flat price',
    ]);
  });

  it('writes a step time: elapsed while running, duration once done, reused when kept', () => {
    const at = new Date('2026-11-27T10:00:00Z');
    expect(stepTimeText(step({ state: 'running', startedAt: at }), 65)).toBe('1 min 5 s');
    expect(
      stepTimeText(
        step({ state: 'done', startedAt: at, finishedAt: new Date(at.getTime() + 42_000) }),
        0,
      ),
    ).toBe('42 s');
    expect(stepTimeText(step({ state: 'kept' }), 0)).toBe(REUSED);
    expect(REUSED).toBe('reused');
    expect(stepTimeText(step({ state: 'pending' }), 0)).toBe('');
  });
});

describe('the menu', () => {
  it("writes a day version's day line", () => {
    expect(menuDayLine(version({}))).toBe('Tue 11 Mar 2025 · 06:00–18:00 · every 1 h');
  });

  it('writes the result line of a migrated result and the version line of a migrated version without one', () => {
    const migrated = {
      origin: 'one_period' as const,
      day: { date: '2025-03-10', from: '0830', to: '0830', every: 60 },
    };
    expect(menuDayLine(version({ ...migrated, state: 'result' }))).toBe(
      'Earlier one-period result · Mon 10 Mar 2025',
    );
    expect(menuDayLine(version({ ...migrated, state: 'cancelled' }))).toBe(
      'Earlier one-period version · Mon 10 Mar 2025',
    );
    expect(menuDayLine(version({ ...migrated, state: 'failed' }))).toBe(
      'Earlier one-period version · Mon 10 Mar 2025',
    );
  });

  it('offers a slot re-run on a day version only', () => {
    expect(offersSlotRerun(version({ origin: 'day' }))).toBe(true);
    expect(offersSlotRerun(version({ origin: 'one_period' }))).toBe(false);
  });

  it('says the trip planner could not serve the date', () => {
    expect(unservedDateLine('2025-03-11')).toBe(
      'The trip planner could not serve Tue 11 Mar 2025 when the run started.',
    );
  });
});

describe('the run lines', () => {
  it('writes the day run line and the day ready line', () => {
    expect(runLineDay('C', 5, 13, '1000', 4 * 3600 + 31 * 60)).toBe(
      '● Version C · slot 5 of 13 · 10:00 · 4 h 31 min',
    );
    expect(runLineDayReady('C', 12, 13)).toBe('✓ Version C: day ready · 12 of 13 slots');
    expect(runLineDay('C', 2, 4, '0900', 65, 1)).toBe(
      '● Version C · slot 2 of 4 · 09:00 · 1 min 5 s · 1 queued',
    );
  });
});

describe('the slots not priced, run again in one run', () => {
  it('names the page of a version that was run', () => {
    expect(PRICING_AND_RUN).toBe('Pricing goals and run');
  });

  it('takes every failed slot and every slot not run, in slot order', () => {
    expect(slotsToRunAgain(slots('done', 'failed', 'not_run', 'failed'))).toEqual([
      '0900',
      '1000',
      '1100',
    ]);
    expect(slotsToRunAgain(slots('done', 'running', 'waiting'))).toEqual([]);
  });

  it('says "failed" when every slot to run failed, "not priced" when one did not run', () => {
    expect(runSlotsAgainLabel(slots('failed', 'done', 'failed', 'failed'))).toBe(
      'Run the 3 failed slots again',
    );
    expect(runSlotsAgainLabel(slots('failed', 'not_run', 'done'))).toBe(
      'Run the 2 slots not priced again',
    );
  });

  it('notes the one run and its duration, the duration left out on a first run', () => {
    expect(runSlotsAgainNote(3, 4020)).toBe(
      'About 3 h 21 min · one run: the worker prices one slot at a time, in time order; the priced slots are kept.',
    );
    expect(runSlotsAgainNote(2, null)).toBe(
      'one run: the worker prices one slot at a time, in time order; the priced slots are kept.',
    );
  });

  it('heads the run with its slots, the running one and the time left for the running and waiting ones', () => {
    expect(runningSlotsAgainHeading(slots('failed', 'running', 'waiting'), 600)).toBe(
      'Running 08:00, 09:00 and 10:00 again · now 09:00 · about 20 min 0 s left',
    );
    expect(runningSlotsAgainHeading(slots('waiting', 'waiting'), null)).toBe(
      'Running 08:00 and 09:00 again',
    );
    expect(runningSlotsAgainHeading(slots('running'), null)).toBe(
      'Running 08:00 again · now 08:00',
    );
  });

  it('states how the worker takes the slots and what the results for full day keep', () => {
    expect(SLOTS_IN_TURN).toBe(
      'The worker prices one slot at a time: the slots of this run start one after the other, in time order. A slot that fails leaves the others to run.',
    );
    expect(slotsStayOpenLine(2)).toBe(
      'The results for full day stay open on the 2 priced slots; each slot of this run joins it once priced.',
    );
  });
});
