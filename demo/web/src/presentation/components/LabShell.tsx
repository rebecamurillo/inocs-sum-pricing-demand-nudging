import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  COMPARE_VIEW,
  EMPTY_LAB_VIEW,
  RESULT_VIEW,
  TRAVELLER_VIEW,
  GRIP_STEP,
  MAX_MAP_SHARE,
  MIN_MAP_SHARE,
  clampMapShare,
} from '../../domain/layout';
import { NEW_INSTANCE_ACTION, NO_CITY_DATA } from '../../domain/draft-text';
import { compareBreadcrumb } from '../../domain/comparison-text';
import { breadcrumb } from '../../domain/l1-text';
import { linkedBreadcrumb } from '../../domain/day-view-text';
import { selectedSlot } from '../../domain/day-chart';
import {
  compareSlotOptions,
  lettersPart,
  shownSlot,
  slotDatePart,
  slotOptions,
  type SlotOption,
} from '../../domain/slot-selector';
import { pricingBreadcrumb, pricingVersionName } from '../../domain/pricing-goals-text';
import {
  pricingVersionId,
  type PricingVersion,
  type PricingVersionSlots,
  type PricingVersionState,
} from '../../domain/pricing-version';
import { serialiseRoute, travellerRoute, type LabRoute } from '../../domain/route';
import {
  RUN_A_PRICING_VERSION_FIRST,
  firstFinished,
  travellerCrumb,
  type VersionChoice,
} from '../../domain/traveller';
import { PRICING_VERSIONS_OFF } from '../../domain/run-text';
import {
  instanceLabel,
  missingInstanceVersionLabel,
  missingPricingVersionLabel,
  nothingAtThisLink,
} from '../../domain/unknown-link';
import { useInstanceMenu, useNewInstanceBasis } from '../hooks/useCityInstances';
import { useActiveRuns, useEndedRun } from '../hooks/useRuns';
import { useLabRoute } from '../hooks/useHashRoute';
import { useLayoutPreferences } from '../hooks/useLayoutPreferences';
import {
  useComparison,
  usePricingDay,
  usePricingList,
  usePricingResult,
  usePricingSlots,
  usePricingSlotsOf,
  usePricingVersion,
  useSlotsFollowDay,
} from '../hooks/usePricingVersions';
import { useSystemStatus } from '../hooks/useSystemStatus';
import { useTravellerChoices } from '../hooks/useTrips';
import { MapPane } from '../map/MapPane';
import { MapProvider } from '../map/MapContext';
import { LoadingCard } from './LoadingCard';
import { Footer } from './Footer';
import { CompareView } from './CompareView';
import { DayView } from './DayView';
import { InstanceMenu } from './InstanceMenu';
import { DraftForm } from './DraftForm';
import { InstanceView, type OpenedDraft } from './InstanceView';
import { NewInstanceForm } from './NewInstanceForm';
import { PricingGoalsForm } from './PricingGoalsForm';
import { PricingResultView } from './PricingResultView';
import { PricingRunView } from './PricingRunView';
import { TravellerView } from './TravellerView';
import { RunLine } from './RunLine';
import { SlotSelector } from './SlotSelector';
import styles from './LabShell.module.css';

/** The states of a sealed version whose L-2 is the run's card, not the goals form. */
const SHOWN_AS_RUN: readonly PricingVersionState[] = [
  'queued',
  'running',
  'failed',
  'cancelled',
  'result',
];

const MENU_WIDTH_PX = 264;
const GRIP_WIDTH_PX = 8;

type MenuChoice = 'instances' | 'compare' | 'traveller';

const choiceLabels: Readonly<Record<MenuChoice, string>> = {
  instances: 'City instances',
  compare: 'Compare versions',
  traveller: 'Trip options and prices',
};

const cardTexts: Readonly<Record<MenuChoice, string>> = {
  instances:
    "No city instance yet. Create one from the Geneva data: it prepares the area, the hubs and the travellers' baseline.",
  compare: 'Compare needs two pricing versions of this city instance.',
  traveller: RUN_A_PRICING_VERSION_FIRST,
};

