import type { Figure, PlayCore, WhoPaysDay } from '../../domain/play-bundle';
import { planEntries } from '../../domain/play-board';
import { leverRows, p2Answer, P2_NONE, storedDay, travellerTrips } from '../../domain/play-compare';
import { isP3Answer, p3DayResult, p3Tone, places, ticketDayCells } from '../../domain/play-debrief';
import {
  consequence,
  integratedFare,
  modesAt,
  pickLabel,
  simulatedTravellers,
  travellerStop,
  tripName,
} from '../../domain/play-menu';
import { clockTime } from '../../domain/play-states';
import { chfOrGap, countOrGap, fill } from '../../domain/play-text';
import { optionWords, shortLabel } from './board-words';
import { decisionName, nameList, type CompareSetup } from './PlayCompare';
import { travellerMenu } from './PlayDayStop';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { SourceTag } from './SourceTag';
import { usePlay, usePlayPairs } from './usePlay';

const PRICE_DIGITS = 2;

interface Row {
  readonly id: string;
  readonly label: string;
  readonly you: string;
  readonly day: string;
}

/**
 * "Your ticket, beside what the day gave" (AC4): one row per decision of the board in drawn
 * order, the traveller stop's pick and P-1 … P-3, each with what the stored days give. Not the
 * ticket strip: S-7 keeps none.
 */
