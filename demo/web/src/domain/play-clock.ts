// The clock of S-5: where the day is, in minutes from the start of its first step. Everything is
// read from `manifest.steps` and `manifest.step_minutes` (PI-6): no step count, step length or
// clock time is written here. Playback runs 3 s of real time per 60 minutes of day at 1×.
import type { PlayManifest, PlayStop } from './play-bundle';

type Clocked = Pick<PlayManifest, 'steps' | 'stepMinutes'>;

/** 0.5×, 1× or 2×. */
export type Speed = 0.5 | 1 | 2;

export const SPEEDS: readonly Speed[] = [0.5, 1, 2];

/** Real milliseconds per 60 minutes of day at 1× (UX-SPEC § S-5). */
const MS_PER_60_MINUTES = 3000;
const MINUTES_60 = 60;

/** Under reduced motion one step every 3 s at 1× (UX-SPEC § S-5). */
const REDUCED_STEP_MS = 3000;

/** The most tick labels the timeline writes; the others are ticks without a label. */
const MAX_TICK_LABELS = 14;

/**
 * Where the player is: `t` in minutes of day, `furthest` the furthest `t` reached, `ended` once
 * the day has reached its end (it stays true when the visitor drags back).
 */
export interface DayPosition {
  readonly t: number;
  readonly furthest: number;
  readonly ended: boolean;
}

export const START_POSITION: DayPosition = { t: 0, furthest: 0, ended: false };

/** The day's length in minutes: its steps × their length. */
export function daySpanMinutes(manifest: Clocked): number {
  return manifest.steps.length * manifest.stepMinutes;
}

/** How long one step plays, in real milliseconds. */
export function stepDurationMs(stepMinutes: number, speed: Speed): number {
  return (MS_PER_60_MINUTES * stepMinutes) / MINUTES_60 / speed;
}

/** How long the whole day plays, in real milliseconds. */
export function dayDurationMs(manifest: Clocked, speed: Speed): number {
  return manifest.steps.length * stepDurationMs(manifest.stepMinutes, speed);
}

/** Under reduced motion: the real milliseconds between two steps. */
export function stepIntervalMs(speed: Speed): number {
  return REDUCED_STEP_MS / speed;
}

/** The index of the step on screen at `t`; the last step at the end of the day. */
export function stepOnScreen(t: number, manifest: Clocked): number | null {
  const count = manifest.steps.length;
  if (count === 0) return null;
  return Math.max(0, Math.min(Math.floor(t / manifest.stepMinutes), count - 1));
}

/** How far into the step on screen `t` is, 0 … 1. */
export function fractionInStep(t: number, manifest: Clocked): number {
  const index = stepOnScreen(t, manifest);
  if (index === null) return 0;
  const into = (t - index * manifest.stepMinutes) / manifest.stepMinutes;
  return Math.max(0, Math.min(1, into));
}

function moveTo(position: DayPosition, t: number, span: number): DayPosition {
  const clamped = Math.max(0, Math.min(span, t));
  return {
    t: clamped,
    furthest: Math.max(position.furthest, clamped),
    ended: position.ended || clamped >= span,
  };
}

/** The position after `elapsedMs` of real time at `speed`, clamped to the end of the day. */
export function advance(
  position: DayPosition,
  elapsedMs: number,
  speed: Speed,
  manifest: Clocked,
): DayPosition {
  const span = daySpanMinutes(manifest);
  if (position.t >= span) return position;
  const minutes = (elapsedMs * speed * MINUTES_60) / MS_PER_60_MINUTES;
  return moveTo(position, position.t + minutes, span);
}

/**
 * → moves to the next step's start (the end of the day after the last step) and extends the
 * furthest, as playing would; ← moves to the previous step's start. Both stay in the day.
 */
export function stepBy(position: DayPosition, direction: 1 | -1, manifest: Clocked): DayPosition {
  const index = stepOnScreen(position.t, manifest);
  if (index === null) return position;
  const span = daySpanMinutes(manifest);
  if (direction === 1) return moveTo(position, (index + 1) * manifest.stepMinutes, span);
  if (index === 0) return position;
  return { ...position, t: (index - 1) * manifest.stepMinutes };
}

