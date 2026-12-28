import type { Figure, PlayCore, PlayDayRecord } from '../../domain/play-bundle';
import { clockLabel } from '../../domain/play-clock';
import type { DayCounters } from '../../domain/play-counters';
import { endOfDay, p1AnswerTone, takeAway } from '../../domain/play-end-of-day';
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
  const { t, money, progress } = usePlay();
  const { manifest } = core;
  const data = manifest.data;
  const f = chfOrGap(manifest.flatPrice.value, money);
  const end = endOfDay(yours, flat, counters);
  const text = t.day.end;
  const count = (value: number | null) => countOrGap(value, money);
  const pill: Figure = yours.totals.ridersOf100;

  const sentences: string[] = [
    fill(text.riders, { a: count(end.riders.yours), b: count(end.riders.flat), f }),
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
            ? text.ridersCar
            : ptOnly !== null
              ? text.ridersPt
              : text.ridersNew,
        values,
      ),
    );
    if (riders.more.car !== null) {
      sentences.push(fill(text.moreCar, { k: count(riders.more.car), f }));
    }
    if (riders.more.ptOnly !== null) {
      sentences.push(fill(text.morePt, { k: count(riders.more.ptOnly), f }));
    }
  } else if (riders?.kind === 'same') {
    sentences.push(fill(text.same, { f }));
  } else if (riders?.kind === 'fewer') {
    sentences.push(text.fewer);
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
  const tone = p1AnswerTone(answer, end.riders.yours, end.riders.flat);
  const take = takeAway(end.riders.yours, end.riders.flat);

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
      <p className={styles.endSentences}>{sentences.join(' ')}</p>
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
              })}${tone === null ? '' : ` ${tone === 'close' ? text.close : text.other}`}`
            : text.noAnswer}
        </p>
        <PlayPill figure={pill} data={data} />
      </div>
      {take === null ? null : (
        <section className={styles.take} aria-label={t.take.title}>
          <b>{t.take.title}</b>
          <p>{take === 'more' ? fill(text.takeMore, { f }) : text.takeNotMore}</p>
          <SourceTag kind="report" text={fill(t.source.report, { n: text.reportPages })} />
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
