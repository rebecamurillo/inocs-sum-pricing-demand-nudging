import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { PlayLoadFailed } from '../../application/errors';
import { loadPlayBundle, loadPlayFile } from '../../application/use-cases/load-play-bundle';
import type {
  PlayCore,
  PlayFileName,
  PlayGeometry,
  PlayIndexEntry,
  PlayLazyFile,
  PlayPairsRecord,
} from '../../domain/play-bundle';
import { scenarioPartner } from '../../domain/play-compare';
import {
  EMPTY_PROGRESS,
  changeDecision,
  reach as reachStep,
  switchProgress,
  type PlayLang,
  type PlayPrefs,
  type PlayProgress,
} from '../../domain/play-progress';
import type { PlayLoadState } from '../../domain/play-states';
import { countForm, type CountForms, type MoneyText } from '../../domain/play-text';
import { en, type PlayText } from './i18n/en';
import { fr } from './i18n/fr';
import { usePlayGateways } from './PlayGateways';

const DICTIONARIES: Readonly<Record<PlayLang, PlayText>> = { en, fr };

// The thousands separator is a no-break space in French, so it is not a dictionary string.
const THOUSANDS: Readonly<Record<PlayLang, string>> = { en: ',', fr: '\u00a0' };

// French writes zero in the singular ("0 trajet"), English in the plural ("0 trips").
const ZERO_IS_SINGULAR: Readonly<Record<PlayLang, boolean>> = { en: false, fr: true };

