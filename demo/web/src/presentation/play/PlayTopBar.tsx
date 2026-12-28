import type { PlayStep } from '../../domain/play-route';
import styles from './PlayShell.module.css';
import { PlayTracker } from './PlayTracker';
import { usePlay } from './usePlay';

/** The persistent top bar of S-2 … S-7. */
export function PlayTopBar({ current }: { current: PlayStep }) {
  const { t, lang, setLang, largeText, toggleLargeText, core } = usePlay();
  const sample = core.kind === 'ready' && core.value.manifest.data === 'sample';

  return (
    <header className={styles.top}>
      <a className={styles.home} href="#/">
        {t.top.home}
      </a>
      <span className={styles.logo} aria-hidden="true">
        <i />
        SUM
      </span>
      <span className={styles.title}>{t.top.title}</span>
      <PlayTracker current={current} />
      <span className={styles.spacer} />
      <span className={styles.segment} role="group" aria-label={t.top.language}>
        {(['en', 'fr'] as const).map((option) => (
          <button
            key={option}
            type="button"
            lang={option}
            aria-pressed={lang === option}
            onClick={() => {
              setLang(option);
            }}
          >
            {option.toUpperCase()}
          </button>
        ))}
      </span>
      <button
        type="button"
        className={styles.aa}
        aria-pressed={largeText}
        title={t.top.largeText}
        onClick={toggleLargeText}
      >
        Aa
      </button>
      {sample ? <span className={styles.chip}>{t.top.sample}</span> : null}
    </header>
  );
}
