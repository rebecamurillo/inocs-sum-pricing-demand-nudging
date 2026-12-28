import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayClock } from './usePlayClock';

const MANIFEST = { steps: ['0600', '0700', '0800'], stepMinutes: 60 };

function press(target: HTMLElement, key: string) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

describe('usePlayClock keys', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  function started() {
    const hook = renderHook(() => usePlayClock(MANIFEST, { reduced: true, onEnd: vi.fn() }));
    act(() => {
      hook.result.current.start();
    });
    return hook;
  }

  it('Space on the page plays and pauses', () => {
    const { result } = started();
    expect(result.current.playing).toBe(true);
    act(() => {
      press(document.body, ' ');
    });
    expect(result.current.playing).toBe(false);
  });

  it('Space on a focused <summary> opens it and leaves the day playing', () => {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    details.append(summary);
    document.body.append(details);
    const { result } = started();
    act(() => {
      press(summary, ' ');
    });
    expect(result.current.playing).toBe(true);
  });
});

describe('usePlayClock stops', () => {
  const STOPS = {
    steps: ['0600', '0700', '0800'],
    stepMinutes: 60,
    stops: [
      { kind: 'traveller' as const, time: '0700', pair: null },
      { kind: 'evening' as const, time: '0700', pair: null },
    ],
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function started(reduced: boolean) {
    const onEnd = vi.fn();
    const hook = renderHook(() => usePlayClock(STOPS, { reduced, onEnd }));
    act(() => {
      hook.result.current.start();
    });
    return { ...hook, onEnd };
  }

  it('a frame across a stop pauses at its step start, and resume goes on', () => {
    const { result } = started(false);
    act(() => {
      for (let frame = 0; frame < 300; frame += 1) vi.advanceTimersToNextFrame();
    });
    expect(result.current.stop?.kind).toBe('traveller');
    expect(result.current.position.t).toBe(60);
    expect(result.current.playing).toBe(false);
    expect(result.current.fraction).toBe(0);

    act(() => {
      result.current.resume();
    });
    // The second stop at the same step opens at once, without moving the day.
    expect(result.current.stop?.kind).toBe('evening');
    expect(result.current.position.t).toBe(60);
    act(() => {
      result.current.resume();
    });
    expect(result.current.stop).toBeNull();
    expect(result.current.playing).toBe(true);
    act(() => {
      for (let frame = 0; frame < 20; frame += 1) vi.advanceTimersToNextFrame();
    });
    expect(result.current.position.t).toBeGreaterThan(60);
    expect(result.current.opened).toEqual(new Set([0, 1]));
  });

  it('opens a stop at the first step as the day starts, under reduced motion too', () => {
    const first = { ...STOPS, stops: [{ kind: 'traveller' as const, time: '0600', pair: null }] };
    const { result } = renderHook(() => usePlayClock(first, { reduced: true, onEnd: vi.fn() }));
    act(() => {
      result.current.start();
    });
    expect(result.current.stop?.kind).toBe('traveller');
    expect(result.current.position.t).toBe(0);
    expect(result.current.playing).toBe(false);
  });

  it('leaves play, the steps and the timeline inert while a stop is open', () => {
    const { result } = started(true);
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(result.current.stop?.kind).toBe('traveller');
    act(() => {
      result.current.toggle();
      result.current.step(1);
      result.current.step(-1);
      result.current.seekTo(0);
      press(document.body, ' ');
      press(document.body, 'ArrowRight');
    });
    expect(result.current.position.t).toBe(60);
    expect(result.current.playing).toBe(false);
    expect(result.current.stop?.kind).toBe('traveller');
  });

  it('opens a stop that → steps onto, once; replay after the end does not reopen it', () => {
    const { result, onEnd } = started(true);
    act(() => {
      result.current.toggle();
    });
    act(() => {
      result.current.step(1);
    });
    expect(result.current.stop?.kind).toBe('traveller');
    act(() => {
      result.current.resume();
      result.current.resume();
      result.current.toggle();
    });
    act(() => {
      result.current.step(1);
      result.current.step(1);
    });
    expect(result.current.position.ended).toBe(true);
    expect(onEnd).toHaveBeenCalledTimes(1);
    // Played again from the start, and stepped back over: no stop opens again.
    act(() => {
      result.current.toggle();
    });
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(result.current.stop).toBeNull();
    expect(result.current.position.t).toBe(120);
  });
});
