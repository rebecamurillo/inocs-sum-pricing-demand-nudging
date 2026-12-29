import { useState } from 'react';
import { planEntries } from '../../domain/play-board';
import type { Figure, PlayCore, PlayWhoPays, WhoPaysDay } from '../../domain/play-bundle';
import { integratedTicketBundle, storedDay } from '../../domain/play-compare';
import { dayCounters, playedIndices } from '../../domain/play-counters';
import { endOfDay, takeAway, tillAgainstFlat } from '../../domain/play-end-of-day';
import {
  P3_ANSWERS,
  isP3Answer,
  limitB,
  p3DayResult,
  p3Tone,
  placeSigns,
  places,
  pollChoices,
  whoPaysDay,
  type HubsDay,
  type P3Answer,
  type Place,
} from '../../domain/play-debrief';
import { dayPeriod } from '../../domain/play-clock';
import { chfOrGap, countOrGap, fill, formatChf, hourSentence } from '../../domain/play-text';
import { usePlayRoute } from '../hooks/useHashRoute';
import { decisionWords, shortLabel } from './board-words';
import { DebriefDeeper, DebriefResearch } from './DebriefResearch';
import { DebriefTicket } from './DebriefTicket';
import type { PlayText } from './i18n/en';
import { compareSetup, type CompareSetup } from './PlayCompare';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { SourceTag } from './SourceTag';
import { usePartnerCore, usePlay, usePlayFile } from './usePlay';

const DECISIONS_HREF = '#/play/2';
const HOME_HREF = '#/';

/** A list of names joined as a sentence: "A, B and C". */
function sentenceList(names: readonly string[], text: PlayText['debrief']['who']): string {
  const head = names.slice(0, -1);
  const last = names[names.length - 1] ?? '';
  return head.length === 0 ? last : `${head.join(text.listSeparator)}${text.lastSeparator}${last}`;
}

/**
 * S-7's step card (story p3-6): P-3 and who pays more or less per starting place, read from
 * `who-pays.json` for the visitor's own day; what the research found; real cities; the limits;
 * the ticket beside the day; the poll; T-S7; Play again · Home; Go deeper.
 */
export function PlayDebrief({ core }: { core: PlayCore }) {
  const { t, progress } = usePlay();
  const setup = compareSetup(core, progress);
  // The shell reads who-pays.json on this step; the same query, read once.
  const file = usePlayFile('who-pays.json', setup !== null);
  if (setup === null) {
    return (
      <p className={styles.guardLine} data-testid="play-debrief-guard">
        {t.guard['3']}{' '}
        <a className={styles.linkButton} href={DECISIONS_HREF}>
          {t.compare.toDecisions}
        </a>
      </p>
    );
  }
  if (file.kind !== 'ready' || file.value.name !== 'who-pays.json') {
    return <p aria-live="polite">{t.state.loading}</p>;
  }
  return <Debrief core={core} setup={setup} whoPays={file.value.whoPays} />;
}

function Debrief({
  core,
  setup,
  whoPays,
}: {
  core: PlayCore;
  setup: CompareSetup;
  whoPays: PlayWhoPays;
}) {
  const { t, progress } = usePlay();
  const day = whoPaysDay(whoPays, setup.dayId);
  const stored = progress.predictions.p3;
  const p3 = isP3Answer(stored) ? stored : null;
  const separable = day.kind === 'hubs';
  const open = !separable || p3 !== null;

  return (
    <>
      {day.kind === 'hubs' ? (
        <P3 core={core} answered={p3} />
      ) : (
        <p className={styles.failure} data-testid="play-who-pays-absent">
          {t.debrief.who.absent}
        </p>
      )}
      {open ? (
        <>
          {day.kind === 'hubs' && p3 !== null ? (
            <WhoPays core={core} day={day} answer={p3} />
          ) : (
            <RealCities />
          )}
          <DebriefResearch core={core} setup={setup} />
          {separable ? <RealCities /> : null}
          <Limits core={core} day={day} />
          <DebriefTicket core={core} setup={setup} day={day} />
          <Poll core={core} />
          <TakeAway core={core} setup={setup} />
          <Leave core={core} />
          <DebriefDeeper core={core} />
        </>
      ) : (
        <p className={styles.sub}>{t.debrief.after}</p>
      )}
    </>
  );
}

