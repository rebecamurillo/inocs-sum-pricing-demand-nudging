import { useId, useState } from 'react';
import { boardState, planEntries } from '../../domain/play-board';
import type { PlayCore } from '../../domain/play-bundle';
import { flatDayFacts, travellerStop } from '../../domain/play-city';
import { clockTime, flatDaySimulation } from '../../domain/play-states';
import { pickLabel, consequence, integratedFare, modesAt, tripName } from '../../domain/play-menu';
import { P2_NONE, p2Answer } from '../../domain/play-compare';
import { chfOrGap, countOrGap, fill } from '../../domain/play-text';
import { shortLabel } from './board-words';
import { compareSetup, decisionName, nameList } from './PlayCompare';
import styles from './PlayShell.module.css';
import { travellerMenu } from './PlayDayStop';
import { PlayPill } from './PlayPill';
import { usePlay, usePlayPairs } from './usePlay';

/** Where S-5's day is, for the ticket: past the traveller stop, at its end. */
export interface TicketDay {
  readonly travellerPassed: boolean;
  readonly ended: boolean;
}

/** The step reached once the day has ended (S-6). */
const ENDED_STEP = 4;

/**
 * "Your ticket", ending with the simulation pill (G-14). On S-3 it is the flat day in one line;
 * on S-4 … S-6 the shown decisions in drawn order with their option's short label ("—" until
 * chosen, "no effect" for a greyed D1), P-1 with today's value, the pick and P-2. On S-5 the
 * ticket is one button that opens the strip; the strip stays in the DOM, last in its wrapper.
 */
export function TicketStrip({
  core,
  step,
  day,
}: {
  core: PlayCore;
  step: 1 | 2 | 3 | 4;
  day?: TicketDay;
}) {
  return step === DAY_STEP ? (
    <TicketButton core={core} day={day} />
  ) : (
    <TicketLine core={core} step={step} day={day} />
  );
}

const DAY_STEP = 3;

function TicketButton({ core, day }: { core: PlayCore; day: TicketDay | undefined }) {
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
      <TicketLine core={core} step={DAY_STEP} id={id} hidden={!open} day={day} />
    </div>
  );
}

function TicketLine({
  core,
  step,
  id,
  hidden = false,
  day,
}: {
  core: PlayCore;
  step: 1 | 2 | 3 | 4;
  id?: string;
  hidden?: boolean;
  day?: TicketDay;
}) {
  const { t, money, progress } = usePlay();
  // The shell reads pairs.json from step 1 on; the pick line names the picked trip from it.
  const pairs = usePlayPairs(step > 1);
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
  // P-2: "{d} · Play: {d*}" once answered and the bundle gives a {d*}; else the answer's name.
  const p2 = progress.predictions.p2;
  const p2Name = (id: string) =>
    id === P2_NONE ? t.compare.p2None : decisionName(t, manifest.board, id).name;
  const setup = p2 === undefined ? null : compareSetup(core, progress);
  const played =
    p2 === undefined || setup === null
      ? null
      : p2Answer(manifest.board, setup.options, setup.dayId, core.days, String(p2), setup.skipped);
  // Decisions that moved riders by as much are all named; none is crowned.
  const p2Text =
    p2 === undefined
      ? none
      : played === null
        ? p2Name(String(p2))
        : played.tied.length === 0
          ? fill(t.ticket.p2NoneMoved, { d: p2Name(String(p2)) })
          : fill(played.tied.length === 1 ? t.ticket.p2Value : t.ticket.p2Tie, {
              d: p2Name(String(p2)),
              dStar: nameList(played.tied.map(p2Name), t),
            });
  const passed = day ?? {
    travellerPassed: progress.furthest >= ENDED_STEP,
    ended: progress.furthest >= ENDED_STEP,
  };
  const board = boardState(
    manifest.board,
    progress.decisions,
    progress.predictions.p1,
    manifest.cityFigures.rideCost.value,
  );
  const dayId = board.kind === 'ready' ? board.dayId : null;
  const yours =
    dayId !== null && Object.hasOwn(core.days.days, dayId) ? core.days.days[dayId] : undefined;
  const flatId = yours?.flatDayId ?? null;
  const flat =
    flatId !== null && Object.hasOwn(core.days.days, flatId) ? core.days.days[flatId] : undefined;
  // The same menu the stop shows: a step with no stored result in the visitor's day is skipped.
  const menu =
    pairs === null || dayId === null || yours === undefined
      ? null
      : travellerMenu(core, pairs, dayId, yours);
  const label = menu === null || stop === null ? null : pickLabel(menu, progress.pick0800);
  let pickText = none;
  if (label?.kind === 'picked' && stop !== null && pairs !== null) {
    const result = consequence(
      label.offer,
      modesAt(pairs, stop.time),
      undefined,
      manifest.flatPrice.value,
      integratedFare(manifest.cityFigures),
    );
    pickText = fill(t.ticket.pickTrip, {
      trip: tripName(label.offer.legs, t.day.stop.legs),
      q: chfOrGap(label.offer.bikePrice.value, money, 2),
      total: chfOrGap(result.total, money, 2),
      flatTotal: chfOrGap(result.flatTotal, money, 2),
    });
  } else if (label?.kind === 'declined') {
    pickText = t.ticket.pickOther[label.mode];
  } else if (label?.kind === 'skipped' && passed.travellerPassed) {
    pickText = t.ticket.pickSkipped;
  }
  const simulated =
    passed.ended && typeof p1 === 'number'
      ? fill(t.ticket.p1Simulation, {
          m: countOrGap(yours?.totals.ridersOf100.value ?? null, money),
          f1: countOrGap(flat?.totals.ridersOf100.value ?? null, money),
        })
      : '';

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
        {t.ticket.p1} <b>{`${p1Text}${simulated}`}</b>
      </span>
      <span>
        {fill(t.ticket.pick, { time })} <b>{pickText}</b>
      </span>
      <span>
        {t.ticket.p2} <b>{p2Text}</b>
      </span>
      {pill}
    </div>
  );
}
