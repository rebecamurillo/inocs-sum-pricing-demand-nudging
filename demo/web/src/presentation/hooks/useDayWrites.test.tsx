import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDayWrites, type DayChange, type DayWriteOutcome } from './useDayWrites';

interface Call {
  readonly change: DayChange;
  readonly answer: (outcome?: DayWriteOutcome) => void;
  readonly fail: (error: unknown) => void;
}

/** `after` as the goals' autosave builds it: every write after every one before it. */
function chain() {
  let settled: Promise<void> = Promise.resolve();
  return <T,>(write: () => Promise<T>): Promise<T> => {
    const done = settled.then(write);
    settled = done.then(
      () => undefined,
      () => undefined,
    );
    return done;
  };
}

/** The hook with a recording `write` whose every call waits for the test to answer it. */
function setup() {
  const calls: Call[] = [];
  const write = vi.fn(
    (change: DayChange) =>
      new Promise<DayWriteOutcome>((resolve, reject) => {
        calls.push({
          change,
          answer: (outcome = 'stored') => {
            resolve(outcome);
          },
          fail: reject,
        });
      }),
  );
  const after = chain();
  const onFailed = vi.fn();
  const hook = renderHook(() => useDayWrites({ write, after, onFailed }));
  const call = (at: number): Call => {
    const found = calls[at];
    if (found === undefined) throw new Error(`no write ${String(at)}`);
    return found;
  };
  return { ...hook, calls, call, write, after, onFailed };
}

const times = (from: string, to = '1800', every = 60): DayChange => ({
  kind: 'times',
  from,
  to,
  every,
});
const levels = (level: number): DayChange => ({ kind: 'levels', levels: { '0600': level } });
const date = (value: string): DayChange => ({ kind: 'date', date: value });

const wait = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

