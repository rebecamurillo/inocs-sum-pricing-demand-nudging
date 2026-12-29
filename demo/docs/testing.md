# Testing — the dynamic pricing demonstrator

What each kind of test proves, where it lives, when it runs, and how the suite grows.
The rules that bind every change are in `AGENTS.md` (rules 3, 4 and 7).

## Levels

| Level | Proves | Lives in | Runs in | Needs |
| --- | --- | --- | --- | --- |
| Unit | a rule, a calculation, a use case, a component, in isolation with fakes | `api/tests/unit/`, `web/src/**/*.test.ts(x)` | `make check`, `make test` | nothing |
| Contract | a fake and its real adapter behave the same way behind a port | `api/tests/contract/` | the fake, and the real adapters' unreachable cases: `make check`; the rest: `make test-integration` or `make live-smoke` | in `make check`: nothing |
| Architecture | the rules a linter cannot express (which routes exist in which mode, that the API process never loads the package) | `api/tests/architecture/` | `make check` | nothing |
| Characterisation | what the unmodified package writes and the adapter depends on: the files and fields of the four steps, the routes step's log templates, retries, dropped pairs and sorted file against a local trip-planner stub, integer demand, the sign of `delta_ia`, the bike-leg count, the Geneva stop, station and hub counts; step 5 on a tiny committed instance under the size-limited licence of the PyPI `gurobipy` (test 5: pinned rows, identical rows on a second solve, a `PT+Bike` row only for an offered option, the four objective terms adding up to the objective), the twelve choice-model coefficients found in the installed solver (test 6), what the model update of 2026-12-15 changed (the menu size counting PT + bike options only beside PT-only rows with `nu` 1.0, an offered price at or above the lowest price, the result file's keys with the two new options off, the two options absent from `optimizer.solve` and `OptimizerParams`, the fallback price cap in either order of the options), and the real `PricingSolver` passing the contract suite | `api/tests/characterisation/` | `make test-model`; the CI job `model` | the package's dependencies; no licence, trip planner or internet |
| Integration | repositories, migrations and the worker's claim, lease and cancellation against a real PostgreSQL | `api/tests/integration/` | `make test-integration` | Docker |
| End-to-end | a user's scenario through the browser, the API and the database | `e2e/tests/` | `make e2e` | Docker |
| Live smoke | the real package, solver and trip planner answer; OpenTripPlanner answers a Monday (2025-03-10, arrive by 08:30) query with a transit leg, its graph was built from the latest data set's timetable, it answers a rented-bike leg with the frozen feed, a 500 m instance builds steps 1 to 4 on the real adapters, the licence is `available`, and a 500 m instance solves end to end under a full licence | `api/tests/live/` | `make live-smoke` | licence, OpenTripPlanner |

Most tests are unit tests: the domain and the use cases hold the behaviour and need no
set-up. End-to-end tests are few and each covers one thing a user does.

## Unit tests

- Test behaviour through the public function or the use case's `execute()`, not private
  helpers.
- A use case is tested with fakes of its ports, never with mocks that assert call order.
- One reason to fail per test; the name states the behaviour:
  `test_runs_are_blocked_when_the_trip_planner_is_unavailable`.
- Coverage of the `domain` and `application` code stays at or above 90 % in both
  applications; `make check` enforces it. The threshold is never lowered.
- A skipped, expected-to-fail, focused or disabled test fails `make check` in all three
  suites.

## Contract tests

Each port has one suite, written against the port. It is run once per implementation
through a parametrised fixture: always against the fake; against the real adapters in the
situations that need no outside service (an unreachable database URL, a closed local port)
in `make check`; and under the `integration` marker (a working PostgreSQL) or the `live`
marker (package, solver, running trip planner) otherwise.
The suite asserts behaviour, not types: each implementation supplies the situations the
port's contract names (for a probe: the component working, unavailable, and for the solver
limited) and the same assertions run on all of them. The report store (`ComponentReports`) and
the fake settings store each have their suite (`contract/test_component_reports.py`,
`contract/test_fake_settings.py`): in memory always, PostgreSQL under `integration`. A fake that drifts from the real adapter fails
here. Adding a port means adding its fake and its suite in the same change.

## Characterisation tests

They run the unmodified package, through the real `CityPreparation` and its child process, on
committed fixtures: a synthetic GTFS feed, a GBFS file and a routes file under
`api/tests/characterisation/fixtures/` (inside `demo/`, so `demo/.gitattributes` keeps them out
of Git LFS), and the Geneva feed of `Geneva_Complete_Link_Instances_and_Optimization/` read in
place. They carry the marker `characterisation`: `make check` collects them and runs none
(`not integration and not live and not characterisation`); `make test-model` runs them, locally
and in the CI job `model`.

