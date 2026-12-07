import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Day } from '../../domain/day';
import {
  dayCaption,
  leadChart,
  leadTableRows,
  modalSplitColumns,
  modalTableRows,
  selectedSlot,
  slotDetailLine,
  type LeadColumn,
  type ModalColumn,
  type ModeShares,
} from '../../domain/day-chart';
import { AC14_SENTENCE } from '../../domain/day-text';
import {
  DAY_NOTE,
  DAY_VIEW_TITLE,
  DEMAND_ROW,
  FLAT_PRICE_LABEL,
  LEAD_CHART_SOURCE,
  LEAD_CHART_TITLE,
  LEAD_TABLE_HEADERS,
  LEGEND_BAND,
  LEGEND_DEMAND,
  LEGEND_MEAN,
  LEGEND_NOT_PRICED,
  MEAN_ROW,
  TABLE,
  WHAT_IS_PRICED_LEAD,
  WHAT_IS_PRICED_REST,
  dayScope,
  dayTiles,
  dayTitle,
  flatBarText,
  insightSecondLine,
  insightSentence,
  legendFlat,
  modalSplitCaption,
  modalSplitTitle,
  modalTableHeaders,
  modelBarText,
  priceText,
  type DayTile,
} from '../../domain/day-view-text';
import { versionTag } from '../../domain/l1-text';
import { MODES } from '../../domain/pricing-result';
import { pricingVersionId } from '../../domain/pricing-version';
import { NO_STORED_RESULT, formatAmount } from '../../domain/result-text';
import type { LabRoute } from '../../domain/route';
import { useInstanceView } from '../hooks/useCityInstances';
import { usePricingDay } from '../hooks/usePricingVersions';
import { LoadingCard } from './LoadingCard';
import { SourceTag } from './SourceTag';
import { Legend } from './StackedBars';
import styles from './DayView.module.css';

interface DayViewProps {
  readonly instanceVersionId: string;
  readonly instanceId: string;
  readonly number: number;
  readonly letter: string;
  /** The Advanced view switch: S-3 has no advanced part yet; the props match the result view's. */
  readonly advancedView: boolean;
  /** The link's `?period=`: the selected slot when it names a priced slot. */
  readonly period: string | null;
  /** Opens another view (a slot's results per time slot). */
  readonly onNavigate: (route: LabRoute) => void;
  /** Writes the selected slot to the link in place: no history entry. */
  readonly onReplace: (route: LabRoute) => void;
}

/** The three modes of a bar, top to bottom: public transport + shared bike, public transport, car. */
const STACK = [...MODES].reverse();
const CAR_COLOUR = MODES.find((mode) => mode.key === 'car')?.colour ?? 'currentColor';

function Tile({ tile }: { readonly tile: DayTile }) {
  return (
    <div role="group" aria-label={tile.title} className={styles.tile}>
      <span className={styles.tileTitle}>{tile.title}</span>
      <span className={styles.figure}>
        <span data-ink={tile.figureInk ?? undefined}>{tile.figure}</span>
        {tile.unit !== null && (
          <>
            {' '}
            <small>{tile.unit}</small>
          </>
        )}
      </span>
      {tile.lines.map((line) => (
        <span key={line.text} className={styles.line} data-ink={line.ink ?? undefined}>
          {line.text}
        </span>
      ))}
      <span className={styles.source}>
        {tile.simulation && (
          <>
            <SourceTag kind="simulation" />{' '}
          </>
        )}
        {tile.source}
      </span>
    </div>
  );
}

