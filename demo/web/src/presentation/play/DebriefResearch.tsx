import type { ReactNode } from 'react';
import type { Figure, PlayCore } from '../../domain/play-bundle';
import {
  d2Research,
  deeperDots,
  extremes,
  leverRows,
  ridersAgainstProfit,
  storedDay,
} from '../../domain/play-compare';
import { dayCounters, playedIndices } from '../../domain/play-counters';
import {
  REPORT_PERIOD,
  c3Seen,
  c4Seen,
  menuSeen,
  researchGroups,
  type ClaimId,
} from '../../domain/play-debrief';
import { endOfDay, takeAway } from '../../domain/play-end-of-day';
import { integratedFare } from '../../domain/play-menu';
import { clockTime } from '../../domain/play-states';
import {
  chfOrGap,
  countOrGap,
  fill,
  formatDecimal,
  hourSentence,
  ruleName,
} from '../../domain/play-text';
import { optionWords } from './board-words';
import type { PlayText } from './i18n/en';
import { mostProfitText, type CompareSetup } from './PlayCompare';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { SourceTag } from './SourceTag';
import { usePlay } from './usePlay';

const HAL_HREF = 'https://hal.science/hal-05882920';
const LAB_HREF = '#/lab';
const PRICE_DIGITS = 2;

/** The claims with a why read in the model's code (GAME-DESIGN § 5c). */
const WHYS: readonly ClaimId[] = ['c1', 'c6', 'c3', 'c4', 'c2'];

const GROUPS = [
  { key: 'seen', group: 'seen' },
  { key: 'notShown', group: 'not-shown' },
  { key: 'open', group: 'open' },
] as const;

/** The values a claim's why is filled with: the flat price and the cost of a ride. */
function whyValues(core: PlayCore, t: PlayText, money: { decimal: string; thousands: string }) {
  const cost = core.manifest.cityFigures.rideCost.value;
  return {
    f: chfOrGap(core.manifest.flatPrice.value, money),
    cost: chfOrGap(cost, money, PRICE_DIGITS),
    costNumber: cost === null ? '—' : formatDecimal(cost, t.city.decimal, PRICE_DIGITS),
  };
}

/**
 * "What the research found" (AC2): the report's sentences in three groups, each with its page
 * pill and, apart under it, its why with "Read in the model's code"; then Play's own lines filled
 * from the bundle with their SIMULATION pill; the T-3 sentence, the R4 note and the HAL line.
 */
