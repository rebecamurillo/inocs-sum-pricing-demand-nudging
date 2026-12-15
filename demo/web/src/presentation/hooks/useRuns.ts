import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  cancelRun,
  loadActiveRuns,
  loadRun,
  runAgain,
} from '../../application/use-cases/follow-run';
import { isActive, type Run, type RunKind } from '../../domain/run';
import { useGateways } from './gateways';
import { INSTANCE_MENU_KEY, instanceViewKey } from './useCityInstances';

/** The open run is read this often while it is queued or running. */
export const RUN_POLL_MS = 2000;
/** The list of queued and running runs: this often while it has a run, `IDLE_POLL_MS` otherwise. */
export const ACTIVE_POLL_MS = 2000;
export const IDLE_POLL_MS = 15_000;

export const runKey = (runId: string | null) => ['run', runId] as const;
export const ACTIVE_RUNS_KEY = ['runs', 'active'] as const;

/** The open run, read again every 2 s until it ends; `answeredAt` is the browser's time of the answer. */
export function useRun(runId: string | null) {
  const { runs } = useGateways();
  const query = useQuery({
    queryKey: runKey(runId),
    queryFn: async () => {
      const run = await loadRun({ runs }, runId ?? '');
      return { run, answeredAt: Date.now() };
    },
    enabled: runId !== null,
    refetchInterval: (current) => {
      const run = current.state.data?.run;
      return run !== undefined && isActive(run) ? RUN_POLL_MS : false;
    },
    retry: false,
  });
  return {
    run: query.data?.run ?? null,
    answeredAt: query.data?.answeredAt ?? 0,
    isError: query.isError,
    error: query.error,
  };
}

/**
 * The runs of the given ids, under the same cache entries as `useRun`, by id; a run not read yet
 * is missing. A day's slots come from its day run and from each slot run again.
 */
export function useRunsOf(runIds: readonly string[]): ReadonlyMap<string, Run> {
  const { runs } = useGateways();
  const results = useQueries({
    queries: [...new Set(runIds)].map((runId) => ({
      queryKey: runKey(runId),
      queryFn: async () => {
        const run = await loadRun({ runs }, runId);
        return { run, answeredAt: Date.now() };
      },
      retry: false,
    })),
  });
  const found = new Map<string, Run>();
  for (const result of results) {
    if (result.data !== undefined) found.set(result.data.run.id, result.data.run);
  }
  return found;
}

/** The queued and running runs: every 2 s while there is one, every 15 s while there is none. */
export function useActiveRuns() {
  const { runs } = useGateways();
  const query = useQuery({
    queryKey: ACTIVE_RUNS_KEY,
    queryFn: async () => ({ runs: await loadActiveRuns({ runs }), answeredAt: Date.now() }),
    refetchInterval: (current) =>
      (current.state.data?.runs.length ?? 0) > 0 ? ACTIVE_POLL_MS : IDLE_POLL_MS,
    retry: false,
  });
  return {
    runs: query.data?.runs ?? [],
    answeredAt: query.data?.answeredAt ?? 0,
  };
}

/**
 * The browser's time in ms, ticking each second while `ticking`; the time of the last answer
 * while it is off, so that a clock stops where the last answer left it.
 */
export function useNow(ticking: boolean, answeredAt: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [ticking]);
  return ticking ? Math.max(now, answeredAt) : answeredAt;
}

/** What follows a step's or a run's change of state: the subject, the menu and the run list are read again. */
export function useRefreshAll() {
  const client = useQueryClient();
  return (versionId: string | null) =>
    Promise.all([
      client.invalidateQueries({ queryKey: INSTANCE_MENU_KEY }),
      client.invalidateQueries({ queryKey: ACTIVE_RUNS_KEY }),
      ...(versionId === null
        ? []
        : [client.invalidateQueries({ queryKey: instanceViewKey(versionId) })]),
    ]);
}

