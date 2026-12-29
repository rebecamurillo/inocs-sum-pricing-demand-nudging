import { expect, type APIRequestContext } from '@playwright/test';

export type ComponentName = 'solver' | 'package' | 'trip_planner';
export type ComponentState = 'available' | 'limited' | 'unavailable';

interface StatusAnswer {
  components: { name: string; state: string }[];
}

/** One query a fake routes step would have sent the trip planner: a slot's departure time. */
export interface TripPlannerQuery {
  /** The slot, `HHMM`. */
  slot: string;
  /** `YYYY-MM-DD` and `HH:MM`. */
  date: string;
  time: string;
  arrive_by: boolean;
}

// The worker reports and, when idle, beats every second on the e2e stack (compose.e2e.yaml);
// while a run executes it beats every 5 s. A change written to `fake_settings`, or a reset that
// truncated `workers` and `component_reports`, reaches the status within that time.
const STATUS_TIMEOUT_MS = 15_000;

/** Client of `/api/test-control`, which the API mounts only with the fake adapters. */
export class TestControl {
  constructor(private readonly request: APIRequestContext) {}

  /**
   * Empty the database and set every fake to available; returns once the status shows it.
   * A reset leaves no city data, so `city_data` is then unavailable.
   */
  async reset(): Promise<void> {
    await this.expectNoContent(await this.request.post('/api/test-control/reset'));
    await this.waitForStates((states) =>
      Object.entries(states).every(([name, state]) =>
        name === 'city_data' ? state === 'unavailable' : state === 'available',
      ),
    );
  }

  /** Insert a fake city data set; returns its id once the status shows city data available. */
  async insertCityDataset(): Promise<string> {
    const response = await this.request.post('/api/test-control/city-datasets');
    if (response.status() !== 201) {
      throw new Error(
        `Test control answered HTTP ${String(response.status())} for ${response.url()}: ${await response.text()}`,
      );
    }
    const { id } = (await response.json()) as { id: string };
    await this.waitForStates((states) => states.city_data === 'available');
    return id;
  }

  /**
   * Set what the fake pricing model does: `fail_at` (`{step, code, slot?}`), `hold_at`,
   * `hold_slot`, `routes_pace_ms`, `route_failures`, `licence_kind`, `simulation_rule`. A
   * `fail_at.slot` or a `hold_slot` (an `HHMM`) fails or holds that step in that slot of a day
   * run only; left out or null, the step of every slot.
   */
  async setPricingModel(settings: Record<string, unknown>): Promise<void> {
    await this.expectNoContent(
      await this.request.put('/api/test-control/pricing-model', { data: settings }),
    );
  }

  /**
   * Set what the worker's fake graph fingerprints report at their next report: a live bike
   * feed and another timetable; an omitted field is `frozen` or `matching`, as after a reset.
   */
  async setTripPlannerGraph(settings: {
    bike_feed?: 'frozen' | 'live';
    timetable?: 'matching' | 'other';
  }): Promise<void> {
    await this.expectNoContent(
      await this.request.put('/api/test-control/trip-planner-graph', { data: settings }),
    );
  }

  /**
   * The queries the fake routes steps would have sent the trip planner since the last reset, in
   * the order they were recorded: one per routes step that ran (a kept routes step sends none).
   */
  async tripPlannerQueries(): Promise<TripPlannerQuery[]> {
    const response = await this.request.get('/api/test-control/trip-planner-queries');
    if (response.status() !== 200) {
      throw new Error(
        `Test control answered HTTP ${String(response.status())} for ${response.url()}: ${await response.text()}`,
      );
    }
    return (await response.json()) as TripPlannerQuery[];
  }

  /** Let the step a run is held at finish (`hold_at`). */
  async releaseRun(runId: string): Promise<void> {
    await this.expectNoContent(
      await this.request.post(`/api/test-control/runs/${encodeURIComponent(runId)}/release`),
    );
  }

  /** The ids of the queued and running runs, the running one first. */
  async activeRunIds(): Promise<string[]> {
    const response = await this.request.get('/api/v1/runs?state=queued,running');
    const body = (await response.json()) as { items: { id: string }[] };
    return body.items.map((run) => run.id);
  }

  /** Release every active run, so that a held step never blocks the next scenario's worker. */
  async releaseActiveRuns(): Promise<void> {
    for (const id of await this.activeRunIds()) await this.releaseRun(id);
  }

  async makeUnavailable(component: ComponentName, reason: string): Promise<void> {
    await this.setComponent(component, { state: 'unavailable', reason });
  }

  async makeLimited(component: 'solver', reason: string): Promise<void> {
    await this.setComponent(component, { state: 'limited', reason });
  }

  /** Write the answer, then wait until the status shows the component in that state. */
  async setComponent(
    component: ComponentName,
    answer: { state: ComponentState; reason: string | null },
  ): Promise<void> {
    const response = await this.request.put(`/api/test-control/components/${component}`, {
      data: answer,
    });
    await this.expectNoContent(response);
    await this.waitForStates((states) => states[component] === answer.state);
  }

  private async waitForStates(done: (states: Record<string, string>) => boolean): Promise<void> {
    await expect
      .poll(
        async () => {
          const response = await this.request.get('/api/v1/system-status');
          if (!response.ok()) return false;
          const status = (await response.json()) as StatusAnswer;
          return done(Object.fromEntries(status.components.map((c) => [c.name, c.state])));
        },
        { timeout: STATUS_TIMEOUT_MS, message: 'the system status shows the change' },
      )
      .toBe(true);
  }

  private async expectNoContent(response: Awaited<ReturnType<APIRequestContext['post']>>) {
    if (response.status() !== 204) {
      throw new Error(
        `Test control answered HTTP ${String(response.status())} for ${response.url()}: ${await response.text()}`,
      );
    }
  }
}