/** Rejects with what `promise` rejected with; fails the test when it resolved. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('resolved');
    },
    (reason: unknown) => reason,
  );
}

describe('useDayWrites', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends two times changes inside one delay as one write, the last', async () => {
    const { result, write } = setup();

    act(() => {
      result.current.schedule(times('0700'));
    });
    await wait(300);
    act(() => {
      result.current.schedule(times('0800'));
    });
    await wait(499);
    expect(write).not.toHaveBeenCalled();
    await wait(1);

    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(times('0800'));
  });

  it('sends a pending levels change at once when times change, and the times after its answer', async () => {
    const { result, write, call } = setup();

    act(() => {
      result.current.schedule(levels(150));
    });
    act(() => {
      result.current.schedule(times('0700'));
    });
    await wait(0);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenLastCalledWith(levels(150));

    await wait(500);
    // Sent after the delay, the times wait for the levels' answer.
    expect(write).toHaveBeenCalledTimes(1);
    await act(async () => {
      call(0).answer();
      await Promise.resolve();
    });
    await wait(0);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith(times('0700'));
  });

  it('sends a date change at once and alone, after the pending change', async () => {
    const { result, write, call } = setup();

    act(() => {
      result.current.schedule(times('0700'));
    });
    act(() => {
      result.current.schedule(date('2025-03-11'));
    });
    await wait(0);
    expect(write.mock.calls.map(([change]) => change)).toEqual([times('0700')]);

    await act(async () => {
      call(0).answer();
      await Promise.resolve();
    });
    await wait(0);
    expect(write.mock.calls.map(([change]) => change)).toEqual([times('0700'), date('2025-03-11')]);
  });

  it('keeps dayBusy while a second times change waits behind the first one in flight', async () => {
    const { result, write, call } = setup();
    expect(result.current.dayBusy).toBe(false);

    act(() => {
      result.current.schedule(times('0700'));
    });
    expect(result.current.dayBusy).toBe(true);
    await wait(500);
    act(() => {
      result.current.schedule(times('0800'));
    });
    await wait(500);
    await act(async () => {
      call(0).answer();
      await Promise.resolve();
    });
    await wait(0);
    expect(result.current.dayBusy).toBe(true);
    expect(write).toHaveBeenCalledTimes(2);

    await act(async () => {
      call(1).answer();
      await Promise.resolve();
    });
    await wait(0);
    expect(result.current.dayBusy).toBe(false);
  });

  it('keeps dateBusy until the date write settles; a times change does not set it', async () => {
    const { result, call } = setup();

    act(() => {
      result.current.schedule(times('0700'));
    });
    expect(result.current.dateBusy).toBe(false);
    await wait(500);
    await act(async () => {
      call(0).answer();
      await Promise.resolve();
    });
    await wait(0);

    act(() => {
      result.current.schedule(date('2025-03-11'));
    });
    expect(result.current.dateBusy).toBe(true);
    expect(result.current.dayBusy).toBe(true);
    await wait(0);
    await act(async () => {
      call(1).answer('refused');
      await Promise.resolve();
    });
    await wait(0);
    expect(result.current.dateBusy).toBe(false);
    expect(result.current.dayBusy).toBe(false);
  });

  it('keeps no day busy state for a levels change', () => {
    const { result } = setup();

    act(() => {
      result.current.schedule(levels(150));
    });

    expect(result.current.dayBusy).toBe(false);
    expect(result.current.dateBusy).toBe(false);
  });

  it('drops the pending change and the queued write when a write throws, and reports it once', async () => {
    const { result, write, call, onFailed } = setup();
    const error = new Error('503');

    act(() => {
      result.current.schedule(levels(150));
    });
    await wait(500);
    act(() => {
      result.current.schedule(times('0700'));
    });
    await wait(500);
    act(() => {
      result.current.schedule(levels(160));
    });
    expect(write).toHaveBeenCalledTimes(1);

    await act(async () => {
      call(0).fail(error);
      await Promise.resolve();
    });
    await wait(0);

    expect(result.current.dayBusy).toBe(false);
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledWith(error);
    await wait(2000);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('resolves flush(mark()) once every write settled, and rejects after one threw', async () => {
    const { result, call } = setup();

    act(() => {
      result.current.schedule(times('0700'));
    });
    let done = false;
    let flushed: Promise<void> = Promise.resolve();
    act(() => {
      flushed = result.current.flush(result.current.mark()).then(() => {
        done = true;
      });
    });
    await wait(0);
    expect(done).toBe(false);
    await act(async () => {
      call(0).answer();
      await flushed;
    });
    expect(done).toBe(true);

    const error = new Error('503');
    act(() => {
      result.current.schedule(times('0800'));
    });
    let failing: Promise<unknown> = Promise.resolve();
    act(() => {
      failing = rejection(result.current.flush(result.current.mark()));
    });
    await wait(0);
    await act(async () => {
      call(1).fail(error);
      await Promise.resolve();
    });
    expect(await failing).toBe(error);
  });

  it('rejects flush(since) for a write that threw while another write was awaited after the mark', async () => {
    const { result, call, after } = setup();
    const error = new Error('503');

    act(() => {
      result.current.schedule(levels(150));
    });
    await wait(500);
    const since = result.current.mark();
    // The goals' flush awaits the chain, during which the held levels write throws.
    const goals = after(() => Promise.resolve());
    await act(async () => {
      call(0).fail(error);
      await goals;
    });

    expect(await rejection(result.current.flush(since))).toBe(error);
  });

  it('resolves flush(since) for a mark taken after a failure', async () => {
    const { result, call } = setup();

    act(() => {
      result.current.schedule(levels(150));
    });
    await wait(500);
    await act(async () => {
      call(0).fail(new Error('503'));
      await Promise.resolve();
    });
    await wait(0);

    await act(async () => {
      await result.current.flush(result.current.mark());
    });
  });

  it("rejects a flush taken from the render's closure before a write threw", async () => {
    const { result, call } = setup();
    const error = new Error('503');

    act(() => {
      result.current.schedule(levels(150));
    });
    await wait(500);
    const staleFlush = result.current.flush;
    const since = result.current.mark();
    await act(async () => {
      call(0).fail(error);
      await Promise.resolve();
    });
    await wait(0);

    expect(await rejection(staleFlush(since))).toBe(error);
  });

  it('cancel drops the pending change and a queued write, and keeps dayBusy while one is in flight', async () => {
    const { result, write, call } = setup();

    act(() => {
      result.current.schedule(times('0700'));
    });
    await wait(500);
    act(() => {
      result.current.schedule(times('0800'));
    });
    await wait(500);
    act(() => {
      result.current.schedule(levels(150));
    });
    act(() => {
      result.current.cancel();
    });
    await wait(0);
    expect(result.current.dayBusy).toBe(true);

    await act(async () => {
      call(0).answer();
      await Promise.resolve();
    });
    await wait(2000);
    expect(result.current.dayBusy).toBe(false);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('sends the pending change when the form closes', async () => {
    const { result, write, unmount } = setup();

    act(() => {
      result.current.schedule(times('0700'));
    });
    unmount();
    await wait(0);

    expect(write).toHaveBeenCalledWith(times('0700'));
  });

  it('a write queued before cancel() sends nothing when its turn comes', async () => {
    const { result, write, call } = setup();

    act(() => {
      result.current.schedule(levels(150));
    });
    await wait(500);
    act(() => {
      result.current.schedule(times('0700'));
    });
    await wait(500);
    act(() => {
      result.current.cancel();
    });
    await act(async () => {
      call(0).answer();
      await Promise.resolve();
    });
    await wait(0);

    expect(write).toHaveBeenCalledTimes(1);
    expect(result.current.dayBusy).toBe(false);
  });

  it('a write queued before cancel() sends nothing when the held one throws either', async () => {
    const { result, write, call, onFailed } = setup();

    act(() => {
      result.current.schedule(levels(150));
    });
    await wait(500);
    act(() => {
      result.current.schedule(times('0700'));
    });
    await wait(500);
    act(() => {
      result.current.cancel();
    });
    await act(async () => {
      call(0).fail(new Error('503'));
      await Promise.resolve();
    });
    await wait(0);

    expect(write).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(result.current.dayBusy).toBe(false);
  });
});
