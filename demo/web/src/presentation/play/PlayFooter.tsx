import { fill } from '../../domain/play-text';
import markUrl from '../assets/eu-co-funding-mark-placeholder.svg?url';
import styles from './PlayShell.module.css';
import { usePlay } from './usePlay';

/** The EU co-funding mark and statement (XD-6), and what the figures are. */
export function PlayFooter() {
  const { t, core } = usePlay();
  return (
    <footer className={styles.foot}>
      <img className={styles.mark} src={markUrl} alt={t.footer.markAlt} height="17" />
      <span>{t.footer.statement}</span>
      <span className={styles.spacer} />
      {core.kind === 'ready' ? (
        <span>{fill(t.footer.data, { city: core.value.manifest.city.cityName })}</span>
      ) : null}
    </footer>
  );
}
