import { useId, useState, type ReactNode } from 'react';
import { boardState, greyedDecisions, resolveOptions } from '../../domain/play-board';
import type { BoardDecision, PlayCore, PlayDayCompareRecord } from '../../domain/play-bundle';
import { demonstratorLossAtFloor, flatDayIdOf } from '../../domain/play-city';
import { highestStep, stationSeries } from '../../domain/play-charts';
import {
  P2_NONE,
  cityCards,
  d2Research,
  deeperDots,
  deeperTable,
  extremes,
  heldDecisions,
  integratedTicketBundle,
  leverRows,
  moreBikes,
  nobodyDrives,
  daysWithBoth,
  p2Answer,
  r2Variant,
  referenceExtra,
  storedDay,
  travellerTrips,
  type DeeperRow,
  type Extremes,
  type Options,
  type P2Answer,
} from '../../domain/play-compare';
import { travellerStop, tripName } from '../../domain/play-menu';
import type { PlayProgress } from '../../domain/play-progress';
import { clockTime } from '../../domain/play-states';
import {
  chfOrGap,
  countOrGap,
  fill,
  formatChf,
  hourSentence,
  type MoneyText,
} from '../../domain/play-text';
import { usePlayRoute } from '../hooks/useHashRoute';
import { decisionWords, optionWords } from './board-words';
import { CompareCharts, type ChartCauses, type ChartRow } from './CompareCharts';
import type { PlayText } from './i18n/en';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { ScenarioSwitch } from './ScenarioSwitch';
import { SourceTag } from './SourceTag';
import { usePartnerCore, usePlay, usePlayPairs } from './usePlay';

const NEXT_STEP = 5;
const DECISIONS_HREF = '#/play/2';

/** The visitor's day S-6 compares from: the resolved options, the day and its flat day. */
export interface CompareSetup {
  readonly options: Options;
  readonly dayId: string;
  readonly flatDayId: string | null;
  /**
   * The decisions left out of P-2, "Compare by" and Go deeper: a greyed D1, which S-4 said does
   * not change the visitor's day.
   */
  readonly skipped: readonly string[];
}

/** `null` while the board is not answered (no day to compare): S-6 shows the guard then. */
export function compareSetup(core: PlayCore, progress: PlayProgress): CompareSetup | null {
  const { manifest } = core;
  const rideCost = manifest.cityFigures.rideCost.value;
  const state = boardState(manifest.board, progress.decisions, progress.predictions.p1, rideCost);
  const options = resolveOptions(manifest.board, progress.decisions, rideCost);
  if (state.kind !== 'ready' || options === null) return null;
  const yours = storedDay(core.days, state.dayId);
  const flatDayId = yours?.flatDayId ?? flatDayIdOf(core.days, manifest.referenceDayId);
  const skipped = greyedDecisions(manifest.board, progress.decisions, rideCost);
  return { options, dayId: state.dayId, flatDayId, skipped };
}

/** The decisions S-6 compares, in board order: the board's but those `setup` leaves out. */
export function comparedDecisions(core: PlayCore, setup: CompareSetup | null): BoardDecision[] {
  const skipped = setup?.skipped ?? [];
  return core.manifest.board.decisions.filter((decision) => !skipped.includes(decision.id));
}

/** The names of several decisions or options as one phrase: "A, B and C". */
export function nameList(names: readonly string[], t: PlayText): string {
  const head = names.slice(0, -1);
  const last = names[names.length - 1] ?? '';
  const { listSeparator, lastSeparator } = t.debrief.who;
  return head.length === 0 ? last : `${head.join(listSeparator)}${lastSeparator}${last}`;
}

/** The values filled into an option's words ({v}, {n}, {cost}). */
function optionValues(
  decision: BoardDecision | undefined,
  optionId: string | null,
  rideCost: number | null,
  money: MoneyText,
): Record<string, string | number> {
  const option = decision?.options.find((item) => item.id === optionId);
  return {
    cost: chfOrGap(rideCost, money),
    v: option === undefined ? '—' : formatChf(option.value, money),
    n: option === undefined ? '—' : String(option.value),
  };
}

function optionLabel(t: PlayText, decision: BoardDecision | undefined, optionId: string | null) {
  if (decision === undefined || optionId === null) return optionId ?? '—';
  return optionWords(t, decision, optionId)?.label ?? optionId;
}

/** A decision's name ("Worth of a rider") and its form in a sentence ("the worth of a rider"). */
export function decisionName(t: PlayText, board: PlayCore['manifest']['board'], id: string) {
  const decision = board.decisions.find((item) => item.id === id);
  const words = decision === undefined ? null : decisionWords(t, decision.labelKey);
  return { name: words?.name ?? id.toUpperCase(), the: words?.the ?? id.toUpperCase() };
}

