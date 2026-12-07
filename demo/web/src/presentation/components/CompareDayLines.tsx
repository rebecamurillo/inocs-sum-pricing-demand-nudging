import { useEffect, useId, useRef, useState } from 'react';
import type { ComparedVersion, DayLinePoint } from '../../domain/comparison';
import {
  DAY_LINES_SOURCE,
  DAY_LINES_TABLE,
  DAY_LINES_TITLE,
  dayLinesCaption,
  dayLinesTable,
  flatLineLabel,
  versionHeader,
} from '../../domain/comparison-text';
import { formatAmount } from '../../domain/result-text';
import { slotTime } from '../../domain/slot-text';
import styles from './CompareDayLines.module.css';

/** The series of up to four versions, in letter order: each line is also labelled at its end. */
const SERIES = ['var(--blue)', 'var(--red-ink)', 'var(--ink)', 'var(--map-ref)'] as const;
const HEIGHT = 180;
const PAD_LEFT = 40;
const PAD_RIGHT = 100;
const PAD_TOP = 14;
const PAD_BOTTOM = 26;
/** Up to this many slot times the chart fits its box; above, it scrolls sideways. */
const FIT_SLOTS = 25;
const SLOT_WIDTH = 40;
/** A scrolling chart is drawn at the scale a fitting one has in its box at 1024 px. */
const SCROLL_SCALE = 0.7;
const FIT_WIDTH = 600;
/** Two time labels closer than this would overlap: the later one is left out, its slot kept. */
const LABEL_GAP = 34;
/** Two line labels closer than this, vertically, are moved apart. */
const LINE_LABEL_GAP = 13;

const minutes = (slot: string): number => Number(slot.slice(0, 2)) * 60 + Number(slot.slice(2, 4));

/** A point drawn on its line: priced, with a mean. A slot not priced, not summarised or over no ride is a break. */
function drawnValue(point: DayLinePoint): number | null {
  return point.state === 'priced' ? (point.meanBikePrice?.value ?? null) : null;
}

interface Geometry {
  readonly width: number;
  readonly times: readonly string[];
  readonly x: (slot: string) => number;
  readonly y: (value: number) => number;
  readonly ticks: readonly number[];
}

function geometry(versions: readonly ComparedVersion[], slot: string, flats: readonly number[]) {
  const times = [
    ...new Set(versions.flatMap((version) => version.dayLine.map((point) => point.slot))),
  ].sort();
  const clock = [...times, slot].map(minutes);
  const first = Math.min(...clock);
  const last = Math.max(...clock);
  const span = Math.max(last - first, 60);
  const width =
    times.length > FIT_SLOTS ? times.length * SLOT_WIDTH + PAD_LEFT + PAD_RIGHT : FIT_WIDTH;
  const plotWidth = width - PAD_LEFT - PAD_RIGHT;
  const offset = last === first ? 30 : 0;
  const values = [
    ...versions.flatMap((version) =>
      version.dayLine.flatMap((point) => {
        const value = drawnValue(point);
        return value === null ? [] : [value];
      }),
    ),
    ...flats,
  ];
  const low = values.length === 0 ? 0 : Math.min(...values);
  const high = values.length === 0 ? 1 : Math.max(...values);
  const margin = high === low ? 0.5 : (high - low) * 0.15;
  const bottom = Math.max(0, low - margin);
  const top = high + margin;
  const plotHeight = HEIGHT - PAD_TOP - PAD_BOTTOM;
  return {
    width,
    times,
    x: (at: string) => PAD_LEFT + ((minutes(at) - first + offset) / span) * plotWidth,
    y: (value: number) => PAD_TOP + ((top - value) / (top - bottom)) * plotHeight,
    ticks: [bottom, (bottom + top) / 2, top],
  } satisfies Geometry;
}

/** The step line's path: each priced slot holds its mean to the next slot of its version; a break lifts the pen. */
function stepPath(points: readonly DayLinePoint[], chart: Geometry): string {
  const parts: string[] = [];
  let open = false;
  points.forEach((point, at) => {
    const value = drawnValue(point);
    const next = points[at + 1];
    if (value === null || next === undefined) {
      open = false;
      return;
    }
    const y = chart.y(value).toFixed(1);
    const start = open ? `V${y}` : `M${chart.x(point.slot).toFixed(1)} ${y}`;
    parts.push(`${start} H${chart.x(next.slot).toFixed(1)}`);
    open = true;
  });
  return parts.join(' ');
}

/** The last drawn value of a version and where its line ends, for its direct label. */
function lineEnd(points: readonly DayLinePoint[]): number | null {
  for (let at = points.length - 1; at >= 0; at -= 1) {
    const point = points[at];
    const value = point === undefined ? null : drawnValue(point);
    if (value !== null) return value;
  }
  return null;
}

/** The slot times written under the axis: each at least `LABEL_GAP` after the previous one. */
function labelledTimes(chart: Geometry): readonly string[] {
  const shown: string[] = [];
  let last = -Infinity;
  for (const time of chart.times) {
    const x = chart.x(time);
    if (x - last >= LABEL_GAP) {
      shown.push(time);
      last = x;
    }
  }
  return shown;
}

/** Each version's label at the end of its line, moved apart so that no two overlap. */
function lineLabelsY(
  versions: readonly ComparedVersion[],
  chart: Geometry,
): ReadonlyMap<string, number> {
  const ends = versions.flatMap((version) => {
    const end = lineEnd(version.dayLine);
    return end === null ? [] : [{ letter: version.letter, y: chart.y(end) + 4 }];
  });
  ends.sort((a, b) => a.y - b.y);
  const placed = new Map<string, number>();
  let previous = -Infinity;
  for (const item of ends) {
    const y = Math.max(item.y, previous + LINE_LABEL_GAP);
    placed.set(item.letter, y);
    previous = y;
  }
  return placed;
}

