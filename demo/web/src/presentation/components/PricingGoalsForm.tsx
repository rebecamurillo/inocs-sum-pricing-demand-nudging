import { useRef, useState } from 'react';
import { ApiProblemError } from '../../application/errors';
import type { InstanceVersion } from '../../domain/city-instance';
import {
  AC14_SENTENCE,
  DATES_REFUSAL_CODES,
  datesRefusal,
  runLabel,
  type DatesRefusal,
} from '../../domain/day-text';
import { draftSaved } from '../../domain/draft-text';
import { versionTag } from '../../domain/l1-text';
import {
  BALANCE_FIELD,
  COST_FIELD,
  EXPLAIN_LABEL,
  INTERMODAL_FIELD,
  KEPT_FIELDS,
  LOWEST_FIELD,
  NAME_LABEL,
  NAME_PLACEHOLDER,
  PRICING_BRIEF,
  PRICING_HEADING,
  PRICING_SENTENCE,
  PROFIT_FIXED,
  PROFIT_LABEL,
  PROFIT_SENTENCE,
  RIDERSHIP_FIELD,
  RULES_BEFORE_RUNNING,
  SEALED_NOTE,
  STEP_1,
  STEP_2,
  STEP_3,
  bannerWithStoredResults,
  costMessage,
  dateToChoose,
  discardQuestion,
  failedFields,
  goalBars,
  goalText,
  intermodalText,
  parseGoalInput,
  parseIntermodalInput,
  pricingBannerSentences,
  pricingPrimaryState,
  rankingLine,
  runRefusalAction,
  ruleLines,
  step4Heading,
  thisRunLine,
  type ExplainTopic,
  type GoalField,
} from '../../domain/pricing-goals-text';
import {
  isDefaultName,
  pricingVersionId,
  type PricingChanges,
  type PricingDay,
  type PricingGoalName,
  type PricingGoals,
  type PricingVersion,
} from '../../domain/pricing-version';
import { serialiseRoute, type LabRoute } from '../../domain/route';
import { missingPricingVersionLabel, nothingAtThisLink } from '../../domain/unknown-link';
import { useInstanceView, useServiceDates } from '../hooks/useCityInstances';
import { useAutosave } from '../hooks/useAutosave';
import { useDayWrites, type DayChange, type DayWriteOutcome } from '../hooks/useDayWrites';
import { useSystemStatus } from '../hooks/useSystemStatus';
import { usePricingActions, usePricingVersion } from '../hooks/usePricingVersions';
import { DayToPrice, type DatesState, type DayTimes } from './DayToPrice';
import { LoadingCard } from './LoadingCard';
import { PricingDetailsPanel } from './PricingDetailsPanel';
import styles from './PricingGoalsForm.module.css';

interface PricingGoalsFormProps {
  readonly instanceVersionId: string;
  readonly instanceId: string;
  readonly number: number;
  readonly letter: string;
  readonly advancedView: boolean;
  readonly onNavigate: (route: LabRoute) => void;
}

interface EditorProps extends Omit<PricingGoalsFormProps, 'letter'> {
  readonly version: PricingVersion;
  readonly instanceLabel: string;
  readonly instance: InstanceVersion;
  /** The city data set of the instance version: the one its trip planner's graph is built from. */
  readonly datasetId: string;
}

