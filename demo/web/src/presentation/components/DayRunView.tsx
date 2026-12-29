import { useState, type ReactNode } from 'react';
import {
  CANCEL_DAY_RUN,
  DAY_RUN_BRIEF,
  DAY_RUN_NOTE,
  FULL_DAY_OPENS,
  GRAPH_CHANGED_LINE,
  NO_SOLUTION_AGAIN,
  OPEN_FULL_DAY,
  cardFailedLine,
  dayCancelQuestion,
  dayRunSentence,
  endedFailedLine,
  endedHeading,
  endedLine,
  endedSlots,
  failedStepCode,
  menuDayLine,
  offersSlotRerun,
  panelHeading,
  panelStepLabels,
  progressLine,
  rerunNote,
  runSlotAgainLabel,
  runStartedAt,
  runningAgainHeading,
  runSlotsAgainLabel,
  runSlotsAgainNote,
  runningFailedLine,
  runningSlotsAgainHeading,
  SLOTS_IN_TURN,
  slotFailureReason,
  slotHeading,
  slotsStayOpenLine,
  slotsToRunAgain,
  stayOpenLine,
  stepTimeText,
  unservedDateLine,
} from '../../domain/day-run-text';
import { clockTime, versionTag } from '../../domain/l1-text';
import { PRICING_BRIEF, pricingVersionName } from '../../domain/pricing-goals-text';
import { DUPLICATE, offersRunAgain, stoppedStep } from '../../domain/pricing-run-text';
import type { PricingVersion, PricingVersionSlot } from '../../domain/pricing-version';
import type { LabRoute } from '../../domain/route';
import { DAY_SLOT_STEPS, isActive, type Run, type RunStep } from '../../domain/run';
import {
  OPEN_LOG,
  RUN_AGAIN,
  STEP_NAMES,
  cancelLabels,
  cancelQuestion,
  cancelledCard,
  elapsedSeconds,
  queuedAgainLine,
  queuedSentence,
  runnerSilentLine,
  subjectName,
} from '../../domain/run-text';
import { runLogPath } from '../../domain/site';
import { useSite } from '../hooks/site';
import { useInstanceMenu } from '../hooks/useCityInstances';
import { usePricingActions, usePricingRunSync, usePricingSlots } from '../hooks/usePricingVersions';
import { useActiveRuns, useNow, useRun, useRunActions, useRunsOf } from '../hooks/useRuns';
import { LoadingCard } from './LoadingCard';
import { PricingVersionDelete } from './PricingVersionDelete';
import { RunParameters } from './RunParameters';
import { SlotStrip } from './SlotStrip';
import styles from './BuildingView.module.css';
import own from './DayRunView.module.css';

export interface DayRunViewProps {
  readonly version: PricingVersion;
  readonly instanceVersionId: string;
  readonly instanceId: string;
  readonly number: number;
  readonly instanceName: string;
  /** Seconds the last four-step slot took on this instance; null before the first. */
  readonly lastSlotDurationS: number | null;
  readonly advancedView: boolean;
  readonly onNavigate: (route: LabRoute) => void;
}

/** A slot re-run's refusal the view keeps beside its button. */
interface Refusal {
  readonly code: string;
  readonly detail: string;
}

/** A run queued and never claimed: no step started, no start time, its first attempt. */
function neverClaimed(run: Run): boolean {
  return runStartedAt(run) === null && run.attempt === 1;
}

const seconds = (from: Date, to: Date) => (to.getTime() - from.getTime()) / 1000;

