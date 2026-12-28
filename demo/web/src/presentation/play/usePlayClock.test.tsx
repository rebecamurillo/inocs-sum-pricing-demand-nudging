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
