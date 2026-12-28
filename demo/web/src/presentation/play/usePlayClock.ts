import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayManifest } from '../../domain/play-bundle';
import {
  START_POSITION,
  advance,
  daySpanMinutes,
  fractionInStep,
  seek,
  stepBy,
  stepIntervalMs,
  stepOnScreen,
  type DayPosition,
  type Speed,
} from '../../domain/play-clock';

type Clocked = Pick<PlayManifest, 'steps' | 'stepMinutes'>;

// A frame advances the day by at most this much real time: a tab that was hidden resumes where
// it was instead of jumping ahead.
const MAX_FRAME_MS = 1000;

interface ClockState {
  readonly started: boolean;
  readonly playing: boolean;
  readonly position: DayPosition;
  readonly speed: Speed;
}

const INITIAL: ClockState = {
  started: false,
  playing: false,
  position: START_POSITION,
  speed: 1,
};

export interface PlayClock extends ClockState {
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
        stopsAtEnd(current, advance(current.position, elapsed, current.speed, manifest), span),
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
      setState((current) => stopsAtEnd(current, stepBy(current.position, 1, manifest), span));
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
    setState((current) =>
      current.started ? current : { ...current, started: true, playing: true },
    );
  }, []);
  const toggle = useCallback(() => {
    setState((current) => {
      if (!current.started) return current;
      if (current.playing) return { ...current, playing: false };
      // Played again at the end of the day, the day starts over from its first step.
      const position =
        current.position.t >= span ? { ...current.position, t: 0 } : current.position;
      return { ...current, position, playing: true };
    });
  }, [span]);
  const step = useCallback(
    (direction: 1 | -1) => {
      setState((current) =>
        current.started
          ? stopsAtEnd(current, stepBy(current.position, direction, manifest), span)
          : current,
      );
    },
    [manifest, span],
  );
  const seekTo = useCallback((t: number) => {
    setState((current) =>
      current.started ? { ...current, position: seek(current.position, t) } : current,
    );
  }, []);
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

  return {
    ...state,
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
