import type { ReactNode } from 'react';
import type { PlayCore } from '../../domain/play-bundle';
import styles from './PlayShell.module.css';
import { TicketStrip, type TicketDay } from './TicketStrip';
import { usePlay } from './usePlay';

// S-7 ends without the ticket strip (p3-1).
const LAST_STEP = 5;

/**
 * The slot of S-3 … S-7 that the screen stories fill: the rhythm line, the step's heading, the
 * screen, and on S-3 … S-6 the ticket strip as the card's last element.
 */
export function PlayStepCard({
  step,
  core,
  children,
  ticket,
}: {
  step: 1 | 2 | 3 | 4 | 5;
  core: PlayCore;
  children?: ReactNode;
  /** On S-5, where the day is: the ticket's pick and P-1 lines follow it. */
  ticket?: TicketDay;
}) {
  const { t } = usePlay();
  const text = t.step[String(step) as keyof typeof t.step];
  return (
    <section className={styles.card} aria-labelledby="play-step-heading">
      <p className={styles.rhythm}>{text.rhythm}</p>
      <h1 id="play-step-heading" className={styles.stepHeading}>
        {text.heading}
      </h1>
      {children}
      {step === LAST_STEP ? null : <TicketStrip core={core} step={step} day={ticket} />}
    </section>
  );
}
