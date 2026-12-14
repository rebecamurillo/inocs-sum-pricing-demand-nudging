import { useQueryClient } from '@tanstack/react-query';
import type { KeyboardEvent } from 'react';
import type { InstanceMenuEntry } from '../../domain/city-instance';
import { collapsedCount, latestVersion, menuVersionState, versionTag } from '../../domain/l1-text';
import { instanceDeleteAction, instanceDeleteQuestion } from '../../domain/delete-text';
import {
  NEW_PRICING_VERSION,
  pricingMenuState,
  pricingRowLetter,
  pricingVersionName,
} from '../../domain/pricing-goals-text';
import { PRICING_AND_RUN, firstPricedSlot, menuDayLine } from '../../domain/day-run-text';
import { DAY_VIEW_TITLE } from '../../domain/day-view-text';
import type { PricingVersion } from '../../domain/pricing-version';
import { showcaseHolders } from '../../domain/showcase';
import type { LabRoute } from '../../domain/route';
import { PRICING_VERSIONS_OFF } from '../../domain/run-text';
import { useDeleteActions } from '../hooks/useCityInstances';
import { useShowcaseHold } from '../hooks/useShowcase';
import { useNewPricingVersion } from '../hooks/useNewPricingVersion';
import { useGateways } from '../hooks/gateways';
import { pricingSlotsKey, usePricingList } from '../hooks/usePricingVersions';
import { DeleteConfirm } from './DeleteConfirm';
import styles from './InstanceMenu.module.css';

