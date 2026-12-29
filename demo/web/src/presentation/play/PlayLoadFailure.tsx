import styles from './PlayShell.module.css';
import { usePlay } from './usePlay';

/** Stored results that did not load: nothing is computed live (BR-1), Try again reads them. */
export function PlayLoadFailure() {
  const { t, retry } = usePlay();
  return (
    <div className={styles.failure} role="alert">
      <p>{t.state.loadFailed}</p>
      <button type="button" className={styles.button} onClick={retry}>
        {t.state.retry}
      </button>
    </div>
  );
}
