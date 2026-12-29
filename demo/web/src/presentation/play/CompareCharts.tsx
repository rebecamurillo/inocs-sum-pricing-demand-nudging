import { useId, type ReactNode } from 'react';
import type {
  BundleData,
  Figure,
  PlayDayCompareRecord,
  PlayManifest,
} from '../../domain/play-bundle';
import {
  barScale,
  highestStep,
  rangeOf,
  sharedTop,
  stackedSegments,
  stationSeries,
} from '../../domain/play-charts';
import { dayPeriod } from '../../domain/play-clock';
import { clockTime } from '../../domain/play-states';
import {
  chfOrGap,
  countOrGap,
  fill,
  formatChf,
  hourSentence,
  signedDifference,
} from '../../domain/play-text';
import type { PlayText } from './i18n/en';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { SourceTag } from './SourceTag';
import { usePlay } from './usePlay';

/** A row of S-6's charts: a stored day, or a gap (`day` null) that keeps its label. */
export interface ChartRow {
  /** `flat`, `yours`, an option id, `reference` or `city`: the row's `data-row`. */
  readonly key: string;
  readonly kind: 'flat' | 'yours' | 'option' | 'reference' | 'city';
  readonly label: string;
  readonly sub: string | null;
  readonly dayId: string | null;
  readonly day: PlayDayCompareRecord | null;
  /** A line under the label (D5's bikes added), with its own pill. */
  readonly extra?: ReactNode;
}

export interface ChartCauses {
  readonly who: string;
  readonly price: string;
  readonly earn: string;
  readonly stations: string;
  /**
   * The "who" cause is Play's own reading of the stored days, not a why read in the model's
   * code (the parking card when nobody drives): it carries Play's own tag.
   */
  readonly whoIsOwn?: boolean;
}

type Chart = 'who' | 'price' | 'earn' | 'stations';

const W = 200;
const H = 26;

function firstFigure(
  rows: readonly ChartRow[],
  read: (day: PlayDayCompareRecord) => Figure | null,
): Figure | null {
  for (const row of rows) {
    const figure = row.day === null ? null : read(row.day);
    if (figure !== null) return figure;
  }
  return null;
}

function RowLabel({ row, text }: { row: ChartRow; text: PlayText }) {
  return (
    <span className={styles.rowLabel}>
      <b>{row.label}</b>
      {row.sub === null ? null : <small>{row.sub}</small>}
      {row.extra}
      {row.day === null ? <small className={styles.gapText}>{text.compare.gap}</small> : null}
    </span>
  );
}

function Row({ row, children, text }: { row: ChartRow; children: ReactNode; text: PlayText }) {
  return (
    <li
      className={styles.compareRow}
      data-testid="play-compare-row"
      data-row={row.key}
      data-day={row.dayId ?? ''}
      data-me={row.kind === 'yours'}
    >
      <RowLabel row={row} text={text} />
      <span className={styles.rowMark}>{row.day === null ? null : children}</span>
    </li>
  );
}

