import { useEffect, useRef } from 'react';
import {
  RUN_THIS_SLOT_AGAIN,
  STRIP_CAPTION,
  cellLabel,
  cellPrice,
  offersSlotRerun,
  stepInWords,
} from '../../domain/day-run-text';
import type { PricingOrigin, PricingVersionSlot } from '../../domain/pricing-version';
import { slotTime } from '../../domain/slot-text';
import styles from './SlotStrip.module.css';

/** Above this many slots the strip scrolls sideways (UX-SPEC constraint 9). */
const ONE_LINE_SLOTS = 25;

export const STRIP_LABEL = 'Time slots of the day';

interface SlotStripProps {
  readonly slots: readonly PricingVersionSlot[];
  /** The version's origin: a migrated version (`one_period`) never offers a slot re-run. */
  readonly origin: PricingOrigin;
  /** "Run this slot again" on every cell not priced, once the day has ended; none during the run. */
  readonly rerun?: {
    readonly onRun: (slot: string) => void;
    readonly disabled: (slot: string) => boolean;
  };
}

/** S-2's slot strip: one cell per slot in slot order, its state in symbol and word. Cells are not links. */
export function SlotStrip({ slots, origin, rerun }: SlotStripProps) {
  const box = useRef<HTMLOListElement>(null);
  const running = slots.find((item) => item.state === 'running')?.slot ?? null;
  const scrolls = slots.length > ONE_LINE_SLOTS;

  useEffect(() => {
    const list = box.current;
    const cell = list?.querySelector<HTMLElement>('[data-state="running"]');
    if (list === null || cell === null || cell === undefined) return undefined;
    // Keeps the running slot in view when the strip scrolls sideways, also when it changes size.
    const keep = () => {
      if (cell.offsetLeft < list.scrollLeft) list.scrollLeft = cell.offsetLeft;
      const right = cell.offsetLeft + cell.offsetWidth;
      if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
    };
    keep();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(keep);
    observer.observe(list);
    return () => {
      observer.disconnect();
    };
  }, [running]);

  const offered = rerun !== undefined && offersSlotRerun({ origin });
  return (
    <div className={styles.strip}>
      <ol
        ref={box}
        className={styles.cells}
        aria-label={STRIP_LABEL}
        data-scrolls={scrolls ? 'true' : 'false'}
        style={{ ['--n' as string]: String(slots.length) }}
      >
        {slots.map((item) => (
          <li key={item.slot} className={styles.cell} data-state={item.state}>
            <b className={styles.time}>{slotTime(item.slot)}</b>
            <span className={styles.label}>{cellLabel(item.state)}</span>
            {item.state === 'done' && (
              <span className={styles.price}>{cellPrice(item.meanBikePrice)}</span>
            )}
            {item.state === 'running' && item.currentStep !== null && (
              <span className={styles.step}>{stepInWords(item.currentStep)}</span>
            )}
            {offered && (item.state === 'failed' || item.state === 'not_run') && (
              <button
                type="button"
                className={styles.rerun}
                disabled={rerun.disabled(item.slot)}
                onClick={() => {
                  rerun.onRun(item.slot);
                }}
              >
                {RUN_THIS_SLOT_AGAIN}
              </button>
            )}
          </li>
        ))}
      </ol>
      <p className={styles.caption}>{STRIP_CAPTION}</p>
    </div>
  );
}