/** A failure text and when it was set: the line under the form shows the one set last. */
interface Stamped {
  readonly text: string;
  readonly at: number;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const levelsOf = (version: PricingVersion): Readonly<Record<string, number>> =>
  Object.fromEntries(version.slots.map((item) => [item.slot, item.level]));

const timesOf = (day: PricingDay): DayTimes => ({ from: day.from, to: day.to, every: day.every });

function StepHead({
  step,
  heading,
  explain,
}: {
  step: { readonly number: number; readonly unit: string | null };
  heading: string;
  explain?: { readonly topic: ExplainTopic; readonly open: () => void };
}) {
  return (
    <h3 className={styles.stepHead}>
      <span className={styles.stepNumber} aria-hidden="true">
        {step.number}
      </span>
      <span>{heading}</span>
      {step.unit !== null && <small className={styles.stepUnit}>{step.unit}</small>}
      {explain !== undefined && (
        <button
          type="button"
          className={styles.explain}
          data-explain={explain.topic}
          onClick={explain.open}
        >
          {EXPLAIN_LABEL} <span className={styles.srOnly}>step {step.number}</span>
        </button>
      )}
    </h3>
  );
}

function Editor({
  version,
  instanceId,
  number,
  instanceLabel,
  instance,
  datasetId,
  advancedView,
  onNavigate,
}: EditorProps) {
  const actions = usePricingActions();
  const status = useSystemStatus().data;
  const kept = usePricingVersion(version.keptFrom?.id ?? null).data ?? null;
  const sealed = version.status === 'sealed';

  const [goals, setGoals] = useState<PricingGoals>(version.goals);
  const [texts, setTexts] = useState<Partial<Record<PricingGoalName, string>>>({});
  // The integrated fare's input while it is typed; null shows the stored value.
  const [intermodalTyped, setIntermodalTyped] = useState<string | null>(null);
  const [nameText, setNameText] = useState(!sealed && isDefaultName(version) ? '' : version.name);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [panel, setPanel] = useState<ExplainTopic | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [runNote, setRunNote] = useState<string | null>(null);
  const [openedFrom, setOpenedFrom] = useState<ExplainTopic>('day');

  // Two failure lines, one shown: the goals' autosave, the run and the discard set `failure`;
  // the day writes set `dayFailure`. The one set last shows.
  const stamp = useRef(0);
  const [failure, setFailureState] = useState<Stamped | null>(null);
  const [dayFailure, setDayFailureState] = useState<Stamped | null>(null);
  const failureRef = useRef<Stamped | null>(null);
  const setFailure = (text: string | null) => {
    stamp.current += 1;
    failureRef.current = text === null ? null : { text, at: stamp.current };
    setFailureState(failureRef.current);
  };
  const setDayFailure = (text: string | null) => {
    stamp.current += 1;
    setDayFailureState(text === null ? null : { text, at: stamp.current });
  };
  const reportFailure = (error: unknown) => {
    setFailure(errorText(error));
  };

  // The day of S-1. The last answer of any `PATCH` of the form is what is stored; the pickers,
  // the date field and the levels show what was chosen, the slot line and the figures read the
  // answer.
  const lastAnswer = useRef<PricingVersion>(version);
  const [times, setTimesState] = useState<DayTimes>(() => timesOf(version.day));
  const timesRef = useRef(times);
  const setTimes = (next: DayTimes) => {
    timesRef.current = next;
    setTimesState(next);
  };
  const [date, setDate] = useState<string | null>(version.day.date);
  const [levels, setLevels] = useState<Readonly<Record<string, number>>>(() => levelsOf(version));
  // The levels of the last levels change scheduled, until its write settles: while one is
  // unsettled an answer's slots do not replace the levels shown.
  const levelsUnsettled = useRef<Readonly<Record<string, number>> | null>(null);
  const [toMessage, setToMessage] = useState(false);
  // A date's `PATCH` refused with a 409: the field keeps that state until S-1 is reloaded.
  const [dateRefusal, setDateRefusal] = useState<string | null>(null);
  const lastDayError = useRef<unknown>(null);
  const datesQuery = useServiceDates(version.instanceVersionId);

  /** Every answer of a `PATCH` of the form: the stored day, and the levels when none is unsettled. */
  const received = (answer: PricingVersion) => {
    lastAnswer.current = answer;
    if (levelsUnsettled.current === null) setLevels(levelsOf(answer));
  };

  /** Shows what the last answer stored: the pickers, the date and the levels. */
  const showStored = () => {
    const stored = lastAnswer.current;
    setTimes(timesOf(stored.day));
    setDate(stored.day.date);
    levelsUnsettled.current = null;
    setLevels(levelsOf(stored));
    setToMessage(false);
  };

  const writeDay = async (change: DayChange): Promise<DayWriteOutcome> => {
    const stored = lastAnswer.current.day;
    const changes: PricingChanges =
      change.kind === 'levels'
        ? { levels: change.levels }
        : change.kind === 'times'
          ? { day: { date: stored.date, from: change.from, to: change.to, every: change.every } }
          : { day: { ...stored, date: change.date } };
    let answer: PricingVersion;
    try {
      answer = await actions.patch(version.id, changes);
    } catch (error) {
      if (!(error instanceof ApiProblemError)) throw error;
      if (change.kind === 'times' && error.code === 'to_not_after_from') {
        setToMessage(true);
        setDayFailure(null);
        return 'refused';
      }
      if (change.kind === 'date' && DATES_REFUSAL_CODES.has(error.code)) {
        setDate(lastAnswer.current.day.date);
        setDateRefusal(error.code);
        setDayFailure(null);
        return 'refused';
      }
      if (change.kind === 'date' && error.code === 'date_not_offered') {
        // The trip planner's window moved since the dates were read.
        setDate(lastAnswer.current.day.date);
        void datesQuery.refetch();
        setDayFailure(null);
        return 'refused';
      }
      throw error;
    }
    if (change.kind === 'levels' && levelsUnsettled.current === change.levels) {
      levelsUnsettled.current = null;
    }
    received(answer);
    const shown = timesRef.current;
    if (change.kind === 'times' && change.from === shown.from && change.to === shown.to) {
      setToMessage(false);
    }
    setDayFailure(null);
    // A goal still unsent is not saved.
    if (failureRef.current === null) setSavedAt(new Date());
    return 'stored';
  };

  const autosave = useAutosave<PricingChanges>(async (changes) => {
    let answer: PricingVersion;
    try {
      answer = await actions.patch(version.id, changes);
    } catch (error) {
      // Kept pending by the autosave; the next change or the run sends it again.
      reportFailure(error);
      throw error;
    }
    received(answer);
    setFailure(null);
    setSavedAt(new Date());
  });

  const dayWrites = useDayWrites({
    write: writeDay,
    after: autosave.after,
    onFailed: (error) => {
      lastDayError.current = error;
      setDayFailure(errorText(error));
      showStored();
    },
  });

  // Once the run or the discard is sent, a change would reach a sealed or deleted draft.
  const closing = actions.run.isPending || actions.discard.isPending;
  const readOnly = sealed || closing;

  const onTimes = (next: DayTimes) => {
    if (readOnly) return;
    setTimes(next);
    dayWrites.schedule({ kind: 'times', ...next });
  };
  const onDate = (next: string) => {
    if (readOnly || dayWrites.dateBusy) return;
    setDate(next);
    dayWrites.schedule({ kind: 'date', date: next });
  };
  const onLevels = (next: Readonly<Record<string, number>>) => {
    if (readOnly || dayWrites.dayBusy) return;
    setLevels(next);
    levelsUnsettled.current = next;
    dayWrites.schedule({ kind: 'levels', levels: next });
  };

  const onType = (name: PricingGoalName, text: string) => {
    if (readOnly) return;
    setTexts((previous) => ({ ...previous, [name]: text }));
    const typed = parseGoalInput(text);
    if (typed === null) return;
    setGoals((previous) => ({ ...previous, [name]: typed }));
    setRunNote(null);
    autosave.schedule({ [name]: typed });
  };
  const onIntermodal = (text: string) => {
    if (readOnly) return;
    setIntermodalTyped(text);
    // Emptied: `null`, the public transport fare applies again.
    const sent = parseIntermodalInput(text);
    if (sent === undefined) return;
    setGoals((previous) => ({ ...previous, pt_fare_intermodal_chf: sent }));
    setRunNote(null);
    autosave.schedule({ pt_fare_intermodal_chf: sent });
  };
  const endTyping = (name: PricingGoalName) => {
    setTexts((previous) => {
      const rest = { ...previous };
      Reflect.deleteProperty(rest, name);
      return rest;
    });
  };
  const onName = (text: string) => {
    if (readOnly) return;
    setNameText(text);
    const trimmed = text.trim();
    // An empty input keeps the stored name; it also replaces a typed name still pending.
    autosave.schedule({ name: trimmed === '' ? version.name : trimmed });
  };

  const openPanel = (topic: ExplainTopic) => () => {
    setOpenedFrom(topic);
    setPanel(topic);
  };
  const closePanel = () => {
    setPanel(null);
    // The button of the step that opened it is always on the page.
    document.querySelector<HTMLElement>(`[data-explain="${openedFrom}"]`)?.focus();
  };

  const instanceRoute: LabRoute = {
    kind: 'instance',
    instance: { instanceId, version: number },
    period: null,
  };
  const openInstance = () => {
    onNavigate(instanceRoute);
  };
  const discard = () => {
    autosave.cancel();
    dayWrites.cancel();
    // After the send in flight, so that no PATCH reaches the draft once it is deleted.
    autosave
      .after(() => actions.discard.mutateAsync(version))
      .then(openInstance, (error: unknown) => {
        // The screen never keeps a change the day writes dropped.
        showStored();
        reportFailure(error);
      });
  };
  const run = () => {
    setRunNote(null);
    const since = dayWrites.mark();
    const flush = async () => {
      await autosave.flush();
      await dayWrites.flush(since);
    };
    actions.run.mutateAsync({ id: version.id, flush }).then(
      (result) => {
        if (result.kind !== 'refused') return;
        switch (runRefusalAction(result.code)) {
          case 'dateField':
            setDateRefusal(result.code);
            return;
          case 'readAgain':
            // What the API holds now: the stored day, the rules, or the version sealed elsewhere.
            actions.readAgain(version).then((fresh) => {
              if (fresh === null) return;
              lastAnswer.current = fresh;
              showStored();
            }, reportFailure);
            return;
          case 'note':
            setRunNote(result.detail);
        }
      },
      (error: unknown) => {
        // A day write's failure is shown once, by its own line.
        if (error !== lastDayError.current) reportFailure(error);
      },
    );
  };

  // A failure with no known fix shows its message alone.
  const refusalOf = (code: string, message: string): DatesRefusal =>
    datesRefusal(code, datasetId) ?? { cause: message, steps: [], note: null };
  const dates = ((): DatesState => {
    if (dateRefusal !== null) return { kind: 'refused', refusal: refusalOf(dateRefusal, '') };
    if (datesQuery.data !== undefined) return { kind: 'ready', dates: datesQuery.data };
    if (datesQuery.error !== null) {
      const code = datesQuery.error instanceof ApiProblemError ? datesQuery.error.code : '';
      return { kind: 'refused', refusal: refusalOf(code, datesQuery.error.message) };
    }
    return { kind: 'reading' };
  })();
  const shownFailure =
    failure === null
      ? dayFailure
      : dayFailure === null || failure.at > dayFailure.at
        ? failure
        : dayFailure;

  const failed = failedFields(version.rules);
  const offered = dates.kind === 'ready' ? dates.dates.dates : null;
  const primary = pricingPrimaryState(
    version.rules,
    status,
    dateToChoose(version.day.date, offered),
  );
  const note = runNote ?? primary.note;
  // Besides the notes: the date field's own reason (dates not read, refused or none), the To
  // message under To, a day write unsettled and the run's request pending.
  const runDisabled =
    primary.disabled ||
    offered === null ||
    offered.length === 0 ||
    toMessage ||
    dayWrites.dayBusy ||
    closing;
  const banners = pricingBannerSentences(status);
  const cost = costMessage(goals.cost_bike_chf, goals.lowest_price_chf);
  const bars = goalBars(goals);
  const previous = (field: GoalField): number | null => {
    if (kept === null || sealed) return null;
    const before = kept.goals[field.name];
    return before === goals[field.name] ? null : before;
  };

  const renderField = (field: GoalField) => {
    const before = previous(field);
    const value = texts[field.name] ?? goalText(field, goals[field.name]);
    return (
      <div key={field.name} className={styles.field} role="group" aria-label={field.label}>
        <span className={styles.label}>
          {field.label}
          {advancedView && field.packageName !== null && (
            <code className={styles.package}>{field.packageName}</code>
          )}
        </span>
        <span className={styles.inputs}>
          {before !== null && <s className={styles.was}>{goalText(field, before)}</s>}
          <input
            className={styles.input}
            inputMode="decimal"
            aria-label={field.label}
            aria-invalid={failed.has(field.name)}
            readOnly={readOnly}
            value={value}
            onChange={(event) => {
              onType(field.name, event.target.value);
            }}
            onBlur={() => {
              endTyping(field.name);
            }}
          />
          {field.unit !== null && <span className={styles.unit}>{field.unit}</span>}
        </span>
        <p className={styles.sentence}>{field.sentence(goals)}</p>
      </div>
    );
  };

  const renderIntermodal = () => (
    <div className={styles.field} role="group" aria-label={INTERMODAL_FIELD.label}>
      <span className={styles.label}>
        {INTERMODAL_FIELD.label}
        {advancedView && <code className={styles.package}>{INTERMODAL_FIELD.packageName}</code>}
      </span>
      <span className={styles.inputs}>
        <input
          className={styles.input}
          inputMode="decimal"
          aria-label={INTERMODAL_FIELD.label}
          aria-invalid={failed.has(INTERMODAL_FIELD.name)}
          placeholder={INTERMODAL_FIELD.empty}
          readOnly={readOnly}
          value={intermodalTyped ?? intermodalText(goals.pt_fare_intermodal_chf)}
          onChange={(event) => {
            onIntermodal(event.target.value);
          }}
          onBlur={() => {
            setIntermodalTyped(null);
          }}
        />
      </span>
      <p className={styles.sentence}>{INTERMODAL_FIELD.sentence}</p>
    </div>
  );

  const renderWeight = (field: GoalField, share: number) => {
    const before = previous(field);
    return (
      <div key={field.name} className={styles.field} role="group" aria-label={field.label}>
        <span className={styles.label}>
          {field.label}
          {advancedView && field.packageName !== null && (
            <code className={styles.package}>{field.packageName}</code>
          )}
        </span>
        <span className={styles.bar} role="img" aria-label={`${field.label} bar`}>
          <i style={{ width: `${String(share * 100)}%` }} />
        </span>
        <span className={styles.inputs}>
          {before !== null && <s className={styles.was}>{goalText(field, before)}</s>}
          <input
            className={styles.input}
            inputMode="decimal"
            aria-label={`${field.label} weight`}
            aria-invalid={failed.has(field.name)}
            readOnly={readOnly}
            value={texts[field.name] ?? goalText(field, goals[field.name])}
            onChange={(event) => {
              onType(field.name, event.target.value);
            }}
            onBlur={() => {
              endTyping(field.name);
            }}
          />
        </span>
        <p className={styles.sentence}>{field.sentence(goals)}</p>
      </div>
    );
  };

  const [profitBar, ridershipBar, balanceBar] = bars;

  return (
    <div className={styles.work} data-details={String(panel !== null)}>
      <div className={styles.view}>
        <p className={styles.brief}>
          <span className={styles.rhythm}>{PRICING_BRIEF}</span>
          <span>{PRICING_SENTENCE}</span>
        </p>
        <div className={styles.head}>
          <h2 className={styles.title}>{PRICING_HEADING}</h2>
          {savedAt !== null && <span className={styles.scope}>{draftSaved(savedAt)}</span>}
        </div>
        <div className={styles.nameRow}>
          <label className={styles.label} htmlFor="pricing-name">
            {NAME_LABEL}
          </label>
          <input
            id="pricing-name"
            className={styles.nameInput}
            value={nameText}
            placeholder={NAME_PLACEHOLDER}
            maxLength={120}
            readOnly={readOnly}
            onChange={(event) => {
              onName(event.target.value);
            }}
          />
        </div>
        {sealed && <p className={styles.sentence}>{SEALED_NOTE}</p>}

        <section className={styles.dayStep} aria-label={STEP_1.title}>
          <StepHead
            step={STEP_1}
            heading={STEP_1.title}
            explain={{ topic: 'day', open: openPanel('day') }}
          />
          <DayToPrice
            instanceLabel={instanceLabel}
            baseline={instance.baseline}
            fixedCapacity={instance.parameters.fixedCapacity}
            day={version.day}
            slots={version.slots}
            levels={levels}
            times={times}
            date={date}
            dates={dates}
            toMessage={toMessage}
            readOnly={readOnly}
            dayBusy={dayWrites.dayBusy}
            dateBusy={dayWrites.dateBusy}
            editInstanceHref={serialiseRoute(instanceRoute)}
            onEditInstance={openInstance}
            onTimes={onTimes}
            onDate={onDate}
            onLevels={onLevels}
          />
        </section>

        <div className={styles.steps}>
          <div className={styles.column}>
            <section aria-label={STEP_2.title}>
              <StepHead
                step={STEP_2}
                heading={STEP_2.title}
                explain={{ topic: 'price', open: openPanel('price') }}
              />
              {renderField(COST_FIELD)}
              {renderField(LOWEST_FIELD)}
              <div className={styles.message} data-tone={cost.tone}>
                <b>{cost.lead}</b> {cost.rest}
              </div>
            </section>
          </div>

          <div className={styles.column}>
            <section aria-label={STEP_3.title}>
              <StepHead
                step={STEP_3}
                heading={STEP_3.title}
                explain={{ topic: 'weights', open: openPanel('weights') }}
              />
              <div className={styles.field} role="group" aria-label={PROFIT_LABEL}>
                <span className={styles.label}>{PROFIT_LABEL}</span>
                <span className={styles.bar} role="img" aria-label={`${PROFIT_LABEL} bar`}>
                  <i style={{ width: `${String((profitBar?.share ?? 0) * 100)}%` }} />
                </span>
                <span className={styles.fixed}>{PROFIT_FIXED}</span>
                <p className={styles.sentence}>{PROFIT_SENTENCE}</p>
              </div>
              {renderWeight(RIDERSHIP_FIELD, ridershipBar?.share ?? 0)}
              {renderWeight(BALANCE_FIELD, balanceBar?.share ?? 0)}
              <p className={styles.ranking}>{rankingLine(goals)}</p>
            </section>
            <section aria-label={step4Heading(version.keptFrom)}>
              <StepHead step={{ number: 4, unit: null }} heading={step4Heading(version.keptFrom)} />
              {KEPT_FIELDS.map(renderField)}
              {renderIntermodal()}
            </section>
            <section className={styles.rulesBox} aria-label={RULES_BEFORE_RUNNING}>
              <h3>{RULES_BEFORE_RUNNING}</h3>
              <ul className={styles.rules}>
                {ruleLines(version.rules).map((line) => (
                  <li key={line.key} className={styles.rule} data-passed={String(line.passed)}>
                    <span className={styles.mark} aria-hidden="true">
                      {line.passed ? '✓' : '✕'}
                    </span>
                    {line.text}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>

        <p className={styles.runLine}>
          {thisRunLine(version.slots.length, instance.lastSlotDurationS).map((part) => (
            <span key={part}>{part}</span>
          ))}
        </p>

        {!sealed && (
          <>
            {banners.length > 0 && (
              <div className={styles.banners}>
                {banners.map((sentence) => (
                  <p key={sentence} className={styles.banner}>
                    {bannerWithStoredResults(sentence)}
                  </p>
                ))}
              </div>
            )}
            <div className={styles.actions}>
              <button type="button" className={styles.primary} disabled={runDisabled} onClick={run}>
                {runLabel(version.slots.length)}
              </button>
              {confirming ? (
                <span className={styles.confirm}>
                  <span>{discardQuestion(version.keptFrom)}</span>
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={actions.discard.isPending}
                    onClick={discard}
                  >
                    Discard draft
                  </button>
                  <button
                    type="button"
                    className={styles.secondary}
                    onClick={() => {
                      setConfirming(false);
                    }}
                  >
                    Keep
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => {
                    setConfirming(true);
                  }}
                >
                  Discard draft
                </button>
              )}
              {(note !== null || primary.dateNote !== null) && (
                <span className={styles.notes}>
                  {note !== null && (
                    <span
                      className={
                        runNote === null && primary.disabled ? styles.noteBad : styles.note
                      }
                    >
                      {note}
                    </span>
                  )}
                  {primary.dateNote !== null && (
                    <span className={styles.noteBad}>{primary.dateNote}</span>
                  )}
                </span>
              )}
            </div>
          </>
        )}
        {!sealed && <p className={styles.note}>{AC14_SENTENCE}</p>}
        {shownFailure !== null && (
          <p className={styles.error} role="alert">
            {shownFailure.text}
          </p>
        )}
      </div>
      {panel !== null && (
        <PricingDetailsPanel topic={panel} goals={goals} onTopic={setPanel} onClose={closePanel} />
      )}
    </div>
  );
}

/** L-2: the pricing goals of one pricing version of a built instance version. */
export function PricingGoalsForm(props: PricingGoalsFormProps) {
  const id = pricingVersionId(props.instanceVersionId, props.letter);
  const query = usePricingVersion(id);
  const view = useInstanceView(props.instanceVersionId);
  if (query.isPending || view.isPending) return <LoadingCard />;
  if (query.isError || view.isError) {
    const message = query.error?.message ?? view.error?.message ?? '';
    return <p className={styles.error}>The pricing version could not be read: {message}</p>;
  }
  const instanceName = view.data?.instanceName ?? props.instanceId;
  const label = `${instanceName} ${versionTag(props.number)}`;
  if (query.data === null || view.data === null) {
    return <p>{nothingAtThisLink(label, missingPricingVersionLabel(props.letter))}</p>;
  }
  return (
    <Editor
      key={query.data.id}
      {...props}
      version={query.data}
      instanceLabel={label}
      instance={view.data.version}
      datasetId={view.data.dataset.id}
    />
  );
}