/** The words of an `extra.*` label key, `null` when the dictionary has none. */
function extraWords(t: PlayText, labelKey: string | null): Readonly<Record<string, string>> | null {
  if (labelKey === null) return null;
  const key = labelKey.replace(/^extra\./, '');
  return Object.hasOwn(t.extra, key) ? t.extra[key as keyof PlayText['extra']] : null;
}

/** "{n} more bikes; {m} would not fit in their station." under a D5 row, from `more_bikes`. */
export function AddedBikes({
  day,
  data,
}: {
  day: Pick<PlayDayCompareRecord, 'moreBikes'> | null;
  data: PlayCore['manifest']['data'];
}) {
  const { t, money } = usePlay();
  const added = moreBikes(day);
  if (added === null) return null;
  const n = countOrGap(added.n, money);
  return (
    <small className={styles.added} data-testid="play-added-bikes">
      {added.m === 0
        ? fill(t.compare.addedFit, { n })
        : fill(t.compare.added, { n, m: countOrGap(added.m, money) })}{' '}
      <PlayPill figure={added.figure} data={data} />
    </small>
  );
}

/** The rows of a lever as the charts draw them, labelled from the board's words. */
export function compareRows(
  core: PlayCore,
  setup: CompareSetup,
  leverId: string,
  t: PlayText,
  money: MoneyText,
): ChartRow[] {
  const { manifest } = core;
  const rideCost = manifest.cityFigures.rideCost.value;
  const decision = manifest.board.decisions.find((item) => item.id === leverId);
  const f = chfOrGap(manifest.flatPrice.value, money);
  const sub = (optionId: string | null) => {
    if (decision === undefined || optionId === null) return null;
    const words = optionWords(t, decision, optionId);
    if (words === null) return null;
    return fill(words.what, optionValues(decision, optionId, rideCost, money));
  };
  return leverRows(
    manifest.board,
    setup.options,
    setup.dayId,
    core.days,
    setup.flatDayId,
    leverId,
  ).map((row) => {
    const extra = <AddedBikes day={row.day} data={manifest.data} />;
    if (row.kind === 'flat') {
      return {
        key: 'flat',
        kind: 'flat',
        label: fill(t.compare.rowFlat, { f }),
        sub: fill(t.compare.rowFlatSub, { f }),
        dayId: row.dayId,
        day: row.day,
      };
    }
    if (row.kind === 'yours') {
      const what = sub(row.optionId);
      return {
        key: 'yours',
        kind: 'yours',
        label: t.compare.rowYours,
        sub:
          what === null
            ? optionLabel(t, decision, row.optionId)
            : fill(t.compare.rowOption, { label: optionLabel(t, decision, row.optionId), what }),
        dayId: row.dayId,
        day: row.day,
        extra,
      };
    }
    return {
      key: row.optionId ?? 'option',
      kind: 'option',
      label: optionLabel(t, decision, row.optionId),
      sub: sub(row.optionId),
      dayId: row.dayId,
      day: row.day,
      extra,
    };
  });
}

/** The lever's lowest and highest option values and the ride cost, filled into its causes. */
function leverValues(
  decision: BoardDecision | undefined,
  rideCost: number | null,
  money: MoneyText,
): Record<string, string> {
  const values = decision?.options.map((option) => option.value) ?? [];
  return {
    cost: chfOrGap(rideCost, money),
    lowest: values.length === 0 ? '—' : formatChf(Math.min(...values), money),
    highest: values.length === 0 ? '—' : formatChf(Math.max(...values), money),
  };
}

function causesOf(t: PlayText, id: string, values: Readonly<Record<string, string>>): ChartCauses {
  const causes: Readonly<Record<string, ChartCauses>> = t.compare.cause;
  const found = Object.hasOwn(causes, id) ? causes[id] : undefined;
  const chosen = found ?? t.compare.cause.d1;
  return {
    who: fill(chosen.who, values),
    price: fill(chosen.price, values),
    earn: fill(chosen.earn, values),
    stations: fill(chosen.stations, values),
  };
}

/** S-6's step card (story p3-5): P-2, its answer, "Compare by", R-2, T-S6, city cards, Go deeper. */
export function PlayCompare({
  core,
  lever,
  onLever,
}: {
  core: PlayCore;
  lever: string;
  onLever: (id: string) => void;
}) {
  const { t, progress } = usePlay();
  const { manifest } = core;
  const setup = compareSetup(core, progress);

  return (
    <>
      <ScenarioSwitch step={4} />
      <p className={styles.frame}>{t.compare.sub}</p>
      {setup === null ? (
        <p className={styles.guardLine} data-testid="play-compare-guard">
          {t.guard['3']}{' '}
          <a className={styles.linkButton} href={DECISIONS_HREF}>
            {t.compare.toDecisions}
          </a>
        </p>
      ) : (
        <Compare core={core} setup={setup} lever={lever} onLever={onLever} />
      )}
      <p className={styles.footnote}>{hourSentence(manifest.stepMinutes, t.hour)}</p>
    </>
  );
}

