import type { ReactNode } from 'react';
import {
  boardState,
  cellFor,
  isD1Greyed,
  planEntries,
  resolveOptions,
  shownDecisions,
} from '../../domain/play-board';
import type { BoardDecision, Figure, PlayCore } from '../../domain/play-bundle';
import {
  demonstratorLossAtFloor,
  flatDayFacts,
  workedExample,
  type FlatDayFacts,
  type WorkedExample,
} from '../../domain/play-city';
import { clockTime } from '../../domain/play-states';
import {
  answerFirst,
  chfOrGap,
  countOrGap,
  fill,
  formatChf,
  greyedReason,
  p1Answer,
  type CountForms,
  type MoneyText,
} from '../../domain/play-text';
import { usePlayRoute } from '../hooks/useHashRoute';
import { optionWords, shortLabel } from './board-words';
import { DecisionCard } from './DecisionCard';
import type { PlayText } from './i18n/en';
import { AddedBikes } from './PlayCompare';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { SourceTag } from './SourceTag';
import { usePlay, usePlayPairs } from './usePlay';

const HOURLY = 60;
const DAY_STEP = 3;

/** S-4 "Your decisions": the operator's board, "Your plan", P-1 and "Start the day →". */
export function PlayDecisions({ core }: { core: PlayCore }) {
  const { t, money, byCount, progress, setDecision, setPrediction, reach } = usePlay();
  const { navigate } = usePlayRoute();
  const pairs = usePlayPairs();
  const { manifest } = core;
  const { board } = manifest;
  const rideCost = manifest.cityFigures.rideCost.value;
  const facts = flatDayFacts(core.days, manifest);
  const flatId = facts?.dayId ?? null;
  const parking = flatId === null ? undefined : manifest.cityFigures.parkingFee[flatId];
  const example = pairs === null ? null : workedExample(pairs, manifest, flatId, parking);
  const shown = shownDecisions(board);
  const greyed = isD1Greyed(board, progress.decisions, rideCost);
  const p1 = progress.predictions.p1;
  const state = boardState(board, progress.decisions, p1, rideCost);
  const today = facts?.ridersOf100.value ?? null;
  const floor = board.decisions
    .find((item) => item.id === 'd2')
    ?.options.find((option) => option.id === progress.decisions.d2)?.value;
  const f = chfOrGap(manifest.flatPrice.value, money);
  const decisions = new Map(board.decisions.map((item) => [item.id, item]));

  return (
    <>
      <p className={styles.frame}>{t.decisions.frame}</p>
      {shown.map((decision) => (
        <DecisionCard
          key={decision.id}
          decision={decision}
          chosen={progress.decisions[decision.id] ?? null}
          greyedReason={
            decision.id === 'd1' && greyed && floor !== undefined
              ? greyedReason(floor, { ...money, greyed: t.decisions.greyed })
              : null
          }
          note={
            decision.id === 'd1' ? fill(t.board.d1.note, { cost: chfOrGap(rideCost, money) }) : null
          }
          facts={decisionFacts(decision.id, {
            core,
            facts,
            example,
            t,
            money,
            byCount,
            decisions: progress.decisions,
          })}
          optionValues={(optionId) => optionValues(decision, optionId, rideCost, money, core)}
          {...(decision.id === 'd3'
            ? { optionTag: { option: 'yes', text: t.board.d3.yesTag } }
            : {})}
          onChoose={(option) => {
            setDecision(decision.id, option);
          }}
        />
      ))}
      <section className={styles.plan} aria-labelledby="play-plan-heading">
        <h3 id="play-plan-heading">{t.decisions.plan}</h3>
        <ul className={styles.planList} data-testid="play-plan">
          {planEntries(board, progress.decisions, rideCost).map((entry) => {
            const decision = decisions.get(entry.id);
            return (
              <li key={entry.id}>
                <span>{entry.id.toUpperCase()}</span>
                {entry.greyed ? (
                  <span className={styles.sub}>{t.decisions.noEffect}</span>
                ) : (
                  <b>
                    {entry.option === null || decision === undefined
                      ? t.ticket.none
                      : shortLabel(t, decision, entry.option)}
                  </b>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      <section className={styles.prediction} aria-labelledby="play-p1-question">
        <p className={styles.ask}>
          <b>P-1</b> · {t.decisions.p1Ask}
        </p>
        <h3 id="play-p1-question">
          {fill(t.decisions.p1Question, { f, x: countOrGap(today, money) })}
        </h3>
        <div className={styles.p1Slider}>
          <input
            type="range"
            className={styles.range}
            min={0}
            max={100}
            step={1}
            value={typeof p1 === 'number' ? p1 : (today ?? 0)}
            aria-label={t.decisions.p1Label}
            aria-valuetext={typeof p1 === 'number' ? String(p1) : t.decisions.notAnsweredValue}
            data-testid="play-p1"
            onChange={(event) => {
              setPrediction('p1', Number(event.currentTarget.value));
            }}
            onPointerUp={(event) => {
              setPrediction('p1', Number(event.currentTarget.value));
            }}
          />
          {today === null ? null : (
            <span className={styles.todayMark} style={{ left: `${String(today)}%` }}>
              {fill(t.decisions.p1Today, { x: countOrGap(today, money), f })}
            </span>
          )}
        </div>
        <p className={styles.p1Value} data-testid="play-p1-answer">
          {typeof p1 === 'number' && today !== null ? (
            <span>
              {p1Answer(p1, today, {
                more: t.decisions.p1More,
                same: t.decisions.p1Same,
                fewer: t.decisions.p1Fewer,
              })}
            </span>
          ) : (
            <span className={styles.sub}>{t.decisions.notAnswered}</span>
          )}{' '}
          {facts === null ? null : (
            <span className={styles.sub}>
              · {countOrGap(today, money)}:{' '}
              <PlayPill figure={facts.ridersOf100} data={manifest.data} />
            </span>
          )}
        </p>
      </section>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.button}
          disabled={state.kind !== 'ready'}
          onClick={() => {
            reach(DAY_STEP);
            navigate({ kind: 'play', step: DAY_STEP });
          }}
        >
          {t.decisions.start}
        </button>
        {state.kind === 'ready' ? null : (
          <span className={styles.sub} data-testid="play-start-reason">
            {state.kind === 'missing-cell'
              ? t.decisions.missingCell
              : answerFirst(
                  shown.map((decision) => decision.id),
                  t.decisions,
                )}
          </span>
        )}
      </div>
      {state.kind === 'ready' ? (
        <section className={styles.take} aria-label={t.take.title}>
          <b>{t.take.title}</b>
          <p>{t.decisions.takeAway}</p>
          <SourceTag kind="report" text={fill(t.source.report, { n: 28 })} />
        </section>
      ) : null}
    </>
  );
}

function optionValues(
  decision: BoardDecision,
  optionId: string,
  rideCost: number | null,
  money: MoneyText,
  core: PlayCore,
): Record<string, string | number> {
  const option = decision.options.find((item) => item.id === optionId);
  const loss = option === undefined ? null : demonstratorLossAtFloor(rideCost, option.value);
  const stop = core.manifest.stops.find((item) => item.kind === 'traveller');
  return {
    cost: chfOrGap(rideCost, money),
    v: option === undefined ? '—' : formatChf(option.value, money),
    n: option === undefined ? '—' : String(option.value),
    loss: chfOrGap(loss, money),
    time: stop === undefined ? '—' : clockTime(stop.time),
  };
}

interface FactSources {
  readonly core: PlayCore;
  readonly facts: FlatDayFacts | null;
  readonly example: WorkedExample | null;
  readonly t: PlayText;
  readonly money: MoneyText;
  readonly byCount: (count: number | null, forms: CountForms) => string;
  /** The visitor's decisions: D5's added bikes are read from the cell of each option. */
  readonly decisions: Readonly<Record<string, string>>;
}

function Fact({
  text,
  figure,
  source,
  data,
}: {
  text: string;
  figure?: Figure | null;
  source?: ReactNode;
  data: PlayCore['manifest']['data'];
}) {
  return (
    <li className={styles.decisionFact}>
      <span>{text}</span> {source}{' '}
      {figure === undefined || figure === null ? null : <PlayPill figure={figure} data={data} />}
    </li>
  );
}

/** The facts beside each question, every value read from the bundle with its source. */
function decisionFacts(
  id: string,
  { core, facts, example, t, money, byCount, decisions }: FactSources,
): ReactNode {
  const { manifest } = core;
  const data = manifest.data;
  const figures = manifest.cityFigures;
  const f = chfOrGap(manifest.flatPrice.value, money);
  const at = facts?.atTraveller ?? null;
  const time = at === null ? '—' : clockTime(at.time);
  const names = (hub: string | undefined) =>
    core.city.hubs.find((item) => item.id === hub)?.name ?? '—';
  switch (id) {
    case 'd1':
      return (
        <>
          <Fact
            data={data}
            text={fill(t.board.d1.factCar, {
              min:
                example?.car?.option.minutes.value == null
                  ? '—'
                  : Math.round(example.car.option.minutes.value),
              c: chfOrGap(example?.car?.cost.value ?? null, money, 2),
            })}
            source={<SourceTag kind="calc" text={t.source.carCost} />}
            figure={example?.car?.cost ?? null}
          />
          <Fact
            data={data}
            text={fill(t.board.d1.factDrive, {
              f,
              y: countOrGap(facts?.shares.car.value ?? null, money),
            })}
            figure={facts?.shares.car ?? null}
          />
        </>
      );
    case 'd2':
      return (
        <>
          <Fact
            data={data}
            text={fill(t.board.d2.factCost, { cost: chfOrGap(figures.rideCost.value, money) })}
            source={<SourceTag kind="report" text={t.source.modelValue} />}
            figure={figures.rideCost}
          />
          <Fact
            data={data}
            text={fill(t.board.d2.factToday, { f })}
            source={<SourceTag kind="real" text={t.source.donkey} />}
          />
        </>
      );
    case 'd3': {
      const start = facts?.atStart ?? null;
      const evening = facts?.atEvening ?? null;
      const busiest =
        manifest.stepMinutes === HOURLY
          ? t.board.d3.factBusiestHourly
          : fill(t.board.d3.factBusiestEveryStep, { m: manifest.stepMinutes });
      const travellerAt = at === null ? -1 : manifest.steps.indexOf(at.time);
      const demand = facts?.demand[travellerAt] ?? null;
      return (
        <>
          <Fact
            data={data}
            text={fill(t.board.d3.factStations, {
              f,
              e: countOrGap(at?.emptyOrFull.value ?? null, money),
              n: countOrGap(figures.stationCount.value, money),
              time,
            })}
            figure={at?.emptyOrFull ?? null}
          />
          {start === null || evening === null ? null : (
            <Fact
              data={data}
              text={fill(t.board.d3.factClimb, {
                f,
                a: countOrGap(start.emptyOrFull.value, money),
                t0: clockTime(start.time),
                b: countOrGap(evening.emptyOrFull.value, money),
                t1: clockTime(evening.time),
              })}
              figure={evening.emptyOrFull}
            />
          )}
          {facts?.busiest === true && demand !== null ? (
            <Fact
              data={data}
              text={fill(busiest, { time, d: demand })}
              source={<SourceTag kind="calc" text={t.source.labSet} />}
            />
          ) : null}
        </>
      );
    }
    case 'd4':
      return example === null ? null : (
        <Fact
          data={data}
          text={fill(byCount(example.bikeTrips, t.board.d4.factTrips), {
            origin: names(example.originHub),
            destination: names(example.destinationHub),
            k: example.bikeTrips,
          })}
          figure={{ value: example.bikeTrips, producer: 'model', rule: null }}
        />
      );
    case 'd5':
      return (
        <>
          <Fact
            data={data}
            text={fill(t.board.d5.factBikes, {
              b: countOrGap(figures.bikesAtStart.value, money),
              d: countOrGap(figures.docks.value, money),
            })}
            figure={figures.bikesAtStart}
          />
          <AddedBikesFacts core={core} decisions={decisions} t={t} />
        </>
      );
    default:
      return null;
  }
}

/**
 * Under D5, the bikes each option's day actually added (UX-SPEC § Labels, F-165): the cell of
 * the visitor's other decisions with that option, when its day stores `more_bikes`.
 */
function AddedBikesFacts({
  core,
  decisions,
  t,
}: {
  core: PlayCore;
  decisions: Readonly<Record<string, string>>;
  t: PlayText;
}) {
  const { board, cityFigures, data } = core.manifest;
  const d5 = board.decisions.find((item) => item.id === 'd5');
  if (d5 === undefined) return null;
  return d5.options.map((option) => {
    const resolved = resolveOptions(
      board,
      { ...decisions, [d5.id]: option.id },
      cityFigures.rideCost.value,
    );
    const cell = resolved === null ? null : cellFor(board, resolved);
    const day =
      cell === null || !Object.hasOwn(core.days.days, cell.dayId)
        ? null
        : (core.days.days[cell.dayId] ?? null);
    if (day?.moreBikes == null) return null;
    return (
      <li key={option.id} className={styles.decisionFact} data-option={option.id}>
        <span>{optionWords(t, d5, option.id)?.short ?? option.id}:</span>{' '}
        <AddedBikes day={day} data={data} />
      </li>
    );
  });
}