They pin what the demonstrator depends on, so that a change of the package that breaks it fails
here (ARCHITECTURE.md § 11.2): tests 1 to 4 and 8 (the files and fields of steps 1, 2 and 4; the
bike-leg count; integer demand; the sign of `delta_ia`: -1 where a bike is taken; for the routes
step, the log templates, the retry policy, the dropped itineraries and pairs, the repeated option
ids of a resumed build and the sort). The routes tests (`test_routes.py`) run against a local
OpenTripPlanner stub (`otp_stub.py`: an HTTP server in the test process answering the committed
`fixtures/otp_answers.json`, with scripted failures and recorded requests); the facts that need a
fresh interpreter (the resumed build, one seed on two orders of the same pairs) run the package
in a subprocess, the pytest process never imports it; so do the facts read from the optimizer
itself (`optimizer_probe.py`: the parameters of `optimizer.solve` and of the inner solver
function, the fields of `OptimizerParams`, the price caps of `compute_p_off`). The golden numbers (the stop, bike-station and hub counts of the
Geneva feed at 500 m, the rows and the objective of the pinned solve) are fixed by a run of the
package and change only with a change of the package or the feed, the reason in the commit: the
pinned prices were run again on 2026-12-15, when the model was updated from the author's delivery
(`model-notes.md`, header and entry 38). The real `CityPreparation` joins the port's contract suite
under this marker (the `port` fixture of `contract/test_city_preparation.py`).
Rule `tipping-price v1` (`test_tipping_price.py`) runs the real `TippingPrices` adapter on the
committed tiny instance and on copies of it, with the package's `compute_p_off` as the oracle
(imported inside the test, never at collection); the real adapter also joins the port's
contract suite under this marker (`contract/test_tipping_price_port.py`, whose `test_real` pins
the three tipping prices of the tiny instance; its fake half runs in `make check`).

## Integration tests

They run against the database named by `PRICING_DEMO_TEST_DATABASE_URL` and refuse to run
without it: they drop and recreate the schema, so they never use the application's
database. `make test-integration` starts a throwaway PostgreSQL with its files in memory
(`--tmpfs`), sets the variable and removes the container afterwards.

The worker's integration tests (`test_worker_claim.py`, `test_worker_lease.py`,
`test_worker_cancellation.py`, `test_worker_recovery.py`) run the real repository and registry
with a fixed clock and a fake waiter, so the 1 s poll, the 5 s heartbeat, the 2 s cancellation
check, the 10 s recovery pass and the 60 s lease are driven by the test and never slept. Concurrency is tested with threads and a barrier.

`test_sample_bundle.py` reproduces the committed sample bundle (`web/public/play/sample-{hash}/`
and its `index.json` entry) from `play/sets/sample.yaml` on the fake adapters: `play-data`'s use
case stores the days once for the module, with the fake rule weighing travel time 0.98 and price
0.02 and the fake city returning the bikes its bike + PT trips take (`bikes_returned`), then
`play-export` must give the committed files byte for byte, the export time excepted, within
300 s. After any change to the export, to the fakes it runs on or to `sample.yaml`, regenerate
the bundle with `PLAY_SAMPLE_BUNDLE=write make test-integration` and commit the result.

## End-to-end tests

```
e2e/
  package.json  playwright.config.ts
  tests/
    <capability>.spec.ts        one file per capability (system-status, city-instance, …)
    regressions/                one scenario per fixed bug that a user could see
  support/                      the fixtures every test uses, the client of the test-control API, page objects
```

- **One worker.** What the fakes answer is one shared row in the database, so scenarios run
  one after the other.

- **The stack.** `compose.e2e.yaml` starts PostgreSQL, the API with the fake adapters, the
  worker with the fake adapters and the web container, on its own project name and port (14400), so it runs beside `make dev`.
  `make e2e` builds it, waits for it, runs Playwright from the host and removes it. It exports
  `E2E_COMPOSE` (the compose command with an absolute file path) to the run, which
  `e2e/support/stack.ts` uses to restart the `api` and `worker` services.
- **A scenario** is written from what the user does and reads, and its title carries the
  requirement or screen it covers: `test('L-1 · saving an edited instance creates a new
  version', …)`.
- **Selectors** are roles, labels and visible text. No CSS selector, no test id unless the
  element has no accessible name, no fixed wait.
- **State.** Every test starts from an empty database and from fakes in their default
  state: a fixture calls the test-control reset before each test and waits for the status to read
  every component available again. The reset truncates every
  table of the application's metadata, so a new table is covered without further work.
  Tests do not depend on each other's order.
