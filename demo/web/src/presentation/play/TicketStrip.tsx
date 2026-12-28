import { useId, useState } from 'react';
import { planEntries } from '../../domain/play-board';
import type { PlayCore } from '../../domain/play-bundle';
import { flatDayFacts, travellerStop } from '../../domain/play-city';
import { clockTime, flatDaySimulation } from '../../domain/play-states';
import { chfOrGap, countOrGap, fill } from '../../domain/play-text';
import { shortLabel } from './board-words';
import styles from './PlayShell.module.css';
import { PlayPill } from './PlayPill';
import { usePlay } from './usePlay';

/**
 * "Your ticket", ending with the simulation pill (G-14). On S-3 it is the flat day in one line;
 * on S-4 … S-6 the shown decisions in drawn order with their option's short label ("—" until
 * chosen, "no effect" for a greyed D1), P-1 with today's value, the pick and P-2. On S-5 the
 * ticket is one button that opens the strip; the strip stays in the DOM, last in its wrapper.
 */
export function TicketStrip({ core, step }: { core: PlayCore; step: 1 | 2 | 3 | 4 }) {
  return step === DAY_STEP ? <TicketButton core={core} /> : <TicketLine core={core} step={step} />;
}

const DAY_STEP = 3;

function TicketButton({ core }: { core: PlayCore }) {
  const { t } = usePlay();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={styles.ticketWrap}>
      <button
        type="button"
        className={styles.ticketButton}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        {t.ticket.button}
      </button>
      <TicketLine core={core} step={DAY_STEP} id={id} hidden={!open} />
    </div>
  );
}

function TicketLine({
  core,
  step,
  id,
  hidden = false,
}: {
  core: PlayCore;
  step: 1 | 2 | 3 | 4;
  id?: string;
  hidden?: boolean;
}) {
  const { t, money, progress } = usePlay();
  const { manifest } = core;
  const none = t.ticket.none;
  const simulation = flatDaySimulation(core.days, manifest.referenceDayId);
  const pill = simulation === null ? null : <PlayPill figure={simulation} data={manifest.data} />;
  const facts = flatDayFacts(core.days, manifest);
  const stop = travellerStop(manifest);
  const time = stop === null ? none : clockTime(stop.time);

  if (step === 1) {
    return (
      <div className={styles.ticket} data-testid="ticket" id={id} hidden={hidden}>
        <span>{t.ticket.title}</span>
        <span>{fill(t.ticket.flat, { f: chfOrGap(manifest.flatPrice.value, money) })}</span>
        <b>
          {fill(t.ticket.flatBike, { x: countOrGap(facts?.shares.ptBike.value ?? null, money) })}
        </b>
        <b>{fill(t.ticket.flatDrive, { y: countOrGap(facts?.shares.car.value ?? null, money) })}</b>
        <b>{chfOrGap(facts?.till.value ?? null, money, 0)}</b>
        <b>
          {fill(t.ticket.flatStations, {
            e: countOrGap(facts?.atTraveller?.emptyOrFull.value ?? null, money),
            time:
              facts?.atTraveller === null || facts === null
                ? time
                : clockTime(facts.atTraveller.time),
          })}
        </b>
        <span>{t.ticket.next}</span>
        {pill}
      </div>
    );
  }

  const decisions = new Map(manifest.board.decisions.map((item) => [item.id, item]));
  const p1 = progress.predictions.p1;
  const today = facts?.ridersOf100.value ?? null;
  const p1Text =
    p1 === undefined
      ? none
      : typeof p1 === 'number' && today !== null
        ? fill(t.ticket.p1Value, { n: p1, x: countOrGap(today, money) })
        : String(p1);
  const answer = (value: number | string | undefined) =>
    value === undefined ? none : String(value);

  return (
    <div className={styles.ticket} data-testid="ticket" id={id} hidden={hidden}>
      <span>{t.ticket.title}</span>
      {planEntries(manifest.board, progress.decisions, manifest.cityFigures.rideCost.value).map(
        (entry) => {
          const decision = decisions.get(entry.id);
          const label = entry.greyed
            ? t.ticket.noEffect
            : entry.option === null || decision === undefined
              ? none
              : shortLabel(t, decision, entry.option);
          return (
            <span key={entry.id}>
              {entry.id.toUpperCase()} <b>{label}</b>
            </span>
          );
        },
      )}
      <span>
        {t.ticket.p1} <b>{p1Text}</b>
      </span>
      <span>
        {fill(t.ticket.pick, { time })} <b>{progress.pick0800 ?? none}</b>
      </span>
      <span>
        {t.ticket.p2} <b>{answer(progress.predictions.p2)}</b>
      </span>
      {pill}
    </div>
  );
}