// The bundle never changes during a visit: read once, never again on focus or reconnect.
const ONCE = {
  staleTime: Infinity,
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const;

// The core of the index default, or of one bundle by its id (the scenario switch).
const coreKey = (bundleId: string | null) => ['play', 'core', bundleId ?? 'default'] as const;
const fileKey = (bundleId: string, name: PlayFileName) => ['play', 'file', bundleId, name] as const;

function fileOf(error: unknown, fallback: string): string {
  return error instanceof PlayLoadFailed ? error.file : fallback;
}

export interface PlayContextValue {
  /** The four first-paint files of the bundle on screen (the index default on arrival). */
  readonly core: PlayLoadState<PlayCore>;
  /** The lazy files that failed since the last Try again. */
  readonly fileFailures: readonly string[];
  /** Loads again every file that failed. */
  readonly retry: () => void;
  readonly reportFileFailure: (name: PlayFileName) => void;
  readonly t: PlayText;
  /** How prices and counts are written in the language on screen. */
  readonly money: MoneyText;
  /** A sentence in the form its count takes in the language on screen ("1 trip", "2 trips"). */
  readonly byCount: (count: number | null, forms: CountForms) => string;
  readonly lang: PlayLang;
  readonly setLang: (lang: PlayLang) => void;
  readonly largeText: boolean;
  readonly toggleLargeText: () => void;
  /** The progress in the bundle on screen (empty until the core is loaded). */
  readonly progress: PlayProgress;
  readonly reach: (step: number) => void;
  /**
   * Keeps the option chosen for a decision of the board. A changed decision clears the 08:00
   * pick and every answer given after S-4, and brings the furthest step back to S-5.
   */
  readonly setDecision: (id: string, option: string) => void;
  /** Keeps an answer to a prediction (`p1` …). */
  readonly setPrediction: (key: string, value: number | string) => void;
  /**
   * Keeps what the visitor took at the traveller stop (S-5): a bike trip by its `trip_key`, or
   * the mode taken instead of the bike (`DECLINED_PICK`).
   */
  readonly setPick: (tripKey: string) => void;
  /** "Play again" (S-7) and "Start again" (S-2): the progress goes, the language and Aa stay. */
  readonly playAgain: () => void;
  /** The bundle of the other scenario that pairs with the one on screen, else `null` (AC-10). */
  readonly partner: PlayIndexEntry | null;
  /**
   * The switch on S-5 and S-6: the progress is copied into the partner's key, the furthest step
   * at least `step`, and the partner is put on screen once its core is loaded.
   */
  readonly switchScenario: (step: number) => void;
  /** S-7's "Play again with an integrated ticket": that bundle's progress goes, it is put on screen. */
  readonly playAgainIn: (bundleId: string) => void;
}

const PlayContext = createContext<PlayContextValue | null>(null);

/** Play's state for the screens below: the bundle, the progress, the language and Aa. */
export function PlayProvider({ children }: { children: ReactNode }) {
  const { bundle, progress: store } = usePlayGateways();
  const client = useQueryClient();

  // The bundle on screen for this visit: `null` is the index default; a reload opens it again.
  const [onScreen, setOnScreen] = useState<string | null>(null);
  const coreQuery = useQuery({
    queryKey: coreKey(onScreen),
    queryFn: () => loadPlayBundle(bundle, onScreen ?? undefined),
    ...ONCE,
  });
  const core: PlayLoadState<PlayCore> = coreQuery.isSuccess
    ? { kind: 'ready', value: coreQuery.data }
    : coreQuery.isError
      ? { kind: 'failed', files: [fileOf(coreQuery.error, 'index.json')] }
      : { kind: 'loading' };
  const loaded = coreQuery.data;
  const bundleId = loaded?.indexEntry.id ?? null;
  const partner = loaded === undefined ? null : scenarioPartner(loaded.bundles, loaded.indexEntry);

  // Read once per bundle; unreadable or foreign progress is removed by the store (AC11).
  const storedProgress = useMemo(
    () =>
      loaded === undefined ? null : store.loadProgress(loaded.indexEntry.id, loaded.manifest.board),
    [loaded, store],
  );
  // The progress changed in this visit, per bundle: a switch back finds the bundle left as it was.
  const [changed, setChanged] = useState<Readonly<Record<string, PlayProgress>>>({});
  const progress =
    bundleId !== null && Object.hasOwn(changed, bundleId)
      ? (changed[bundleId] ?? EMPTY_PROGRESS)
      : (storedProgress ?? EMPTY_PROGRESS);
  // Several changes in one event (a choice, then reach) build on each other, not on the render's.
  const latest = useRef(progress);
  useEffect(() => {
    latest.current = progress;
  }, [progress]);

  const [prefs, setPrefs] = useState<PlayPrefs>(() => store.loadPrefs());
  const [fileFailures, setFileFailures] = useState<readonly string[]>([]);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = prefs.lang;
    return () => {
      // The Lab is in English; Home sets its own language (useHomePlay).
      root.lang = 'en';
    };
  }, [prefs.lang]);

  const changePrefs = useCallback(
    (next: PlayPrefs) => {
      setPrefs(next);
      store.savePrefs(next);
    },
    [store],
  );

  const changeProgress = useCallback(
    (change: (current: PlayProgress) => PlayProgress) => {
      if (bundleId === null) return;
      const current = latest.current;
      const next = change(current);
      if (next === current) return;
      latest.current = next;
      setChanged((all) => ({ ...all, [bundleId]: next }));
      store.saveProgress(bundleId, next);
    },
    [bundleId, store],
  );

  // Puts a bundle on screen once its core is in the query cache, so the shell does not pass
  // through "loading". Loaded or failed, the bundle goes on screen: a failed core is the query's
  // error there, and the shell shows its failure card with Try again.
  const show = useCallback(
    (target: string, progressThere: PlayProgress) => {
      const swap = () => {
        latest.current = progressThere;
        setOnScreen(target);
      };
      client
        .query({
          queryKey: coreKey(target),
          queryFn: () => loadPlayBundle(bundle, target),
          ...ONCE,
        })
        .then(swap, swap);
    },
    [bundle, client],
  );

  const reportFileFailure = useCallback((name: PlayFileName) => {
    setFileFailures((current) => (current.includes(name) ? current : [...current, name]));
  }, []);

  const retry = useCallback(() => {
    if (coreQuery.isError) void coreQuery.refetch();
    if (bundleId !== null) {
      for (const name of fileFailures) {
        void client.resetQueries({ queryKey: fileKey(bundleId, name as PlayFileName) });
      }
    }
    setFileFailures([]);
  }, [bundleId, client, coreQuery, fileFailures]);

  const value: PlayContextValue = {
    core,
    fileFailures,
    retry,
    reportFileFailure,
    t: DICTIONARIES[prefs.lang],
    money: { decimal: DICTIONARIES[prefs.lang].city.decimal, thousands: THOUSANDS[prefs.lang] },
    byCount: (count, forms) => countForm(count, forms, ZERO_IS_SINGULAR[prefs.lang]),
    lang: prefs.lang,
    setLang: (lang) => {
      changePrefs({ ...prefs, lang });
    },
    largeText: prefs.largeText,
    toggleLargeText: () => {
      changePrefs({ ...prefs, largeText: !prefs.largeText });
    },
    progress,
    reach: (step) => {
      changeProgress((current) => reachStep(current, step));
    },
    setDecision: (id, option) => {
      // The pick and the answers given after S-4 belong to the day that was played (p3 F1).
      changeProgress((current) => changeDecision(current, id, option));
    },
    setPrediction: (key, answer) => {
      changeProgress((current) =>
        current.predictions[key] === answer
          ? current
          : { ...current, predictions: { ...current.predictions, [key]: answer } },
      );
    },
    setPick: (tripKey) => {
      changeProgress((current) =>
        current.pick0800 === tripKey ? current : { ...current, pick0800: tripKey },
      );
    },
    playAgain: () => {
      if (bundleId === null) return;
      store.clearProgress(bundleId);
      latest.current = EMPTY_PROGRESS;
      setChanged((all) => ({ ...all, [bundleId]: EMPTY_PROGRESS }));
    },
    partner,
    switchScenario: (step) => {
      if (partner === null) return;
      const target = partner.id;
      // Written under the partner's key only; the bundle left keeps its own progress.
      const next = switchProgress(latest.current, step);
      store.saveProgress(target, next);
      setChanged((all) => ({ ...all, [target]: next }));
      show(target, next);
    },
    playAgainIn: (target) => {
      store.clearProgress(target);
      setChanged((all) => ({ ...all, [target]: EMPTY_PROGRESS }));
      show(target, EMPTY_PROGRESS);
    },
  };

  return <PlayContext.Provider value={value}>{children}</PlayContext.Provider>;
}