/** The position at `t`, never beyond the furthest played (drag to a step already played). */
export function seek(position: DayPosition, t: number): DayPosition {
  return { ...position, t: Math.max(0, Math.min(position.furthest, t)) };
}

const STEP_TIME = /^(\d{2})(\d{2})$/;
const MINUTES_PER_DAY = 24 * MINUTES_60;

/** `HH:MM` at `t` minutes after the first step's time. */
export function clockLabel(t: number, manifest: Pick<PlayManifest, 'steps'>): string {
  const match = STEP_TIME.exec(manifest.steps[0] ?? '');
  const first = match === null ? 0 : Number(match[1]) * MINUTES_60 + Number(match[2]);
  const total = (((first + Math.floor(t)) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hh = String(Math.floor(total / MINUTES_60)).padStart(2, '0');
  const mm = String(total % MINUTES_60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * The day as every screen names it: from its first step's time to the end of its last step, the
 * span S-5's clock runs (06:00 → 19:00 for thirteen hourly steps from 06:00).
 */
export function dayPeriod(manifest: Clocked): { first: string; last: string } {
  return {
    first: clockLabel(0, manifest),
    last: clockLabel(daySpanMinutes(manifest), manifest),
  };
}

export interface TimelineTick {
  /** Where the tick sits on the timeline, 0 … 1. */
  readonly fraction: number;
  /** Its clock time, `null` on a tick the timeline leaves unlabelled. */
  readonly label: string | null;
}

/** One tick per step boundary, from the first step's start to the end of the day. */
export function timelineTicks(manifest: Clocked): TimelineTick[] {
  const count = manifest.steps.length;
  if (count === 0) return [];
  const every = Math.max(1, Math.ceil((count + 1) / MAX_TICK_LABELS));
  return Array.from({ length: count + 1 }, (_, k) => ({
    fraction: k / count,
    label: k % every === 0 ? clockLabel(k * manifest.stepMinutes, manifest) : null,
  }));
}

export interface StopMark {
  readonly kind: PlayStop['kind'];
  readonly time: string;
  readonly fraction: number;
}

/** The stops on the timeline, each at its step's start; a stop at no step of the day is left out. */
export function stopMarks(manifest: Clocked & Pick<PlayManifest, 'stops'>): StopMark[] {
  const span = daySpanMinutes(manifest);
  return manifest.stops.flatMap((stop) => {
    const index = manifest.steps.indexOf(stop.time);
    if (index === -1) return [];
    return [{ kind: stop.kind, time: stop.time, fraction: (index * manifest.stepMinutes) / span }];
  });
}

type Stopped = Clocked & { readonly stops: readonly Pick<PlayStop, 'time'>[] };

/** A stop of `manifest.stops` (`at`, its index there) and its step start in minutes of day. */
export interface StopAt {
  readonly at: number;
  readonly start: number;
}

/** The stops at a step of the day, by step start (then manifest order); others never open. */
export function stopIndices(manifest: Stopped): StopAt[] {
  return manifest.stops
    .flatMap((stop, at) => {
      const index = manifest.steps.indexOf(stop.time);
      return index === -1 ? [] : [{ at, start: index * manifest.stepMinutes }];
    })
    .sort((a, b) => a.start - b.start || a.at - b.at);
}

export interface StopReached {
  readonly at: number;
  /** The position held at the stop's step start. */
  readonly position: DayPosition;
}

/**
 * The first stop not yet opened whose step start lies between `before` and `after` (both
 * included, so a stop at the start of the day, or a second stop at the step just left, opens):
 * the player halts there instead of at `after`, whether it moved by a frame or by →.
 */
export function stopReached(
  before: DayPosition,
  after: DayPosition,
  manifest: Stopped,
  opened: ReadonlySet<number>,
): StopReached | null {
  const next = stopIndices(manifest).find(
    ({ at, start }) => !opened.has(at) && start >= before.t && start <= after.t,
  );
  if (next === undefined) return null;
  return {
    at: next.at,
    position: {
      t: next.start,
      furthest: Math.max(before.furthest, next.start),
      ended: before.ended,
    },
  };
}
