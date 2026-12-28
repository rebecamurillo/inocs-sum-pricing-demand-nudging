import type { ReactNode } from 'react';
import type { PlayCore } from '../../domain/play-bundle';
import styles from './PlayShell.module.css';
import { TicketStrip } from './TicketStrip';
import { usePlay } from './usePlay';

const LAST_STEP_WITH_TICKET = 4;

/**
 * The slot of S-3 … S-7 that the screen stories fill: the rhythm line, the step's heading, the
 * screen, and on S-3 … S-6 the ticket strip as the card's last element.
 */
export function PlayStepCard({
  step,
  core,
  children,
}: {
  step: 1 | 2 | 3 | 4 | 5;
  core: PlayCore;
  children?: ReactNode;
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
      {step <= LAST_STEP_WITH_TICKET ? <TicketStrip core={core} /> : null}
    </section>
  );
}