function Compare({
  core,
  setup,
  lever,
  onLever,
}: {
  core: PlayCore;
  setup: CompareSetup;
  lever: string;
  onLever: (id: string) => void;
}) {
  const { t, progress, setPrediction, reach } = usePlay();
  const { navigate } = usePlayRoute();
  const { manifest } = core;
  const { board } = manifest;
  const stored = progress.predictions.p2;
  const p2 = stored === undefined ? null : String(stored);
  const [draft, setDraft] = useState<string | null>(p2);
  const answer =
    p2 === null ? null : p2Answer(board, setup.options, setup.dayId, core.days, p2, setup.skipped);
  const yours = storedDay(core.days, setup.dayId);
  const name = (id: string) => decisionName(t, board, id);
  const compared = comparedDecisions(core, setup);
  // T-S6's own line names every decision that moved riders most, or says that none did.
  const moved =
    answer === null
      ? null
      : answer.tied.length === 0
        ? t.compare.takePlayNone
        : fill(answer.tied.length === 1 ? t.compare.takePlay : t.compare.takePlayTie, {
            d: nameList(
              answer.tied.map((id) => name(id).the),
              t,
            ),
          });

  return (
    <>
      <section className={styles.prediction} aria-labelledby="play-p2-question">
        <p className={styles.ask}>
          <b>P-2</b> · {t.compare.p2Ask}
        </p>
        <h3 id="play-p2-question">{t.compare.p2Question}</h3>
        <fieldset className={styles.choices} data-testid="play-p2">
          <legend className={styles.visuallyHidden}>{t.compare.p2Question}</legend>
          {[...compared.map((decision) => decision.id), P2_NONE].map((id) => (
            <label key={id} className={styles.choice}>
              <input
                type="radio"
                name="play-p2"
                value={id}
                checked={draft === id}
                onChange={() => {
                  setDraft(id);
                }}
              />
              {id === P2_NONE ? t.compare.p2None : name(id).name}
            </label>
          ))}
        </fieldset>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.button}
            aria-disabled={draft === null}
            onClick={() => {
              if (draft !== null) setPrediction('p2', draft);
            }}
          >
            {t.compare.p2See}
          </button>
          {draft === null ? <span className={styles.sub}>{t.compare.p2Pick}</span> : null}
        </div>
      </section>
      {p2 === null ? null : (
        <>
          <P2Line answer={answer} p2={p2} core={core} yours={yours} />
          <Lever core={core} setup={setup} lever={lever} onLever={onLever} />
          <section className={styles.take} aria-label={t.take.title}>
            <b>{t.take.title}</b>
            <TakeTrade core={core} setup={setup} />
            {moved === null ? null : (
              <p className={styles.own} data-testid="play-take-s6">
                {moved} <SourceTag kind="calc" text={t.day.end.ownResult} />
              </p>
            )}
          </section>
          <CityCards core={core} />
          <Deeper core={core} setup={setup} />
        </>
      )}
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.button}
          aria-disabled={p2 === null}
          onClick={() => {
            if (p2 === null) return;
            reach(NEXT_STEP);
            navigate({ kind: 'play', step: NEXT_STEP });
          }}
        >
          {t.compare.next}
        </button>
        {p2 === null ? <span className={styles.sub}>{t.compare.answerFirst}</span> : null}
      </div>
    </>
  );
}

function P2Line({
  answer,
  p2,
  core,
  yours,
}: {
  answer: P2Answer | null;
  p2: string;
  core: PlayCore;
  yours: PlayDayCompareRecord | null;
}) {
  const { t, money } = usePlay();
  const { board, data } = core.manifest;
  const said = p2 === P2_NONE ? t.compare.p2NoneSaid : decisionName(t, board, p2).the;
  const pill = yours?.totals.ridersOf100 ?? null;
  return (
    <div className={styles.answer} data-testid="play-p2-answer">
      {answer === null ? (
        <p>{t.compare.p2NoResult}</p>
      ) : (
        <>
          <p>
            {answer.tied.length === 0
              ? fill(t.compare.p2AnswerNone, { d: said })
              : answer.tied.length > 1
                ? fill(t.compare.p2AnswerTie, {
                    d: said,
                    dStar: nameList(
                      answer.tied.map((id) => decisionName(t, board, id).the),
                      t,
                    ),
                  })
                : fill(t.compare.p2Answer, {
                    d: said,
                    dStar: decisionName(t, board, answer.winner).the,
                    x1: countOrGap(answer.x1, money),
                    x2: countOrGap(answer.x2, money),
                  })}{' '}
            <SourceTag kind="calc" text={t.day.end.ownResult} />{' '}
            {pill === null ? null : <PlayPill figure={pill} data={data} />}
          </p>
          <p>
            <b>{answer.tone === 'close' ? t.compare.close : t.compare.other}</b>
          </p>
          <p className={styles.sub} data-testid="play-p2-spread">
            {fill(t.compare.spread, {
              list: answer.spans
                .map((span) =>
                  fill(t.compare.spreadItem, {
                    name: decisionName(t, board, span.id).name,
                    min: countOrGap(span.min, money),
                    max: countOrGap(span.max, money),
                  }),
                )
                .join(t.compare.separator),
            })}
          </p>
        </>
      )}
    </div>
  );
}