/** A chart's panel: its title, its source or tag, its Table switch, and the chart or the table. */
function Panel({
  title,
  aside,
  headers,
  rows,
  chart,
  children,
}: {
  readonly title: string;
  readonly aside: ReactNode;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** The chart, replaced by its table while "Table" is pressed. */
  readonly chart: ReactNode;
  /** What follows the chart or the table: its lines and caption. */
  readonly children: ReactNode;
}) {
  const id = useId();
  const [table, setTable] = useState(false);
  return (
    <section className={styles.panel} aria-labelledby={id}>
      <div className={styles.panelHead}>
        <h3 id={id} className={styles.panelTitle}>
          {title}
        </h3>
        <span className={styles.panelAside}>
          {aside}
          <button
            type="button"
            className={styles.tableButton}
            aria-pressed={table}
            onClick={() => {
              setTable(!table);
            }}
          >
            {TABLE}
          </button>
        </span>
      </div>
      {table ? (
        <div className={styles.tableBox}>
          <table className={styles.table}>
            <thead>
              <tr>
                {headers.map((header) => (
                  <th key={header} scope="col">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row[0]}>
                  {row.map((cell, at) => (
                    <td key={headers[at] ?? at}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        chart
      )}
      {children}
    </section>
  );
}

/** Keeps the selected column in view when the columns scroll sideways. */
function useSelectedInView(selected: string | null) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = box.current;
    const cell = list?.querySelector<HTMLElement>('[data-selected="true"]');
    if (list === null || cell === null || cell === undefined) return undefined;
    const keep = () => {
      if (cell.offsetLeft < list.scrollLeft) list.scrollLeft = cell.offsetLeft;
      const right = cell.offsetLeft + cell.offsetWidth;
      if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
    };
    keep();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(keep);
    observer.observe(list);
    return () => {
      observer.disconnect();
    };
  }, [selected]);
  return box;
}

const pct = (value: number) => `${String(value)}%`;

function LeadPlot({ column, flatY }: { column: LeadColumn; flatY: number }) {
  return (
    <span className={styles.plot} data-kind={column.kind} aria-hidden="true">
      {column.gapLabel !== null && <span className={styles.gapLabel}>{column.gapLabel}</span>}
      {column.band !== null && (
        <span
          className={column.dot ? styles.whisker : styles.band}
          style={{ top: pct(column.band.top), height: pct(column.band.bottom - column.band.top) }}
        />
      )}
      <span className={styles.flat} style={{ top: pct(flatY) }} />
      {column.riser !== null && (
        <span
          className={styles.riser}
          style={{
            top: pct(Math.min(column.riser.from, column.riser.to)),
            height: pct(Math.abs(column.riser.from - column.riser.to)),
          }}
        />
      )}
      {column.segment && column.meanY !== null && (
        <span className={styles.step} style={{ top: pct(column.meanY) }} />
      )}
      {column.dot && column.meanY !== null && (
        <span className={styles.dot} style={{ top: pct(column.meanY) }} />
      )}
      {column.onlyLabel !== null && column.meanY !== null && (
        <span className={styles.only} style={{ top: pct(column.meanY) }}>
          {column.onlyLabel}
        </span>
      )}
    </span>
  );
}

function LeadChartView({
  day,
  selected,
  onSelect,
  onOpen,
}: {
  readonly day: Day;
  readonly selected: string | null;
  readonly onSelect: (slot: string) => void;
  readonly onOpen: (slot: string) => void;
}) {
  const chart = leadChart(day);
  const box = useSelectedInView(selected);
  return (
    <>
      <ul className={styles.legend}>
        <li>
          <span className={styles.keyMean} aria-hidden="true" />
          {LEGEND_MEAN}
        </li>
        <li>
          <span className={styles.keyBand} aria-hidden="true" />
          {LEGEND_BAND}
        </li>
        <li>
          <span className={styles.keyFlat} aria-hidden="true" />
          {legendFlat(day.flatPrice)}
        </li>
        <li>
          <span className={styles.keyGap} aria-hidden="true" />
          {LEGEND_NOT_PRICED}
        </li>
        <li>
          <span className={styles.keyDemand} aria-hidden="true" />
          {LEGEND_DEMAND}
        </li>
      </ul>
      <div className={styles.chart}>
        <div className={styles.axis} aria-hidden="true">
          <span className={styles.axisPlot}>
            {chart.ticks.map((tick) => (
              <span key={tick.label} className={styles.tick} style={{ top: pct(tick.y) }}>
                {tick.label}
              </span>
            ))}
          </span>
          <span className={styles.rowName} />
          <span className={styles.rowName}>{MEAN_ROW}</span>
          <span className={styles.rowName}>{DEMAND_ROW}</span>
        </div>
        <div
          ref={box}
          className={styles.columns}
          style={{ ['--n' as string]: String(chart.columns.length) }}
        >
          {chart.columns.map((column) => (
            <button
              key={column.slot}
              type="button"
              className={styles.column}
              data-selected={column.slot === selected ? 'true' : 'false'}
              aria-pressed={column.slot === selected}
              aria-label={`${column.time} · ${column.gapLabel ?? `${MEAN_ROW} ${column.meanText}`} · ${DEMAND_ROW} ${column.demandText}`}
              disabled={!column.selectable}
              onClick={() => {
                onSelect(column.slot);
              }}
              onDoubleClick={() => {
                onOpen(column.slot);
              }}
            >
              <LeadPlot column={column} flatY={chart.flatY} />
              <span className={styles.time}>{column.time}</span>
              <span className={styles.mean}>{column.meanText}</span>
              <span className={styles.demand}>
                <span
                  className={styles.demandBar}
                  style={{ height: pct(Math.min(100, column.level / 3)) }}
                />
                <span>{column.demandText}</span>
              </span>
            </button>
          ))}
        </div>
        <div className={styles.axis} aria-hidden="true">
          <span className={styles.axisPlot}>
            <span className={styles.flatName} style={{ top: pct(chart.flatY) }}>
              {FLAT_PRICE_LABEL} {priceText(day.flatPrice)}
            </span>
          </span>
        </div>
      </div>
    </>
  );
}

function Bar({ shares, label, pale }: { shares: ModeShares; label: string; pale: boolean }) {
  const summary = STACK.map((mode) => `${mode.label} ${formatAmount(shares[mode.key], 1)} %`).join(
    ', ',
  );
  return (
    <span
      className={styles.bar}
      data-pale={pale ? 'true' : 'false'}
      role="img"
      aria-label={`${label}: ${summary}`}
    >
      {STACK.map((mode) => (
        <span
          key={mode.key}
          className={styles.segment}
          style={{ height: pct(shares[mode.key]), background: mode.colour }}
        />
      ))}
    </span>
  );
}

function ModalSplitView({ day }: { readonly day: Day }) {
  const columns = modalSplitColumns(day);
  const flatLabel = flatBarText(day.flatPrice);
  const modelLabel = modelBarText(day.letter);
  return (
    <>
      <div className={styles.modalLegend}>
        <Legend />
        <span className={styles.barKeys}>
          <span>
            <span className={styles.keyPale} aria-hidden="true" />
            {flatLabel}
          </span>
          <span>
            <span className={styles.keyFull} aria-hidden="true" />
            {modelLabel}
          </span>
        </span>
      </div>
      <div
        className={styles.columns}
        style={{ ['--n' as string]: String(columns.length) }}
        role="list"
      >
        {columns.map((column: ModalColumn) => (
          <div key={column.slot} className={styles.modalColumn} role="listitem">
            <span className={styles.pair} data-kind={column.kind}>
              {column.flat !== null && column.model !== null ? (
                <>
                  <Bar shares={column.flat} label={`${column.time} ${flatLabel}`} pale />
                  <Bar shares={column.model} label={`${column.time} ${modelLabel}`} pale={false} />
                </>
              ) : (
                column.gapLabel !== null && (
                  <span className={styles.gapLabel}>{column.gapLabel}</span>
                )
              )}
            </span>
            <span className={styles.time}>{column.time}</span>
            <span className={styles.change} style={{ color: CAR_COLOUR }}>
              {column.changeText ?? ''}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

function DayCard({
  day,
  instanceLabel,
  props,
}: {
  readonly day: Day;
  readonly instanceLabel: string;
  readonly props: DayViewProps;
}) {
  const insight = insightSentence(day);
  const tiles = dayTiles(day);
  const selected = selectedSlot(day.slots, props.period);
  const detail = slotDetailLine(day, selected);
  const instance = { instanceId: props.instanceId, version: props.number };
  const noteRest = DAY_NOTE.slice(AC14_SENTENCE.length);

  return (
    <div className={styles.view}>
      <div className={styles.brief}>
        <p className={styles.rhythm}>{DAY_VIEW_TITLE}</p>
        <h2 className={styles.title}>{dayTitle(day.letter, day.name)}</h2>
      </div>
      <p className={styles.scope}>{dayScope(instanceLabel, day)}</p>
      <p className={styles.note} role="note">
        <span aria-hidden="true">ⓘ </span>
        <b>{AC14_SENTENCE}</b>
        {noteRest}
      </p>
      {insight !== null && (
        <>
          <p className={styles.insight}>{insight}</p>
          <p className={styles.caption}>{insightSecondLine(day.dayFigures?.runs ?? 0)}</p>
        </>
      )}
      <p className={styles.priced}>
        <b>{WHAT_IS_PRICED_LEAD}</b>
        {WHAT_IS_PRICED_REST}
      </p>
      <div className={styles.tiles} data-count="3">
        {tiles.prices.map((tile) => (
          <Tile key={tile.key} tile={tile} />
        ))}
      </div>
      <div className={styles.tiles} data-count="2">
        {tiles.simulation.map((tile) => (
          <Tile key={tile.key} tile={tile} />
        ))}
      </div>
      <Panel
        title={LEAD_CHART_TITLE}
        aside={<span className={styles.caption}>{LEAD_CHART_SOURCE}</span>}
        headers={LEAD_TABLE_HEADERS}
        rows={leadTableRows(day)}
        chart={
          <LeadChartView
            day={day}
            selected={selected}
            onSelect={(slot) => {
              props.onReplace({ kind: 'day', instance, letter: props.letter, period: slot });
            }}
            onOpen={(slot) => {
              props.onNavigate({ kind: 'result', instance, letter: props.letter, period: slot });
            }}
          />
        }
      >
        {detail !== null && <p className={styles.detail}>{detail}</p>}
        <p className={styles.caption}>{dayCaption(day)}</p>
      </Panel>
      <Panel
        title={modalSplitTitle(day.letter)}
        aside={<SourceTag kind="simulation" />}
        headers={modalTableHeaders(day.letter)}
        rows={modalTableRows(day)}
        chart={<ModalSplitView day={day} />}
      >
        <p className={styles.caption}>{modalSplitCaption(day.letter)}</p>
      </Panel>
    </div>
  );
}

/**
 * Results for full day (S-3) of a pricing version with a result: the headline, the price tiles
 * against the flat price, the lead chart and the modal split per slot. No map; nothing here
 * navigates by itself.
 */
export function DayView(props: DayViewProps) {
  const day = usePricingDay(pricingVersionId(props.instanceVersionId, props.letter));
  const view = useInstanceView(props.instanceVersionId);

  if (day.isPending || view.isPending) return <LoadingCard />;
  if (day.data === undefined) {
    return (
      <p className={styles.error}>
        {DAY_VIEW_TITLE} could not be read: {day.error.message}
      </p>
    );
  }
  if (day.data === null) return <p className={styles.error}>{NO_STORED_RESULT}</p>;
  const instanceName = view.data?.instanceName ?? props.instanceId;
  return (
    <DayCard
      day={day.data}
      instanceLabel={`${instanceName} ${versionTag(props.number)}`}
      props={props}
    />
  );
}