function unknownLinkSentence(
  route: Exclude<LabRoute, { kind: 'lab' }>,
  instanceName: string | null,
  /** The instance version exists: what is missing is the pricing version. */
  versionKnown = false,
): string {
  // The card names the instance when the menu lists it, else the id as the link writes it.
  const name = instanceLabel(instanceName, route.instance.instanceId);
  if (versionKnown && route.kind === 'traveller') {
    return nothingAtThisLink(
      `${name} v${String(route.instance.version)}`,
      missingPricingVersionLabel(route.letter),
    );
  }
  return nothingAtThisLink(name, missingInstanceVersionLabel(route.instance.version));
}

function MenuItem({
  choice,
  current,
  onOpen,
  onKeyDown,
}: {
  choice: MenuChoice;
  current: MenuChoice | null;
  onOpen: (choice: MenuChoice) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  return (
    <button
      type="button"
      data-menu-item=""
      className={styles.item}
      aria-current={current === choice ? 'page' : undefined}
      onKeyDown={onKeyDown}
      onClick={() => {
        onOpen(choice);
      }}
    >
      {choiceLabels[choice]}
    </button>
  );
}

/** A version's slots as the selector reads them: its grid and `is_last`, `priced` from `/slots`. */
function selectorSlots(version: PricingVersion, slots: PricingVersionSlots) {
  const priced = new Map(slots.slots.map((item) => [item.slot, item.priced]));
  return version.slots.map((item) => ({
    slot: item.slot,
    isLast: item.isLast,
    priced: priced.get(item.slot) ?? false,
  }));
}

/** One version's options and date part; nothing until its version and its slots are read. */
function useVersionOptions(
  id: string,
): { readonly datePart: string | null; readonly options: readonly SlotOption[] } | null {
  const version = usePricingVersion(id).data;
  const slots = usePricingSlots(id, false).data;
  if (version == null || slots == null) return null;
  return {
    datePart: slotDatePart(version.day.date),
    options: slotOptions(selectorSlots(version, slots), version.origin),
  };
}

interface SelectorProps {
  readonly period: string | null;
  readonly onChoose: (slot: string) => void;
}

/** Results per time slot: the slot the API answered (its default or its not-priced fallback). */
function ResultSlotSelector({ id, period, onChoose }: SelectorProps & { readonly id: string }) {
  const shown = useVersionOptions(id);
  // The view's own read: one query key, no second fetch.
  const result = usePricingResult(id, period);
  if (shown === null) return null;
  const selected = shownSlot(
    result.data?.slot ?? null,
    period,
    result.isPending || result.isPlaceholderData,
    shown.options,
  );
  return <SlotSelector {...shown} selected={selected} onChoose={onChoose} />;
}

/** Results for full day: the S-3 chart's selected slot, read by the rule the chart reads. */
function DaySlotSelector({ id, period, onChoose }: SelectorProps & { readonly id: string }) {
  const shown = useVersionOptions(id);
  const day = usePricingDay(id).data;
  // The day is polled while a slot runs again; `priced` of its slots follows it.
  useSlotsFollowDay(id, day);
  if (shown === null) return null;
  const selected = day == null ? null : selectedSlot(day.slots, period);
  return <SlotSelector {...shown} selected={selected} onChoose={onChoose} />;
}

/** Compare: the union of the compared versions' slot times, the date part their letters. */
function CompareSlotSelector({
  instanceVersionId,
  letters,
  period,
  onChoose,
}: SelectorProps & { readonly instanceVersionId: string; readonly letters: readonly string[] }) {
  const list = usePricingList(instanceVersionId).data;
  const sorted = [...new Set(letters)].sort();
  const versions = sorted.flatMap((letter) => {
    const found = list?.find((item) => item.letter === letter && item.state === 'result');
    return found === undefined ? [] : [found];
  });
  const slots = usePricingSlotsOf(versions.map((item) => item.id));
  // As the view reads it: two finished versions or more, every letter one of them.
  const canRead = versions.length >= 2 && versions.length === sorted.length;
  const comparison = useComparison(canRead ? instanceVersionId : null, sorted, period);
  if (!canRead || slots.some((item) => item == null)) return null;
  const options = compareSlotOptions(
    versions.map((version, at) => {
      const read = slots[at];
      return {
        origin: version.origin,
        slots: read == null ? [] : selectorSlots(version, read),
      };
    }),
  );
  return (
    <SlotSelector
      datePart={lettersPart(sorted)}
      options={options}
      selected={shownSlot(
        comparison.data?.slot ?? null,
        period,
        comparison.isPending || comparison.isPlaceholderData,
        options,
      )}
      onChoose={onChoose}
    />
  );
}

/** The empty card's primary: disabled, with the reason, while no city data is imported. */
function NewInstanceAction({ onNew }: { onNew: () => void }) {
  const basis = useNewInstanceBasis();
  const noCityData = basis.data?.dataset === null;
  return (
    <>
      {noCityData && <p className={styles.cardText}>{NO_CITY_DATA}</p>}
      <button
        type="button"
        className={styles.primary}
        disabled={basis.data?.dataset == null}
        onClick={onNew}
      >
        {NEW_INSTANCE_ACTION}
      </button>
    </>
  );
}

export function LabShell() {
  const { route, navigate, replace } = useLabRoute();
  const layout = useLayoutPreferences();
  const [choice, setChoice] = useState<MenuChoice>('instances');
  // The new-instance form before its `POST` is a state of `#/lab`; it ends with any other link.
  const [creating, setCreating] = useState(false);
  // L-4's off state before there is a compare route: held for one instance version, as `creating` is.
  const [compareFor, setCompareFor] = useState<string | null>(null);
  // The sentence a draft opens with when the instance already had it: (draft id, sentence).
  const [notice, setNotice] = useState<{ versionId: string; message: string } | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  // The poll runs for the views that come; the shell renders nothing from it yet.
  useSystemStatus();

  const menu = useInstanceMenu();
  const { runs: activeRuns } = useActiveRuns();
  const entries = menu.data ?? [];
  // Reset on a change of link, not on the render that follows "+ New": its hash change is
  // still to come when "+ New" is clicked on another link.
  const [seenRoute, setSeenRoute] = useState(route);
  if (seenRoute !== route) {
    setSeenRoute(route);
    if (route.kind !== 'lab') setCreating(false);
    setCompareFor(null);
  }

  const { menuOpen, mapShown, advancedView, largeText } = layout.preferences;

  // An instance link is a view only when the menu lists that version; every other link is unknown.
  const linkedRoute =
    route.kind === 'instance' ||
    route.kind === 'pricing' ||
    route.kind === 'result' ||
    route.kind === 'day' ||
    route.kind === 'compare' ||
    route.kind === 'traveller'
      ? route
      : null;
  const linkedEntry =
    linkedRoute === null
      ? undefined
      : entries.find((entry) => entry.id === linkedRoute.instance.instanceId);
  const linkedVersion =
    linkedRoute === null
      ? undefined
      : linkedEntry?.versions.find((version) => version.number === linkedRoute.instance.version);
  // L-2, S-3, and L-3 of a version without a result, have no map: the pane and its grip go, the
  // stored preference stays.
  const pricingRoute =
    route.kind === 'pricing' || route.kind === 'result' || route.kind === 'day' ? route : null;
  const pricingOpen = usePricingVersion(
    pricingRoute !== null && linkedVersion !== undefined
      ? pricingVersionId(linkedVersion.id, pricingRoute.letter)
      : null,
  ).data;
  // L-2 of a version that was run is S-2 in every state, its ended day included: the end of a
  // run never leaves it, and a reload keeps it.
  const showsRunCard =
    route.kind === 'pricing' && pricingOpen != null && SHOWN_AS_RUN.includes(pricingOpen.state);
  // L-5 is no view of one instance version: it has no open version, its card names its own.
  const travelling = route.kind === 'traveller';
  const openVersion =
    !travelling && linkedEntry !== undefined && linkedVersion !== undefined
      ? { instanceId: linkedEntry.id, versionId: linkedVersion.id }
      : null;
  // A link naming an instance version waits for the menu; only an answered menu says it is unknown.
  const menuPending = linkedRoute !== null && menu.isPending;
  const menuFailed = linkedRoute !== null && menu.isError;
  // L-5: the finished versions, and what the link names among them.
  const finishedChoices = useTravellerChoices();
  const choices = finishedChoices.data ?? [];
  const travellerLetterKnown =
    route.kind === 'traveller' &&
    linkedVersion?.pricingVersionLetters.includes(route.letter) === true;
  const travellerChoice =
    route.kind === 'traveller'
      ? choices.find(
          (item) =>
            item.instanceId === route.instance.instanceId &&
            item.number === route.instance.version &&
            item.letter === route.letter,
        )
      : undefined;
  const travellerFirst = firstFinished(choices);
  // A version that exists but is not finished: its link is replaced by the first finished one.
  const travellerRedirect =
    travelling &&
    travellerLetterKnown &&
    travellerChoice === undefined &&
    finishedChoices.data !== undefined
      ? travellerFirst
      : null;
  const travellerOff =
    travelling &&
    travellerLetterKnown &&
    travellerChoice === undefined &&
    finishedChoices.data !== undefined &&
    travellerFirst === null;
  const travellerShown = travellerChoice !== undefined;
  const redirectTo = travellerRedirect?.id ?? null;
  useEffect(() => {
    if (travellerRedirect === null) return;
    replace(
      travellerRoute(
        { instanceId: travellerRedirect.instanceId, version: travellerRedirect.number },
        travellerRedirect.letter,
        null,
      ),
    );
    // Once per target: the route that replaces this one is read again by the next render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [redirectTo, route]);
  const unknownLink =
    route.kind === 'lab' ||
    openVersion !== null ||
    menuPending ||
    menuFailed ||
    (travelling && travellerLetterKnown)
      ? null
      : route;
  const resultMap =
    route.kind === 'result' &&
    openVersion !== null &&
    linkedVersion?.state === 'ready' &&
    pricingOpen?.state === 'result';
  const compareShown =
    openVersion !== null && (route.kind === 'compare' || compareFor === openVersion.versionId);
  const noMap = pricingRoute !== null && openVersion !== null && !resultMap && !compareShown;
  // L-3 keeps its own share of the work area, L-1 and the empty Lab theirs.
  const shareKey = compareShown
    ? COMPARE_VIEW
    : resultMap
      ? RESULT_VIEW
      : travellerShown
        ? TRAVELLER_VIEW
        : EMPTY_LAB_VIEW;
  const mapShare = layout.mapShare(shareKey);
  const current: MenuChoice | null =
    openVersion !== null
      ? compareShown
        ? 'compare'
        : null
      : travelling && unknownLink === null
        ? 'traveller'
        : unknownLink === null && !menuPending && !menuFailed
          ? choice
          : 'instances';
  // The empty Lab: the card of City instances, with no instance listed.
  const emptyLab =
    menu.data !== undefined &&
    entries.length === 0 &&
    unknownLink === null &&
    current === 'instances';
  const queuedPlaces = new Map(
    activeRuns.flatMap((run) =>
      run.state === 'queued' && run.queuePosition !== null
        ? [[run.subject.id, run.queuePosition + 1] as const]
        : [],
    ),
  );
  // A stored version whose result is simulated again: a simulation run, queued or running.
  const simulatingIds = new Set(
    activeRuns.filter((run) => run.kind === 'simulation').map((run) => run.subject.id),
  );
  // Held here, not in the run line: the line is unmounted while the menu is closed.
  const openPricingId =
    pricingRoute !== null && openVersion !== null
      ? pricingVersionId(openVersion.versionId, pricingRoute.letter)
      : null;
  const endedRun = useEndedRun([openVersion?.versionId ?? null, openPricingId]);

  // The slot selector of the top bar: on Results for full day, Results per time slot and Compare
  // of a built instance version, never on L-1, L-2, the traveller view or Home. It writes the
  // route's `period` through `navigate`, so reload and back keep the slot.
  const chooseSlot = (slot: string) => {
    if (route.kind === 'day' || route.kind === 'result' || route.kind === 'compare') {
      navigate({ ...route, period: slot });
    }
  };
  const slotSelector =
    openVersion === null || linkedVersion?.state !== 'ready' ? null : compareShown ? (
      route.kind === 'compare' ? (
        <CompareSlotSelector
          instanceVersionId={openVersion.versionId}
          letters={route.letters}
          period={route.period}
          onChoose={chooseSlot}
        />
      ) : null
    ) : openPricingId !== null && pricingOpen?.state === 'result' ? (
      route.kind === 'result' ? (
        <ResultSlotSelector id={openPricingId} period={route.period} onChoose={chooseSlot} />
      ) : route.kind === 'day' ? (
        <DaySlotSelector id={openPricingId} period={route.period} onChoose={chooseSlot} />
      ) : null
    ) : null;

  const openDay = (instanceId: string, number: number, letter: string) => {
    setCreating(false);
    setCompareFor(null);
    navigate({ kind: 'day', instance: { instanceId, version: number }, letter, period: null });
  };

  const openVersionRow = (instanceId: string, number: number) => {
    setCreating(false);
    // L-4's off state ends here even when the link stays the same (no route change clears it).
    setCompareFor(null);
    navigate({ kind: 'instance', instance: { instanceId, version: number }, period: null });
  };

  const openDraft = ({ instanceId, number, message }: OpenedDraft) => {
    setNotice(message === null ? null : { versionId: `${instanceId}.v${String(number)}`, message });
    navigate({ kind: 'instance', instance: { instanceId, version: number }, period: null });
  };

  const startNew = () => {
    setCreating(true);
    if (route.kind !== 'lab') navigate({ kind: 'lab', period: null });
  };

  const open = (next: MenuChoice) => {
    setCreating(false);
    if (next === 'compare' && openVersion !== null) {
      // With an instance version open, L-4 opens for it: its route, or the off state in place.
      setCompareFor(openVersion.versionId);
      return;
    }
    if (next === 'traveller' && finishedChoices.data === undefined) {
      // A click before the finished versions are read waits for them, rather than reading as
      // "no finished version".
      void finishedChoices.refetch().then((read) => {
        openTraveller(read.data ?? []);
      });
      return;
    }
    if (next === 'traveller') {
      openTraveller(choices);
      return;
    }
    setChoice(next);
    if (route.kind !== 'lab') navigate({ kind: 'lab', period: null });
  };

  const openTraveller = (finished: readonly VersionChoice[]) => {
    // The version of the current link when it is finished, else the first finished one.
    const sameVersion =
      route.kind === 'pricing' ||
      route.kind === 'result' ||
      route.kind === 'day' ||
      route.kind === 'traveller'
        ? finished.find(
            (item) =>
              item.instanceId === route.instance.instanceId &&
              item.number === route.instance.version &&
              item.letter === route.letter,
          )
        : undefined;
    const target = sameVersion ?? firstFinished(finished);
    if (target !== null) {
      navigate(
        travellerRoute(
          { instanceId: target.instanceId, version: target.number },
          target.letter,
          null,
        ),
      );
      return;
    }
    setChoice('traveller');
    if (route.kind !== 'lab') navigate({ kind: 'lab', period: null });
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = Array.from(
      navRef.current?.querySelectorAll<HTMLElement>('[data-menu-item]') ?? [],
    );
    const at = items.findIndex((item) => item === document.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = items[(at + step + items.length) % items.length];
    event.preventDefault();
    next?.focus();
  };

  const setShare = (share: number) => {
    layout.setMapShare(shareKey, share);
  };

  const onGripKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The map is on the right: ← widens it, → narrows it.
    if (event.key === 'ArrowLeft') setShare(mapShare + GRIP_STEP);
    else if (event.key === 'ArrowRight') setShare(mapShare - GRIP_STEP);
    else return;
    event.preventDefault();
  };

  const onGripPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const body = bodyRef.current;
    if (body === null || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = body.getBoundingClientRect();
    const left = box.left + (menuOpen ? MENU_WIDTH_PX : 0);
    const width = box.right - left;
    if (width <= 0) return;
    setShare(clampMapShare(((box.right - event.clientX) / width) * 100));
  };

  const menuWidth = menuOpen ? `${String(MENU_WIDTH_PX)}px` : '0px';
  const mapVisible = mapShown && !noMap;
  const gripWidth = mapVisible ? `${String(GRIP_WIDTH_PX)}px` : '0px';
  const mapWidth = mapVisible ? `calc((100% - ${menuWidth}) * ${String(mapShare / 100)})` : '0px';

  return (
    <div className={styles.shell}>
      <MapProvider>
        <div
          ref={bodyRef}
          className={styles.body}
          style={{
            gridTemplateColumns: `${menuWidth} minmax(0, 1fr) ${gripWidth} ${mapWidth}`,
          }}
        >
          {menuOpen && (
            <aside className={styles.menu} aria-label="Menu">
              <div className={styles.brand}>
                <span className={styles.logo} aria-hidden="true" />
                <span className={styles.brandName}>SUM</span>
                <span className={styles.brandTitle}>Dynamic pricing · Lab</span>
                <a href="#/" className={styles.homeLink}>
                  ← Home
                </a>
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label="Hide the menu"
                  onClick={() => {
                    layout.setMenuOpen(false);
                  }}
                >
                  «
                </button>
              </div>
              <nav ref={navRef} className={styles.nav}>
                <p className={styles.section}>Operator view</p>
                <div className={styles.headRow}>
                  <MenuItem
                    choice="instances"
                    current={current}
                    onOpen={open}
                    onKeyDown={onMenuKeyDown}
                  />
                  <button
                    type="button"
                    data-menu-item=""
                    className={styles.newButton}
                    onKeyDown={onMenuKeyDown}
                    onClick={startNew}
                  >
                    + New
                  </button>
                </div>
                {/* "No instance yet" only once the menu has answered with an empty list. */}
                {menu.data !== undefined && (
                  <InstanceMenu
                    entries={entries}
                    open={openVersion}
                    setupCurrent={
                      openVersion !== null && route.kind === 'instance' && !compareShown
                    }
                    currentLetter={compareShown ? null : (pricingRoute?.letter ?? null)}
                    currentKind={compareShown ? null : (pricingRoute?.kind ?? null)}
                    queued={queuedPlaces}
                    simulating={simulatingIds}
                    onOpenVersion={openVersionRow}
                    onNavigate={(next) => {
                      setCompareFor(null);
                      navigate(next);
                    }}
                    onInstanceDeleted={() => {
                      setCreating(false);
                      navigate({ kind: 'lab', period: null });
                    }}
                    onKeyDown={onMenuKeyDown}
                  />
                )}
                <MenuItem
                  choice="compare"
                  current={current}
                  onOpen={open}
                  onKeyDown={onMenuKeyDown}
                />
                <p className={styles.section}>Traveller view</p>
                <MenuItem
                  choice="traveller"
                  current={current}
                  onOpen={open}
                  onKeyDown={onMenuKeyDown}
                />
              </nav>
              <div className={styles.foot}>
                <button
                  type="button"
                  role="switch"
                  aria-checked={advancedView}
                  className={styles.switch}
                  onClick={() => {
                    layout.setAdvancedView(!advancedView);
                  }}
                >
                  <span className={styles.track} aria-hidden="true" />
                  Advanced view
                </button>
                <RunLine
                  className={styles.runLine}
                  entries={entries}
                  openVersionId={openVersion?.versionId ?? null}
                  openPricingId={openPricingId}
                  onOpen={openVersionRow}
                  onOpenDay={openDay}
                  tracker={endedRun}
                />
              </div>
            </aside>
          )}

          <header className={styles.topBar}>
            {!menuOpen && (
              <button
                type="button"
                className={styles.barButton}
                onClick={() => {
                  layout.setMenuOpen(true);
                }}
              >
                ☰ Menu
              </button>
            )}
            <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
              {linkedEntry !== undefined && linkedVersion !== undefined && openVersion !== null
                ? compareShown
                  ? compareBreadcrumb(linkedEntry.name, linkedVersion.number)
                  : pricingRoute === null
                    ? breadcrumb(linkedEntry.name, linkedVersion.number)
                    : (() => {
                        const name =
                          pricingOpen === undefined || pricingOpen === null
                            ? `Version ${pricingRoute.letter}`
                            : pricingVersionName(pricingOpen);
                        const view =
                          pricingRoute.kind === 'day'
                            ? 'day'
                            : pricingRoute.kind === 'result' && pricingOpen?.state === 'result'
                              ? 'result'
                              : null;
                        if (view === null) {
                          return pricingBreadcrumb(linkedEntry.name, linkedVersion.number, name);
                        }
                        // The version's name opens its pricing goals and run (L-2), from either view.
                        const parts = linkedBreadcrumb(
                          linkedEntry.name,
                          linkedVersion.number,
                          name,
                          view,
                        );
                        return (
                          <>
                            {parts.before}
                            <a
                              className={styles.crumbLink}
                              href={serialiseRoute({
                                ...pricingRoute,
                                kind: 'pricing',
                                period: null,
                              })}
                            >
                              {parts.name}
                            </a>
                            {parts.after}
                          </>
                        );
                      })()
                : travellerChoice !== undefined
                  ? travellerCrumb(travellerChoice.letter, travellerChoice.date)
                  : choiceLabels[current ?? 'instances']}
            </nav>
            {slotSelector}
            <span className={styles.spacer} />
            {!noMap && (
              <button
                type="button"
                className={styles.barButton}
                onClick={() => {
                  layout.setMapShown(!mapShown);
                }}
              >
                {mapShown ? 'Hide map' : 'Show map'}
              </button>
            )}
            <button
              type="button"
              className={styles.barButton}
              aria-pressed={largeText}
              aria-label="Larger text for a projector"
              onClick={() => {
                layout.setLargeText(!largeText);
              }}
            >
              Aa
            </button>
          </header>

          <main className={styles.card}>
            {openVersion !== null ? (
              // Keyed by version: rows shown on the map and the open table go with the version.
              compareShown ? (
                linkedVersion?.state !== 'ready' ? (
                  <p className={styles.cardText}>{cardTexts.compare}</p>
                ) : (
                  <CompareView
                    key={openVersion.versionId}
                    instanceVersionId={openVersion.versionId}
                    instanceId={openVersion.instanceId}
                    number={linkedVersion.number}
                    letters={route.kind === 'compare' ? route.letters : null}
                    period={route.period}
                    advancedView={advancedView}
                    onAdvancedView={layout.setAdvancedView}
                    onNavigate={navigate}
                    onReplace={replace}
                  />
                )
              ) : pricingRoute !== null ? (
                linkedVersion?.state !== 'ready' ? (
                  <p className={styles.cardText}>{PRICING_VERSIONS_OFF}</p>
                ) : pricingRoute.kind === 'pricing' ? (
                  showsRunCard ? (
                    <PricingRunView
                      key={`${openVersion.versionId}.${pricingRoute.letter}`}
                      instanceVersionId={openVersion.versionId}
                      instanceId={openVersion.instanceId}
                      number={linkedVersion.number}
                      letter={pricingRoute.letter}
                      advancedView={advancedView}
                      onNavigate={navigate}
                    />
                  ) : (
                    <PricingGoalsForm
                      key={`${openVersion.versionId}.${pricingRoute.letter}`}
                      instanceVersionId={openVersion.versionId}
                      instanceId={openVersion.instanceId}
                      number={linkedVersion.number}
                      letter={pricingRoute.letter}
                      advancedView={advancedView}
                      onNavigate={navigate}
                    />
                  )
                ) : pricingRoute.kind === 'day' && pricingOpen?.state === 'result' ? (
                  <DayView
                    key={`${openVersion.versionId}.${pricingRoute.letter}`}
                    instanceVersionId={openVersion.versionId}
                    instanceId={openVersion.instanceId}
                    number={linkedVersion.number}
                    letter={pricingRoute.letter}
                    advancedView={advancedView}
                    period={route.period}
                    onNavigate={navigate}
                    onReplace={replace}
                    onCompareOff={() => {
                      setCompareFor(openVersion.versionId);
                    }}
                  />
                ) : pricingRoute.kind === 'result' && pricingOpen?.state === 'result' ? (
                  <PricingResultView
                    key={`${openVersion.versionId}.${pricingRoute.letter}`}
                    instanceVersionId={openVersion.versionId}
                    instanceId={openVersion.instanceId}
                    number={linkedVersion.number}
                    letter={pricingRoute.letter}
                    advancedView={advancedView}
                    period={route.period}
                    onNavigate={navigate}
                    onCompareOff={() => {
                      setCompareFor(openVersion.versionId);
                    }}
                  />
                ) : pricingOpen?.state === 'draft' ? (
                  <PricingGoalsForm
                    key={`${openVersion.versionId}.${pricingRoute.letter}`}
                    instanceVersionId={openVersion.versionId}
                    instanceId={openVersion.instanceId}
                    number={linkedVersion.number}
                    letter={pricingRoute.letter}
                    advancedView={advancedView}
                    onNavigate={navigate}
                  />
                ) : (
                  // Queued, running, failed, cancelled, still loading or unknown: the L-2 run card.
                  <PricingRunView
                    key={`${openVersion.versionId}.${pricingRoute.letter}`}
                    instanceVersionId={openVersion.versionId}
                    instanceId={openVersion.instanceId}
                    number={linkedVersion.number}
                    letter={pricingRoute.letter}
                    advancedView={advancedView}
                    onNavigate={navigate}
                  />
                )
              ) : linkedVersion?.status === 'draft' ? (
                <DraftForm
                  key={openVersion.versionId}
                  versionId={openVersion.versionId}
                  advancedView={advancedView}
                  onNavigate={navigate}
                  notice={notice?.versionId === openVersion.versionId ? notice.message : null}
                />
              ) : (
                <InstanceView
                  key={openVersion.versionId}
                  versionId={openVersion.versionId}
                  advancedView={advancedView}
                  onOpenDraft={openDraft}
                  onNavigate={navigate}
                />
              )
            ) : creating ? (
              <NewInstanceForm onNavigate={navigate} />
            ) : travellerChoice !== undefined ? (
              <TravellerView
                choices={choices}
                choice={travellerChoice}
                period={route.period}
                onNavigate={navigate}
              />
            ) : menuPending || (travelling && travellerLetterKnown && !travellerOff) ? (
              <LoadingCard />
            ) : menuFailed ? (
              <p className={styles.error}>
                The city instance could not be read: {menu.error.message}
              </p>
            ) : (
              <>
                <p className={styles.cardText}>
                  {unknownLink === null
                    ? cardTexts[travellerOff ? 'traveller' : (current ?? 'instances')]
                    : unknownLinkSentence(
                        unknownLink,
                        linkedEntry?.name ?? null,
                        travelling && linkedVersion !== undefined,
                      )}
                </p>
                {emptyLab && <NewInstanceAction onNew={startNew} />}
              </>
            )}
          </main>

          {mapVisible && (
            <>
              {/* A focusable separator is a widget (WAI-ARIA window splitter); the rules do not know it. */}
              {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Drag to make the map wider or narrower"
                aria-valuemin={MIN_MAP_SHARE}
                aria-valuemax={MAX_MAP_SHARE}
                aria-valuenow={mapShare}
                tabIndex={0}
                className={styles.grip}
                onKeyDown={onGripKeyDown}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={onGripPointerMove}
              />
              {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
            </>
          )}

          {/* Hiding the map hides the pane; the map instance stays mounted. */}
          <MapPane shown={mapVisible} datasetId={linkedEntry?.datasetId ?? null} />
        </div>
      </MapProvider>
      <Footer />
    </div>
  );
}