/** Reads the version, the menu and the run list again when a step or the run changes its state. */
export function useRunSync(run: Run | null, versionId: string) {
  const refresh = useRefreshAll();
  const previous = useRef<string | null>(null);
  const signature =
    run === null ? null : `${run.id}:${run.state}:${run.steps.map((step) => step.state).join(',')}`;
  useEffect(() => {
    if (signature === null) return;
    const before = previous.current;
    previous.current = signature;
    if (before !== null && before !== signature) void refresh(versionId);
    // `refresh` is rebuilt each render; the signature is what says something changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, versionId]);
}

/** The step states of a run, as a key: the map's data are read again when it changes. */
export function stepSignature(run: Run | null): string {
  return run === null
    ? ''
    : run.steps.map((step) => `${String(step.number)}${step.state[0] ?? ''}`).join('');
}

export interface EndedRun {
  readonly runId: string;
  /** The version the run was for: a build's instance version or a pricing version. */
  readonly subject: { readonly type: 'instance_version' | 'pricing_version'; readonly id: string };
  /** A build, a pricing run (the day ready line) or a simulation run (its built line). */
  readonly kind: RunKind;
}

export interface EndedRunTracker {
  /** The run that succeeded while another view was open; null when there is none to tell. */
  readonly ended: EndedRun | null;
  readonly clear: () => void;
}

/**
 * Remembers the run the run line last showed as running (a build or a pricing run); when it
 * leaves the run list and succeeded, it is the ended run until the subject's own view is open
 * (`openSubjectIds`: its L-1, its L-2 or its result route) or another run shows. Held by a
 * component that stays mounted, so that closing the menu does not forget it.
 */
export function useEndedRun(
  openSubjectIds: readonly (string | null)[],
  enabled = true,
): EndedRunTracker {
  const { runs: gateway } = useGateways();
  const { runs } = useActiveRuns();
  const refresh = useRefreshAll();
  const client = useQueryClient();
  const [ended, setEnded] = useState<EndedRun | null>(null);
  const watched = useRef<EndedRun | null>(null);
  const running = runs.find((run) => run.state === 'running');
  const head = running ?? runs.find((run) => run.state === 'queued') ?? null;

  useEffect(() => {
    if (!enabled) return;
    const before = watched.current;
    if (before !== null && !runs.some((run) => run.id === before.runId)) {
      watched.current = null;
      void (before.subject.type === 'instance_version'
        ? refresh(before.subject.id)
        : Promise.all([
            refresh(null),
            client.invalidateQueries({ queryKey: ['pricing-list'] }),
            client.invalidateQueries({ queryKey: ['pricing-version'] }),
          ]));
      loadRun({ runs: gateway }, before.runId).then(
        (run) => {
          if (run.state === 'succeeded') setEnded(before);
        },
        () => undefined,
      );
    }
    if (running !== undefined) {
      watched.current = { runId: running.id, subject: running.subject, kind: running.kind };
    }
    // `refresh` is rebuilt each render; the run list is what says a run ended.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runs, enabled]);

  if (ended !== null && (head !== null || openSubjectIds.includes(ended.subject.id))) {
    setEnded(null);
  }

  return {
    ended,
    clear: () => {
      setEnded(null);
    },
  };
}

/** Cancelling a run and queuing a build again; each refreshes what it changed. */
export function useRunActions(versionId: string) {
  const { runs, cityInstances } = useGateways();
  const client = useQueryClient();
  const refresh = useRefreshAll();
  const cancel = useMutation({
    mutationFn: (runId: string) => cancelRun({ runs }, runId),
    onSuccess: async (answer) => {
      client.setQueryData(runKey(answer.id), { run: answer, answeredAt: Date.now() });
      await Promise.all([
        refresh(versionId),
        // A pricing run's version leaves `queued` or `running` for `cancelled`.
        client.invalidateQueries({ queryKey: ['pricing-list'] }),
        client.invalidateQueries({ queryKey: ['pricing-version'] }),
      ]);
    },
  });
  const again = useMutation({
    mutationFn: () => runAgain({ cityInstances }, versionId),
    onSuccess: (answer) => (answer.kind === 'queued' ? refresh(versionId) : undefined),
  });
  return { cancel, again };
}
