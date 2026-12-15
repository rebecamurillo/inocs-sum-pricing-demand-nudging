import { useCallback, useEffect, useRef, useState } from 'react';
import { AUTOSAVE_DELAY_MS } from './useAutosave';

/**
 * A change of S-1's day, each carrying its whole value: `times` the From, To and Every shown,
 * `date` the date chosen, `levels` the complete levels of the current grid.
 */
export type DayChange =
  | { readonly kind: 'times'; readonly from: string; readonly to: string; readonly every: number }
  | { readonly kind: 'date'; readonly date: string }
  | { readonly kind: 'levels'; readonly levels: Readonly<Record<string, number>> };

/** `stored`: answered 200; `refused`: a refusal the form handles. Any other failure throws. */
export type DayWriteOutcome = 'stored' | 'refused';

export interface DayWritesOptions {
  /** Sends one `PATCH` for the change. */
  readonly write: (change: DayChange) => Promise<DayWriteOutcome>;
  /** The goals' autosave `after`: no two `PATCH`es of the form overlap. */
  readonly after: <T>(write: () => Promise<T>) => Promise<T>;
  /** Called once for each write that throws. */
  readonly onFailed: (error: unknown) => void;
  readonly delayMs?: number;
}

export interface DayWrites {
  schedule: (change: DayChange) => void;
  /** The count of writes that threw so far: the `since` of a later `flush`. */
  mark: () => number;
  /**
   * Sends the pending change at once and resolves when every write so far has settled; rejects
   * with the last error when a write threw after `since` was marked.
   */
  flush: (since: number) => Promise<void>;
  /** Drops the pending change and the queued writes; a write in flight settles on its answer. */
  cancel: () => void;
  /** A times or date change is not settled yet: the grid shown is about to change. */
  dayBusy: boolean;
  /** A date change is not settled yet. */
  dateBusy: boolean;
}

interface Entry {
  readonly id: number;
  readonly change: DayChange;
}

/**
 * The writer of S-1's day and levels, apart from the goals' autosave. A times or levels change
 * waits 500 ms and replaces a pending one of its kind; a change of the other kind first sends
 * the pending one; a date change is sent at once, alone. A write that throws drops everything
 * not yet sent, so a failed change is never merged with a later one.
 */
export function useDayWrites({
  write,
  after,
  onFailed,
  delayMs = AUTOSAVE_DELAY_MS,
}: DayWritesOptions): DayWrites {
  const writeRef = useRef(write);
  const afterRef = useRef(after);
  const onFailedRef = useRef(onFailed);
  useEffect(() => {
    writeRef.current = write;
    afterRef.current = after;
    onFailedRef.current = onFailed;
  });

  const pending = useRef<Entry | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextId = useRef(0);
  // Every change from its `schedule` until its send settles (stored, refused, thrown or dropped).
  const unsettled = useRef(new Map<number, DayChange['kind']>());
  const inFlight = useRef<number | null>(null);
  const last = useRef<Promise<void>>(Promise.resolve());
  // Refs, not state: a `flush` held in an older render's closure reads them as they are now.
  const failed = useRef(0);
  const lastError = useRef<unknown>(null);
  const epoch = useRef(0);
  const [busy, setBusy] = useState({ day: false, date: false });

  const refresh = useCallback(() => {
    const kinds = [...unsettled.current.values()];
    const day = kinds.some((kind) => kind === 'times' || kind === 'date');
    const date = kinds.includes('date');
    setBusy((previous) =>
      previous.day === day && previous.date === date ? previous : { day, date },
    );
  }, []);

  const settle = useCallback(
    (id: number) => {
      if (unsettled.current.delete(id)) refresh();
    },
    [refresh],
  );

  const stop = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  /** Drops the pending change and settles every write not in flight. */
  const dropAll = useCallback(() => {
    stop();
    pending.current = null;
    epoch.current += 1;
    for (const id of [...unsettled.current.keys()]) {
      if (id !== inFlight.current) unsettled.current.delete(id);
    }
    refresh();
  }, [stop, refresh]);

  const send = useCallback(
    (entry: Entry) => {
      const at = epoch.current;
      const done = afterRef.current(async () => {
        if (epoch.current !== at) {
          settle(entry.id);
          return;
        }
        inFlight.current = entry.id;
        try {
          await writeRef.current(entry.change);
          inFlight.current = null;
          settle(entry.id);
        } catch (error) {
          inFlight.current = null;
          unsettled.current.delete(entry.id);
          failed.current += 1;
          lastError.current = error;
          dropAll();
          onFailedRef.current(error);
        }
      });
      last.current = done.then(
        () => undefined,
        () => undefined,
      );
    },
    [settle, dropAll],
  );

  const sendPending = useCallback(() => {
    stop();
    const entry = pending.current;
    pending.current = null;
    if (entry !== null) send(entry);
  }, [stop, send]);

  const schedule = useCallback(
    (change: DayChange) => {
      nextId.current += 1;
      const entry = { id: nextId.current, change };
      unsettled.current.set(entry.id, change.kind);
      refresh();
      if (change.kind === 'date') {
        sendPending();
        send(entry);
        return;
      }
      const held = pending.current;
      if (held !== null && held.change.kind === change.kind) {
        settle(held.id);
      } else {
        sendPending();
      }
      pending.current = entry;
      stop();
      timer.current = setTimeout(sendPending, delayMs);
    },
    [delayMs, refresh, send, sendPending, settle, stop],
  );

  const mark = useCallback(() => failed.current, []);

  const flush = useCallback(
    async (since: number) => {
      sendPending();
      await last.current;
      if (failed.current !== since) throw lastError.current;
    },
    [sendPending],
  );

  const cancel = useCallback(() => {
    dropAll();
  }, [dropAll]);

  useEffect(() => sendPending, [sendPending]);

  return { schedule, mark, flush, cancel, dayBusy: busy.day, dateBusy: busy.date };
}