function Lever({
  core,
  setup,
  lever,
  onLever,
}: {
  core: PlayCore;
  setup: CompareSetup;
  lever: string;
  onLever: (id: string) => void;
}) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const { board } = manifest;
  const rideCost = manifest.cityFigures.rideCost.value;
  const decision = board.decisions.find((item) => item.id === lever);
  const rows = compareRows(core, setup, lever, t, money);
  const held = heldDecisions(board, setup.options, lever).map((item) => {
    const other = board.decisions.find((entry) => entry.id === item.id);
    const words = other === undefined ? null : decisionWords(t, other.labelKey);
    // A greyed D1 is held at an option the visitor did not choose: S-4 called it "no effect".
    const short = setup.skipped.includes(item.id)
      ? t.ticket.noEffect
      : other === undefined || item.option === null
        ? (item.option ?? '—')
        : (optionWords(t, other, item.option)?.short ?? item.option);
    return words === null ? `${item.id.toUpperCase()} ${short}` : fill(words.held, { short });
  });
  const leverThe = decisionName(t, board, lever).the;

  return (
    <section className={styles.lever} aria-labelledby="play-compare-by-label">
      <fieldset className={styles.choices} data-testid="play-compare-by">
        <legend id="play-compare-by-label" className={styles.choicesLabel}>
          {t.compare.compareBy}
        </legend>
        {comparedDecisions(core, setup).map((item) => (
          <label key={item.id} className={styles.choice}>
            <input
              type="radio"
              name="play-compare-by"
              value={item.id}
              checked={lever === item.id}
              onChange={() => {
                onLever(item.id);
              }}
            />
            {decisionName(t, board, item.id).name}
          </label>
        ))}
      </fieldset>
      <p className={styles.held} data-testid="play-held">
        {held.length === 0
          ? fill(t.compare.heldNone, { lever: leverThe })
          : fill(t.compare.held, { list: held.join(t.compare.separator), lever: leverThe })}
      </p>
      <CompareCharts
        rows={rows}
        manifest={manifest}
        causes={causesOf(t, lever, leverValues(decision, rideCost, money))}
      />
      <R2 core={core} setup={setup} lever={lever} rows={rows} />
    </section>
  );
}

function R2({
  core,
  setup,
  lever,
  rows,
}: {
  core: PlayCore;
  setup: CompareSetup;
  lever: string;
  rows: readonly ChartRow[];
}) {
  const { t, money } = usePlay();
  const pairs = usePlayPairs();
  const { manifest } = core;
  const { board, data } = manifest;
  const rideCost = manifest.cityFigures.rideCost.value;
  const decision = board.decisions.find((item) => item.id === lever);
  const values = leverValues(decision, rideCost, money);
  const r2 = t.compare.r2;
  const code = <SourceTag kind="code" text={t.source.code} />;
  const domainRows = rows.map((row) => ({
    kind: row.kind === 'flat' ? ('flat' as const) : ('option' as const),
    optionId: row.kind === 'flat' ? null : optionOf(row, setup, lever),
    dayId: row.dayId,
    day: row.day,
  }));
  const pill = rows.find((row) => row.kind === 'yours')?.day?.totals.ridersOf100 ?? null;
  let body: ReactNode;
  if (lever === 'd1') {
    const variant = r2Variant(board, lever, domainRows);
    if (variant.kind === 'same') {
      const d2 = board.decisions.find((item) => item.id === 'd2');
      const floorOption = d2?.options.find((item) => item.id === setup.options.d2);
      const floor = floorOption?.value ?? null;
      const loss = floor === null ? null : demonstratorLossAtFloor(rideCost, floor);
      const filled = {
        floor: floor === null ? '—' : formatChf(floor, money, 2),
        loss: chfOrGap(loss, money, 2),
        a: optionLabel(t, decision, variant.a),
        b: optionLabel(t, decision, variant.b),
      };
      body = (
        <p>
          {fill(loss === null ? r2.d1.sameNoLoss : r2.d1.same, filled)} {code}
        </p>
      );
    } else {
      body = (
        <p>
          {fill(r2.d1.default, values)} {code}
        </p>
      );
    }
  } else if (lever === 'd2') {
    const best = d2Research(board, lever, domainRows);
    body = (
      <>
        <p>
          {fill(r2.d2.default, values)} {code}
        </p>
        <p>
          {r2.d2.research} <SourceTag kind="report" text={fill(t.source.report, { n: 24 })} />
        </p>
        {best.length === 0 ? null : (
          <p data-testid="play-r2-profit">
            {mostProfitText(
              best.map((id) => optionLabel(t, decision, id)),
              domainRows.filter((row) => row.kind !== 'flat' && row.day !== null).length,
              { one: r2.d2.play, tie: r2.d2.playTie, all: r2.d2.playAllTie },
              t,
            )}{' '}
            <SourceTag kind="calc" text={t.day.end.ownResult} />
          </p>
        )}
      </>
    );
  } else if (lever === 'd4') {
    body = (
      <>
        <p>
          {r2.d4.default} {code}
        </p>
        <D4Trips core={core} rows={rows} pairs={pairs} />
      </>
    );
  } else {
    const entries: Readonly<Record<string, { readonly default: string }>> = r2;
    const entry = Object.hasOwn(entries, lever) ? entries[lever] : undefined;
    body =
      entry === undefined ? null : (
        <p>
          {fill(entry.default, values)} {code}
        </p>
      );
  }
  return (
    <section className={styles.reflection} data-testid="play-r2" data-lever={lever}>
      <b>{t.day.stop.think}</b>
      {body}
      {pill === null ? null : <PlayPill figure={pill} data={data} />}
    </section>
  );
}

