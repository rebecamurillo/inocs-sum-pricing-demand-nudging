import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { compareVersions } from '../../application/use-cases/compare-versions';
import {
  deletePricingVersion,
  discardPricingDraft,
  duplicatePricingVersion,
  newPricingVersion,
  runPricingVersion,
  savePricingDraft,
  simulatePricingVersion,
} from '../../application/use-cases/edit-pricing-draft';
import type { PricingChanges, PricingVersion } from '../../domain/pricing-version';
import { useGateways } from './gateways';
import { INSTANCE_MENU_KEY } from './useCityInstances';
import type { Day } from '../../domain/day';
import type { Run } from '../../domain/run';
import { ACTIVE_RUNS_KEY, RUN_POLL_MS, useActiveRuns } from './useRuns';

export const pricingListKey = (instanceVersionId: string | null) =>
  ['pricing-list', instanceVersionId] as const;
/** Without `period`, every slot's result of the version (what an invalidation names). */
export const pricingResultKey = (id: string | null, period?: string | null) =>
  period === undefined
    ? (['pricing-result', id] as const)
    : (['pricing-result', id, period] as const);
export const comparisonKey = (
  instanceVersionId: string | null,
  letters: readonly string[],
  period: string | null,
) => ['comparison', instanceVersionId, letters.join(','), period] as const;
export const pricingVersionKey = (id: string | null) => ['pricing-version', id] as const;
export const pricingSlotsKey = (id: string | null) => ['pricing-slots', id] as const;
export const pricingDayKey = (id: string | null) => ['pricing-day', id] as const;

/**
 * The day of a version (`GET …/day`) for Results for full day; data is null when the API has none.
 * Read again every `RUN_POLL_MS` while a slot runs again (`waiting_again`, `running_again`), so
 * that the slot joins every figure on the next read once its run has ended.
 */
export function usePricingDay(id: string | null) {
  const { pricing } = useGateways();
  return useQuery({
    queryKey: pricingDayKey(id),
    queryFn: () => pricing.day(id ?? ''),
    enabled: id !== null,
    refetchInterval: (query) =>
      query.state.data?.slots.some(
        (item) => item.state === 'waiting_again' || item.state === 'running_again',
      ) === true
        ? RUN_POLL_MS
        : false,
    retry: false,
  });
}

/**
 * The slots of a version (`GET …/slots`), read again every `RUN_POLL_MS` while `active` (a run of
 * the version is queued or running); data is null when the API has no version by this id.
 */
export function usePricingSlots(id: string | null, active: boolean) {
  const { pricing } = useGateways();
  return useQuery({
    queryKey: pricingSlotsKey(id),
    queryFn: () => pricing.slots(id ?? ''),
    enabled: id !== null,
    refetchInterval: active ? RUN_POLL_MS : false,
    retry: false,
  });
}

/**
 * Reads a version's slots (`GET …/slots`) again when the states of its day's slots change (a slot
 * run again queued, running or ended), so that what reads `priced` from them follows the day.
 */
export function useSlotsFollowDay(id: string, day: Day | null | undefined) {
  const client = useQueryClient();
  const states =
    day == null ? null : day.slots.map((item) => `${item.slot}:${item.state}`).join(',');
  const seen = useRef(states);
  useEffect(() => {
    const before = seen.current;
    seen.current = states;
    if (before === null || states === null || before === states) return;
    void client.invalidateQueries({ queryKey: pricingSlotsKey(id) });
  }, [client, id, states]);
}

/**
 * The slots of several versions (`GET …/slots`), each under the key `usePricingSlots` reads, in
 * the order of `ids`; an entry is undefined until its version's slots are read.
 */
export function usePricingSlotsOf(ids: readonly string[]) {
  const { pricing } = useGateways();
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: pricingSlotsKey(id),
      queryFn: () => pricing.slots(id),
      retry: false,
    })),
    combine: (results) => results.map((item) => item.data ?? undefined),
  });
}

/**
 * The pricing versions of an instance version, for the menu. Read again when a queued or running
 * run starts, ends or moves up the queue, so that a row leaves `draft` and later gains `✓ result`.
 */
