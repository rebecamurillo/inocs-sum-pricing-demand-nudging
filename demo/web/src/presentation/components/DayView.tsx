import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Day } from '../../domain/day';
import { PRICING_AND_RUN } from '../../domain/day-run-text';
import {
  columnKind,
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
  COMPUTE_GROUPS,
  COMPUTE_HEADERS,
  COMPUTE_TIME_TITLE,
  DAY_AGAINST_FLAT_TITLE,
  DAY_MODAL_TITLE,
  DAY_NOTE,
  DAY_VIEW_TITLE,
  NOT_COMPUTED_YET,
  SLOT_BY_SLOT_HEADERS,
  STATIONS_CAPTION,
  STATIONS_FLAT_TEXT,
  STATIONS_TITLE,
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
  computeNote,
  computeRows,
  computeTotalLine,
  computeTotalsRow,
  dayAgainstFlatHeaders,
  dayAgainstFlatRows,
  dayAgainstFlatSource,
  dayFlatBarText,
  dayModalSource,
  dayModeCounts,
  dayModelBarText,
  dayScope,
  dayTiles,
  dayTitle,
  flatBarText,
  hubPairSlotLink,
  insightSecondLine,
  insightSentence,
  legendFlat,
  modalSplitCaption,
  modalSplitTitle,
  modalTableHeaders,
  modelBarText,
  openSlotAction,
  priceText,
  reliabilityHeaders,
  reliabilityRows,
  slotBySlotRows,
  stationsColumns,
  stationsModelText,
  stationsTableHeaders,
  stationsTableRows,
  type DayTile,
} from '../../domain/day-view-text';
import { groupThousands, versionTag } from '../../domain/l1-text';
import { MODES, sumModes } from '../../domain/pricing-result';
import { pricingVersionId } from '../../domain/pricing-version';
import { NO_STORED_RESULT, formatAmount } from '../../domain/result-text';
import { initialLetters } from '../../domain/comparison';
import { COMPARE_VERSIONS } from '../../domain/comparison-text';
import { compareRoute, travellerRoute, type LabRoute } from '../../domain/route';
import { OPEN_IN_TRAVELLER_VIEW } from '../../domain/traveller';
import { useInstanceView } from '../hooks/useCityInstances';
import { useHubPairSlotPrices, usePricingDay, usePricingList } from '../hooks/usePricingVersions';
import { HubPairSlotTable, type HubPairSlotState } from './HubPairSlotTable';
import { LoadingCard } from './LoadingCard';
import { SourceTag } from './SourceTag';
import { BarList, Legend, StackedBar } from './StackedBars';
import styles from './DayView.module.css';

