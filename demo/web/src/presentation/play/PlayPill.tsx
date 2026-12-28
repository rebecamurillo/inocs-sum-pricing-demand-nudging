import type { BundleData, Figure } from '../../domain/play-bundle';
import { pillLabel, type PillOptions } from '../../domain/play-text';
import styles from './PlayShell.module.css';
import { usePlay } from './usePlay';

/**
 * The label under a figure, from its producer id (PA-15). The model's pill is blue; every other
 * pill is ink on tint, never red or green (G-15).
 */
export function PlayPill({
  figure,
  data,
  options,
}: {
  figure: Figure;
  data: BundleData;
  options?: PillOptions;
}) {
  const { t } = usePlay();
  return (
    <span className={styles.pill} data-producer={figure.producer}>
      {pillLabel(figure, data, t.pill, options)}
    </span>
  );
}