interface InstanceMenuProps {
  readonly entries: readonly InstanceMenuEntry[];
  /** The version the Lab shows, when it is one the menu lists. */
  readonly open: { readonly instanceId: string; readonly versionId: string } | null;
  /** True while the open version's set-up card (L-1) is the current view. */
  readonly setupCurrent: boolean;
  /** The letter of the pricing version the Lab shows (L-2, S-3 or L-3), when it shows one. */
  readonly currentLetter?: string | null;
  /**
   * Which view of that version is open: its L-2 (`pricing`) marks its row, Results for full day
   * (`day`) and Results per time slot (`result`) mark their child.
   */
  readonly currentKind?: 'pricing' | 'day' | 'result' | null;
  /** The place in line of each queued run, by subject id: 2 is "2nd", the running run being 1st. */
  readonly queued?: ReadonlyMap<string, number>;
  /** The ids of the pricing versions whose result is being simulated again (a queued or running simulation run). */
  readonly simulating?: ReadonlySet<string>;
  readonly onOpenVersion: (instanceId: string, number: number) => void;
  /** Any link of the Lab: a pricing row opens its L-2 or L-3 route. */
  readonly onNavigate: (route: LabRoute) => void;
  /** The whole instance was deleted: leave it. */
  readonly onInstanceDeleted?: (instanceId: string, versionIds: readonly string[]) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/** The pricing versions of every version of the instance: they go with it. */
function pricingTotal(entry: InstanceMenuEntry): number {
  return entry.versions.reduce((sum, version) => sum + version.pricingVersionCount, 0);
}

/** The pricing versions of the open instance version, and "+ New pricing version". */
export const RESULTS_PER_TIME_SLOT = 'Results per time slot';

function PricingRows({
  instance,
  currentLetter,
  currentKind,
  queued,
  simulating,
  onNavigate,
  onKeyDown,
}: {
  instance: { readonly id: string; readonly instanceId: string; readonly number: number };
  currentLetter: string | null;
  currentKind: 'pricing' | 'day' | 'result' | null;
  queued: ReadonlyMap<string, number> | undefined;
  simulating: ReadonlySet<string> | undefined;
  onNavigate: (route: LabRoute) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const list = usePricingList(instance.id);
  const creating = useNewPricingVersion(instance, onNavigate);
  const { pricing } = useGateways();
  const client = useQueryClient();
  const ref = { instanceId: instance.instanceId, version: instance.number };
  /** A version with a result opens Results for full day; any other opens L-2. */
  const open = (version: PricingVersion) => {
    onNavigate({
      kind: version.state === 'result' ? 'day' : 'pricing',
      instance: ref,
      letter: version.letter,
      period: null,
    });
  };
  /** The version's L-2: its goals and day as entered, and its run. */
  const openPricing = (version: PricingVersion) => {
    onNavigate({ kind: 'pricing', instance: ref, letter: version.letter, period: null });
  };
  /** Results per time slot at the version's first priced slot. */
  const openSlot = async (version: PricingVersion) => {
    // Every slot priced: the first slot; else the slots say which is the first priced one.
    const first =
      version.slotsPriced >= version.slotsTotal
        ? (version.slots[0]?.slot ?? null)
        : firstPricedSlot(
            (
              await client.query({
                queryKey: pricingSlotsKey(version.id),
                queryFn: () => pricing.slots(version.id),
                staleTime: 0,
              })
            )?.slots ?? [],
          );
    onNavigate({ kind: 'result', instance: ref, letter: version.letter, period: first });
  };
  return (
    <>
      {(list.data ?? []).map((version) => {
        const letter = pricingRowLetter(version);
        const id = `pricing-row-${version.id}`;
        const isOpen = currentLetter === version.letter;
        // The children of the open version with a result (UX-SPEC § Route, Menu): its L-2,
        // which the row itself does not open, then its two result views.
        const withChildren = isOpen && version.state === 'result';
        return (
          <div key={version.id}>
            <button
              type="button"
              data-menu-item=""
              className={[styles.item, styles.pricingItem].join(' ')}
              // A child marks the L-2, day or result view of a version with a result; a version
              // without a result shows its L-2 at any of its links, so its row stays current there.
              aria-current={isOpen && !withChildren ? 'page' : undefined}
              // The built accessible name, "{name} {letter} {state}"; the day line is the description.
              aria-labelledby={[
                `${id}-name`,
                letter === null ? null : `${id}-letter`,
                `${id}-state`,
              ]
                .filter((part) => part !== null)
                .join(' ')}
              aria-describedby={`${id}-day`}
              onKeyDown={onKeyDown}
              onClick={() => {
                open(version);
              }}
            >
              <span id={`${id}-name`}>{pricingVersionName(version)}</span>{' '}
              {letter !== null && (
                <span id={`${id}-letter`} className={styles.tag}>
                  {letter}
                </span>
              )}{' '}
              <span id={`${id}-state`} className={styles.state} data-state={version.state}>
                {pricingMenuState(
                  version.state,
                  queued?.get(version.id) ?? null,
                  simulating?.has(version.id) ?? false,
                  version,
                )}
              </span>
              <small id={`${id}-day`} className={styles.day}>
                {menuDayLine(version)}
              </small>
            </button>
            {withChildren && (
              <div className={styles.children}>
                <button
                  type="button"
                  data-menu-item=""
                  className={[styles.item, styles.childItem].join(' ')}
                  aria-current={currentKind === 'pricing' ? 'page' : undefined}
                  onKeyDown={onKeyDown}
                  onClick={() => {
                    openPricing(version);
                  }}
                >
                  {PRICING_AND_RUN}
                </button>
                <button
                  type="button"
                  data-menu-item=""
                  className={[styles.item, styles.childItem].join(' ')}
                  aria-current={currentKind === 'day' ? 'page' : undefined}
                  onKeyDown={onKeyDown}
                  onClick={() => {
                    open(version);
                  }}
                >
                  {DAY_VIEW_TITLE}
                </button>
                <button
                  type="button"
                  data-menu-item=""
                  className={[styles.item, styles.childItem].join(' ')}
                  aria-current={currentKind === 'result' ? 'page' : undefined}
                  onKeyDown={onKeyDown}
                  onClick={() => {
                    void openSlot(version);
                  }}
                >
                  {RESULTS_PER_TIME_SLOT}
                </button>
              </div>
            )}
          </div>
        );
      })}
      <button
        type="button"
        data-menu-item=""
        className={styles.item}
        disabled={creating.pending}
        onKeyDown={onKeyDown}
        onClick={creating.start}
      >
        {NEW_PRICING_VERSION}
      </button>
      {creating.error !== null && <p className={styles.caption}>{creating.error}</p>}
    </>
  );
}

/** "Delete…" of an instance row: asks, or says the instance holds the home page's result. */
function InstanceRowDelete({
  entry,
  onInstanceDeleted,
  onKeyDown,
}: {
  entry: InstanceMenuEntry;
  onInstanceDeleted: InstanceMenuProps['onInstanceDeleted'];
  onKeyDown: InstanceMenuProps['onKeyDown'];
}) {
  const deletions = useDeleteActions();
  const hold = useShowcaseHold(
    (showcase) => showcaseHolders(showcase.pricingVersionId).instanceId === entry.id,
  );
  return (
    <DeleteConfirm
      question={instanceDeleteQuestion(
        entry.name,
        entry.versions.map((item) => item.number),
        pricingTotal(entry),
      )}
      action={instanceDeleteAction(entry.name)}
      blockedNote={hold.blockedNote}
      refusalNote={hold.refusalNote}
      remove={() =>
        deletions
          .deleteInstance({ id: entry.id, includingPricingVersions: pricingTotal(entry) > 0 })
          .then(hold.afterAnswer)
      }
      onDeleted={() => {
        const ids = entry.versions.map((item) => item.id);
        onInstanceDeleted?.(entry.id, ids);
        deletions.forget(ids);
      }}
      onMenuKeyDown={onKeyDown}
    />
  );
}

/** The instances under "City instances": the open one expanded, the others with a version count. */
export function InstanceMenu({
  entries,
  open,
  setupCurrent,
  currentLetter = null,
  currentKind = null,
  queued,
  simulating,
  onOpenVersion,
  onNavigate,
  onInstanceDeleted,
  onKeyDown,
}: InstanceMenuProps) {
  if (entries.length === 0) return <p className={styles.hint}>No instance yet</p>;

  return (
    <>
      {entries.map((entry) => {
        if (entry.id !== open?.instanceId) {
          const latest = latestVersion(entry);
          return (
            <button
              key={entry.id}
              type="button"
              data-menu-item=""
              className={styles.item}
              onKeyDown={onKeyDown}
              onClick={() => {
                if (latest !== null) onOpenVersion(entry.id, latest.number);
              }}
            >
              <span aria-hidden="true">▸</span>
              <span>{entry.name}</span>{' '}
              {latest !== null && <span className={styles.tag}>{versionTag(latest.number)}</span>}{' '}
              <span className={styles.state}>{collapsedCount(entry.versions.length)}</span>
            </button>
          );
        }
        return (
          <div key={entry.id}>
            {entry.versions.map((version, at) => (
              <div key={version.id}>
                <div className={styles.row}>
                  <button
                    type="button"
                    data-menu-item=""
                    className={[styles.item, styles.rowItem].join(' ')}
                    onKeyDown={onKeyDown}
                    onClick={() => {
                      onOpenVersion(entry.id, version.number);
                    }}
                  >
                    <span aria-hidden="true">▾</span>
                    <span>{entry.name}</span>{' '}
                    <span className={styles.tag}>{versionTag(version.number)}</span>{' '}
                    <span className={styles.state} data-state={version.state}>
                      {menuVersionState(version.state, queued?.get(version.id) ?? null)}
                    </span>
                  </button>
                  {at === 0 && (
                    <InstanceRowDelete
                      entry={entry}
                      onInstanceDeleted={onInstanceDeleted}
                      onKeyDown={onKeyDown}
                    />
                  )}
                </div>
                {version.id === open.versionId && (
                  <div className={styles.sub}>
                    <button
                      type="button"
                      data-menu-item=""
                      className={styles.item}
                      aria-current={setupCurrent ? 'page' : undefined}
                      onKeyDown={onKeyDown}
                      onClick={() => {
                        onOpenVersion(entry.id, version.number);
                      }}
                    >
                      Instance set-up
                    </button>
                    <p className={styles.caption}>Pricing versions</p>
                    {version.state === 'ready' ? (
                      <PricingRows
                        instance={{ id: version.id, instanceId: entry.id, number: version.number }}
                        currentLetter={currentLetter}
                        currentKind={currentKind}
                        queued={queued}
                        simulating={simulating}
                        onNavigate={onNavigate}
                        onKeyDown={onKeyDown}
                      />
                    ) : (
                      <p className={styles.caption}>{PRICING_VERSIONS_OFF}</p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}
