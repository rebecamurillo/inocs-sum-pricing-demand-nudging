import { useId } from 'react';
import {
  METRIC_COLUMNS,
  METRICS_HEADING,
  METRICS_MONEY_NOTE,
  METRICS_SOURCE,
  metricRows,
} from '../../domain/package-metrics-text';
import type { PackageMetric } from '../../domain/pricing-result';
import styles from './PackageMetricsTable.module.css';

/** The table of the researchers' notebook for one result; nothing when no summary is stored. */
export function PackageMetricsTable({ metrics }: { readonly metrics: readonly PackageMetric[] }) {
  const headingId = useId();
  if (metrics.length === 0) return null;
  return (
    <section className={styles.group} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        {METRICS_HEADING}
      </h2>
      <p className={styles.note}>{METRICS_SOURCE}</p>
      <table className={styles.table} aria-labelledby={headingId}>
        <thead>
          <tr>
            {METRIC_COLUMNS.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metricRows(metrics).map((row) => (
            <tr key={row.name}>
              <th scope="row">{row.name}</th>
              <td className={styles.value}>{row.value}</td>
              <td className={styles.meaning}>{row.meaning}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.note}>{METRICS_MONEY_NOTE}</p>
    </section>
  );
}
