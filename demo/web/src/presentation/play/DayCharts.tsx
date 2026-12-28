import { useId } from 'react';
import type { BundleData, Figure, PlayManifest } from '../../domain/play-bundle';
import { timelineTicks } from '../../domain/play-clock';
import type { DrawerSeries } from '../../domain/play-counters';
import { chfOrGap, fill } from '../../domain/play-text';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { usePlay } from './usePlay';

const W = 340;
const H = 100;
const X0 = 30;
const X1 = 310;
const Y0 = 78;
const Y1 = 8;
/** The clock labels that fit under a chart of this width without touching. */
const MAX_AXIS_LABELS = 8;

/** A step line: one flat segment per step, broken at a gap (PI-5). */
function stepPath(values: readonly (number | null)[], top: number): string {
  const count = values.length;
  const x = (k: number) => (X0 + (k / count) * (X1 - X0)).toFixed(1);
  const y = (v: number) => (Y0 - (v / top) * (Y0 - Y1)).toFixed(1);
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

const dataValues = (values: readonly (number | null)[]) =>
  values.map((value) => (value === null ? '' : String(value))).join(',');

function StepChart({
  id,
  title,
  yours,
  flat,
  manifest,
}: {
  id: string;
  title: string;
  yours: readonly (number | null)[];
  flat: readonly (number | null)[];
  manifest: PlayManifest;
}) {
  const known = [...yours, ...flat].filter((value): value is number => value !== null);
  const top = Math.max(1, ...known);
  return (
    <figure className={styles.chart}>
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${String(W)} ${String(H)}`} width="100%" role="img" aria-label={title}>
        <line x1={X0} x2={X1} y1={Y0} y2={Y0} stroke="#e0eae3" />
        <text x={X0 - 4} y={Y0 + 3} fontSize="9" textAnchor="end" fill="#5a6459">
          0
        </text>
        <text x={X0 - 4} y={Y1 + 3} fontSize="9" textAnchor="end" fill="#5a6459">
          {Math.round(top)}
        </text>
        {timelineTicks(manifest)
          .filter((tick) => tick.label !== null)
          // The chart is a card's width: more labels than fit side by side are written every
          // other one, from the first.
          .filter((_, at, labelled) => labelled.length <= MAX_AXIS_LABELS || at % 2 === 0)
          .map((tick) => (
            <text
              key={tick.fraction}
              x={X0 + tick.fraction * (X1 - X0)}
              y={H - 8}
              fontSize="9"
              textAnchor="middle"
              fill="#5a6459"
            >
              {tick.label}
            </text>
          ))}
        <path
          d={stepPath(flat, top)}
          fill="none"
          stroke="#949c93"
          strokeWidth="2"
          strokeDasharray="5 3"
          data-testid={`play-series-${id}-flat`}
          data-values={dataValues(flat)}
        />
        <path
          d={stepPath(yours, top)}
          fill="none"
          stroke="#2e2d29"
          strokeWidth="2.5"
          data-testid={`play-series-${id}-yours`}
          data-values={dataValues(yours)}
        />
      </svg>
    </figure>
  );
}

/**
 * "Charts through the day" (S-5): closed by default, the two step lines of the simulation, yours
 * in ink and the flat day in grey, built to the current step, never summed; a missing step is a
 * gap. Its state is the caller's, kept while S-5 is shown.
 */
export function DayCharts({
  manifest,
  data,
  open,
  onToggle,
  yours,
  flat,
  pill,
}: {
  manifest: PlayManifest;
  data: BundleData;
  open: boolean;
  onToggle: () => void;
  yours: DrawerSeries;
  flat: DrawerSeries;
  pill: Figure | null;
}) {
  const { t, money } = usePlay();
  const panel = useId();
  return (
    <div className={styles.drawer} data-testid="play-drawer" data-open={open}>
      <button
        type="button"
        className={styles.drawerButton}
        aria-expanded={open}
        aria-controls={panel}
        onClick={onToggle}
      >
        {t.day.drawer}
        <span aria-hidden="true">{open ? ' ▾' : ' ▴'}</span>
      </button>
      <div id={panel} className={styles.drawerPanel} hidden={!open}>
        <p className={styles.chartKey}>
          {fill(t.day.chartKey, { f: chfOrGap(manifest.flatPrice.value, money) })}
        </p>
        <StepChart
          id="riders"
          title={t.day.chartRiders}
          yours={yours.ridersOf100}
          flat={flat.ridersOf100}
          manifest={manifest}
        />
        <StepChart
          id="stations"
          title={t.day.chartStations}
          yours={yours.emptyOrFull}
          flat={flat.emptyOrFull}
          manifest={manifest}
        />
        {pill === null ? null : <PlayPill figure={pill} data={data} />}
      </div>
    </div>
  );
}