export function usePricingList(instanceVersionId: string | null) {
  const { pricing } = useGateways();
  const client = useQueryClient();
  const { runs } = useActiveRuns();
  const query = useQuery({
    queryKey: pricingListKey(instanceVersionId),
    queryFn: () => pricing.list(instanceVersionId ?? ''),
    enabled: instanceVersionId !== null,
    retry: false,
  });
  const signature = runs
    .filter((run) => run.subject.type === 'pricing_version')
    .map((run) => `${run.id}:${run.state}`)
    .join(',');
  const seen = useRef(signature);
  useEffect(() => {
    if (seen.current === signature) return;
    seen.current = signature;
    void client.invalidateQueries({ queryKey: ['pricing-list'] });
    void client.invalidateQueries({ queryKey: ['pricing-version'] });
    void client.invalidateQueries({ queryKey: ['pricing-slots'] });
    void client.invalidateQueries({ queryKey: ['pricing-day'] });
    void client.invalidateQueries({ queryKey: ['hub-pair-slot-prices'] });
    void client.invalidateQueries({ queryKey: ['pricing-result'] });
    void client.invalidateQueries({ queryKey: ['pricing-hub-pairs'] });
    void client.invalidateQueries({ queryKey: ['pricing-hubs'] });
    void client.invalidateQueries({ queryKey: ['pricing-simulations'] });
    void client.invalidateQueries({ queryKey: ['comparison'] });
    void client.invalidateQueries({ queryKey: ['traveller-choices'] });
    void client.invalidateQueries({ queryKey: ['trip-quote'] });
  }, [signature, client]);
  return query;
}

/**
 * The comparison of the versions `letters` of an instance version. A re-read keeps the previous
 * comparison as placeholder data so that L-4 stays under its skeleton; `letters` empty reads nothing.
 */
