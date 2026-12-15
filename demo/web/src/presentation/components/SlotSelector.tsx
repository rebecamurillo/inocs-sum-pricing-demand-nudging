import { useEffect, useId, useRef, useState } from 'react';
import {
  NEXT_SLOT,
  PREVIOUS_SLOT,
  TIME_SLOT,
  stepTargets,
  type SlotOption,
} from '../../domain/slot-selector';
import { slotTime } from '../../domain/slot-text';
import styles from './SlotSelector.module.css';

interface SlotSelectorProps {
  /** "Tue 11 Mar 2025", or "C and D" on Compare; null shows no date part. */
  readonly datePart: string | null;
  readonly options: readonly SlotOption[];
  /** The slot the view shows, `HHMM`; null while it is not known. */
  readonly selected: string | null;
  readonly onChoose: (slot: string) => void;
}

/**
 * The top bar's slot selector "Tue 11 Mar 2025 · ‹ 08:00 ▾ ›": ‹ and › step over the priced
 * slots, ▾ lists every slot, a slot not priced struck through, written "not priced" and disabled.
 */
export function SlotSelector({ datePart, options, selected, onChoose }: SlotSelectorProps) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const { previous, next } = stepTargets(options, selected);

  useEffect(() => {
    if (!open) return;
    // A long list (25 slots) opens with the slot shown in view.
    // `scrollIntoView` is missing where no layout runs (jsdom).
    const shown = selectedRef.current;
    if (shown !== null && typeof shown.scrollIntoView === 'function') {
      shown.scrollIntoView({ block: 'nearest' });
    }
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || rootRef.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const choose = (slot: string) => {
    setOpen(false);
    onChoose(slot);
  };

  return (
    <div ref={rootRef} role="group" aria-label={TIME_SLOT} className={styles.selector}>
      {datePart !== null && <span className={styles.date}>{datePart} · </span>}
      <button
        type="button"
        className={styles.step}
        aria-label={PREVIOUS_SLOT}
        disabled={previous === null}
        onClick={() => {
          if (previous !== null) choose(previous);
        }}
      >
        ‹
      </button>
      <button
        type="button"
        className={styles.current}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={options.length === 0}
        onClick={() => {
          setOpen((shown) => !shown);
        }}
      >
        {selected === null ? '—' : slotTime(selected)}
        <span aria-hidden="true"> ▾</span>
      </button>
      <button
        type="button"
        className={styles.step}
        aria-label={NEXT_SLOT}
        disabled={next === null}
        onClick={() => {
          if (next !== null) choose(next);
        }}
      >
        ›
      </button>
      {open && (
        <div id={listId} role="listbox" aria-label={TIME_SLOT} className={styles.list}>
          {options.map((item) => {
            const isSelected = item.slot === selected;
            return (
              <button
                key={item.slot}
                ref={isSelected ? selectedRef : undefined}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={styles.option}
                data-not-priced={item.choosable ? undefined : ''}
                disabled={!item.choosable}
                onClick={() => {
                  choose(item.slot);
                }}
              >
                {item.time}
                {item.note !== null && (
                  <>
                    {' · '}
                    <em className={styles.note}>{item.note}</em>
                  </>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