export function DebriefTicket({
  core,
  setup,
  day,
}: {
  core: PlayCore;
  setup: CompareSetup;
  day: WhoPaysDay;
}) {
  const { t, money, progress } = usePlay();
  const pairs = usePlayPairs();
  const { manifest } = core;
  const { board } = manifest;
  const text = t.debrief.ticket;
  const none = t.ticket.none;
  const f = chfOrGap(manifest.flatPrice.value, money);
  const count = (value: number | null) => countOrGap(value, money);
  const till = (value: number | null) =>
    chfOrGap(value === null ? null : Math.round(value), money, 0);
  const yours = storedDay(core.days, setup.dayId);
  const flat = storedDay(core.days, setup.flatDayId);
  const rows: Row[] = [];

  for (const entry of planEntries(board, progress.decisions, manifest.cityFigures.rideCost.value)) {
    const decision = board.decisions.find((item) => item.id === entry.id);
    if (decision === undefined) continue;
    const you = entry.greyed
      ? t.ticket.noEffect
      : entry.option === null
        ? none
        : shortLabel(t, decision, entry.option);
    // A greyed decision does not change the visitor's day: its other options are not compared.
    const cells = ticketDayCells(
      entry.greyed
        ? []
        : leverRows(board, setup.options, setup.dayId, core.days, setup.flatDayId, entry.id),
    );
    const parts = cells.options.map((cell) => {
      const option = optionWords(t, decision, cell.optionId)?.short ?? cell.optionId;
      if (cell.missing) return fill(text.optionMissing, { option });
      if (cell.same) return fill(text.optionSame, { option, r: count(cell.riders) });
      return fill(text.option, { option, r: count(cell.riders), till: till(cell.till) });
    });
    const own =
      cells.yours === null
        ? ''
        : ` ${fill(text.yours, { r: count(cells.yours.riders), till: till(cells.yours.till) })}`;
    rows.push({
      id: entry.id,
      label: fill(text.decision, {
        id: entry.id.toUpperCase(),
        name: decisionName(t, board, entry.id).name,
      }),
      you,
      day: parts.length === 0 ? `${none}${own}` : `${parts.join(text.separator)}${own}`,
    });
  }

  const stop = travellerStop(manifest);
  let pickYou = none;
  let pickDay = none;
  if (stop !== null && pairs !== null && yours !== null) {
    const menu = travellerMenu(core, pairs, setup.dayId, yours);
    const label = menu === null ? null : pickLabel(menu, progress.pick0800);
    const parkingFee = Object.hasOwn(manifest.cityFigures.parkingFee, setup.dayId)
      ? manifest.cityFigures.parkingFee[setup.dayId]
      : manifest.cityFigures.parkingFee.flat;
    const modes = modesAt(pairs, stop.time);
    if (label?.kind === 'declined') {
      pickYou = t.ticket.pickOther[label.mode];
    } else if (label?.kind === 'picked') {
      const result = consequence(
        label.offer,
        modes,
        parkingFee,
        manifest.flatPrice.value,
        integratedFare(manifest.cityFigures),
      );
      pickYou = fill(text.pickYou, {
        trip: tripName(label.offer.legs, t.day.stop.legs),
        q: chfOrGap(label.offer.bikePrice.value, money, PRICE_DIGITS),
        f: chfOrGap(manifest.flatPrice.value, money, PRICE_DIGITS),
        total: chfOrGap(result.total, money, PRICE_DIGITS),
        flatTotal: chfOrGap(result.flatTotal, money, PRICE_DIGITS),
      });
    }
    const travellers = simulatedTravellers(pairs, setup.dayId, stop.time);
    const other = consequence({ bikePrice: manifest.flatPrice }, modes, parkingFee, null);
    const pt = other.ptOnly;
    const car = other.car;
    if (travellers?.value != null && pt !== null && car !== null) {
      const minutes = (value: number | null) => (value === null ? none : Math.round(value));
      pickDay = fill(text.pickDay, {
        n: count(travellers.value),
        pt: chfOrGap(pt.costChf.value, money, PRICE_DIGITS),
        t2: minutes(pt.minutes.value),
        c: chfOrGap(car.cost.value, money, PRICE_DIGITS),
        t3: minutes(car.option.minutes.value),
      });
    }
  }
  rows.push({
    id: 'pick',
    label: fill(text.pick, { time: stop === null ? none : clockTime(stop.time) }),
    you: pickYou,
    day: pickDay,
  });

  const p1 = progress.predictions.p1;
  rows.push({
    id: 'p1',
    label: text.p1,
    you: p1 === undefined ? none : String(p1),
    day:
      yours === null
        ? text.noResult
        : fill(text.p1Day, {
            m: count(yours.totals.ridersOf100.value),
            f1: count(flat?.totals.ridersOf100.value ?? null),
            f,
          }),
  });

  const p2 = progress.predictions.p2;
  const played = p2Answer(
    board,
    setup.options,
    setup.dayId,
    core.days,
    String(p2 ?? P2_NONE),
    setup.skipped,
  );
  rows.push({
    id: 'p2',
    label: text.p2,
    you:
      p2 === undefined
        ? none
        : String(p2) === P2_NONE
          ? t.compare.p2None
          : decisionName(t, board, String(p2)).name,
    day:
      played === null
        ? text.noResult
        : played.tied.length === 0
          ? text.p2DayNone
          : played.tied.length > 1
            ? fill(text.p2DayTie, {
                dStar: nameList(
                  played.tied.map((id) => decisionName(t, board, id).name),
                  t,
                ),
              })
            : fill(text.p2Day, {
                dStar: decisionName(t, board, played.winner).name,
                x1: count(played.x1),
                x2: count(played.x2),
              }),
  });

  const stored = progress.predictions.p3;
  const p3 = isP3Answer(stored) ? stored : null;
  let p3Day = text.p3NotAsked;
  if (day.kind === 'hubs') {
    const found = places(day);
    const result = p3DayResult(day);
    const tone = p3 === null ? null : p3Tone(p3, result);
    p3Day =
      result === null
        ? text.noResult
        : fill(text.p3Day, {
            tone: tone === 'close' ? text.p3Same : tone === 'else' ? text.p3Other : none,
            more: count(found.more),
            less: count(found.less),
            k: found.rows.length,
          });
  }
  rows.push({
    id: 'p3',
    label: text.p3,
    you: p3 === null ? none : t.debrief.p3Said[p3],
    day: p3Day,
  });

  const simulation: Figure | null = yours?.totals.tillChf ?? null;
  const priced =
    pairs === null || stop === null
      ? undefined
      : travellerTrips(pairs, setup.dayId, stop.time)?.find(
          (offer) => offer.bikePrice.producer === 'model',
        );

  return (
    <section
      className={styles.panel}
      data-testid="play-debrief-ticket"
      aria-labelledby="play-debrief-ticket-title"
    >
      <h3 id="play-debrief-ticket-title">{text.title}</h3>
      <div className={styles.tableWrap}>
        <table className={styles.ticketTable}>
          <thead>
            <tr>
              <td />
              <th scope="col">{text.you}</th>
              <th scope="col">{text.day}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-testid="play-debrief-row" data-row={row.id}>
                <th scope="row">{row.label}</th>
                <td>{row.you}</td>
                <td>{row.day}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={styles.note}>
        {priced === undefined ? null : (
          <>
            {text.prices} <PlayPill figure={priced.bikePrice} data={manifest.data} />{' '}
          </>
        )}
        {text.totals} <SourceTag kind="calc" text={t.pill.demonstrator} /> {text.carCost}{' '}
        <SourceTag kind="calc" text={t.source.carCost} /> {text.riders}{' '}
        {simulation === null ? null : <PlayPill figure={simulation} data={manifest.data} />}
      </p>
    </section>
  );
}
