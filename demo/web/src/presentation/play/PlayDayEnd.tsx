import type { Figure, PlayCore, PlayDayRecord } from '../../domain/play-bundle';
import { clockLabel } from '../../domain/play-clock';
import type { DayCounters } from '../../domain/play-counters';
import {
  P1_CLOSE_POINTS,
  endOfDay,
  p1Feedback,
  takeAway,
  tillAgainstFlat,
} from '../../domain/play-end-of-day';
import { chfOrGap, countOrGap, fill, formatChf } from '../../domain/play-text';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { SourceTag } from './SourceTag';
import { usePlay } from './usePlay';

const COMPARE_HREF = '#/play/4';

/**
 * The end of S-5's day in the side panel (story p3-4): the end-of-day sentences from the
 * visitor's day and its flat day (SIMULATION), the footnote on new riders, the P-1 answer line
 * and take-away T-S5, then "Compare →". Direction words follow the stored signs.
 */
export function PlayDayEnd({
  core,
  yours,
  flat,
  counters,
}: {
  core: PlayCore;
  yours: PlayDayRecord;
  flat: PlayDayRecord;
  counters: DayCounters;
}) {
  const { t, money, byCount, progress } = usePlay();
  const { manifest } = core;
  const data = manifest.data;
  const f = chfOrGap(manifest.flatPrice.value, money);
  const end = endOfDay(yours, flat, counters);
  const text = t.day.end;
  const count = (value: number | null) => countOrGap(value, money);
  const pill: Figure = yours.totals.ridersOf100;

  // The count of 100 first, then the travellers behind it: the two never read as one figure.
  const sentences: string[] = [
    fill(text.riders, { a: count(end.riders.yours), b: count(end.riders.flat), f }),
    fill(text.headcount, {
      y: count(end.headcount.yours),
      total: count(end.headcount.total),
      y0: count(end.headcount.flat),
      f,
    }),
  ];
  const riders = end.newRiders;
  if (riders?.kind === 'more') {
    const { car, ptOnly } = riders.left;
    const values = { n: count(riders.n), c: count(car), p: count(ptOnly) };
    sentences.push(
      fill(
        car !== null && ptOnly !== null
          ? text.ridersBoth
          : car !== null
            ? byCount(riders.n, text.ridersCar)
            : ptOnly !== null
              ? byCount(riders.n, text.ridersPt)
              : byCount(riders.n, text.ridersNew),
        values,
      ),
    );
    if (riders.more.car !== null) {
      sentences.push(
        fill(byCount(riders.more.car, text.moreCar), { k: count(riders.more.car), f }),
      );
    }
    if (riders.more.ptOnly !== null) {
      sentences.push(
        fill(byCount(riders.more.ptOnly, text.morePt), { k: count(riders.more.ptOnly), f }),
      );
    }
  } else if (riders?.kind === 'same') {
    sentences.push(fill(text.same, { f }));
  } else if (riders?.kind === 'fewer') {
    sentences.push(fill(text.fewer, { f }));
  }
  sentences.push(
    fill(text.till, {
      r: formatChf(Math.round(end.till.yours), money, 0),
      r0: formatChf(Math.round(end.till.flat), money, 0),
      f,
    }),
  );
  const { yours: range, flat: range0 } = end.stations;
  if (range !== null) {
    sentences.push(
      range0 === null
        ? fill(text.stationsYours, { lo: count(range.lo), hi: count(range.hi) })
        : fill(text.stations, {
            lo: count(range.lo),
            hi: count(range.hi),
            lo0: count(range0.lo),
            hi0: count(range0.hi),
            f,
          }),
    );
  }

  const answer = progress.predictions.p1;
  // P-1 against the day's result: more, the same or fewer, and close only within a fixed distance.
  const feedback = p1Feedback(answer, end.riders.yours);
  const feedbackText =
    feedback === null
      ? null
      : feedback.direction === 'same'
        ? text.answerSame
        : `${fill(feedback.direction === 'more' ? text.answerMore : text.answerFewer, {
            d: count(feedback.distance),
          })}${feedback.close ? ` ${fill(text.answerClose, { k: P1_CLOSE_POINTS })}` : ''}`;
  // T-S5 follows the stored result: more, the same or fewer riders, and the till beside it.
  const take = takeAway(end.riders.yours, end.riders.flat);
  const takeText =
    take === null
      ? null
      : fill(take === 'more' ? text.takeMore : take === 'same' ? text.takeSame : text.takeFewer, {
          f,
          m: count(end.riders.yours),
          f1: count(end.riders.flat),
        });
  // An equal count of 100 can hide a few travellers: the take-away says how many.
  const apart = Math.abs(end.headcount.yours - end.headcount.flat);
  const sameCount =
    take === 'same' && apart > 0
      ? ` ${fill(text.takeSameCount, { n: count(apart), total: count(end.headcount.total) })}`
      : '';
  const tillText = fill(text.takeTill[tillAgainstFlat(end.till.yours, end.till.flat)], {
    r: formatChf(Math.round(end.till.yours), money, 0),
    r0: formatChf(Math.round(end.till.flat), money, 0),
  });

  return (
    <section
      className={styles.dayEnd}
      data-testid="play-end-of-day"
      aria-labelledby="play-end-title"
    >
      <h2 id="play-end-title" className={styles.stopHead}>
        <span className={styles.stopPin} aria-hidden="true">
          ■
        </span>{' '}
        {fill(t.day.stop.head, {
          time: clockLabel(manifest.steps.length * manifest.stepMinutes, manifest),
          what: text.head,
        })}
      </h2>
      <p className={styles.endSentences} data-testid="play-end-sentences">
        {sentences.join(' ')}
      </p>
      <PlayPill figure={pill} data={data} />
      <p className={styles.footnote}>
        {fill(text.footnote, { f })} <SourceTag kind="calc" text={text.ownResult} />
      </p>
      <div className={styles.answer} data-testid="play-p1-answer">
        <p>
          {typeof answer === 'number'
            ? `${fill(text.answer, {
                answer: count(answer),
                m: count(end.riders.yours),
                f1: count(end.riders.flat),
              })}${feedbackText === null ? '' : ` ${feedbackText}`}`
            : text.noAnswer}
        </p>
        <PlayPill figure={pill} data={data} />
      </div>
      {take === null || takeText === null ? null : (
        <section
          className={styles.take}
          aria-label={t.take.title}
          data-testid="play-take-s5"
          data-riders={take}
        >
          <b>{t.take.title}</b>
          <p>
            {takeText}
            {sameCount} {tillText}
          </p>
          {take === 'more' ? (
            <SourceTag kind="report" text={fill(t.source.report, { n: text.reportPages })} />
          ) : (
            <>
              <SourceTag kind="calc" text={text.ownResult} />
              <p>
                {text.takeResearch}{' '}
                <SourceTag kind="report" text={fill(t.source.report, { n: text.reportPages })} />
              </p>
            </>
          )}
          <p className={styles.footnote}>{fill(text.takeNote, { f })}</p>
        </section>
      )}
      <p>
        <a className={styles.button} href={COMPARE_HREF}>
          {text.compare}
        </a>
      </p>
    </section>
  );
}