- **The test-control API** (`/api/test-control/…`) exists only when the API runs with the
  fake adapters. It resets stored data and sets what the fakes answer (a component
  unavailable or, for the solver and the trip planner, limited; a run that fails at a named step, a build step, a
  slot's routes or travellers step or `pricing_model` (`fail_at {step, code, slot}`, `code` one
  of the twelve step failure codes of `domain/failure_codes.py`: `trip_planner_unreachable`,
  `no_public_transport`, `timetable_mismatch`, `instance_unbalanced`, `solver_size_limited`,
  `solver_no_solution`, `simulation_check_failed`, `stage_error`, `killed`,
  `baseline_missing`, `graph_changed`, `previous_slot_missing` (the step code of a chained slot
  whose previous slot left no end stock, also a slot code); in a day run a failed step fails its slot only, and the
  run goes on with the next slot; `hold_at`
  holds one of those steps or `traveller_simulation`, until
  `POST /api/test-control/runs/{id}/release` or a cancellation; `fail_at.slot` and `hold_slot`
  name the `HHMM` of the one slot whose step fails or is held, null acting on every slot and
  being left out of the stored settings;
  the traveller simulation is never failed, and its hold is wired in the fake worker only,
  around the executor, so it also holds step 5b of a pricing run: a scenario sets it after the
  first run succeeded); the licence kind the fake
  solver records on its solves (`licence_kind`, `full` unless a test sets `limited`); the
  traveller simulation rule the worker uses (`simulation_rule`: `version`, `price_weight`,
  `time_weight`, `balanced-score` v1 with 0.5 and 0.5 unless a test stages another; the version
  is at least 2, because a staged version 1 with other weights would replace the links of the
  version 1 simulations and leave them unlinked, and the worker records it on its next
  heartbeat, so a scenario waits for `/system-status` to show it); failed
  route queries at named hub pairs). `PUT /api/test-control/pricing-versions/{id}/origin` with
  `{origin: "one_period"}` gives a sealed version whose day is one slot at its data set's routing
  moment the origin the migration gives versions priced before days (204; 409
  `not_one_period_shape` for any other version, 404 for an unknown id): `setOnePeriodOrigin` and
  `seedOnePeriodVersion` of `e2e/support/pricing.ts` call it. A draft on the default day has no
  date and cannot run (`date_not_set`), so `runPricingVersion` first gives a draft the one-slot
  day `ONE_SLOT_DAY` (2025-03-10, `0830` to `0845` every 60), which runs as a one-slot day run,
  and `seedOnePeriodVersion` creates its draft with it. `GET
  /api/test-control/trip-planner-queries` lists, in the order recorded, the query each fake
  routes step of a day run would send the trip planner (`{slot, date, time, arrive_by}`;
  emptied by the reset). `PUT
  /api/test-control/trip-planner-graph` with `{bike_feed: "frozen" | "live", timetable:
  "matching" | "other"}` (an omitted field takes the first value) sets what the worker's fake
  graph fingerprints report at their next report: a router config that reads a live bike feed
  (the status then reads the trip planner `limited`), a timetable hash no data set has
  (`setTripPlannerGraph`); the reset restores `frozen` and `matching` by leaving the key out. The fake data set (`POST /api/test-control/city-datasets`)
  has every date from 2024-12-01 to 2025-12-31 as its service dates, and the fake manifest's
  window is 2024-12-15 to 2025-12-13, so the dates route offers the window's dates only. An
  architecture test asserts it is not mounted with the real adapters. It is the only test
  seam: a scenario never stubs the network in the browser (it may hold an answer back with
  `page.route` and then `continue()` it, to look at a loading state).
- **Fakes are set through `fake_settings`.** The API and the worker are two processes, so the
  test-control routes write one row of the table `fake_settings` and the worker's fake probes
  read it at each report cycle. The worker reports the components every second on the e2e
  stack (`PRICING_DEMO_COMPONENT_REPORT_INTERVAL_S: 1`) and the reset truncates every table
  and writes the default settings (every component available). The worker may still be writing
  the run of the scenario before: when PostgreSQL ends the reset's `TRUNCATE` for a deadlock
  with that write, the reset sends it again, five times at most (`truncate_all`), so a scenario
  never retries a reset. The reset deletes the worker's
  own row too, which the idle worker's next heartbeat writes again: the e2e stack sets that
  heartbeat to every second as well (`PRICING_DEMO_WORKER_HEARTBEAT_INTERVAL_S: 1`; 5 s by
  default, which cost every scenario up to 5 s of waiting at its start). `TestControl.reset()` and
  `setComponent()` therefore wait, with a polling assertion on `GET /api/v1/system-status`,
  until the status shows the change: a scenario never sleeps. With real adapters
  `fake_settings` stays empty and nothing constructs its store (an architecture test).
- **When a scenario fails**, the stack's logs are in `e2e/test-results/stack.log` and the
  Playwright report in `e2e/playwright-report/`.

## How the suite grows

| Change | Tests it brings |
| --- | --- |
| A new rule or calculation | unit tests of the domain code |
| A new use case | unit tests with fakes; a route test of its HTTP mapping |
| A new port | a fake, a contract suite, the real adapter under its marker |
| A new or changed screen behaviour | a component test; an e2e scenario added or updated |
| A changed API shape | regenerated contract; the adapters' tests updated |
| A bug fix | first a failing test at the lowest level that reproduces it; when a user could see the bug, also `e2e/tests/regressions/<short-name>.spec.ts`, with one comment line stating what was wrong |

A scenario that fails after a change is information: the behaviour changed. Either the
change is wrong, or the requirement changed and the scenario is updated in the same change,
with the reason in the commit message. It is never skipped.

## What tests never do

Call the internet, need a licence, sleep for a fixed time, depend on the clock or on random
numbers without a seed, or leave data behind.