/**
 * T-S7: what this play gave, chosen from the stored result (more, the same or fewer riders of
 * 100 than the flat day, and the till beside it), then the research's own finding with its page.
 * The day's values are the end of S-5's: the till is the counters' end value.
 */
function TakeAway({ core, setup }: { core: PlayCore; setup: CompareSetup }) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const yours = storedDay(core.days, setup.dayId);
  const flat = storedDay(core.days, setup.flatDayId);
  const research = (
    <p>
      {t.debrief.takeResearch}{' '}
      <SourceTag kind="report" text={fill(t.source.report, { n: t.debrief.takePages })} />
    </p>
  );
  const end =
    yours === null || flat === null
      ? null
      : endOfDay(
          yours,
          flat,
          dayCounters(
            yours,
            flat,
            yours.totals.stepsPresent,
            playedIndices(manifest.steps.length - 1),
          ),
        );
  const riders = end === null ? null : takeAway(end.riders.yours, end.riders.flat);
  if (yours === null || end === null || riders === null) {
    return (
      <section className={styles.take} aria-label={t.take.title} data-testid="play-take-s7">
        <b>{t.take.title}</b>
        {research}
      </section>
    );
  }
  const till = tillAgainstFlat(end.till.yours, end.till.flat);
  return (
    <section
      className={styles.take}
      aria-label={t.take.title}
      data-testid="play-take-s7"
      data-riders={riders}
      data-till={till}
    >
      <b>{t.take.title}</b>
      <p>
        {fill(t.debrief.take[riders], {
          f: chfOrGap(manifest.flatPrice.value, money),
          m: countOrGap(end.riders.yours, money),
          f1: countOrGap(end.riders.flat, money),
        })}{' '}
        {riders === 'same' && end.headcount.yours !== end.headcount.flat
          ? `${fill(t.day.end.takeSameCount, {
              n: countOrGap(Math.abs(end.headcount.yours - end.headcount.flat), money),
              total: countOrGap(end.headcount.total, money),
            })} `
          : null}
        {fill(t.day.end.takeTill[till], {
          r: formatChf(Math.round(end.till.yours), money, 0),
          r0: formatChf(Math.round(end.till.flat), money, 0),
        })}{' '}
        <SourceTag kind="calc" text={t.day.end.ownResult} />{' '}
        <PlayPill figure={yours.totals.ridersOf100} data={manifest.data} />
      </p>
      {research}
    </section>
  );
}

function P3({ core, answered }: { core: PlayCore; answered: P3Answer | null }) {
  const { t, money, setPrediction } = usePlay();
  const [draft, setDraft] = useState<P3Answer | null>(answered);
  const { first, last } = dayPeriod(core.manifest);
  const question = fill(t.debrief.p3Question, {
    first,
    last,
    f: chfOrGap(core.manifest.flatPrice.value, money),
  });
  return (
    <section className={styles.prediction} aria-labelledby="play-p3-question">
      <p className={styles.ask}>
        <b>P-3</b> · {t.debrief.p3Ask}
      </p>
      <h3 id="play-p3-question">{question}</h3>
      <fieldset className={styles.choices} data-testid="play-p3" data-column="true">
        <legend className={styles.visuallyHidden}>{question}</legend>
        {P3_ANSWERS.map((id) => (
          <label key={id} className={styles.choice}>
            <input
              type="radio"
              name="play-p3"
              value={id}
              checked={draft === id}
              onChange={() => {
                setDraft(id);
              }}
            />
            {t.debrief.p3[id]}
          </label>
        ))}
      </fieldset>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.button}
          aria-disabled={draft === null}
          onClick={() => {
            if (draft !== null) setPrediction('p3', draft);
          }}
        >
          {t.debrief.p3See}
        </button>
        {draft === null ? <span className={styles.sub}>{t.debrief.p3Pick}</span> : null}
      </div>
    </section>
  );
}