/**
 * "Here the most profit came at …": one option earns the most, several earn the same and more
 * than the rest, or every stored option earns the same; a tie crowns none.
 */
export function mostProfitText(
  labels: readonly string[],
  storedOptions: number,
  text: { readonly one: string; readonly tie: string; readonly all: string },
  t: PlayText,
): string {
  if (labels.length === 1) return fill(text.one, { option: labels[0] ?? '' });
  return fill(labels.length >= storedOptions ? text.all : text.tie, {
    options: nameList(labels, t),
  });
}

function optionOf(row: ChartRow, setup: CompareSetup, lever: string): string | null {
  if (row.kind === 'yours')
    return Object.hasOwn(setup.options, lever) ? (setup.options[lever] ?? null) : null;
  return row.key;
}

function D4Trips({
  core,
  rows,
  pairs,
}: {
  core: PlayCore;
  rows: readonly ChartRow[];
  pairs: ReturnType<typeof usePlayPairs>;
}) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const stop = travellerStop(manifest);
  if (pairs === null || stop?.pair == null) return null;
  const r2 = t.compare.r2.d4;
  const f = chfOrGap(manifest.flatPrice.value, money, 2);
  const lines = rows.flatMap((row) => {
    if (row.kind === 'flat' || row.dayId === null) return [];
    const trips = travellerTrips(pairs, row.dayId, stop.time);
    if (trips === null) return [];
    const text = trips
      .map((trip) => {
        const q = chfOrGap(trip.bikePrice.value, money, 2);
        const status =
          trip.status === 'carried'
            ? fill(r2.carried, { q, f })
            : trip.status === 'offered_nobody'
              ? fill(r2.nobody, { q })
              : r2.notOffered;
        return fill(r2.trip, { trip: tripName(trip.legs, t.day.stop.legs), status });
      })
      .join(t.compare.answerSeparator);
    return [{ key: row.key, text: fill(r2.line, { row: row.label, trips: text }) }];
  });
  const priced = rows
    .flatMap((row) =>
      row.dayId === null ? [] : (travellerTrips(pairs, row.dayId, stop.time) ?? []),
    )
    .find((trip) => trip.bikePrice.producer === 'model');
  if (lines.length === 0) return null;
  return (
    <div data-testid="play-r2-trips">
      <p>
        {fill(r2.pair, {
          origin: stop.pair.originName,
          destination: stop.pair.destinationName,
          time: clockTime(stop.time),
        })}
      </p>
      <ul className={styles.tripLines}>
        {lines.map((line) => (
          <li key={line.key}>{line.text}</li>
        ))}
      </ul>
      {priced === undefined ? null : <PlayPill figure={priced.bikePrice} data={manifest.data} />}
    </div>
  );
}