export function useComparison(
  instanceVersionId: string | null,
  letters: readonly string[],
  period: string | null,
) {
  const { pricing } = useGateways();
  return useQuery({
    queryKey: comparisonKey(instanceVersionId, letters, period),
    queryFn: () => compareVersions({ pricing }, instanceVersionId ?? '', letters, period),
    enabled: instanceVersionId !== null && letters.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** One pricing version; data is null when the API has none by this id. */
export function usePricingVersion(id: string | null) {
  const { pricing } = useGateways();
  return useQuery({
    queryKey: pricingVersionKey(id),
    queryFn: () => pricing.get(id ?? ''),
    enabled: id !== null,
    retry: false,
  });
}

/**
 * The stored result of a pricing version's slot (`period` from the link, null for the API's
 * default); data is null when it has none. A re-read keeps the previous result as placeholder data
 * (`isPlaceholderData`) so the card can stay under its skeleton.
 */
export function usePricingResult(id: string | null, period: string | null = null) {
  const { pricing } = useGateways();
  return useQuery({
    queryKey: pricingResultKey(id, period),
    queryFn: () => pricing.result(id ?? '', period),
    enabled: id !== null,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export const hubPairResultsKey = (id: string | null, period: string | null = null) =>
  ['pricing-hub-pairs', id, period] as const;
export const hubResultsKey = (id: string | null, period: string | null = null) =>
  ['pricing-hubs', id, period] as const;

/** The model's price and flow per hub pair of the slot `period` names; `id` null reads nothing. */
export function useHubPairResults(id: string | null, period: string | null = null) {
  const { pricing } = useGateways();
  return useQuery({
    queryKey: hubPairResultsKey(id, period),
    queryFn: () => pricing.hubPairResults(id ?? '', period),
    enabled: id !== null,
    retry: false,
  });
}

export const pricingHubPairSlotPricesKey = (id: string | null) =>
  ['hub-pair-slot-prices', id] as const;

/**
 * The hub pair × slot prices of Results for full day's Advanced view (`GET …/hub-pair-slot-prices`),
 * read once per version: enabled when the link that names their count first renders, never read
 * again (no refetch, no retry), so opening and closing the panel uses the same answer.
 */
export function useHubPairSlotPrices(id: string | null, enabled: boolean) {
  const { pricing } = useGateways();
  return useQuery({
    queryKey: pricingHubPairSlotPricesKey(id),
    queryFn: () => pricing.hubPairSlotPrices(id ?? ''),
    enabled: enabled && id !== null,
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

export const pricingSimulationsKey = (id: string | null) => ['pricing-simulations', id] as const;

/** Every stored simulation of a version (the Advanced view's earlier simulations); `id` null reads nothing. */
export function usePricingSimulations(id: string | null) {
  const { pricing } = useGateways();
  return useQuery({
    queryKey: pricingSimulationsKey(id),
    queryFn: () => pricing.simulations(id ?? ''),
    enabled: id !== null,
    retry: false,
  });
}

/** The model's bike rides and mean price per hub of the slot `period` names; `id` null reads nothing. */
export function useHubResults(id: string | null, period: string | null = null) {
  const { pricing } = useGateways();
  return useQuery({
    queryKey: hubResultsKey(id, period),
    queryFn: () => pricing.hubResults(id ?? '', period),
    enabled: id !== null,
    retry: false,
  });
}

/**
 * Reads a version's result and simulations again once its simulation run has left the active
 * runs. `usePricingList` does so too, but only while the menu lists the version; and a run that
 * ends before the run list shows it is never seen there: `watch` takes the queued run's id.
 */
export function useSimulationEnd(id: string, simulationRunId: string | null) {
  const client = useQueryClient();
  const { runs } = useActiveRuns();
  const watched = useRef<string | null>(null);
  // A new watch must look at the run list even when that list did not change.
  const [watches, setWatches] = useState(0);
  useEffect(() => {
    if (simulationRunId !== null) {
      watched.current = simulationRunId;
      return;
    }
    const runId = watched.current;
    if (runId === null || runs.some((run) => run.id === runId)) return;
    watched.current = null;
    void client.invalidateQueries({ queryKey: pricingResultKey(id) });
    void client.invalidateQueries({ queryKey: pricingSimulationsKey(id) });
    void client.invalidateQueries({ queryKey: ['comparison'] });
  }, [simulationRunId, runs, watches, client, id]);
  return {
    watch: (runId: string) => {
      watched.current = runId;
      setWatches((count) => count + 1);
    },
  };
}

/** Reads the version, the lists and the run list again when the followed run changes state. */
export function usePricingRunSync(run: Run | null) {
  const client = useQueryClient();
  const previous = useRef<string | null>(null);
  const signature =
    run === null ? null : `${run.id}:${run.state}:${run.steps.map((step) => step.state).join(',')}`;
  useEffect(() => {
    if (signature === null) return;
    const before = previous.current;
    previous.current = signature;
    if (before === null || before === signature) return;
    void client.invalidateQueries({ queryKey: ['pricing-list'] });
    void client.invalidateQueries({ queryKey: ['pricing-version'] });
    void client.invalidateQueries({ queryKey: ['pricing-slots'] });
    void client.invalidateQueries({ queryKey: ['pricing-day'] });
    void client.invalidateQueries({ queryKey: ['hub-pair-slot-prices'] });
    void client.invalidateQueries({ queryKey: ['pricing-result'] });
    void client.invalidateQueries({ queryKey: ['pricing-hub-pairs'] });
    void client.invalidateQueries({ queryKey: ['pricing-hubs'] });
    void client.invalidateQueries({ queryKey: ['pricing-simulations'] });
    void client.invalidateQueries({ queryKey: ['comparison'] });
    void client.invalidateQueries({ queryKey: INSTANCE_MENU_KEY });
    void client.invalidateQueries({ queryKey: ACTIVE_RUNS_KEY });
  }, [signature, client]);
}

/** The slot run's refusals after which the version, its slots and the runs are read again. */
const SLOT_REFUSALS_READ_AGAIN: readonly string[] = ['slot_priced', 'run_active'];
/** The refusals of a run of the slots not priced after which the version is read again. */
const UNPRICED_REFUSALS_READ_AGAIN: readonly string[] = ['all_slots_priced', 'run_active'];

/** The writes of the pricing form and of "+ New pricing version"; each refreshes what it changed. */
export function usePricingActions() {
  const { pricing } = useGateways();
  const gateways = { pricing };
  const client = useQueryClient();
  const refetchList = (instanceVersionId: string) =>
    client.invalidateQueries({ queryKey: pricingListKey(instanceVersionId) });
  const keepAnswer = async (answer: PricingVersion) => {
    // A read still in flight may predate this answer: it must not land after it.
    await client.cancelQueries({ queryKey: pricingVersionKey(answer.id) });
    client.setQueryData<PricingVersion | null>(pricingVersionKey(answer.id), answer);
    client.setQueryData<PricingVersion[] | undefined>(
      pricingListKey(answer.instanceVersionId),
      (old) => old?.map((version) => (version.id === answer.id ? answer : version)),
    );
  };

  const create = useMutation({
    mutationFn: (instanceVersionId: string) => newPricingVersion(gateways, instanceVersionId),
    onSuccess: async (version) => {
      client.setQueryData<PricingVersion | null>(pricingVersionKey(version.id), version);
      await Promise.all([
        refetchList(version.instanceVersionId),
        client.invalidateQueries({ queryKey: INSTANCE_MENU_KEY }),
      ]);
    },
  });
  const duplicate = useMutation({
    mutationFn: (version: PricingVersion) => duplicatePricingVersion(gateways, version),
    onSuccess: async (version) => {
      client.setQueryData<PricingVersion | null>(pricingVersionKey(version.id), version);
      await Promise.all([
        refetchList(version.instanceVersionId),
        client.invalidateQueries({ queryKey: INSTANCE_MENU_KEY }),
      ]);
    },
  });
  const discard = useMutation({
    mutationFn: (version: PricingVersion) => discardPricingDraft(gateways, version.id),
    onSuccess: async (_none, version) => {
      client.removeQueries({ queryKey: pricingVersionKey(version.id) });
      await Promise.all([
        refetchList(version.instanceVersionId),
        client.invalidateQueries({ queryKey: INSTANCE_MENU_KEY }),
      ]);
    },
  });
  const run = useMutation({
    mutationFn: (input: { id: string; flush: () => Promise<void> }) =>
      runPricingVersion(gateways, input.id, input.flush),
    onSuccess: async (result, input) => {
      if (result.kind !== 'queued') return;
      await Promise.all([
        client.invalidateQueries({ queryKey: pricingVersionKey(input.id) }),
        client.invalidateQueries({ queryKey: ['pricing-list'] }),
        client.invalidateQueries({ queryKey: ACTIVE_RUNS_KEY }),
      ]);
    },
  });

  /** Queues one slot of a version again; a queued run or a refusal reads the version, its slots, its day and the runs again. */
  const runSlot = useMutation({
    mutationFn: (input: { id: string; slot: string }) => pricing.runSlot(input.id, input.slot),
    onSuccess: async (result, input) => {
      if (result.kind === 'refused' && !SLOT_REFUSALS_READ_AGAIN.includes(result.code)) return;
      await Promise.all([
        client.invalidateQueries({ queryKey: pricingVersionKey(input.id) }),
        client.invalidateQueries({ queryKey: pricingSlotsKey(input.id) }),
        client.invalidateQueries({ queryKey: pricingDayKey(input.id) }),
        client.invalidateQueries({ queryKey: ['pricing-list'] }),
        client.invalidateQueries({ queryKey: ACTIVE_RUNS_KEY }),
      ]);
    },
  });

  /** Queues every slot not priced of a version in one run; read again as `runSlot` is. */
  const runUnpriced = useMutation({
    mutationFn: (id: string) => pricing.runUnpricedSlots(id),
    onSuccess: async (result, id) => {
      if (result.kind === 'refused' && !UNPRICED_REFUSALS_READ_AGAIN.includes(result.code)) return;
      await Promise.all([
        client.invalidateQueries({ queryKey: pricingVersionKey(id) }),
        client.invalidateQueries({ queryKey: pricingSlotsKey(id) }),
        client.invalidateQueries({ queryKey: pricingDayKey(id) }),
        client.invalidateQueries({ queryKey: ['pricing-list'] }),
        client.invalidateQueries({ queryKey: ACTIVE_RUNS_KEY }),
      ]);
    },
  });

  const simulate = useMutation({
    mutationFn: (id: string) => simulatePricingVersion(gateways, id),
    onSuccess: async (result) => {
      if (result.kind !== 'queued') return;
      await client.invalidateQueries({ queryKey: ACTIVE_RUNS_KEY });
    },
  });
  const remove = useMutation({
    mutationFn: (version: PricingVersion) => deletePricingVersion(gateways, version.id),
    onSuccess: async (answer, version) => {
      if (answer.kind !== 'deleted') return;
      for (const prefix of [
        'pricing-version',
        'pricing-slots',
        'pricing-day',
        'pricing-result',
        'pricing-hub-pairs',
        'pricing-hubs',
        'pricing-simulations',
      ]) {
        client.removeQueries({ queryKey: [prefix, version.id] });
      }
      client.removeQueries({ queryKey: ['comparison'] });
      await Promise.all([
        refetchList(version.instanceVersionId),
        client.invalidateQueries({ queryKey: INSTANCE_MENU_KEY }),
      ]);
    },
  });

  return {
    create,
    duplicate,
    discard,
    run,
    runSlot,
    runUnpriced,
    simulate,
    remove,
    /**
     * Reads the version, its version list and the active runs again (a refused run's answer may
     * be older than what they hold); resolves with the version as read.
     */
    readAgain: async (version: PricingVersion): Promise<PricingVersion | null> => {
      const [fresh] = await Promise.all([
        client.query({
          queryKey: pricingVersionKey(version.id),
          queryFn: () => pricing.get(version.id),
          staleTime: 0,
        }),
        refetchList(version.instanceVersionId),
        client.invalidateQueries({ queryKey: ACTIVE_RUNS_KEY }),
      ]);
      return fresh;
    },
    /** One `PATCH`; the answer replaces the cached version. */
    patch: async (id: string, changes: PricingChanges) => {
      const answer = await savePricingDraft(gateways, id, changes);
      await keepAnswer(answer);
      return answer;
    },
  };
}
