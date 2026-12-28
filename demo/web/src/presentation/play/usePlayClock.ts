import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayManifest, PlayStop } from '../../domain/play-bundle';
import {
  START_POSITION,
  advance,
  daySpanMinutes,
  fractionInStep,
  seek,
  stepBy,
  stepIntervalMs,
  stepOnScreen,
  stopReached,
  type DayPosition,
  type Speed,
} from '../../domain/play-clock';

type Clocked = Pick<PlayManifest, 'steps' | 'stepMinutes'> & {
  readonly stops?: readonly PlayStop[];
};

// A frame advances the day by at most this much real time: a tab that was hidden resumes where
// it was instead of jumping ahead.
const MAX_FRAME_MS = 1000;

interface ClockState {
  readonly started: boolean;
  readonly playing: boolean;
  readonly position: DayPosition;
  readonly speed: Speed;
  /** The index in `manifest.stops` of the stop open now, `null` when none is. */
  readonly stopAt: number | null;
  /** The stops opened in this visit: each opens once (never stored). */
  readonly opened: ReadonlySet<number>;
}

const INITIAL: ClockState = {
  started: false,
  playing: false,
  position: START_POSITION,
  speed: 1,
  stopAt: null,
  opened: new Set(),
};

export interface PlayClock extends Omit<ClockState, 'stopAt'> {
  /** The stop open now: the day is paused there and its inputs are inert. */
  readonly stop: PlayStop | null;
  /** Closes the open stop and plays on. */
  readonly resume: () => void;
  /** The step on screen, `null` before the start. */
  readonly index: number | null;
  /** The furthest step played, `null` before the start. */
  readonly furthestIndex: number | null;
  /** How far into the step on screen the day is, 0 … 1. */
  readonly fraction: number;
  readonly span: number;
  readonly start: () => void;
  readonly toggle: () => void;
  readonly setSpeed: (speed: Speed) => void;
  readonly step: (direction: 1 | -1) => void;
  readonly seekTo: (t: number) => void;
}

function stopsAtEnd(state: ClockState, position: DayPosition, span: number): ClockState {
  return { ...state, position, playing: state.playing && position.t < span };
}

/**
 * The state after moving forward to `next`: held at the first stop not yet opened on the way
 * (it opens, the day pauses), else at `next`, pausing at the end of the day.
 */
function moveForward(
  state: ClockState,
  next: DayPosition,
  manifest: Clocked,
  span: number,
): ClockState {
  const reached = stopReached(
    state.position,
    next,
    { ...manifest, stops: manifest.stops ?? [] },
    state.opened,
  );
  if (reached === null) return stopsAtEnd(state, next, span);
  return {
    ...state,
    position: reached.position,
    playing: false,
    stopAt: reached.at,
    opened: new Set([...state.opened, reached.at]),
  };
}

/** Keys the page leaves to the element: typing, and the native activation of a control. */
function ownsKey(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
    return true;
  }
  // The timeline handles its own arrows; Space still plays and pauses there.
  if (target.getAttribute('role') === 'slider') return key !== ' ';
  return key === ' ' && ['BUTTON', 'A', 'SUMMARY'].includes(target.tagName);
}

/**
 * S-5's player: the day's position in minutes, played by `requestAnimationFrame` and
 * `performance.now()` at 3 s per 60 minutes at 1×, or one step per interval under reduced
 * motion. Space plays and pauses, ← → step, while the day is started. `onEnd` is called once,
 * when the day first reaches its end.
 */
export function usePlayClock(
  manifest: Clocked,
  { reduced, onEnd }: { reduced: boolean; onEnd: () => void },
): PlayClock {
  const [state, setState] = useState<ClockState>(INITIAL);
  const span = daySpanMinutes(manifest);
  const { started, playing, speed, position } = state;

  useEffect(() => {
    if (!started || !playing || reduced) return undefined;
    let last = performance.now();
    let frame = 0;
    const tick = () => {
      const now = performance.now();
      const elapsed = Math.min(MAX_FRAME_MS, now - last);
      last = now;
      setState((current) =>
        current.stopAt !== null
          ? current
          : moveForward(
              current,
              advance(current.position, elapsed, current.speed, manifest),
              manifest,
              span,
            ),
      );
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [started, playing, reduced, manifest, span]);

  useEffect(() => {
    if (!started || !playing || !reduced) return undefined;
    const timer = setInterval(() => {
      setState((current) =>
        current.stopAt !== null
          ? current
          : moveForward(current, stepBy(current.position, 1, manifest), manifest, span),
      );
    }, stepIntervalMs(speed));
    return () => {
      clearInterval(timer);
    };
  }, [started, playing, reduced, speed, manifest, span]);

  const ended = useRef(false);
  const endCallback = useRef(onEnd);
  useEffect(() => {
    endCallback.current = onEnd;
  }, [onEnd]);
  useEffect(() => {
    if (!position.ended || ended.current) return;
    ended.current = true;
    endCallback.current();
  }, [position.ended]);

  const start = useCallback(() => {
    // A stop at the first step opens as the day starts, not on the first frame or interval tick.
    setState((current) =>
      current.started
        ? current
        : moveForward(
            { ...current, started: true, playing: true },
            current.position,
            manifest,
            span,
          ),
    );
  }, [manifest, span]);
  const toggle = useCallback(() => {
    setState((current) => {
      if (!current.started || current.stopAt !== null) return current;
      if (current.playing) return { ...current, playing: false };
      // Played again at the end of the day, the day starts over from its first step.
      const position =
        current.position.t >= span ? { ...current.position, t: 0 } : current.position;
      return { ...current, position, playing: true };
    });
  }, [span]);
  const step = useCallback(
    (direction: 1 | -1) => {
      setState((current) => {
        if (!current.started || current.stopAt !== null) return current;
        const next = stepBy(current.position, direction, manifest);
        return direction === 1
          ? moveForward(current, next, manifest, span)
          : stopsAtEnd(current, next, span);
      });
    },
    [manifest, span],
  );
  const seekTo = useCallback((t: number) => {
    setState((current) =>
      current.started && current.stopAt === null
        ? { ...current, position: seek(current.position, t) }
        : current,
    );
  }, []);
  const resume = useCallback(() => {
    setState((current) => {
      if (current.stopAt === null) return current;
      // A second stop at the same step opens at once, without moving the day.
      return moveForward(
        { ...current, stopAt: null, playing: true },
        current.position,
        manifest,
        span,
      );
    });
  }, [manifest, span]);
  const setSpeed = useCallback((next: Speed) => {
    setState((current) => ({ ...current, speed: next }));
  }, []);

  useEffect(() => {
    if (!started) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || ownsKey(event.target, event.key)) {
        return;
      }
      if (event.key === ' ') {
        event.preventDefault();
        toggle();
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        step(event.key === 'ArrowRight' ? 1 : -1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [started, toggle, step]);

  const { stopAt, ...rest } = state;
  return {
    ...rest,
    stop: stopAt === null ? null : (manifest.stops?.[stopAt] ?? null),
    resume,
    index: started ? stepOnScreen(position.t, manifest) : null,
    furthestIndex: started ? stepOnScreen(position.furthest, manifest) : null,
    fraction: started ? fractionInStep(position.t, manifest) : 0,
    span,
    start,
    toggle,
    setSpeed,
    step,
    seekTo,
  };
}