function CityCards({ core }: { core: PlayCore }) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const [open, setOpen] = useState<string | null>(null);
  const panel = useId();
  const cards = cityCards(manifest);
  // Offered only once its bundle has loaded: a bundle the loader refuses is offered nowhere.
  const partnerCore = usePartnerCore();
  const integrated =
    partnerCore === null ? null : integratedTicketBundle(core.bundles, core.indexEntry.id);
  const reference = referenceExtra(manifest);
  const referenceWords = extraWords(t, reference?.labelKey ?? null);
  if (cards.length === 0 && integrated === null) return null;
  const opened = cards.find((card) => card.id === open) ?? null;
  const fee = (id: string) => chfOrGap(manifest.cityFigures.parkingFee[id]?.value ?? null, money);

  return (
    <section className={styles.cities} aria-labelledby="play-city-title">
      <h3 id="play-city-title">{t.compare.city.title}</h3>
      <p className={styles.sub}>{t.compare.city.sub}</p>
      <div className={styles.cityCards}>
        {cards.map((card) => {
          const words = extraWords(t, card.labelKey);
          return (
            <div
              key={card.id}
              className={styles.cityCard}
              data-testid="play-city-card"
              data-day={card.id}
            >
              <b>{fill(words?.title ?? card.id, { fee: fee(card.id) })}</b>
              {referenceWords?.shownOn === undefined ? null : (
                <small>{referenceWords.shownOn}</small>
              )}
              <button
                type="button"
                className={styles.linkButton}
                aria-expanded={open === card.id}
                aria-controls={panel}
                onClick={() => {
                  setOpen((current) => (current === card.id ? null : card.id));
                }}
              >
                {open === card.id ? t.compare.city.close : t.compare.city.open}
              </button>
            </div>
          );
        })}
        {integrated === null ? null : (
          <div className={styles.cityCard} data-testid="play-city-card" data-day="">
            <b>{t.compare.city.integratedTitle}</b>
            <small>{t.compare.city.integratedSub}</small>
          </div>
        )}
      </div>
      <div id={panel} hidden={opened === null}>
        {opened === null ? null : (
          <CityCharts core={core} cardId={opened.id} labelKey={opened.labelKey} />
        )}
      </div>
    </section>
  );
}

function CityCharts({
  core,
  cardId,
  labelKey,
}: {
  core: PlayCore;
  cardId: string;
  labelKey: string;
}) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const words = extraWords(t, labelKey);
  const reference = referenceExtra(manifest);
  const referenceWords = extraWords(t, reference?.labelKey ?? null);
  const fee = chfOrGap(manifest.cityFigures.parkingFee[cardId]?.value ?? null, money);
  const referenceDay = storedDay(core.days, manifest.referenceDayId);
  const cardDay = storedDay(core.days, cardId);
  const title = fill(words?.title ?? cardId, { fee });
  const rows: ChartRow[] = [
    {
      key: 'reference',
      kind: 'reference',
      label: referenceWords?.row ?? manifest.referenceDayId,
      sub: referenceWords?.sub ?? null,
      dayId: referenceDay === null ? null : manifest.referenceDayId,
      day: referenceDay,
    },
    {
      key: 'city',
      kind: 'city',
      label: fill(words?.row ?? cardId, { fee }),
      sub: words?.sub ?? null,
      dayId: cardDay === null ? null : cardId,
      day: cardDay,
    },
  ];
  const n = cardDay?.totals.shareOf100.ptBike.value ?? null;
  const n0 = referenceDay?.totals.shareOf100.ptBike.value ?? null;
  const causes = causesOf(
    t,
    'city',
    leverValues(undefined, manifest.cityFigures.rideCost.value, money),
  );
  // With nobody in a car on either day, "the car costs more, so more trips …" would say riders
  // left a car: the gap is then the simulation rule's, and the card says so (fix list item 16).
  const noCar = nobodyDrives(referenceDay, cardDay);
  return (
    <div className={styles.cityCharts} data-testid="play-city-charts" data-day={cardId}>
      <p className={styles.held}>{fill(t.compare.city.held, { card: words?.differs ?? title })}</p>
      <p className={styles.answer} data-testid="play-city-answer">
        {n === null || n0 === null
          ? t.compare.gap
          : fill(t.compare.city.answer, {
              card: title,
              n: countOrGap(n, money),
              n0: countOrGap(n0, money),
            })}{' '}
        <SourceTag kind="calc" text={t.day.end.ownResult} />
      </p>
      <CompareCharts
        rows={rows}
        manifest={manifest}
        causes={noCar ? { ...causes, who: t.compare.cause.city.whoNoCar, whoIsOwn: true } : causes}
      />
    </div>
  );
}

/** A tie of up to this many days names them; a longer one counts them. */
const NAMED_TIE = 3;

/** A day of Go deeper as its row is named: the flat day, yours, "{decision}: {option}", an extra. */
function dayLabel(
  row: DeeperRow<PlayDayCompareRecord>,
  core: PlayCore,
  t: PlayText,
  money: MoneyText,
): string {
  const { manifest } = core;
  const { board } = manifest;
  switch (row.kind) {
    case 'flat':
      return fill(t.compare.rowFlat, { f: chfOrGap(manifest.flatPrice.value, money) });
    case 'yours':
      return t.compare.rowYours;
    case 'option': {
      const decision = board.decisions.find((item) => item.id === row.decisionId);
      return fill(t.compare.rowSay, {
        name: decisionName(t, board, row.decisionId ?? '').name,
        label: optionLabel(t, decision, row.optionId),
      });
    }
    case 'reference':
    case 'city': {
      const words = extraWords(t, row.labelKey);
      const fee = chfOrGap(manifest.cityFigures.parkingFee[row.dayId]?.value ?? null, money);
      return fill(words?.row ?? row.dayId, { fee });
    }
  }
}