export function DebriefResearch({ core, setup }: { core: PlayCore; setup: CompareSetup }) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const { board } = manifest;
  const text = t.debrief;
  const rows = (lever: string) =>
    leverRows(board, setup.options, setup.dayId, core.days, setup.flatDayId, lever);
  const d2Rows = rows('d2');
  const seenC4 = c4Seen(board, d2Rows);
  const yours = storedDay(core.days, setup.dayId);
  const flat = storedDay(core.days, setup.flatDayId);
  // Each sentence stands under "Seen in Play" only when the stored days of this play show it.
  const m = yours?.totals.ridersOf100.value ?? null;
  const f1 = flat?.totals.ridersOf100.value ?? null;
  const c1 = takeAway(m, f1);
  const dots = deeperDots(
    board,
    setup.options,
    setup.dayId,
    core.days,
    setup.flatDayId,
    setup.skipped,
  );
  const groups = researchGroups({
    c1: c1 === 'more',
    c6: ridersAgainstProfit(extremes(dots)),
    c3: c3Seen(board, d2Rows),
    c4: seenC4,
    menu: menuSeen(board, rows('d4')),
  });
  const own = <SourceTag kind="calc" text={t.day.end.ownResult} />;
  const pill =
    yours === null ? null : <PlayPill figure={yours.totals.tillChf} data={manifest.data} />;
  const values = whyValues(core, t, money);
  const d2 = board.decisions.find((decision) => decision.id === 'd2');
  const best = d2Research(board, 'd2', d2Rows);

  const extra = (id: ClaimId): ReactNode => {
    if (id === 'c1' && c1 !== null && yours !== null) {
      return (
        <>
          {' '}
          <span data-testid="play-c1-play" data-riders={c1}>
            {fill(text.claim.c1Play[c1], {
              m: countOrGap(m, money),
              f1: countOrGap(f1, money),
              f: values.f,
            })}
          </span>{' '}
          {own} <PlayPill figure={yours.totals.ridersOf100} data={manifest.data} />
        </>
      );
    }
    if (id === 'c4' && seenC4) {
      return (
        <>
          {' '}
          <span>{text.claim.c4Play}</span> {own} {pill}
        </>
      );
    }
    if (id === 'c4' && best.length > 0 && d2 !== undefined) {
      return (
        <>
          {' '}
          <span data-testid="play-c4-here">
            {mostProfitText(
              best.map((option) => optionWords(t, d2, option)?.label ?? option),
              d2Rows.filter((row) => row.kind !== 'flat' && row.day !== null).length,
              { one: text.claim.c4Here, tie: text.claim.c4Tie, all: text.claim.c4AllTie },
              t,
            )}
          </span>{' '}
          {own}
        </>
      );
    }
    if (id === 'c8') {
      return (
        <>
          {' '}
          <span className={styles.sub}>
            {fill(text.claim.c8Play, {
              across: hourSentence(manifest.stepMinutes, text.across),
            })}
          </span>{' '}
          {own}
        </>
      );
    }
    return null;
  };

  return (
    <section
      className={styles.research}
      data-testid="play-research"
      aria-labelledby="play-research-title"
    >
      <h2 id="play-research-title">{text.research.title}</h2>
      <p className={styles.note}>{text.research.sub}</p>
      {GROUPS.map(({ key, group }) => (
        <div key={key}>
          <h3>{text.research[key]}</h3>
          <ul className={styles.researchList}>
            {groups[key].map((id) => (
              <li key={id} data-testid="play-research-line" data-claim={id} data-group={group}>
                <span className={styles.his}>{text.claim[id]}</span>{' '}
                <SourceTag kind="report" text={fill(t.source.report, { n: text.pages[id] })} />
                {extra(id)}
                {WHYS.includes(id) ? (
                  <div className={styles.whyBlock} data-testid="play-research-why">
                    <i>{text.whyTitle}</i>
                    <span>{fill(text.why[id as keyof PlayText['debrief']['why']], values)}</span>
                    <SourceTag kind="code" text={t.source.code} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <h3>{text.research.own}</h3>
      <OwnLines core={core} setup={setup} />
      <p className={styles.note}>
        {fill(text.t3, {
          from: clockTime(REPORT_PERIOD.from),
          to: clockTime(REPORT_PERIOD.to),
        })}
      </p>
      <p className={styles.info}>{text.r4}</p>
      <p className={styles.note} data-testid="play-hal">
        {text.hal}{' '}
        <a href={HAL_HREF} rel="noopener" target="_blank">
          {text.halLink}
        </a>
      </p>
    </section>
  );
}

/** Play's own lines (not in the report): new riders, stations, day totals, from `days.json`. */
function OwnLines({ core, setup }: { core: PlayCore; setup: CompareSetup }) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const text = t.debrief.own;
  const yours = storedDay(core.days, setup.dayId);
  const flat = storedDay(core.days, setup.flatDayId);
  if (yours === null || flat === null) return null;
  const counters = dayCounters(
    yours,
    flat,
    yours.totals.stepsPresent,
    playedIndices(manifest.steps.length - 1),
  );
  const end = endOfDay(yours, flat, counters);
  const count = (value: number | null) => countOrGap(value, money);
  const f = chfOrGap(manifest.flatPrice.value, money);
  const own = <SourceTag kind="calc" text={t.day.end.ownResult} />;
  // Each line carries the source of its own figure (p3 retrospective F5): the riders line the
  // net change it counts, the stations line a station count, the totals line the riders of 100.
  const ridersFigure = yours.totals.netChangeVsFlat.ptBike;
  const stationsFigure = yours.steps.find((step) => step !== null)?.stationsEmptyEnd ?? null;
  const totalsFigure = yours.totals.ridersOf100;

  const lines: { key: string; text: string; figure: Figure | null }[] = [];
  const riders = end.newRiders;
  if (riders?.kind === 'more') {
    const { car, ptOnly } = riders.left;
    const filled = { n: count(riders.n), car: count(car), pt: count(ptOnly) };
    lines.push({
      key: 'riders',
      figure: ridersFigure,
      text: fill(
        car !== null && ptOnly !== null
          ? text.newRiders
          : car !== null
            ? text.newRidersCar
            : ptOnly !== null
              ? text.newRidersPt
              : text.newRidersOnly,
        filled,
      ),
    });
  } else if (riders !== null) {
    lines.push({ key: 'riders', text: text.noNewRiders, figure: ridersFigure });
  }
  const range = end.stations.yours;
  const range0 = end.stations.flat;
  if (range !== null) {
    const values = {
      step: hourSentence(manifest.stepMinutes, t.debrief.stepWord),
      lo: count(range.lo),
      hi: count(range.hi),
      s: count(manifest.cityFigures.stationCount.value),
      lo0: count(range0?.lo ?? null),
      hi0: count(range0?.hi ?? null),
      f,
    };
    lines.push({
      key: 'stations',
      figure: stationsFigure,
      text: fill(range0 === null ? text.stationsYours : text.stations, values),
    });
  }
  lines.push({
    key: 'totals',
    figure: totalsFigure,
    text: `${fill(text.totals, {
      m: count(yours.totals.ridersOf100.value),
      f1: count(flat.totals.ridersOf100.value),
      f,
    })} ${fill(text.period, { n: manifest.steps.length, minutes: manifest.stepMinutes })}`,
  });

  return (
    <ul className={styles.researchList}>
      {lines.map((line) => (
        <li key={line.key} data-testid="play-own-line" data-own={line.key}>
          <span>{line.text}</span> {own}{' '}
          {line.figure === null ? null : <PlayPill figure={line.figure} data={manifest.data} />}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Go deeper" (AC4, AC6, AC-14), closed by default: T-S4's sentence, the model named by its step
 * length from the manifest, the chained day, the rule on both sides, the code readings, the
 * fidelity ledger, the R4 note and the Lab.
 */
export function DebriefDeeper({ core }: { core: PlayCore }) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const text = t.debrief.deeper;
  const m = manifest.stepMinutes;
  const rule = storedDay(core.days, manifest.referenceDayId)?.totals.tillChf.rule ?? null;
  const fare = chfOrGap(manifest.cityFigures.ptFare.value, money);
  // On a bundle with an integrated fare (scenario 2), a bike + public transport trip pays it.
  const integrated = integratedFare(manifest.cityFigures);
  const cost = chfOrGap(manifest.cityFigures.rideCost.value, money, PRICE_DIGITS);
  const codes: readonly (keyof PlayText['debrief']['deeper']['code'])[] = [
    'c1',
    'c2',
    'c3',
    'c4',
    'c6',
  ];
  return (
    <details className={styles.deeper} data-testid="play-debrief-deeper">
      <summary>{text.summary}</summary>
      <p>
        {t.decisions.takeAway} <span className={styles.sub}>{text.summaryNote}</span>{' '}
        <SourceTag kind="report" text={fill(t.source.report, { n: text.modelPage })} />
      </p>
      <p data-testid="play-debrief-model">
        <b>{fill(text.model, { m })}</b> {fill(text.modelText, { m })} {text.defaults}{' '}
        <SourceTag kind="default" text={t.source.modelDefault} />{' '}
        <span data-testid="play-debrief-values">
          {integrated === null
            ? fill(text.values, { fare, cost })
            : fill(text.valuesIntegrated, {
                fare,
                integrated: chfOrGap(integrated, money, PRICE_DIGITS),
                cost,
              })}
        </span>{' '}
        <SourceTag kind="calc" text={t.source.modelValue} />
      </p>
      <p>
        {hourSentence(m, t.hour)} {text.chained}
      </p>
      <p>
        <b>{text.ruleTitle}</b>{' '}
        {fill(text.rule, { rule: rule === null ? text.ruleUnknown : ruleName(rule) })}
      </p>
      <p>
        <b>{text.codeTitle}</b> <SourceTag kind="code" text={t.source.code} /> {text.codeNote}
      </p>
      <ul className={styles.researchList}>
        {codes.map((id) => (
          <li key={id}>
            <b>{id.toUpperCase().replace('C', 'C-')}</b> <code>{text.code[id]}</code>
          </li>
        ))}
      </ul>
      <p>
        <b>{text.ledgerTitle}</b>{' '}
        {fill(text.ledger, {
          from: clockTime(REPORT_PERIOD.from),
          to: clockTime(REPORT_PERIOD.to),
        })}
      </p>
      <p className={styles.info}>{t.debrief.r4}</p>
      <p>
        <a className={styles.linkButton} href={LAB_HREF}>
          {text.lab}
        </a>
      </p>
    </details>
  );
}
