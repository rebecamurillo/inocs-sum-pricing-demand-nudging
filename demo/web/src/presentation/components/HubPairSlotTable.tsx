import { useMemo, useState } from 'react';
import {
  HUB_PAIR_SLOT_LOADING,
  HUB_PAIR_SLOT_TABLE_NAME,
  hubPairSlotError,
  hubPairSlotHeadings,
  hubPairSlotRows,
  type HubPairSlotColumn,
  type HubPairSlotPrices,
} from '../../domain/hub-pair-slot-table';
import { nextSort, sortRows, type SortState } from '../../domain/hub-pair-table';
import styles from './HubPairTable.module.css';

/** What the panel shows: the prices once read, or the state of their one read. */
export type HubPairSlotState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly reason: string }
  | { readonly kind: 'ready'; readonly prices: HubPairSlotPrices };

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const;

/**
 * The hub pair × slot table of Results for full day (Advanced view): one row per hub pair, one
 * column per slot, the mean bike price in each cell; sortable by the row label and by each slot.
 * A table, no chart (ARCHITECTURE.md § 10.1, F-63); styled by L-3's hub-pair table.
 */
export function HubPairSlotTable({
  id,
  state,
}: {
  readonly id: string;
  readonly state: HubPairSlotState;
}) {
  const [sort, setSort] = useState<SortState<HubPairSlotColumn> | null>(null);
  const prices = state.kind === 'ready' ? state.prices : null;
  const rows = useMemo(() => {
    if (prices === null) return [];
    const built = hubPairSlotRows(prices);
    return sort === null ? built : sortRows(built, sort.column, sort.direction);
  }, [prices, sort]);

  if (state.kind === 'loading') {
    return (
      <p id={id} className={styles.caption} role="status">
        {HUB_PAIR_SLOT_LOADING}
      </p>
    );
  }
  if (state.kind === 'error') {
    return (
      <p id={id} className={styles.caption} role="alert">
        {hubPairSlotError(state.reason)}
      </p>
    );
  }

  return (
    <div id={id} className={styles.block}>
      <div className={styles.wrapper}>
        <table className={styles.table} aria-label={HUB_PAIR_SLOT_TABLE_NAME}>
          <thead>
            <tr>
              {hubPairSlotHeadings(state.prices).map((heading) => (
                <th
                  key={heading.column}
                  scope="col"
                  aria-sort={
                    sort !== null && sort.column === heading.column
                      ? ARIA_SORT[sort.direction]
                      : 'none'
                  }
                >
                  <button
                    type="button"
                    className={styles.sortButton}
                    onClick={() => {
                      setSort((current) => nextSort(current, heading.column));
                    }}
                  >
                    {heading.text}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td>{row.label}</td>
                {row.cells.map((item) => (
                  <td key={item.slot} className={styles.number}>
                    {item.text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