interface DayViewProps {
  readonly instanceVersionId: string;
  readonly instanceId: string;
  readonly number: number;
  readonly letter: string;
  /** The Advanced view switch: the slot-by-slot table, the reliability table and the hub pair × slot table. */
  readonly advancedView: boolean;
  /** The link's `?period=`: the selected slot when it names a priced slot. */
  readonly period: string | null;
  /** Opens another view (a slot's results per time slot). */
  readonly onNavigate: (route: LabRoute) => void;
  /** Writes the selected slot to the link in place: no history entry. */
  readonly onReplace: (route: LabRoute) => void;
  /** "Compare versions →" with fewer than two finished versions: the shell shows L-4's off state. */
  readonly onCompareOff?: () => void;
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

/** A panel with no Table switch: its title, its tag and its content. */
function Section({
  title,
  aside,
  className,
  children,
}: {
  readonly title: string;
  readonly aside?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={[styles.panel, className].join(' ').trim()} aria-labelledby={id}>
      <div className={styles.panelHead}>
        <h3 id={id} className={styles.panelTitle}>
          {title}
        </h3>
        {aside !== undefined && <span className={styles.panelAside}>{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** Level 2, left: the day's two stacked bars on one scale, the flat price first (L-3's bars). */
function DayModalSplit({ day }: { readonly day: Day }) {
  const figures = day.dayFigures;
  const flat = figures === null ? null : dayModeCounts(figures.modalSplitFlat);
  const model = figures === null ? null : dayModeCounts(figures.modalSplitModel);
  return (
    <Section
      title={DAY_MODAL_TITLE}
      aside={<SourceTag kind="simulation" />}
      className={styles.half}
    >
      {flat === null || model === null ? (
        <p className={styles.caption}>{figures === null ? NOT_COMPUTED_YET : '—'}</p>
      ) : (
        <>
          <BarList label={DAY_MODAL_TITLE}>
            <StackedBar
              label={dayFlatBarText(day.flatPrice)}
              counts={flat}
              total={Math.max(sumModes(flat), sumModes(model))}
            />
            <StackedBar
              label={dayModelBarText(day.letter)}
              counts={model}
              total={Math.max(sumModes(flat), sumModes(model))}
            />
          </BarList>
          <Legend />
        </>
      )}
      <p className={styles.caption}>{dayModalSource(figures?.runs ?? 0)}</p>
    </Section>
  );
}

/** Level 2, right: profit, ridership and mean bike price paid against the flat price. */
function DayAgainstFlat({ day }: { readonly day: Day }) {
  const headers = dayAgainstFlatHeaders(day.letter, day.flatPrice);
  return (
    <Section
      title={DAY_AGAINST_FLAT_TITLE}
      aside={<SourceTag kind="simulation" />}
      className={styles.half}
    >
      <div className={styles.tableBox}>
        <table className={styles.table}>
          <thead>
            <tr>
              {headers.map((header, at) =>
                at === 0 ? (
                  <td key="label" />
                ) : (
                  <th key={header} scope="col">
                    {header}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {dayAgainstFlatRows(day).map((row) => (
              <tr key={row.label}>
                <th scope="row" className={styles.rowHead}>
                  {row.label}
                </th>
                <td>{row.model}</td>
                <td>{row.flat}</td>
                <td>
                  {row.change === null ? (
                    '—'
                  ) : (
                    <span data-ink={row.change.ink}>{row.change.text}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={styles.caption}>{dayAgainstFlatSource(day.dayFigures?.runs ?? 0)}</p>
    </Section>
  );
}

/** Paired bars per slot, model and flat, each slot alone: never a total over the day (AC-7). */
function StationsChart({ day }: { readonly day: Day }) {
  const columns = stationsColumns(day);
  const top = Math.max(1, ...columns.flatMap((column) => [column.model ?? 0, column.flat ?? 0]));
  const modelText = stationsModelText(day.letter);
  const bar = (time: string, label: string, value: number | null, pale: boolean) =>
    value === null ? null : (
      <span
        className={styles.stationBar}
        data-pale={pale ? 'true' : 'false'}
        role="img"
        aria-label={`${time} ${label}: ${groupThousands(value)}`}
      >
        <span aria-hidden="true" className={styles.stationValue}>
          {groupThousands(value)}
        </span>
        <span className={styles.stationFill} style={{ height: pct((100 * value) / top) }} />
      </span>
    );
  return (
    <>
      <span className={styles.barKeys}>
        <span>
          <span className={styles.keyFull} aria-hidden="true" />
          {modelText}
        </span>
        <span>
          <span className={styles.keyPale} aria-hidden="true" />
          {STATIONS_FLAT_TEXT}
        </span>
      </span>
      <div
        className={styles.columns}
        style={{ ['--n' as string]: String(columns.length) }}
        role="list"
      >
        {columns.map((column, at) => {
          const item = day.slots[at];
          return (
            <div key={column.slot} className={styles.modalColumn} role="listitem">
              <span
                className={styles.pair}
                data-kind={item === undefined ? undefined : columnKind(item)}
              >
                {column.gapLabel === null ? (
                  <>
                    {bar(column.time, modelText, column.model, false)}
                    {bar(column.time, STATIONS_FLAT_TEXT, column.flat, true)}
                  </>
                ) : (
                  <span className={styles.gapLabel}>{column.gapLabel}</span>
                )}
              </span>
              <span className={styles.time}>{column.time}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

/** "Compute time, every run": one row per (slot, run), the instance building and the model run apart. */
function ComputeTime({ day }: { readonly day: Day }) {
  const compute = day.computeTime;
  if (compute === null) return null;
  return (
    <Section
      title={COMPUTE_TIME_TITLE}
      aside={<span className={styles.caption}>{computeTotalLine(compute.totals.total)}</span>}
    >
      <div className={styles.tableBox}>
        <table className={styles.table} data-table="compute">
          <thead>
            <tr>
              {COMPUTE_GROUPS.map((group, at) =>
                group.label === '' ? (
                  <td key={`blank-${String(at)}`} colSpan={group.span} />
                ) : (
                  <th
                    key={group.label}
                    scope="colgroup"
                    colSpan={group.span}
                    className={styles.group}
                  >
                    {group.label}
                  </th>
                ),
              )}
            </tr>
            <tr>
              {COMPUTE_HEADERS.map((header) => (
                <th key={header} scope="col">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {computeRows(compute).map((row, at) => (
              <tr
                key={`${compute.rows[at]?.slot ?? ''}-${compute.rows[at]?.runId ?? String(at)}`}
                data-row={compute.rows[at]?.slot}
              >
                {row.map((text, column) =>
                  column === 0 ? (
                    <th key="slot" scope="row" className={styles.rowHead}>
                      {text}
                    </th>
                  ) : (
                    <td key={COMPUTE_HEADERS[column] ?? column}>{text}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className={styles.totals}>
              {computeTotalsRow(compute.totals).map((text, column) =>
                column === 0 ? (
                  <th key="label" scope="row" className={styles.rowHead}>
                    {text}
                  </th>
                ) : (
                  <td key={COMPUTE_HEADERS[column] ?? column}>{text}</td>
                ),
              )}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className={styles.caption}>{computeNote(compute.instanceBuild)}</p>
    </Section>
  );
}

/**
 * A cell's text, its parts joined by " · ": a part with no letter (a count, a price, a share) never
 * breaks, so a narrow slot column wraps between parts and between words only.
 */
function CellText({ text }: { readonly text: string }) {
  const parts = text.split(' · ');
  return (
    <>
      {parts.map((part, at) => (
        <Fragment key={`${String(at)}-${part}`}>
          {at > 0 && ' · '}
          <span className={/\p{L}/u.test(part) ? undefined : styles.whole}>{part}</span>
        </Fragment>
      ))}
    </>
  );
}

/** A table of rows of texts, its first column the row's name. */
function TextTable({
  label,
  headers,
  rows,
}: {
  readonly label: string;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}) {
  return (
    <div className={styles.tableBox}>
      <table className={styles.table} aria-label={label} data-table="slots">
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
              {row.map((text, column) =>
                column === 0 ? (
                  <th key="name" scope="row" className={styles.rowHead}>
                    {text}
                  </th>
                ) : (
                  <td key={headers[column] ?? column}>
                    <CellText text={text} />
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The Advanced view's part of S-3: the slot-by-slot table, the reliability table and the link that
 * opens and closes the hub pair × slot table under it. The prices are read once, when the link
 * first renders: the link names their count ("—" until read), and the panel shows the same answer.
 */
function AdvancedDay({ day, id }: { readonly day: Day; readonly id: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const prices = useHubPairSlotPrices(id, true);
  const pairs = prices.data?.pairs.length ?? null;
  let state: HubPairSlotState;
  if (prices.data !== undefined && prices.data !== null)
    state = { kind: 'ready', prices: prices.data };
  else if (prices.data === null) state = { kind: 'error', reason: 'no stored result' };
  else if (prices.error !== null) state = { kind: 'error', reason: prices.error.message };
  else state = { kind: 'loading' };
  return (
    <div className={styles.panel}>
      <TextTable label="Slot by slot" headers={SLOT_BY_SLOT_HEADERS} rows={slotBySlotRows(day)} />
      <TextTable
        label="Reliability"
        headers={reliabilityHeaders(day)}
        rows={reliabilityRows(day)}
      />
      <p className={styles.linkLine}>
        <button
          type="button"
          className={styles.link}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {hubPairSlotLink(pairs, day.slots.length)}
        </button>
      </p>
      {open && <HubPairSlotTable id={panelId} state={state} />}
    </div>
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
  const list = usePricingList(props.instanceVersionId);
  // This version is finished (its day is shown): picked, with the other finished versions.
  const finished = [
    ...new Set([
      ...(list.data ?? []).filter((item) => item.state === 'result').map((item) => item.letter),
      props.letter,
    ]),
  ];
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
      <div className={styles.level2}>
        <DayModalSplit day={day} />
        <DayAgainstFlat day={day} />
      </div>
      <Panel
        title={STATIONS_TITLE}
        aside={<SourceTag kind="simulation" />}
        headers={stationsTableHeaders(day.letter)}
        rows={stationsTableRows(day)}
        chart={<StationsChart day={day} />}
      >
        <p className={styles.caption}>{STATIONS_CAPTION}</p>
      </Panel>
      <ComputeTime day={day} />
      {props.advancedView && (
        <AdvancedDay day={day} id={pricingVersionId(props.instanceVersionId, props.letter)} />
      )}
      <div className={styles.foot}>
        {selected !== null && (
          <>
            <button
              type="button"
              className={styles.primary}
              onClick={() => {
                props.onNavigate({
                  kind: 'result',
                  instance,
                  letter: props.letter,
                  period: selected,
                });
              }}
            >
              {openSlotAction(selected)}
            </button>
            <button
              type="button"
              className={styles.secondary}
              disabled={list.data === undefined}
              onClick={() => {
                if (finished.length < 2) {
                  props.onCompareOff?.();
                  return;
                }
                props.onNavigate(
                  compareRoute(instance, initialLetters(finished, props.letter), selected),
                );
              }}
            >
              {COMPARE_VERSIONS}
            </button>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => {
                props.onNavigate(travellerRoute(instance, props.letter, selected));
              }}
            >
              {OPEN_IN_TRAVELLER_VIEW}
            </button>
          </>
        )}
        <button
          type="button"
          className={styles.secondary}
          onClick={() => {
            props.onNavigate({ kind: 'pricing', instance, letter: props.letter, period: null });
          }}
        >
          {PRICING_AND_RUN}
        </button>
      </div>
    </div>
  );
}

/**
 * Results for full day (S-3) of a pricing version with a result: the headline, the price tiles
 * against the flat price, the lead chart, the modal split per slot, level 2, the compute time of
 * every run and, with the Advanced view, the detail behind them; the actions at its foot open
 * the selected slot and Compare at that slot. No map.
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