/** S-2: a day run (queued or running), one slot running again, the ended day and the cards of a failed or cancelled day. */
export function DayRunView(props: DayRunViewProps) {
  const { version, instanceVersionId, instanceId, number, onNavigate } = props;
  const siteBasePath = useSite().base;
  const { run, answeredAt, isError, error } = useRun(version.runId);
  // The day run, when a slot run again is the latest run: the failed or cancelled card reads
  // the day, never a slot re-run (retro H2 F-2).
  const separateDayRun = version.dayRunId !== null && version.dayRunId !== version.runId;
  const dayRunQuery = useRun(separateDayRun ? version.dayRunId : null);
  const { runs: activeRuns } = useActiveRuns();
  const menu = useInstanceMenu().data ?? [];
  const active = run !== null && isActive(run);
  const slotsQuery = usePricingSlots(version.id, active);
  const actions = useRunActions(instanceVersionId);
  const pricing = usePricingActions();
  // The run whose cancel confirmation is open: a confirmation never carries over to the next run.
  const [confirmingRun, setConfirmingRun] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [refusals, setRefusals] = useState<Readonly<Record<string, Refusal>>>({});
  // The detail of a refused run of the slots not priced, kept beside its button.
  const [unpricedRefusal, setUnpricedRefusal] = useState<string | null>(null);
  const now = useNow(active && run.runner.alive, answeredAt);
  usePricingRunSync(run);
  // A slot run again leaves the version's latest run a slot run: the other slots, and the day's
  // duration, are read from the runs they come from.
  const slotRuns = useRunsOf(
    (slotsQuery.data?.slots ?? []).flatMap((item) =>
      item.runId === null || item.runId === version.runId ? [] : [item.runId],
    ),
  );

  if (isError) return <p className={styles.error}>The run could not be read: {error?.message}</p>;
  if (dayRunQuery.isError) {
    return (
      <p className={styles.error}>The day run could not be read: {dayRunQuery.error?.message}</p>
    );
  }
  if (slotsQuery.isError) {
    return <p className={styles.error}>The slots could not be read: {slotsQuery.error.message}</p>;
  }
  const answer = slotsQuery.data;
  if (run === null || answer === undefined || answer === null) return <LoadingCard />;

  const slots = answer.slots;
  const name = `Version ${version.letter}`;
  const last = props.lastSlotDurationS;
  const started = runStartedAt(run);
  const elapsed = started === null ? null : elapsedSeconds(run, answeredAt, now, started);
  const runOf = (item: PricingVersionSlot) =>
    (item.runId === null ? undefined : slotRuns.get(item.runId)) ?? run;
  const reasonOf = (item: PricingVersionSlot) =>
    slotFailureReason(item.failure, failedStepCode(runOf(item), item.slot, item.failure));
  const failedSlots = slots.filter((item) => item.state === 'failed');
  const dayRoute: LabRoute = {
    kind: 'day',
    instance: { instanceId, version: number },
    letter: version.letter,
    period: null,
  };

  // ---- the parts every state shares --------------------------------------------------------

  const running = activeRuns.find((candidate) => candidate.state === 'running');
  const ahead =
    running ??
    activeRuns.find((candidate) => candidate.state === 'queued' && candidate.id !== run.id);
  const queuedLine =
    run.state === 'queued' && ahead !== undefined && run.queuePosition !== null ? (
      <p className={styles.sentence}>
        {queuedSentence(run.queuePosition + 1, subjectName(ahead, menu), ahead.kind)}
      </p>
    ) : null;
  const firstOpen = run.steps.find((step) => step.state !== 'done' && step.state !== 'kept');
  const heartbeat = run.runner.lastHeartbeatAt;
  const notices = active ? (
    <>
      {!run.runner.alive && (
        <p className={styles.notice} role="status">
          {runnerSilentLine(heartbeat === null ? null : clockTime(heartbeat))}
        </p>
      )}
      {run.attempt >= 2 && firstOpen !== undefined && (
        <p className={styles.notice}>{queuedAgainLine(STEP_NAMES[firstOpen.step], run.attempt)}</p>
      )}
    </>
  ) : null;

  const head = (brief: string, below: ReactNode) => (
    <>
      <div className={styles.brief}>
        <span className={styles.rhythm}>{brief}</span>
      </div>
      <div className={styles.head}>
        <h2 className={styles.name}>{pricingVersionName(version)}</h2>
        <span className={styles.tag}>{versionTag(number)}</span>
      </div>
      {below}
      <RunParameters version={version} />
    </>
  );

  const unclaimed = run.state === 'queued' && neverClaimed(run);
  const labels = cancelLabels(unclaimed);
  const confirming = confirmingRun === run.id;
  const cancelBar = confirming ? (
    <div className={styles.confirm} role="group" aria-label="Cancel this run">
      <p>{unclaimed ? cancelQuestion(name, true, 'pricing') : dayCancelQuestion(version.letter)}</p>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.primary}
          disabled={actions.cancel.isPending}
          onClick={() => {
            actions.cancel.mutate(run.id, {
              onSuccess: () => {
                setConfirmingRun(null);
              },
            });
          }}
        >
          {labels.confirm}
        </button>
        <button
          type="button"
          className={styles.secondary}
          onClick={() => {
            setConfirmingRun(null);
          }}
        >
          {labels.keep}
        </button>
      </div>
      {actions.cancel.isError && <p className={styles.error}>{actions.cancel.error.message}</p>}
    </div>
  ) : (
    <div className={styles.actions}>
      <button
        type="button"
        className={styles.secondary}
        onClick={() => {
          actions.cancel.reset();
          setConfirmingRun(run.id);
        }}
      >
        {unclaimed ? labels.open : CANCEL_DAY_RUN}
      </button>
      <span className={own.note}>{FULL_DAY_OPENS}</span>
    </div>
  );

  const runningSlot = slots.find((item) => item.state === 'running');
  const panel =
    runningSlot === undefined ? null : (
      <RunningPanel
        run={run}
        slot={runningSlot}
        version={version}
        answeredAt={answeredAt}
        now={now}
      />
    );

  const duplicate = () => {
    pricing.duplicate.mutate(version, {
      onSuccess: (draft) => {
        onNavigate({
          kind: 'pricing',
          instance: { instanceId, version: number },
          letter: draft.letter,
          period: null,
        });
      },
    });
  };
  const duplicateButton = (
    <button
      type="button"
      className={styles.secondary}
      disabled={pricing.duplicate.isPending}
      onClick={duplicate}
    >
      {DUPLICATE}
    </button>
  );
  const deleteButton = (
    <PricingVersionDelete
      version={version}
      instanceName={props.instanceName}
      instanceId={instanceId}
      number={number}
      onNavigate={onNavigate}
    />
  );
  const failedActions = pricing.run.isError
    ? pricing.run.error.message
    : pricing.duplicate.isError
      ? pricing.duplicate.error.message
      : pricing.runSlot.isError
        ? pricing.runSlot.error.message
        : pricing.runUnpriced.isError
          ? pricing.runUnpriced.error.message
          : null;
  const tail = (
    <>
      {refused !== null && <p className={styles.error}>{refused}</p>}
      {failedActions !== null && <p className={styles.error}>{failedActions}</p>}
    </>
  );

  // ---- slot re-runs ---------------------------------------------------------------------------

  const runSlotAgain = (slot: string) => {
    setRefusals((before) =>
      Object.fromEntries(Object.entries(before).filter(([refused]) => refused !== slot)),
    );
    pricing.runSlot.mutate(
      { id: version.id, slot },
      {
        onSuccess: (outcome) => {
          if (outcome.kind === 'queued') return;
          // Only a pricing run the view already knows is left to the reread; a simulation, or a
          // run the list read every 15 s has not caught yet, keeps its detail under the button.
          const fromPricing =
            outcome.code === 'run_active' &&
            activeRuns.some(
              (candidate) => candidate.id === outcome.runId && candidate.kind === 'pricing',
            );
          // `slot_priced` and `run_active` of a pricing run: the view reads the slots and runs again.
          if (outcome.code === 'slot_priced' || fromPricing) {
            return;
          }
          setRefusals((before) => ({
            ...before,
            [slot]: { code: outcome.code, detail: outcome.detail },
          }));
        },
      },
    );
  };
  const rerunOffered = offersSlotRerun(version);
  const rerunPending = pricing.runSlot.isPending || pricing.runUnpriced.isPending;

  // ---- every slot not priced, in one run ------------------------------------------------------

  const toRunAgain = slotsToRunAgain(slots);
  const runUnpricedAgain = () => {
    setUnpricedRefusal(null);
    pricing.runUnpriced.mutate(version.id, {
      onSuccess: (outcome) => {
        if (outcome.kind === 'queued') return;
        // `all_slots_priced` and `run_active` of a pricing run the view knows: it reads again.
        const fromPricing =
          outcome.code === 'run_active' &&
          activeRuns.some(
            (candidate) => candidate.id === outcome.runId && candidate.kind === 'pricing',
          );
        if (outcome.code === 'all_slots_priced' || fromPricing) return;
        setUnpricedRefusal(outcome.code === 'graph_changed' ? GRAPH_CHANGED_LINE : outcome.detail);
      },
    });
  };
  // One slot not priced has its own "Run {time} again"; two or more also go in one run.
  const runAllOffered = rerunOffered && toRunAgain.length >= 2;
  const runAllButton = runAllOffered ? (
    <button
      type="button"
      className={styles.secondary}
      disabled={rerunPending}
      onClick={runUnpricedAgain}
    >
      {runSlotsAgainLabel(slots)}
    </button>
  ) : null;
  const runAllNote = runAllOffered ? (
    <>
      <p className={own.note}>{runSlotsAgainNote(toRunAgain.length, last)}</p>
      {unpricedRefusal !== null && <p className={styles.error}>{unpricedRefusal}</p>}
    </>
  ) : null;
  const strip = (rerun: boolean) => (
    <SlotStrip
      slots={slots}
      origin={version.origin}
      {...(rerun
        ? {
            rerun: {
              onRun: runSlotAgain,
              disabled: (slot: string) => rerunPending || refusals[slot]?.code === 'graph_changed',
            },
          }
        : {})}
    />
  );
  /** The line a refused slot re-run keeps under its button: § 10.1's line, or the problem's detail. */
  const refusalLine = (slot: string) => {
    const refusal = refusals[slot];
    if (refusal === undefined) return null;
    return (
      <p className={styles.error}>
        {refusal.code === 'graph_changed' ? GRAPH_CHANGED_LINE : refusal.detail}
      </p>
    );
  };
  const refusalLines = (except: string | null) =>
    Object.keys(refusals)
      .filter((slot) => slot !== except)
      .sort()
      .map((slot) => <div key={slot}>{refusalLine(slot)}</div>);

  // ---- one slot running again ----------------------------------------------------------------

  if (active && run.scope === 'slot') {
    const slot = run.slot ?? runningSlot?.slot ?? '';
    const left = last === null || elapsed === null ? last : last - elapsed;
    return (
      <div className={styles.view}>
        {head(DAY_RUN_BRIEF, <p className={styles.sentence}>{dayRunSentence(version.day)}</p>)}
        {notices}
        {run.state === 'queued' ? (
          queuedLine
        ) : (
          <h3 className={own.heading}>{runningAgainHeading(slot, left)}</h3>
        )}
        {version.slotsPriced > 0 && (
          <p className={own.note}>{stayOpenLine(version.slotsPriced, slot)}</p>
        )}
        {strip(false)}
        {panel}
        {cancelBar}
        {tail}
      </div>
    );
  }

  // ---- the slots not priced running again, in one run ----------------------------------------

  if (active && run.scope === 'slots') {
    const runSlots = slots.filter((item) => run.steps.some((step) => step.slot === item.slot));
    return (
      <div className={styles.view}>
        {head(DAY_RUN_BRIEF, <p className={styles.sentence}>{dayRunSentence(version.day)}</p>)}
        {notices}
        {run.state === 'queued' ? (
          queuedLine
        ) : (
          <h3 className={own.heading}>{runningSlotsAgainHeading(runSlots, last)}</h3>
        )}
        <p className={own.note}>{SLOTS_IN_TURN}</p>
        {version.slotsPriced > 0 && (
          <p className={own.note}>{slotsStayOpenLine(version.slotsPriced)}</p>
        )}
        {strip(false)}
        {panel}
        {failedSlots.map((item) => (
          <p key={item.slot} className={own.failed} role="alert">
            {cardFailedLine(item.slot, reasonOf(item))}
          </p>
        ))}
        {cancelBar}
        {tail}
      </div>
    );
  }

  // ---- the day ended with a result (criterion 5) ---------------------------------------------

  const dayHasEnded =
    version.state === 'result' ||
    (!active &&
      (version.state === 'queued' || version.state === 'running') &&
      run.state === 'succeeded');
  if (dayHasEnded) {
    // The day's duration is its day run's; none when no slot still comes from it.
    const dayRun =
      run.scope === 'slot' || run.scope === 'slots'
        ? [...slotRuns.values()].find((candidate) => candidate.scope === 'day')
        : run;
    const dayStarted = dayRun === undefined ? null : runStartedAt(dayRun);
    const total =
      dayRun === undefined || dayStarted === null || dayRun.finishedAt === null
        ? null
        : seconds(dayStarted, dayRun.finishedAt);
    const earliest = slots.find((item) => item.state === 'failed' || item.state === 'not_run');
    const withRerun = rerunOffered && earliest !== undefined;
    return (
      <div className={styles.view}>
        {head(PRICING_BRIEF, <p className={own.dayLine}>{menuDayLine(version)}</p>)}
        <h3 className={own.heading}>{endedHeading(version.slotsPriced, version.slotsTotal)}</h3>
        <ProgressBar ended={endedSlots(slots)} total={slots.length} />
        <p className={own.note}>{endedLine(slots, total)}</p>
        {strip(true)}
        {refusalLines(withRerun ? earliest.slot : null)}
        {failedSlots.map((item) => (
          <p key={item.slot} className={own.failed} role="alert">
            {endedFailedLine(item.slot, reasonOf(item))}
          </p>
        ))}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primary}
            onClick={() => {
              onNavigate(dayRoute);
            }}
          >
            {OPEN_FULL_DAY}
          </button>
          {withRerun && (
            <button
              type="button"
              className={styles.secondary}
              disabled={rerunPending || refusals[earliest.slot]?.code === 'graph_changed'}
              onClick={() => {
                runSlotAgain(earliest.slot);
              }}
            >
              {runSlotAgainLabel(earliest.slot)}
            </button>
          )}
          {runAllButton}
          {!rerunOffered && duplicateButton}
        </div>
        {runAllNote}
        {withRerun &&
          (refusals[earliest.slot]?.code === 'graph_changed' ? (
            refusalLine(earliest.slot)
          ) : (
            <>
              <p className={own.note}>{rerunNote(last)}</p>
              {earliest.failure?.code === 'solver_no_solution' && (
                <p className={own.note}>{NO_SOLUTION_AGAIN}</p>
              )}
              {refusalLine(earliest.slot)}
            </>
          ))}
        {tail}
      </div>
    );
  }

  // ---- a day run queued or running (criterion 1) --------------------------------------------

  if (active) {
    return (
      <div className={styles.view}>
        {head(DAY_RUN_BRIEF, <p className={styles.sentence}>{dayRunSentence(version.day)}</p>)}
        <p className={own.box} role="note">
          {DAY_RUN_NOTE}
        </p>
        {notices}
        {run.state === 'queued' ? (
          queuedLine
        ) : (
          <>
            <h3 className={own.heading}>{slotHeading(slots, last)}</h3>
            <ProgressBar ended={endedSlots(slots)} total={slots.length} />
            <p className={own.note}>{progressLine(slots, elapsed, last)}</p>
          </>
        )}
        {strip(false)}
        {panel}
        {failedSlots.map((item) => (
          <p key={item.slot} className={own.failed} role="alert">
            {runningFailedLine(item.slot, reasonOf(item))}
          </p>
        ))}
        {cancelBar}
        {tail}
      </div>
    );
  }

  // ---- a failed or cancelled day (criterion 7) -----------------------------------------------

  const runAgain = () => {
    setRefused(null);
    pricing.run.mutate(
      { id: version.id, flush: () => Promise.resolve() },
      {
        onSuccess: (outcome) => {
          if (outcome.kind === 'refused') setRefused(outcome.detail);
        },
      },
    );
  };
  // The card is the day run's: a slot re-run that failed or was cancelled leaves the day as it
  // was, its strip, its failed slots and their re-run buttons.
  const card = separateDayRun ? dayRunQuery.run : run;
  if (card === null) return <LoadingCard />;
  const unserved = card.failure?.code === 'date_not_served';
  const cancelledUnclaimed = card.state === 'cancelled' && neverClaimed(card);
  const withStrip = !unserved && !cancelledUnclaimed;
  const failure = card.failure;
  return (
    <div className={styles.view}>
      {head(PRICING_BRIEF, <p className={own.dayLine}>{menuDayLine(version)}</p>)}
      {unserved && version.day.date !== null && (
        <p className={own.failed} role="alert">
          {unservedDateLine(version.day.date)}
        </p>
      )}
      {card.state === 'cancelled' && !cancelledUnclaimed && (
        <p className={styles.sentence}>
          {cancelledCard(STEP_NAMES[stoppedStep(card.steps)], card.finishedAt ?? card.serverTime)}
        </p>
      )}
      {withStrip &&
        failedSlots.map((item) => (
          <p key={item.slot} className={own.failed} role="alert">
            {cardFailedLine(item.slot, reasonOf(item))}
          </p>
        ))}
      {withStrip && strip(true)}
      {withStrip && refusalLines(null)}
      {card.state === 'failed' && props.advancedView && failure !== null && (
        <p className={styles.reason}>
          {failure.reason}{' '}
          <a
            className={styles.link}
            href={runLogPath(siteBasePath, card.id)}
            target="_blank"
            rel="noreferrer"
          >
            {OPEN_LOG}
          </a>
        </p>
      )}
      <div className={styles.actions}>
        {cancelledUnclaimed && offersRunAgain(card, version) && (
          <button
            type="button"
            className={styles.primary}
            disabled={pricing.run.isPending}
            onClick={runAgain}
          >
            {RUN_AGAIN}
          </button>
        )}
        {withStrip && runAllButton}
        {duplicateButton}
        {deleteButton}
      </div>
      {withStrip && runAllNote}
      {tail}
    </div>
  );
}