export function usePlay(): PlayContextValue {
  const play = useContext(PlayContext);
  if (play === null) throw new Error('usePlay must be called below a PlayProvider.');
  return play;
}

/**
 * The core of the partner bundle (`partner`), loaded once while a screen that offers the switch
 * is open, so that the switch can read its board; `null` until loaded, or when it fails (the
 * switch is then not offered).
 */
export function usePartnerCore(): PlayCore | null {
  const { bundle } = usePlayGateways();
  const { partner } = usePlay();
  const target = partner?.id ?? null;
  const query = useQuery({
    queryKey: coreKey(target),
    queryFn: () => loadPlayBundle(bundle, target ?? undefined),
    enabled: target !== null,
    ...ONCE,
  });
  return target !== null && query.isSuccess ? query.data : null;
}

/**
 * A file of the bundle on screen a screen reads after first paint, loaded once. A failure shows
 * the shell's load-failure card; the progress is not touched (AC10).
 */
export function usePlayFile(name: PlayFileName, enabled = true): PlayLoadState<PlayLazyFile> {
  const { bundle } = usePlayGateways();
  const { core, reportFileFailure } = usePlay();
  const bundleId = core.kind === 'ready' ? core.value.indexEntry.id : null;
  const query = useQuery({
    queryKey: fileKey(bundleId ?? '', name),
    queryFn: () => loadPlayFile(bundle, bundleId ?? '', name),
    enabled: enabled && bundleId !== null,
    ...ONCE,
  });
  const failed = query.isError;

  useEffect(() => {
    if (failed) reportFileFailure(name);
  }, [failed, name, reportFileFailure]);

  if (query.isSuccess) return { kind: 'ready', value: query.data };
  if (failed) return { kind: 'failed', files: [fileOf(query.error, name)] };
  return { kind: 'loading' };
}

/** The mapped `pairs.json` once loaded (S-3's worked example and S-4's facts), else `null`. */
export function usePlayPairs(enabled = true): PlayPairsRecord | null {
  const state = usePlayFile('pairs.json', enabled);
  return state.kind === 'ready' && state.value.name === 'pairs.json' ? state.value.pairs : null;
}

/** The mapped `geometry.json` once loaded (S-5's picked trip), else `null`. */
export function usePlayGeometry(enabled = true): PlayGeometry | null {
  const state = usePlayFile('geometry.json', enabled);
  return state.kind === 'ready' && state.value.name === 'geometry.json'
    ? state.value.geometry
    : null;
}