function Chart({
  versions,
  slot,
  flats,
}: {
  readonly versions: readonly ComparedVersion[];
  readonly slot: string;
  readonly flats: readonly number[];
}) {
  const chart = geometry(versions, slot, flats);
  const box = useRef<HTMLDivElement>(null);
  const scrolls = chart.times.length > FIT_SLOTS;
  const slotX = chart.x(slot);
  useEffect(() => {
    // Above 25 slots the axis scrolls sideways: the selector's slot is kept in view.
    const element = box.current;
    if (!scrolls || element === null) return;
    element.scrollLeft = Math.max(0, slotX * SCROLL_SCALE - element.clientWidth / 2);
  }, [scrolls, slotX]);
  const plotRight = chart.width - PAD_RIGHT;
  const labels = lineLabelsY(versions, chart);
  return (
    <div ref={box} className={styles.scroll} data-scrolls={scrolls ? '' : undefined}>
      <svg
        className={styles.svg}
        viewBox={`0 0 ${String(chart.width)} ${String(HEIGHT)}`}
        style={
          scrolls ? { width: `${String(Math.round(chart.width * SCROLL_SCALE))}px` } : undefined
        }
        role="img"
        aria-label={DAY_LINES_TITLE}
      >
        {chart.ticks.map((tick) => (
          <g key={tick}>
            <line
              className={styles.grid}
              x1={PAD_LEFT}
              x2={plotRight}
              y1={chart.y(tick)}
              y2={chart.y(tick)}
            />
            <text className={styles.tick} x={PAD_LEFT - 4} y={chart.y(tick) + 4}>
              {formatAmount(tick, 2)}
            </text>
          </g>
        ))}
        {labelledTimes(chart).map((time) => (
          <text
            key={time}
            className={styles.time}
            x={chart.x(time)}
            y={HEIGHT - 8}
            data-kind="time"
          >
            {slotTime(time)}
          </text>
        ))}
        {flats.map((price) => (
          <g key={price} data-kind="flat">
            <line
              className={styles.flat}
              x1={PAD_LEFT}
              x2={plotRight}
              y1={chart.y(price)}
              y2={chart.y(price)}
            />
            <text className={styles.flatLabel} x={PAD_LEFT + 4} y={chart.y(price) - 4}>
              {flatLineLabel(price)}
            </text>
          </g>
        ))}
        <line
          className={styles.slotLine}
          data-kind="slot"
          x1={slotX}
          x2={slotX}
          y1={PAD_TOP - 6}
          y2={HEIGHT - PAD_BOTTOM}
        />
        {versions.map((version, at) => {
          const colour = SERIES[at % SERIES.length];
          const lastPoint = version.dayLine.at(-1);
          const lastValue = lastPoint === undefined ? null : drawnValue(lastPoint);
          const labelY = labels.get(version.letter);
          return (
            <g key={version.letter} data-letter={version.letter} style={{ color: colour }}>
              <path className={styles.line} d={stepPath(version.dayLine, chart)} data-kind="line" />
              {lastPoint !== undefined && lastValue !== null && (
                <circle
                  className={styles.dot}
                  data-kind="last"
                  cx={chart.x(lastPoint.slot)}
                  cy={chart.y(lastValue)}
                  r={3.5}
                />
              )}
              {labelY !== undefined && (
                <text className={styles.label} x={plotRight + 6} y={labelY}>
                  {versionHeader(version.letter, version.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * S-5's day lines: one step line per compared version on clock time, the flat prices dashed and
 * the selector's slot as a green line, with its Table view (UX-SPEC.md § S-5 item 3).
 */
export function CompareDayLines({
  versions,
  slot,
}: {
  /** Every compared version, in letter order. */
  readonly versions: readonly ComparedVersion[];
  /** The selector's slot, `HHMM`. */
  readonly slot: string;
}) {
  const id = useId();
  const [table, setTable] = useState(false);
  const flats = [
    ...new Set(
      versions.flatMap((version) => {
        const price = version.goals.flat_price_per_ride_chf?.value;
        return price === undefined ? [] : [price];
      }),
    ),
  ].sort((a, b) => a - b);
  const view = dayLinesTable(versions);
  return (
    <section className={styles.panel} aria-labelledby={id} data-testid="compare-day-lines">
      <div className={styles.head}>
        <h3 id={id} className={styles.title}>
          {DAY_LINES_TITLE}
        </h3>
        <span className={styles.aside}>
          <span className={styles.source}>{DAY_LINES_SOURCE}</span>
          <button
            type="button"
            className={styles.tableButton}
            aria-pressed={table}
            onClick={() => {
              setTable(!table);
            }}
          >
            {DAY_LINES_TABLE}
          </button>
        </span>
      </div>
      {table ? (
        <div className={styles.tableBox}>
          <table className={styles.table} aria-label={DAY_LINES_TITLE}>
            <thead>
              <tr>
                {view.headers.map((header) => (
                  <th key={header} scope="col">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <tr key={row[0]} data-selected={row[0] === slotTime(slot) ? 'true' : undefined}>
                  {row.map((cell, at) =>
                    at === 0 ? (
                      <th key="slot" scope="row">
                        {cell}
                      </th>
                    ) : (
                      <td key={view.headers[at] ?? at}>{cell}</td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Chart versions={versions} slot={slot} flats={flats} />
      )}
      <p className={styles.caption}>{dayLinesCaption(versions)}</p>
    </section>
  );
}