/**
 * T-S6's first sentence, chosen from the days of the picture (the flat day, the visitor's and
 * each day one decision away): the research's "no decision wins everything" stands when no day
 * has both the most riders and the most profit; otherwise the days that have both are named and
 * the research's sentence follows as the research's.
 */
function TakeTrade({ core, setup }: { core: PlayCore; setup: CompareSetup }) {
  const { t, money, byCount } = usePlay();
  const dots = deeperDots(
    core.manifest.board,
    setup.options,
    setup.dayId,
    core.days,
    setup.flatDayId,
    setup.skipped,
  );
  const both = daysWithBoth(extremes(dots));
  const report = (
    <SourceTag kind="report" text={fill(t.source.report, { n: t.compare.reportPage })} />
  );
  if (both.length === 0) {
    return (
      <p data-testid="play-take-s6-trade" data-variant="against">
        {t.compare.takeAway} {report}
      </p>
    );
  }
  const here =
    both.length > NAMED_TIE
      ? fill(t.compare.takeBothMany, { n: both.length, total: dots.length })
      : fill(byCount(both.length, t.compare.takeBoth), {
          a: nameList(
            both.map((day) => dayLabel(day, core, t, money)),
            t,
          ),
        });
  return (
    <>
      <p data-testid="play-take-s6-trade" data-variant="both">
        {here} <SourceTag kind="calc" text={t.day.end.ownResult} />
      </p>
      <p>
        {t.compare.takeResearch} {report}
      </p>
    </>
  );
}
const PLOT_W = 320;
const PLOT_H = 180;
const PAD = 28;