function ProgressBar({ ended, total }: { ended: number; total: number }) {
  const share = total === 0 ? 0 : (ended / total) * 100;
  return (
    <div
      className={own.progress}
      role="progressbar"
      aria-label="Slots ended"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={ended}
    >
      <span className={own.fill} style={{ width: `${String(share)}%` }} />
    </div>
  );
}

/** The running slot's four steps with their times: elapsed while running, duration once done, "reused" when kept. */
function RunningPanel({
  run,
  slot,
  version,
  answeredAt,
  now,
}: {
  run: Run;
  slot: PricingVersionSlot;
  version: PricingVersion;
  answeredAt: number;
  now: number;
}) {
  const values = version.slots.find((item) => item.slot === slot.slot) ?? {
    level: slot.level,
    travellers: { perPairLow: 0, perPairHigh: 0, total: null },
  };
  const labels = panelStepLabels(slot.slot, version.day.date, values);
  const steps = run.steps.filter((step) => step.slot === slot.slot);
  const stepOf = (name: RunStep['step']) => steps.find((step) => step.step === name);
  return (
    <section className={own.panel} aria-label={panelHeading(slot.slot)}>
      <h3 className={own.panelHeading}>{panelHeading(slot.slot)}</h3>
      <ul className={own.panelSteps}>
        {DAY_SLOT_STEPS.map((name, at) => {
          const step = stepOf(name);
          const state = step?.state ?? 'pending';
          const time =
            step === undefined
              ? ''
              : stepTimeText(step, elapsedSeconds(run, answeredAt, now, step.startedAt));
          return (
            <li key={name} className={own.panelStep} data-state={state}>
              <span className={state === 'running' ? own.pulse : undefined}>{labels[at]}</span>{' '}
              <span className={own.time}>{time}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
