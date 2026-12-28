import { describe, expect, it } from 'vitest';
import type { PlayManifest, PlayStop } from './play-bundle';
import {
  START_POSITION,
  advance,
  clockLabel,
  dayDurationMs,
  daySpanMinutes,
  fractionInStep,
  seek,
  stepBy,
  stepDurationMs,
  stepIntervalMs,
  stepOnScreen,
  stopMarks,
  timelineTicks,
  type DayPosition,
} from './play-clock';

type Clocked = Pick<PlayManifest, 'steps' | 'stepMinutes'>;

/** A day of `count` steps of `minutes` from 06:00. */
function day(count: number, minutes: number): Clocked {
  const steps = Array.from({ length: count }, (_, at) => {
    const total = 6 * 60 + at * minutes;
    const hh = String(Math.floor(total / 60)).padStart(2, '0');
    const mm = String(total % 60).padStart(2, '0');
    return `${hh}${mm}`;
  });
  return { steps, stepMinutes: minutes };
}

const hourly = day(13, 60);
const halfHourly = day(26, 30);

const at = (t: number, furthest = t, ended = false): DayPosition => ({ t, furthest, ended });

describe('play-clock', () => {
  it('13 steps of 60 and 26 of 30 give the same span', () => {
    for (const manifest of [hourly, halfHourly]) {
      expect(daySpanMinutes(manifest)).toBe(780);
      expect(dayDurationMs(manifest, 1)).toBe(39_000);
      expect(dayDurationMs(manifest, 2)).toBe(19_500);
      expect(dayDurationMs(manifest, 0.5)).toBe(78_000);
      expect(clockLabel(0, manifest)).toBe('06:00');
      expect(clockLabel(daySpanMinutes(manifest), manifest)).toBe('19:00');
    }
    expect(stepDurationMs(60, 1)).toBe(3000);
    expect(stepDurationMs(30, 1)).toBe(1500);
    expect(stepDurationMs(60, 2)).toBe(1500);
    expect(stepDurationMs(30, 0.5)).toBe(3000);
  });

  it('steps once per interval under reduced motion, scaled by the speed', () => {
    expect(stepIntervalMs(1)).toBe(3000);
    expect(stepIntervalMs(2)).toBe(1500);
    expect(stepIntervalMs(0.5)).toBe(6000);
  });

  it('puts the step on screen at its boundaries, the last one at the end of the day', () => {
    expect(stepOnScreen(0, hourly)).toBe(0);
    expect(stepOnScreen(59.9, hourly)).toBe(0);
    expect(stepOnScreen(60, hourly)).toBe(1);
    expect(stepOnScreen(780, hourly)).toBe(12);
    expect(stepOnScreen(30, halfHourly)).toBe(1);
    expect(stepOnScreen(0, { steps: [], stepMinutes: 60 })).toBeNull();
  });

  it('gives the fraction of the step on screen played', () => {
    expect(fractionInStep(0, hourly)).toBe(0);
    expect(fractionInStep(90, hourly)).toBe(0.5);
    expect(fractionInStep(780, hourly)).toBe(1);
    expect(fractionInStep(15, halfHourly)).toBe(0.5);
    expect(fractionInStep(10, { steps: [], stepMinutes: 60 })).toBe(0);
  });

  it('advances 60 minutes of day per 3 s at 1×, clamps to the end and sets ended', () => {
    expect(advance(START_POSITION, 1500, 1, hourly)).toEqual(at(30));
    expect(advance(START_POSITION, 1500, 2, hourly)).toEqual(at(60));
    expect(advance(at(30, 120), 1500, 0.5, hourly)).toEqual(at(45, 120));
    const end = advance(at(770), 3000, 1, hourly);
    expect(end).toEqual(at(780, 780, true));
    expect(advance(end, 3000, 1, hourly)).toBe(end);
  });

  it('moves → to the next step start and extends the furthest; ← to the previous start', () => {
    expect(stepBy(at(10), 1, hourly)).toEqual(at(60));
    expect(stepBy(at(60, 300), 1, hourly)).toEqual(at(120, 300));
    expect(stepBy(at(720), 1, hourly)).toEqual(at(780, 780, true));
    expect(stepBy(at(130, 200), -1, hourly)).toEqual(at(60, 200));
    expect(stepBy(at(780, 780, true), -1, hourly)).toEqual(at(660, 780, true));
  });

  it('keeps ← at the first step where it is', () => {
    const first = at(0, 200);
    expect(stepBy(first, -1, hourly)).toBe(first);
    const inFirst = at(20, 200);
    expect(stepBy(inFirst, -1, hourly)).toBe(inFirst);
    const empty = { steps: [], stepMinutes: 60 };
    expect(stepBy(first, 1, empty)).toBe(first);
  });

  it('seeks only up to the furthest position played', () => {
    expect(seek(at(300, 400), 500)).toEqual(at(400, 400));
    expect(seek(at(300, 400), 120)).toEqual(at(120, 400));
    expect(seek(at(300, 400), -5)).toEqual(at(0, 400));
  });

  it('labels the clock from the first step, never from a fixed time', () => {
    const late = { steps: ['2230', '2300'], stepMinutes: 30 };
    expect(clockLabel(0, late)).toBe('22:30');
    expect(clockLabel(60, late)).toBe('23:30');
    expect(clockLabel(95, late)).toBe('00:05');
    expect(clockLabel(10, { steps: [] })).toBe('00:10');
  });

  it('draws one tick per step boundary and thins the labels on a long day', () => {
    const ticks = timelineTicks(hourly);
    expect(ticks).toHaveLength(14);
    expect(ticks[0]).toEqual({ fraction: 0, label: '06:00' });
    expect(ticks[13]).toEqual({ fraction: 1, label: '19:00' });
    expect(ticks.every((tick) => tick.label !== null)).toBe(true);
    const half = timelineTicks(halfHourly);
    expect(half).toHaveLength(27);
    expect(half[1]?.label).toBeNull();
    expect(half[2]?.label).toBe('07:00');
    expect(timelineTicks({ steps: [], stepMinutes: 60 })).toEqual([]);
  });

  it('marks each stop at the start of its step, by its time', () => {
    const stops: PlayStop[] = [
      { kind: 'traveller', time: '0800', pair: null },
      { kind: 'quiet', time: '1100', pair: null },
      { kind: 'evening', time: '2300', pair: null },
    ];
    expect(stopMarks({ ...hourly, stops })).toEqual([
      { kind: 'traveller', time: '0800', fraction: 120 / 780 },
      { kind: 'quiet', time: '1100', fraction: 300 / 780 },
    ]);
    expect(stopMarks({ ...halfHourly, stops })[0]?.fraction).toBe(120 / 780);
  });
});
