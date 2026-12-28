import { PLAY_STEPS, serialisePlayRoute } from '../../domain/play-route';
import type { PlayCore } from '../../domain/play-bundle';
import { citySentence, fill, hourSentence } from '../../domain/play-text';
import styles from './PlayShell.module.css';
import { usePlay } from './usePlay';

/** S-2: the stake, the five steps with their times, where the numbers come from, Start. */
export function PlayEntry({ core }: { core: PlayCore }) {
  const { t, progress, reach, playAgain } = usePlay();
  const { manifest } = core;
  const furthest = progress.furthest;
  const furthestKey = String(Math.max(1, furthest)) as keyof typeof t.step;

  return (
    <section className={styles.entry} aria-labelledby="play-entry-heading">
      <p className={styles.rhythm}>{fill(t.entry.rhythm, { city: manifest.city.cityName })}</p>
      <h1 id="play-entry-heading" className={styles.entryHeading}>
        {t.entry.title}
      </h1>
      <p className={styles.stake}>{t.entry.stake}</p>
      <p>{t.entry.stepsIntro}</p>
      <ol className={styles.entrySteps}>
        {PLAY_STEPS.map((n) => {
          const step = t.step[String(n) as keyof typeof t.step];
          return (
            <li key={n}>
              <b>{step.name}</b> <span className={styles.sub}>· {step.time}</span>
            </li>
          );
        })}
      </ol>
      <p className={styles.info}>{hourSentence(manifest.stepMinutes, t.hour)}</p>
      <p className={styles.sub}>{t.entry.sources}</p>
      <p className={styles.sub}>{citySentence(manifest.city, t.city)}</p>
      <p className={[styles.sub, styles.note].join(' ')}>{t.entry.note}</p>
      {furthest >= 1 ? (
        <div className={styles.actions}>
          <a
            className={styles.button}
            href={serialisePlayRoute({ kind: 'play', step: furthest as 1 | 2 | 3 | 4 | 5 })}
          >
            {fill(t.entry.continueAt, { n: furthest, name: t.step[furthestKey].name })}
          </a>
          <button type="button" className={styles.linkButton} onClick={playAgain}>
            {t.entry.startAgain}
          </button>
        </div>
      ) : (
        <div className={styles.actions}>
          <a
            className={styles.button}
            href={serialisePlayRoute({ kind: 'play', step: 1 })}
            onClick={() => {
              reach(1);
            }}
          >
            {t.entry.start}
          </a>
        </div>
      )}
    </section>
  );
}