function ChartFigure({
  chart,
  title,
  caption,
  answer,
  cause,
  causeIsOwn = false,
  pill,
  data,
  foot,
  children,
}: {
  chart: Chart;
  title: string;
  caption: string;
  answer: string;
  cause: string;
  causeIsOwn?: boolean;
  pill: Figure | null;
  data: BundleData;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const { t } = usePlay();
  const id = useId();
  return (
    <section
      className={styles.compareChart}
      role="figure"
      aria-labelledby={id}
      data-testid="play-chart"
      data-chart={chart}
    >
      <h3 id={id} className={styles.chartTitle}>
        {title}
      </h3>
      <p className={styles.chartAnswer} data-testid="play-chart-answer">
        {answer} {pill === null ? null : <PlayPill figure={pill} data={data} />}
      </p>
      <p className={styles.chartCaption}>{caption}</p>
      <ul className={styles.compareRows}>{children}</ul>
      <p className={styles.cause} data-testid="play-chart-cause">
        {cause}{' '}
        {causeIsOwn ? (
          <SourceTag kind="calc" text={t.day.end.ownResult} />
        ) : (
          <SourceTag kind="code" text={t.source.code} />
        )}
      </p>
      {foot === undefined ? null : <p className={styles.footnote}>{foot}</p>}
    </section>
  );
}

/** A step line of one row on the stations chart's one scale; a missing step is a gap. */
function stepPath(values: readonly (number | null)[], top: number): string {
  const count = values.length;
  const x = (k: number) => ((k / count) * W).toFixed(1);
  const y = (v: number) => (H - 2 - (v / top) * (H - 4)).toFixed(1);
  let path = '';
  let open = false;
  values.forEach((value, k) => {
    if (value === null) {
      open = false;
      return;
    }
    path += `${open ? 'L' : 'M'}${x(k)} ${y(value)} L${x(k + 1)} ${y(value)} `;
    open = true;
  });
  return path.trim();
}

/**
 * S-6's four charts on the same rows (UX-SPEC § S-6): each its question as title, the answer
 * above, the cause below with "Read in the model's code", the producer pill of its figures, and
 * every row labelled on its own bar (no legend). Stations are a step line per row on one scale,
 * never summed; a row with no stored day keeps its label and shows the gap.
 */
export function CompareCharts({
  rows,
  manifest,
  causes,
}: {
  rows: readonly ChartRow[];
  manifest: PlayManifest;
  causes: ChartCauses;
}) {
  const { t, money } = usePlay();
  const data = manifest.data;
  const text = t.compare;
  const f = chfOrGap(manifest.flatPrice.value, money);
  const flatPrice = manifest.flatPrice.value;
  const cost = chfOrGap(manifest.cityFigures.rideCost.value, money);
  // The day as S-5's clock runs it: to the end of its last step.
  const span = dayPeriod(manifest);
  const flat = rows.find((row) => row.kind === 'flat') ?? null;
  const shown = rows.filter((row) => row.kind !== 'flat' && row.day !== null);
  const join = (items: readonly string[]) => items.join(text.answerSeparator);
  const difference = { ...money, ...t.day.stop };

  // Who rides what?
  const whoAnswer = [
    join(
      shown.map((row) =>
        fill(text.who.answer, {
          row: row.label,
          n: countOrGap(row.day?.totals.shareOf100.ptBike.value ?? null, money),
        }),
      ),
    ),
    flat?.day == null
      ? ''
      : fill(text.who.today, {
          n: countOrGap(flat.day.totals.shareOf100.ptBike.value, money),
        }),
  ]
    .filter((item) => item !== '')
    .join('. ');
  const modeWord = {
    ptBike: t.day.modePtBike,
    ptOnly: t.day.modePtOnly,
    car: t.day.modeCar,
  } as const;
  const firstStored = rows.find((row) => row.day !== null)?.key ?? null;

  // What does a traveller pay for the bike?
  const prices = rows.map((row) => row.day?.totals.meanBikePriceChf.value ?? null);
  const priceScale = barScale([...prices, flatPrice]);
  const priceAnswer = `${join(
    shown.map((row) =>
      fill(text.price.answer, {
        row: row.label,
        price: chfOrGap(row.day?.totals.meanBikePriceChf.value ?? null, money, 2),
      }),
    ),
  )}.`;

  // What does the operator earn over the day?
  const tills = rows.map((row) => row.day?.totals.tillChf.value ?? null);
  const tillScale = barScale(tills);
  const flatTill = flat?.day?.totals.tillChf.value ?? null;
  const earnAnswer = [
    join(
      shown.map((row) =>
        fill(text.earn.answer, {
          row: row.label,
          till: chfOrGap(roundTill(row.day?.totals.tillChf.value ?? null), money, 0),
        }),
      ),
    ),
    flatTill === null
      ? ''
      : fill(text.earn.today, { till: chfOrGap(roundTill(flatTill), money, 0) }),
  ]
    .filter((item) => item !== '')
    .join('. ');

  // Do stations run empty or full through the day?
  const series = rows.map((row) =>
    row.day === null ? [] : stationSeries(row.day, manifest.steps),
  );
  const top = Math.max(1, sharedTop(series) ?? 0);
  const step = hourSentence(manifest.stepMinutes, {
    hourly: text.stations.stepHourly,
    everyStep: text.stations.stepEvery,
  });
  const flatRange = flat?.day == null ? null : rangeOf(stationSeries(flat.day, manifest.steps));
  const stationsAnswer = [
    join(
      shown.flatMap((row) => {
        const range = row.day === null ? null : rangeOf(stationSeries(row.day, manifest.steps));
        return range === null
          ? []
          : [
              fill(text.stations.answer, {
                row: row.label,
                lo: countOrGap(range.lo, money),
                hi: countOrGap(range.hi, money),
              }),
            ];
      }),
    ),
    flatRange === null ? '' : fill(text.stations.today, { f, hi: countOrGap(flatRange.hi, money) }),
  ]
    .filter((item) => item !== '')
    .join('. ');

  return (
    <div className={styles.compareCharts}>
      <ChartFigure
        chart="who"
        title={text.who.title}
        caption={text.who.caption}
        answer={endWith(whoAnswer)}
        cause={causes.who}
        causeIsOwn={causes.whoIsOwn === true}
        pill={firstFigure(rows, (day) => day.totals.shareOf100.ptBike)}
        data={data}
      >
        {rows.map((row) => {
          const segments = row.day === null ? null : stackedSegments(row.day.totals.shareOf100);
          const share = row.day?.totals.shareOf100;
          return (
            <Row key={row.key} row={row} text={t}>
              {segments === null ? (
                <small className={styles.gapText}>{text.gap}</small>
              ) : (
                <span
                  className={styles.bar}
                  role="img"
                  aria-label={fill(text.who.label, {
                    row: row.label,
                    x: countOrGap(share?.ptBike.value ?? null, money),
                    o: countOrGap(share?.ptOnly.value ?? null, money),
                    y: countOrGap(share?.car.value ?? null, money),
                  })}
                >
                  {segments.map((segment) => (
                    <span
                      key={segment.mode}
                      className={styles.barSegment}
                      data-testid="play-segment"
                      data-mode={segment.mode}
                      data-value={segment.value}
                      style={{ flexGrow: segment.value }}
                    >
                      {segment.value === 0
                        ? null
                        : row.key === firstStored
                          ? `${countOrGap(segment.value, money)} ${modeWord[segment.mode]}`
                          : countOrGap(segment.value, money)}
                    </span>
                  ))}
                </span>
              )}
            </Row>
          );
        })}
      </ChartFigure>
      <ChartFigure
        chart="price"
        title={text.price.title}
        caption={fill(text.price.caption, { f })}
        answer={priceAnswer}
        cause={causes.price}
        pill={firstFigure(rows, (day) => day.totals.meanBikePriceChf)}
        data={data}
        foot={
          <>
            {fill(text.price.foot, { f })} <SourceTag kind="real" text={t.source.donkey} />
          </>
        }
      >
        {rows.map((row) => {
          const value = row.day?.totals.meanBikePriceChf.value ?? null;
          return (
            <Row key={row.key} row={row} text={t}>
              <HBar
                value={value}
                scale={priceScale}
                reference={flatPrice}
                label={chfOrGap(value, money, 2)}
                note={
                  value === null || flatPrice === null || row.kind === 'flat'
                    ? null
                    : signedDifference(value - flatPrice, difference)
                }
              />
            </Row>
          );
        })}
      </ChartFigure>
      <ChartFigure
        chart="earn"
        title={text.earn.title}
        caption={fill(text.earn.caption, { cost, ...span })}
        answer={endWith(earnAnswer)}
        cause={causes.earn}
        pill={firstFigure(rows, (day) => day.totals.tillChf)}
        data={data}
        foot={
          <>
            {fill(text.earn.foot, { cost })} <SourceTag kind="report" text={t.source.modelValue} />
          </>
        }
      >
        {rows.map((row) => {
          const value = row.day?.totals.tillChf.value ?? null;
          return (
            <Row key={row.key} row={row} text={t}>
              <HBar
                value={value}
                scale={tillScale}
                reference={null}
                label={chfOrGap(roundTill(value), money, 0)}
                note={
                  value === null || flatTill === null || row.kind === 'flat'
                    ? null
                    : signedTill(value - flatTill, difference)
                }
              />
            </Row>
          );
        })}
      </ChartFigure>
      <ChartFigure
        chart="stations"
        title={text.stations.title}
        caption={fill(text.stations.caption, {
          step,
          ...span,
          s: countOrGap(manifest.cityFigures.stationCount.value, money),
        })}
        answer={endWith(stationsAnswer)}
        cause={causes.stations}
        pill={firstFigure(
          rows,
          (day) => day.steps.find((item) => item !== null)?.stationsEmptyEnd ?? null,
        )}
        data={data}
        foot={hourSentence(manifest.stepMinutes, t.hour)}
      >
        {rows.map((row, at) => {
          const values = series[at] ?? [];
          const most = highestStep(values, manifest.steps);
          return (
            <Row key={row.key} row={row} text={t}>
              <span className={styles.stepLine}>
                <svg
                  viewBox={`0 0 ${String(W)} ${String(H)}`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <line x1={0} x2={W} y1={H - 2} y2={H - 2} stroke="#e0eae3" />
                  <path
                    d={stepPath(values, top)}
                    fill="none"
                    stroke={row.kind === 'yours' ? '#2e2d29' : '#949c93'}
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                    data-testid="play-station-series"
                    data-values={values
                      .map((value) => (value === null ? '' : String(value)))
                      .join(',')}
                    data-top={top}
                  />
                </svg>
                <small data-testid="play-station-most">
                  {most === null
                    ? text.gap
                    : fill(text.stations.most, {
                        n: countOrGap(most.value, money),
                        time: clockTime(most.time),
                      })}
                </small>
              </span>
            </Row>
          );
        })}
      </ChartFigure>
    </div>
  );
}

function endWith(sentence: string): string {
  return sentence === '' || sentence.endsWith('.') ? sentence : `${sentence}.`;
}

/** The till is stated in whole francs: a fraction of a franc is not shown. */
function roundTill(value: number | null): number | null {
  return value === null ? null : Math.round(value);
}

/** A till difference in whole francs, signed, with its direction word (AC9 of p3-4). */
function signedTill(difference: number, text: Parameters<typeof signedDifference>[1]): string {
  const whole = Math.round(difference);
  if (whole === 0) return signedDifference(0, text);
  const amount = formatChf(Math.abs(whole), text, 0);
  return fill(text.difference, {
    x: `${whole < 0 ? '\u2212' : '+'}${amount}`,
    word: whole < 0 ? text.less : text.more,
  });
}

/** A bar from zero on a shared scale, its value written at its end, and an optional reference. */
function HBar({
  value,
  scale,
  reference,
  label,
  note,
}: {
  value: number | null;
  scale: ReturnType<typeof barScale>;
  reference: number | null;
  label: string;
  note: string | null;
}) {
  if (value === null) return null;
  const zero = scale.at(0);
  const end = scale.at(value);
  const left = Math.min(zero, end);
  const width = Math.abs(end - zero);
  return (
    <span className={styles.hbar}>
      <span className={styles.hbarTrack}>
        <span
          className={styles.hbarFill}
          data-testid="play-bar"
          data-negative={value < 0}
          data-value={value}
          style={{ left: `${(left * 100).toFixed(2)}%`, width: `${(width * 100).toFixed(2)}%` }}
        />
        {reference === null ? null : (
          <span
            className={styles.hbarReference}
            style={{ left: `${(scale.at(reference) * 100).toFixed(2)}%` }}
            aria-hidden="true"
          />
        )}
      </span>
      <small className={styles.hbarValue}>
        {label}
        {note === null ? null : <> · {note}</>}
      </small>
    </span>
  );
}
