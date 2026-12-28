import { PLAY_STEPS, serialisePlayRoute, stepState, type PlayStep } from '../../domain/play-route';
import { fill } from '../../domain/play-text';
import styles from './PlayShell.module.css';
import { usePlay } from './usePlay';

/**
 * The five steps. Allowed steps are links, the open one `aria-current="step"`; a step above the
 * allowed range is greyed with its reason as its title and under its name on focus (S-3 … S-7
 * below 980 px show "Step n of 5 · {name}" instead).
 */
export function PlayTracker({ current }: { current: PlayStep }) {
  const { t, progress } = usePlay();

  return (
    <>
      <ol className={styles.tracker} aria-label={t.top.steps}>
        {PLAY_STEPS.map((n) => {
          const state = stepState(n, current, progress.furthest);
          const key = String(n) as keyof typeof t.step;
          const name = t.step[key].name;
          const body = (
            <>
              <b className={styles.stepNumber}>{n}</b>
              <span>{name}</span>
            </>
          );
          if (state === 'locked') {
            const reason = t.guard[key as keyof typeof t.guard];
            return (
              <li key={n} className={styles.step} data-state={state}>
                <span role="link" aria-disabled="true" tabIndex={0} title={reason}>
                  {body}
                  <span className={styles.reason}>{reason}</span>
                </span>
              </li>
            );
          }
          return (
            <li key={n} className={styles.step} data-state={state}>
              <a
                href={serialisePlayRoute({ kind: 'play', step: n })}
                aria-current={state === 'current' ? 'step' : undefined}
                title={state === 'done' ? fill(t.top.done, { conclusion: name }) : undefined}
              >
                {body}
              </a>
            </li>
          );
        })}
      </ol>
      {current === 0 ? null : (
        <p className={styles.short}>
          {fill(t.top.stepOf, {
            n: current,
            name: t.step[String(current) as keyof typeof t.step].name,
          })}
        </p>
      )}
    </>
  );
}
