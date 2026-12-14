import { Fragment } from 'react';
import type { PricingVersion } from '../../domain/pricing-version';
import {
  PARAMETERS_DAY,
  PARAMETERS_GOALS,
  PARAMETERS_LEVELS,
  RUN_PARAMETERS,
  RUN_PARAMETERS_NOTE,
  dayRows,
  goalRows,
  levelRows,
  type ParameterRow,
} from '../../domain/run-parameters-text';
import styles from './RunParameters.module.css';

function Rows({ name, rows }: { name: string; rows: readonly ParameterRow[] }) {
  return (
    <div className={styles.group}>
      <p className={styles.groupName}>{name}</p>
      <dl className={styles.rows} aria-label={name}>
        {rows.map((row) => (
          <Fragment key={row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

/**
 * The day, the goals and each slot's level of a version that was run, as they were entered:
 * text only, nothing to edit. Open by default; the summary folds it away.
 */
export function RunParameters({ version }: { readonly version: PricingVersion }) {
  return (
    <details className={styles.parameters} open aria-label={RUN_PARAMETERS}>
      <summary className={styles.summary}>{RUN_PARAMETERS}</summary>
      <p className={styles.note}>{RUN_PARAMETERS_NOTE}</p>
      <div className={styles.groups}>
        <Rows name={PARAMETERS_DAY} rows={dayRows(version.day)} />
        <Rows name={PARAMETERS_GOALS} rows={goalRows(version.goals)} />
      </div>
      <p className={styles.groupName}>{PARAMETERS_LEVELS}</p>
      <ul className={styles.levels} aria-label={PARAMETERS_LEVELS}>
        {levelRows(version.slots).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </details>
  );
}
