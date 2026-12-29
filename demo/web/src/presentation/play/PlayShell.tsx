import { useEffect, useState } from 'react';
import type { PlayCore } from '../../domain/play-bundle';
import { landingStep } from '../../domain/play-route';
import { usePlayRoute } from '../hooks/useHashRoute';
import { CompareMap } from './CompareMap';
import { PlayCity } from './PlayCity';
import { PlayCompare, comparedDecisions, compareRows, compareSetup } from './PlayCompare';
import { PlayDayStage } from './PlayDay';
import { PlayDebrief } from './PlayDebrief';
import { PlayDecisions } from './PlayDecisions';
import { PlayEntry } from './PlayEntry';
import { PlayFooter } from './PlayFooter';
import { PlayLoadFailure } from './PlayLoadFailure';
import { PlayMap } from './PlayMap';
import styles from './PlayShell.module.css';
import { PlayStepCard } from './PlayStepCard';
import { PlayTopBar } from './PlayTopBar';
import { PlayProvider, usePlay, usePlayFile } from './usePlay';

const COMPARE_STEP = 4;
const DEBRIEF_STEP = 5;

/** Play at `#/play` (S-2) and `#/play/1` … `#/play/5` (S-3 … S-7), in one persistent shell. */
export function PlayShell() {
  return (
    <PlayProvider>
      <PlayFrame />
    </PlayProvider>
  );
}

function PlayFrame() {
  const { route, replace } = usePlayRoute();
  const { core, fileFailures, progress, t, largeText } = usePlay();
  const ready = core.kind === 'ready';
  // Until the progress is read, the link is shown as asked; then it lands on an allowed step.
  const step = ready ? landingStep(route.step, progress.furthest) : route.step;

  useEffect(() => {
    // replace: a guarded deep link leaves no history entry.
    if (ready && step !== route.step) replace({ kind: 'play', step });
  }, [ready, step, route.step, replace]);

  // Read by steps 1 … 5 and step 5 (ARCHITECTURE.md § 5.1); a failure shows the failure card.
  usePlayFile('pairs.json', step >= 1);
  usePlayFile('geometry.json', step >= 1);
  usePlayFile('who-pays.json', step > COMPARE_STEP);

  const failed = core.kind === 'failed' || (step >= 1 && fileFailures.length > 0);

  let stage;
  if (failed || core.kind === 'loading') {
    stage = (
      <div className={styles.entryStage}>
        <section className={styles.entry} aria-live="polite">
          {failed ? <PlayLoadFailure /> : <p>{t.state.loading}</p>}
        </section>
      </div>
    );
  } else if (step === 0) {
    stage = (
      <div className={styles.entryStage}>
        <PlayEntry core={core.value} />
      </div>
    );
  } else if (step === 3) {
    // S-5: the map in about two thirds of the width, the step card as its side panel (p3-3).
    // Keyed by bundle too: after the scenario switch the other bundle's day starts afresh.
    stage = <PlayDayStage key={`${String(step)}:${core.value.indexEntry.id}`} core={core.value} />;
  } else if (step === COMPARE_STEP) {
    // Keyed by bundle too (as S-5): the other bundle's compare and map are drawn afresh.
    stage = <CompareStage key={`${String(step)}:${core.value.indexEntry.id}`} core={core.value} />;
  } else {
    const screen =
      step === 1 ? (
        <PlayCity core={core.value} />
      ) : step === 2 ? (
        <PlayDecisions core={core.value} />
      ) : (
        <PlayDebrief core={core.value} />
      );
    stage = (
      <div className={styles.stage}>
        {/* One card per step, so a new step opens at its top, not at the last one's scroll. */}
        <PlayStepCard key={step} step={step} core={core.value}>
          {screen}
        </PlayStepCard>
        {/* S-7 shows the city alone: no day is on the map there. */}
        <PlayMap core={core.value} step={step === 1 || step === 2 ? step : DEBRIEF_STEP} />
      </div>
    );
  }

  return (
    <div
      className={styles.root}
      data-testid="play-root"
      data-large={largeText}
      data-screen={step === 0 ? 'entry' : 'step'}
      data-step={step}
    >
      <PlayTopBar current={step} />
      {stage}
      <PlayFooter />
    </div>
  );
}

/**
 * S-6 (story p3-5): the step card with "Compare by" beside the map of the lever's rows; the lever
 * chosen is kept here, so the card and the map's row picker read the same rows.
 */
function CompareStage({ core }: { core: PlayCore }) {
  const { t, money, progress } = usePlay();
  const [chosen, setLever] = useState<string | null>(null);
  const setup = compareSetup(core, progress);
  // A decision that does not change the visitor's day (a greyed D1) is not a lever here.
  const levers = comparedDecisions(core, setup).map((decision) => decision.id);
  const lever = chosen !== null && levers.includes(chosen) ? chosen : (levers[0] ?? '');
  const rows = setup === null ? [] : compareRows(core, setup, lever, t, money);
  return (
    <div className={styles.stage}>
      <PlayStepCard step={COMPARE_STEP} core={core}>
        <PlayCompare core={core} lever={lever} onLever={setLever} />
      </PlayStepCard>
      <CompareMap
        core={core}
        rows={rows}
        lever={lever}
        picker={progress.predictions.p2 !== undefined}
      />
    </div>
  );
}