function Deeper({ core, setup }: { core: PlayCore; setup: CompareSetup }) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const { board, data } = manifest;
  const text = t.compare.deeper;
  const f = chfOrGap(manifest.flatPrice.value, money);
  const dots = deeperDots(
    board,
    setup.options,
    setup.dayId,
    core.days,
    setup.flatDayId,
    setup.skipped,
  );
  const table = deeperTable(dots, manifest, core.days);
  const ends = extremes(dots);

  const label = (row: DeeperRow<PlayDayCompareRecord>) => dayLabel(row, core, t, money);
  const differs = (row: DeeperRow<PlayDayCompareRecord>): string => {
    switch (row.kind) {
      case 'flat':
        return fill(text.flat, { f });
      case 'yours':
        return text.yours;
      case 'option':
        return fill(text.only, { name: decisionName(t, board, row.decisionId ?? '').the });
      case 'reference':
        return text.reference;
      case 'city':
        return extraWords(t, row.labelKey)?.differs ?? text.reference;
    }
  };

  // The most riders and the most profit: days that tie are all named, and none is crowned.
  const extremesText = (found: Extremes<PlayDayCompareRecord>): string => {
    const r = countOrGap(found.riders.day.totals.ridersOf100.value, money);
    const p = chfOrGap(roundOrNull(found.profit.day.totals.tillChf.value), money, 0);
    if (found.ridersTied.length === 1 && found.profitTied.length === 1) {
      return found.riders.dayId === found.profit.dayId
        ? fill(text.both, { a: label(found.riders) })
        : fill(text.apart, { a: label(found.riders), r, b: label(found.profit), p });
    }
    const names = (days: readonly DeeperRow<PlayDayCompareRecord>[]) =>
      nameList(days.map(label), t);
    // A long tie is counted, not listed: the table below names every day.
    const total = dots.length;
    const ridersText =
      found.ridersTied.length > NAMED_TIE
        ? fill(text.mostRidersMany, { r, n: found.ridersTied.length, total })
        : fill(found.ridersTied.length === 1 ? text.mostRiders : text.mostRidersTie, {
            a: names(found.ridersTied),
            r,
          });
    const profitText =
      found.profitTied.length > NAMED_TIE
        ? fill(text.mostProfitMany, { p, n: found.profitTied.length, total })
        : fill(found.profitTied.length === 1 ? text.mostProfit : text.mostProfitTie, {
            b: names(found.profitTied),
            p,
          });
    return `${ridersText} ${profitText}`;
  };

  const riders = dots.map((dot) => dot.day.totals.ridersOf100.value ?? 0);
  const tills = dots.map((dot) => dot.day.totals.tillChf.value ?? 0);
  const rMin = Math.min(0, ...riders);
  const rMax = Math.max(1, ...riders);
  const tMin = Math.min(0, ...tills);
  const tMax = Math.max(1, ...tills);
  const x = (value: number) => PAD + ((value - tMin) / (tMax - tMin)) * (PLOT_W - 2 * PAD);
  const y = (value: number) => PLOT_H - PAD - ((value - rMin) / (rMax - rMin)) * (PLOT_H - 2 * PAD);
  const pill = dots[0]?.day.totals.tillChf ?? null;
  // The dots drawn at one point of the picture (the same riders of 100 and the same result in
  // whole francs): the first of them carries the label of all.
  const place = (dot: (typeof dots)[number]) =>
    `${String(dot.day.totals.ridersOf100.value)}/${String(roundOrNull(dot.day.totals.tillChf.value))}`;
  const spot = (dot: (typeof dots)[number]) => dots.find((other) => place(other) === place(dot));
  const together = (dot: (typeof dots)[number]) =>
    dots.filter((other) => place(other) === place(dot)).length;

  return (
    <details className={styles.deeper} data-testid="play-deeper">
      <summary>{text.summary}</summary>
      <h4>{text.picture}</h4>
      <p className={styles.sub}>{text.pictureSub}</p>
      <svg
        className={styles.deeperPlot}
        viewBox={`0 0 ${String(PLOT_W)} ${String(PLOT_H)}`}
        role="img"
        aria-label={text.picture}
      >
        <line x1={PAD} x2={PLOT_W - PAD} y1={PLOT_H - PAD} y2={PLOT_H - PAD} stroke="#949c93" />
        <line x1={PAD} x2={PAD} y1={PAD} y2={PLOT_H - PAD} stroke="#949c93" />
        <text x={PLOT_W - PAD} y={PLOT_H - 8} fontSize="9" textAnchor="end" fill="#5a6459">
          {text.axisResult}
        </text>
        <text x={4} y={PAD - 10} fontSize="9" fill="#5a6459">
          {text.axisRiders}
        </text>
        {dots.flatMap((dot) => {
          const r = dot.day.totals.ridersOf100.value;
          const p = dot.day.totals.tillChf.value;
          if (r === null || p === null) return [];
          return [
            <g key={dot.dayId} data-testid="play-deeper-dot" data-day={dot.dayId}>
              <circle
                cx={x(p)}
                cy={y(r)}
                r={dot.kind === 'yours' ? 5 : 4}
                fill={dot.kind === 'yours' ? '#2e2d29' : '#fff'}
                stroke="#2e2d29"
              />
              {/* Days at one point share one label, "{first} +{n}": the table names them all. */}
              {spot(dot) === dot ? (
                <text x={x(p) + 6} y={y(r) - 4} fontSize="8" fill="#2e2d29">
                  {together(dot) === 1
                    ? label(dot)
                    : fill(text.dotMany, { a: label(dot), n: together(dot) - 1 })}
                </text>
              ) : null}
            </g>,
          ];
        })}
      </svg>
      <p data-testid="play-deeper-answer">
        {ends === null ? t.compare.gap : extremesText(ends)}{' '}
        {pill === null ? null : <PlayPill figure={pill} data={data} />}
      </p>
      <h4>{text.table}</h4>
      <div className={styles.tableWrap}>
        <table className={styles.deeperTable} data-testid="play-deeper-table">
          <thead>
            <tr>
              <th scope="col">{text.day}</th>
              <th scope="col">{text.differs}</th>
              <th scope="col">{text.ptBike}</th>
              <th scope="col">{text.ptOnly}</th>
              <th scope="col">{text.car}</th>
              <th scope="col">{text.price}</th>
              <th scope="col">{text.result}</th>
              <th scope="col">{text.stations}</th>
            </tr>
          </thead>
          <tbody>
            {table.map((row) => {
              const day = row.day;
              const most =
                day === null
                  ? null
                  : highestStep(stationSeries(day, manifest.steps), manifest.steps);
              return (
                <tr key={`${row.kind}-${row.dayId}`} data-day={row.dayId} data-kind={row.kind}>
                  <th scope="row">{label(row)}</th>
                  <td>{differs(row)}</td>
                  <td>{countOrGap(day?.totals.shareOf100.ptBike.value ?? null, money)}</td>
                  <td>{countOrGap(day?.totals.shareOf100.ptOnly.value ?? null, money)}</td>
                  <td>{countOrGap(day?.totals.shareOf100.car.value ?? null, money)}</td>
                  <td>{chfOrGap(day?.totals.meanBikePriceChf.value ?? null, money, 2)}</td>
                  <td>{chfOrGap(roundOrNull(day?.totals.tillChf.value ?? null), money, 0)}</td>
                  <td>
                    {most === null
                      ? '—'
                      : fill(t.compare.stations.most, {
                          n: countOrGap(most.value, money),
                          time: clockTime(most.time),
                        })}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pill === null ? null : <PlayPill figure={pill} data={data} />}
    </details>
  );
}

function roundOrNull(value: number | null): number | null {
  return value === null ? null : Math.round(value);
}
