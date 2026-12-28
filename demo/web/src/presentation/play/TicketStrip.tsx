import type { PlayCore } from '../../domain/play-bundle';
import { flatDaySimulation, ticketDecisions } from '../../domain/play-states';
import styles from './PlayShell.module.css';
import { PlayPill } from './PlayPill';
import { usePlay } from './usePlay';

/**
 * "Your ticket": one entry per decision of the board, in board order, then the predictions and
 * the 08:00 pick ("—" until set), ending with the simulation pill (G-14).
 */
export function TicketStrip({ core }: { core: PlayCore }) {
  const { t, progress } = usePlay();
  const none = t.ticket.none;
  const answer = (value: number | string | undefined) =>
    value === undefined ? none : String(value);
  const simulation = flatDaySimulation(core.days, core.manifest.referenceDayId);

  return (
    <div className={styles.ticket} data-testid="ticket">
      <span>{t.ticket.title}</span>
      {ticketDecisions(core.manifest.board, progress.decisions).map((decision) => (
        <span key={decision.id}>
          {decision.id.toUpperCase()} <b>{decision.option ?? none}</b>
        </span>
      ))}
      <span>
        {t.ticket.p1} <b>{answer(progress.predictions.p1)}</b>
      </span>
      <span>
        {t.ticket.pick} <b>{progress.pick0800 ?? none}</b>
      </span>
      <span>
        {t.ticket.p2} <b>{answer(progress.predictions.p2)}</b>
      </span>
      {simulation === null ? null : <PlayPill figure={simulation} data={core.manifest.data} />}
    </div>
  );
}