function WhoPays({ core, day, answer }: { core: PlayCore; day: HubsDay; answer: P3Answer }) {
  const { t, money, byCount, progress } = usePlay();
  const { manifest } = core;
  const text = t.debrief.who;
  const f = chfOrGap(manifest.flatPrice.value, money);
  const found = places(day);
  const result = p3DayResult(day);
  const tone = p3Tone(answer, result);
  const signs = placeSigns(found);
  const count = (value: number | null) => countOrGap(value, money);
  const k = found.rows.length;
  const { first, last } = dayPeriod(manifest);
  const shown = found.rows[0]?.hub.payMore ?? null;
  const sums: Figure = { value: found.riders, producer: 'demonstrator', rule: null };
  const names = (rows: readonly Place[]) =>
    sentenceList(
      rows.map((row) => row.name),
      text,
    );
  const signsText =
    signs.more.length > 0 && signs.less.length > 0
      ? fill(text.signsBoth, { more: names(signs.more), less: names(signs.less), f })
      : signs.more.length > 0
        ? fill(text.signsMore, { more: names(signs.more), f })
        : signs.less.length > 0
          ? fill(text.signsLess, { less: names(signs.less), f })
          : null;

  return (
    <section
      className={styles.panel}
      data-testid="play-who-pays"
      aria-labelledby="play-who-pays-title"
    >
      <h3 id="play-who-pays-title">{text.title}</h3>
      <div className={styles.answer} data-testid="play-p3-answer">
        {result === null || tone === null ? (
          <p>{text.noResult}</p>
        ) : (
          <>
            <p>
              {fill(text.answer, {
                answer: t.debrief.p3Said[answer],
                result: t.debrief.p3Said[result],
                more: count(found.more),
                riders: count(found.riders),
                k,
                f,
                less: count(found.less),
              })}
            </p>
            <p>
              <b>{tone === 'close' ? text.close : text.other}</b>
            </p>
          </>
        )}
        {shown === null ? null : <PlayPill figure={shown} data={manifest.data} />}
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.whoTable}>
          <thead>
            <tr>
              <th scope="col">{text.from}</th>
              <th scope="col">{fill(text.more, { f })}</th>
              <th scope="col">{fill(text.less, { f })}</th>
            </tr>
          </thead>
          <tbody>
            {found.rows.map((row) => (
              <tr key={row.id} data-testid="play-who-pays-row" data-hub={row.id}>
                <th scope="row">{row.name}</th>
                <td>
                  <span
                    className={styles.markUp}
                    aria-hidden="true"
                    data-testid="play-who-pays-mark"
                  >
                    ▲
                  </span>{' '}
                  {fill(byCount(row.more, text.rowMore), { n: count(row.more) })}
                </td>
                <td>
                  <span
                    className={styles.markDown}
                    aria-hidden="true"
                    data-testid="play-who-pays-mark"
                  >
                    ▼
                  </span>{' '}
                  {fill(byCount(row.less, text.rowLess), { n: count(row.less) })}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{fill(text.sum, { k })}</th>
              <td>▲ {count(found.more)}</td>
              <td>▼ {count(found.less)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {signsText === null ? null : <p>{signsText}</p>}
      {/* "Those who pay more …" is said only on a day where somebody does. */}
      {limitB(day) ? (
        <div className={styles.whyBlock} data-testid="play-who-pays-why">
          <i>{t.debrief.whyTitle}</i>
          <span>{hourSentence(manifest.stepMinutes, text.why)}</span>
          <SourceTag kind="code" text={t.source.code} />
        </div>
      ) : null}
      <p className={styles.note}>
        {fill(text.context, {
          first,
          last,
          decisions: decisionsWords(core, t, progress.decisions),
          k,
          f,
        })}
      </p>
      <p className={styles.pills}>
        {shown === null ? null : <PlayPill figure={shown} data={manifest.data} />}{' '}
        <PlayPill figure={sums} data={manifest.data} />
      </p>
    </section>
  );
}

/** The short words of the visitor's decisions, in drawn order: "lowest price CHF 0.50, …". */
function decisionsWords(
  core: PlayCore,
  t: PlayText,
  decisions: Readonly<Record<string, string>>,
): string {
  const { board, cityFigures } = core.manifest;
  return planEntries(board, decisions, cityFigures.rideCost.value)
    .map((entry) => {
      const decision = board.decisions.find((item) => item.id === entry.id);
      if (decision === undefined) return entry.id.toUpperCase();
      const short = entry.greyed
        ? t.ticket.noEffect
        : entry.option === null
          ? t.ticket.none
          : shortLabel(t, decision, entry.option);
      const words = decisionWords(t, decision.labelKey);
      return words === null ? `${entry.id.toUpperCase()} ${short}` : fill(words.held, { short });
    })
    .join(t.debrief.who.contextSeparator);
}

function RealCities() {
  const { t } = usePlay();
  const real = t.debrief.real;
  return (
    <section
      className={styles.realBox}
      data-testid="play-real-cities"
      aria-labelledby="play-real-title"
    >
      <h3 id="play-real-title">{real.title}</h3>
      <p>{real.text}</p>
      <SourceTag
        kind="real"
        text={fill(t.pill.realCity, { source: real.source, date: real.date })}
      />
    </section>
  );
}

function Limits({ core, day }: { core: PlayCore; day: WhoPaysDay }) {
  const { t, money } = usePlay();
  const text = t.debrief.limits;
  const b = limitB(day);
  return (
    <section className={styles.panel} data-testid="play-limits" aria-labelledby="play-limits-title">
      <h3 id="play-limits-title">{b ? text.three : text.some}</h3>
      <ol className={styles.limits}>
        <li data-testid="play-limit" data-limit="a">
          <b>{text.aTitle}</b> {text.aText}{' '}
          <SourceTag
            kind="real"
            text={fill(t.pill.realCity, { source: text.aSource, date: text.aDate })}
          />
        </li>
        {b ? (
          <li data-testid="play-limit" data-limit="b">
            <b>{text.bTitle}</b>{' '}
            {fill(text.bText, { f: chfOrGap(core.manifest.flatPrice.value, money) })}
          </li>
        ) : null}
        <li data-testid="play-limit" data-limit="c">
          <b>{hourSentence(core.manifest.stepMinutes, t.hour)}</b>
        </li>
      </ol>
    </section>
  );
}

function Poll({ core }: { core: PlayCore }) {
  const { t, money, progress, setPrediction } = usePlay();
  const stored = progress.predictions.poll;
  const chosen = typeof stored === 'number' ? stored : null;
  return (
    <section className={styles.prediction} data-testid="play-poll" aria-labelledby="play-poll-q">
      <h3 id="play-poll-q">{t.debrief.poll.question}</h3>
      <div className={styles.pollChoices}>
        {pollChoices(core.manifest.board).map((value) => (
          <button
            key={value}
            type="button"
            className={styles.pollChoice}
            aria-pressed={chosen === value}
            onClick={() => {
              setPrediction('poll', value);
            }}
          >
            {formatChf(value, money)}
          </button>
        ))}
      </div>
      {chosen === null ? null : <p className={styles.answer}>{t.debrief.poll.answer}</p>}
    </section>
  );
}

function Leave({ core }: { core: PlayCore }) {
  const { t, playAgain, playAgainIn } = usePlay();
  // Read ahead, so that the integrated-ticket bundle opens without a loading step.
  // Offered only once it has loaded: a bundle the loader refuses is offered nowhere.
  const partnerCore = usePartnerCore();
  const { navigate } = usePlayRoute();
  const integrated =
    partnerCore === null ? null : integratedTicketBundle(core.bundles, core.indexEntry.id);
  return (
    <div className={styles.actions}>
      <button
        type="button"
        className={styles.button}
        onClick={() => {
          // Cleared once the hash names the entry: cleared first, the shell would send step 5,
          // still on screen, back to step 1 before the new hash is read.
          window.addEventListener('hashchange', playAgain, { once: true });
          navigate({ kind: 'play', step: 0 });
        }}
      >
        {t.debrief.playAgain}
      </button>
      <a className={styles.secondaryButton} href={HOME_HREF}>
        {t.debrief.home}
      </a>
      {integrated === null ? null : (
        <span className={styles.integrated} data-testid="play-debrief-integrated">
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => {
              // "Play again" in the integrated-ticket bundle, in the same order as above: its
              // progress goes and it is put on screen once the hash names the entry.
              window.addEventListener(
                'hashchange',
                () => {
                  playAgainIn(integrated.id);
                },
                { once: true },
              );
              navigate({ kind: 'play', step: 0 });
            }}
          >
            {t.debrief.integrated}
          </button>
        </span>
      )}
    </div>
  );
}
