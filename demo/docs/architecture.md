# Architecture — the dynamic pricing demonstrator

How `demo/` is organised and why. `AGENTS.md` holds the rules; this file says where code
goes and what may import what. Decisions and their reasons are in
[`decisions.md`](decisions.md).

## The system

```
 browser ──► web (static files) ──► /api ──► api (FastAPI) ──► PostgreSQL ◄── worker ──┬──► pricing package (sum_nsm_dynamic_pricing, unmodified, Gurobi)
                                                                              │         └──► OpenTripPlanner (routes)
                                                                              └──► var/data (working directories, artefacts)
```

- The web app is a static build. It reaches the API on the same origin under `/api`: the dev
  server proxies it, and in Docker the web container's nginx does. There is no CORS set-up.
  That nginx also serves Play's bundle under `/play/` gzip-compressed (`web/nginx.conf`); another
  host for Play must compress JSON too, or a visitor downloads the bundle raw (about 50 times more).
- The same web app is also built as a site with no API, for GitHub Pages: Home and Play only.
  Two build-time settings make it: `PUBLIC_BASE_PATH` (Astro's `base`, default `/`) and
  `PUBLIC_STATIC_SITE=1`. `web/src/composition/site.ts` reads them once into a `Site`
  (`domain/site.ts`); the adapters take the base and write every address on the site's origin
  (`/api/v1`, `/play`, `/basemap`) through `sitePath`, and the components read the `Site` from a
  React context (`presentation/hooks/site.tsx`). On a static site Home asks for no showcase and
  `#/lab…` shows a notice instead of the Lab. The workflow `.github/workflows/pages.yml` publishes
  it as the landing page of the Pages site (base `/<repository>/`), with `site/`'s static demos
  beside it and `site/index.html` as `mockups.html`; while Play's default bundle is sample data
  it publishes `site/` alone. See [`run-live.md`](run-live.md) § Publishing Play on GitHub Pages.
- The API touches only the database. The worker is the process that runs the package and
  reaches the trip planner: it claims queued runs from PostgreSQL, one at a time, and executes
  their steps ([D-12](decisions.md)). The API and the worker share only PostgreSQL, so the API
  starts and serves stored results with no licence, no trip planner and no package import.
- **The system status.** The API probes the database only and reads the worker's reports.
  Every `PRICING_DEMO_COMPONENT_REPORT_INTERVAL_S` (default 30 s), idle or while a run
  executes, the worker probes the solver (a 2 001-variable model, which tells a full Gurobi
  licence from the size-limited one), the pricing package and the trip planner, and upserts
  one row each into `component_reports`. The runner's state comes from
  `workers.heartbeat_at`: a runner, or a report of a worker, that did not beat for 30 s reads
  `unavailable`. The idle worker beats every `PRICING_DEMO_WORKER_HEARTBEAT_INTERVAL_S`
  (default 5 s; the heartbeat of a running run stays every 5 s). `GET /api/v1/system-status` turns the six components (`storage`, `runner`,
  `solver`, `package`, `trip_planner`, `city_data`, each `available`, `limited` or `unavailable`) into
  three verdicts (instance builds, pricing runs, simulations) that carry their blocking
  reasons. The API reads a trip planner the worker found answering as `limited` when the
  report's `bike_feed` detail is `live` (its graph reads the live bike feed) or null (its graph
  has no manifest), with a reason that names the fix (`make otp-graph`, then
  `docker compose --profile otp restart otp`; `reported_status` in `domain/system_status.py`).
  A verdict counts an unavailable component as missing, and a limited one only when it is the
  solver: a limited trip planner answers, and what its graph cannot do is refused by the
  request that needs it (the dates and the pricing run answer `bike_feed_live` or
  `dates_unavailable`). `city_data` is the API's own: `unavailable` ("No city data is imported yet") while
  `city_datasets` is empty, and it blocks instance builds only; what each action needs is tabulated in the initiative's `ARCHITECTURE.md` § 10.1.
  The API process never imports the package (an architecture test checks it).
- The worker runs on the host for live runs (`make worker`, also started by `make dev`),
  because a named-user Gurobi licence does not work inside a container
  ([D-10](decisions.md)); in `make up` it is a container, which runs live only with a Gurobi
  WLS licence file (`compose.gurobi.yaml`, added when `GUROBI_WLS_LICENSE` exists), and in the
  e2e stack a container with fake adapters. Its working files are under `var/data` (`PRICING_DEMO_DATA_DIR`).
- **Worker restart.** A worker that stops (Ctrl-C, a container restart, a crash, a kill)
  leaves its run `running`. Every worker looks for interrupted runs when it starts and again
  every 10 s of its loop (`RECOVERY_EVERY`, on the injected clock), idle or while it executes
  a run: a `running` run whose heartbeat is more than 60 s old is queued again once
  (`attempt` + 1, `queued_at` kept), failed with the code `interrupted` when it is found stale
  on its second attempt, and cancelled when a cancellation was requested. A pass never
  recovers the run its own worker has in hand (compared by run id). So a worker restarted
  within 60 s picks up its predecessor's run on a later pass, and a run abandoned after a
  failed end-of-step write (the worker logs the step and the error and polls again) is
  recovered the same way.
- **A failed slot does not fail the day.** In a run with a scope (`day` or `slot`; every
  pricing and simulation run has one, a build none: `is_scoped_run`) a failed step fails its
  slot only (`domain/day_runs.py`: `fail_slot`): the step keeps its own
  code (`run_steps.failure_code`), the slot's other pending steps are cancelled and the worker
  goes on with the next slot, reading each next step from the run as stored. The run ends
  `succeeded` when a slot is done, else `failed` with its first failed slot's step, slot code
  (`slot_failure_code`) and reason (`finish_day_run`); `GET /runs/{id}` answers each slot's
  failure and `slot_counts`. A honoured cancel stops exactly one step with `run_cancelled`
  (`cancel_scoped_run`), and the recovery's give-up fails one step `interrupted`. At its first
  claim such a run records the trip planner's graph hash (`StartDayRun`,
  `runs.graph_manifest_sha256`), and a day run whose date is not served fails
  `date_not_served` before any slot; a slot step whose graph changed since fails
  `graph_changed`. A simulation run makes no date check; builds keep the first-failure rule.
- `contracts/openapi.json` is generated from the API and the web's API types are generated
  from it, so a mismatch between the two is a build failure, not a runtime surprise.
- `contracts/play-bundle.schema.json`, the shape of every file of a Play bundle and of
  `index.json`, has one definition: `api/src/pricing_demo/domain/play_bundle.py`. Its types
  are standard-library frozen dataclasses, because the domain imports no third-party package;
  `infrastructure/play_bundle/` validates JSON against them and renders their JSON Schema with
  Pydantic, which reads such dataclasses natively. `make contract` writes the schema and the
  web's types in `web/src/infrastructure/play/generated/`; `make check` fails when either
  differs from what the definition generates. It is not part of the HTTP API.

## The four roles

Both applications use the same roles and the same direction of dependency: inwards.

| Role | Holds | Knows about |
| --- | --- | --- |
| **domain** | entities, value objects, rules, calculations, typed errors | nothing outside itself |
| **application** | use cases (one per intention) and the ports they need | domain |
| **infrastructure** | adapters that implement ports: database, package, trip planner, HTTP client | application, domain |
| **delivery** (`interface/http`, `presentation`) | routes, schemas, components: turns a request or a click into a use-case call | application, domain |
| **composition root** | builds adapters, injects them into use cases | everything |

How the SOLID principles show up here, as things a reviewer can check:

- **Single responsibility** — one use case per module; a route calls exactly one use case; a
  component renders and delegates.
- **Open/closed** — a new source of data is a new adapter of an existing port; behaviour is
  never switched by a flag inside a use case.
- **Liskov** — a fake and its real adapter pass the same contract test suite
  ([`testing.md`](testing.md) § Contract tests), so one can stand for the other.
- **Interface segregation** — a port holds only what its use cases call. Split a port before
  it grows a method only one caller needs.
- **Dependency inversion** — ports are declared in `application/`, implemented in
  `infrastructure/`, and chosen in the composition root. A use case never constructs an
  adapter.

## API (`api/`)

```
api/
  pyproject.toml  uv.lock  .python-version  alembic.ini  Dockerfile
  src/pricing_demo/
    domain/                    stdlib only; frozen dataclasses; no I/O
    application/
      ports/                   one Protocol per module
      use_cases/               one use case per module: a class with execute()
      step_registry.py         the executor of each step, filled by the worker's composition root
      run_step_writes.py       the writes of a step's key, reason and counts through the run queue
    infrastructure/
      config/                  settings read from the environment
      persistence/             engine, the shared metadata, repositories, component reports,
                               the fake settings, migrations/
      pricing_model/           the package gateway: the probes, the city preparation and its
                               stage child (stage_runner.py is the child's entry; worker only),
                               the routes step's progress reader (routes_progress.py), sort
                               (routes_file.py) and retry policy (retry_policy.py), and the
                               real PricingSolver (pricing_solver.py, with the pure readers
                               solve_reading.py and choice_coefficients.py)
      trip_planner/            the OpenTripPlanner client
      fakes/                   every fake adapter, one module per kind
    interface/
      http/                    app factory, error mapping, schemas, the e2e test seam
        routers/               one module per feature: a factory that takes its use case
    bootstrap.py               composition root: adapters → use cases → routers → app
    asgi.py                    the ASGI entry point: create the app from bootstrap
    worker/                    the worker's entry point (pricing-demo-worker) and composition root
  tests/
    unit/                      domain and use cases, with fakes; mirrors src/
    contract/                  one suite per port, run against the fake and the real adapter
    integration/               adapters against a real PostgreSQL (marker: integration)
    live/                      the real package, solver and trip planner (marker: live)
    characterisation/          the unmodified package on committed fixtures (marker: characterisation)
    architecture/              tests of the rules a linter cannot express
```

### Allowed imports

| Package | May import | Never imports |
| --- | --- | --- |
| `domain` | the standard library | any other layer, any third-party package |
| `application` | `domain`, the standard library | `infrastructure`, `interface`, `fastapi`, `sqlalchemy`, `pydantic`, `httpx`, `sum_nsm_dynamic_pricing`, `gurobipy` |
| `infrastructure` | `application`, `domain`, its libraries | `interface` |
| `interface` | `application`, `domain`, `fastapi`, `pydantic` | `infrastructure`, `sqlalchemy`, `sum_nsm_dynamic_pricing` |
| `bootstrap`, `asgi`, `worker` | everything | — |

`sum_nsm_dynamic_pricing` and `gurobipy` are imported only inside
`infrastructure/pricing_model/`. These rules are `import-linter` contracts in
`pyproject.toml` and an allowlist test in `tests/architecture/`, run by `make check`.
Dynamic imports are refused outside that folder: `importlib.import_module` and
`builtins.__import__` by the linter, a bare `__import__(…)` by a test in
`tests/architecture/`. Only the architecture tests may call `import_module`, to walk the
layers.

### Routes and the composition root

A feature's router module exposes a factory that receives its use case and returns the
router. `bootstrap.py` builds the adapters, then the use cases, then the routers, and hands
them to the app factory; adding a feature adds lines there and never changes the app
factory. The app factory also takes a `lifespan`, through which the composition root
releases what the adapters hold (the database engine) at shutdown. Two kinds of route call no use case, and no other may: `GET /api/health`
(liveness, used by the container health checks; it touches nothing) and the e2e test seam
under `/api/test-control`, whose protocol belongs to the delivery layer because no use case
needs it.

### The model behind a port

The package is installed from `../sum_nsm_dynamic_pricing` as it is. The application sees it
only through ports. The adapter translates between the product's vocabulary and the
package's (`P_bar`, `theta`, file layouts), runs it, and turns what it writes into domain
objects. A fake adapter (in `infrastructure/fakes/`, like every fake) returns deterministic
data and is what every test and the e2e stack use; `PRICING_DEMO_ADAPTERS=fake|real` selects
the set in the composition root. Storage is the real PostgreSQL in both sets.

The four steps run in a stage child. The worker writes a spec file (`stage-spec.json`: the
step, the working directory, the worker's pid, the package's settings) and starts
`python -m pricing_demo.infrastructure.pricing_model.stage_runner {spec.json}` in its own
session and process group, with the step's working directory as current directory and its output
in `stdout.log` and `stderr.log` there. The child installs a handler on the logger
`sum_nsm_dynamic_pricing` that appends JSON lines to `progress.jsonl`, runs the package, and
leaves `outcome.json` (`status` and `counts`, or the exception's type, message and traceback);
it exits on its own when its parent pid changes (checked every 2 s). The worker reaps it only
through `os.wait4`, which also gives its peak memory, and maps what it left: `done` with counts,
`instance_unbalanced` for the package's second validation failure, `stage_error` for any other
exception ("{type}: {message}", the traceback only in the log), `killed` for a signal the worker
did not send. A cancel sends SIGTERM to the process group, SIGKILL after 10 s, and the working
directory is deleted. The run step stores `log_excerpt` (the whole log up to 256 KiB, else the
first and last 128 KiB) and `peak_rss_bytes`. Step 4 also writes `option_bike_legs.json`, the
bike-leg count of each option from the package's own parser.

Besides the build steps and the solve (`pricing_model`), the child runs two steps of its own:
`candidate_pairs` (the hub pairs of a hubs file, for the per-pair constants) and
`tipping_prices` (after a solve, in the solve's working directory: rule `tipping-price v1`, the
package's `compute_p_off` on the slot's instance at the slot's fares, settings in the spec's
`tipping`; it writes `tipping_prices.json`, which the `TippingPrices` adapter reads and which
is not one of the solve's files; see [`model-notes.md`](model-notes.md)).

Step 3 (routes) runs in the same child. The worker writes `otp_timestamp` (the slot's date
and time from the request's `SlotMoment`, local wall clock with a `Z` suffix), `otp_url`, `otp_workers` and the version's
minimum trip distance into the spec; the child sets the route builder's logger to DEBUG and the
client's to INFO, deletes any `od_cache.json` before and after (a resumed build repeats option ids), and mounts the
demonstrator's retry policy (`PRICING_DEMO_OTP_RETRIES` retries, a fixed wait of
`PRICING_DEMO_OTP_RETRY_WAIT_S` seconds, also on `POST`) on every `OTPClient` the step creates,
restoring the package's own `__post_init__` afterwards; then it sorts `od_results` by (`from_id`,
`to_id`) so that one seed gives one set of travellers. While it runs the worker reads
`progress.jsonl` every 500 ms (and once after the child ended): the total, one query done per
pair line, and each failed query as a `route_failures` row. An unreachable trip planner ends the
step `trip_planner_unreachable`, no pair left `no_public_transport`. Before any child starts, a
graph manifest whose `gtfs_sha256` differs from the data set's timetable fails the step
`timetable_mismatch` (`BuildStepExecutor`).

What the package cannot do as it stands is recorded in [`model-notes.md`](model-notes.md)
and worked around in the adapter, never in the package; so are its coefficients.

### City data

A city data set is one immutable row of `city_datasets` plus a folder
`{data_dir}/datasets/{id}/` (id `geneva-{import date}`, then `-2`, `-3`, ... on the same
day) holding the GTFS copy and one GBFS `station_information` snapshot, with their hashes,
the timetable's validity, time zone and operator (the distinct `agency_name` values of
`agency.txt`, joined by ", "; null for a data set stored before the `gtfs_operator` column), the
available area (the intersection of the stops'
bounding box and the OSM header's box), the preset and the provisional routing moment.
Two worker commands create data sets and nothing else does:
`pricing-demo-worker import-city-data` (`make city-data`; needs the one `.osm.pbf` in
`otp/data/`) and `pricing-demo-worker refresh-bike-stations` (the latest timetable and a new
snapshot). The station feed sits behind the `BikeStationFeed` port: the real adapter runs the
package's Donkey Republic provider in a child process, the fake copies a committed fixture.
The timetable and the street extract are read by `infrastructure/city_data/` (`zipfile` and
`csv` for GTFS, `osmium` for the PBF header). `GET /api/v1/city-datasets` lists the data sets.

A third worker command, `pricing-demo-worker otp-graph` (`make otp-graph`, optional `--dataset
{id}`, default the latest), builds the trip planner's graph from a data set. The use case
`BuildTripPlannerGraph` refuses before it writes anything (no data set, unknown id, another
`*gtfs*.zip` in the graph folder, not exactly one `.osm.pbf`), removes a stale
`graph-manifest.json`, copies the data set's GTFS copy to `gtfs.zip`, writes
`build-config.json` with the feed's first and last valid dates as the service window, the
frozen GBFS 2.3 feed under `gbfs/` from the data set's station snapshot (read and checked before
anything is written; every station open with bikes and docks at capacity, `last_updated` = the
snapshot's fetch time, the same bytes for the same snapshot) and `router-config.json` naming that
feed (`file:///var/opentripplanner/gbfs/gbfs.json`), runs the
build and only then writes the manifest (OTP image, data set id, hashes of `gtfs.zip` and of the
`.osm.pbf`, the build config, the router config, `gbfs_feed_sha256`). The ports are `GraphFolder` (`LocalGraphFolder`, the files in
`PRICING_DEMO_OTP_GRAPH_DIR`, default `otp/data/`), `GraphBuilder` (`ComposeGraphBuilder` runs
`docker compose --profile otp run --rm otp-build`; `FakeGraphBuilder` in the unit tests) and
`GraphFingerprints` (`FileGraphFingerprints`). At start and at each report the worker adds
`graph_manifest` and `graph_sha256` (the hash of `graph.obj`, recomputed only when its size or
modification time changed; both null without a manifest) and `bike_feed` (`frozen` when the
manifest names the frozen feed, `live` when it does not, null without a manifest) to the
`trip_planner` component's `details`; the solver and package reports keep `details = {}`. No route exposes `details`; `GET /system-status` shows `bike_feed` `live` or null as a `limited` trip planner.

A fourth worker command, `pricing-demo-worker verify-build {instance version}`, is the
maintainer's proof that a build is reproducible. `VerifyBuild` reads the stored build (the
area and hubs artefacts the version links to), rebuilds the build's steps 1 and 2
with reuse off through the same `CityPreparation` as a build, in a scratch folder
`{data_dir}/verify/{uuid}/` behind the `ScratchBuilds` port (`LocalScratchBuilds`; removed on
every path), and hands both descriptions to `domain/build_verification.py`, which compares the
file hashes of the steps it is given (`compare_builds(stored, rebuilt, BUILD_STEPS)`; for routes
and travellers steps, the hub pairs both builds have when a query failed in either, options
without their ids). It also draws the per-pair constants again from the rebuilt hubs' candidate pairs
(`CandidatePairs.pairs_in`, `draw_pair_constants`) and compares them with the stored
`pair_constants` rows; each pair that differs or exists on one side only is listed. It writes no
artefact, link, read-model row, route failure, pair constant or run. Exit status: 0 match,
1 differ, 2 the version is unknown or not built, or a step failed.

A fifth worker command, `pricing-demo-worker verify {solve id}`, is the maintainer's proof that a
stored solve is reproducible. `VerifySolve` finds the solve (`Solves.find`), reads its rows, the
version's goals and the fingerprint the solve recorded, solves again through the `PricingSolver`
of the adapter set (the one factory `build_pricing_solver`, shared with the pricing run) in
`{data_dir}/runs/verify-{uuid}/` (removed on every path), and simulates again each simulation
linked to the version and period from what it stored (`Simulations.stored_of`: rule, prices, rows)
with the stored solve's rows or the flat price. `domain/solve_verification.py` compares the rows
table by table (exact floats, a row on one side only is a difference). It writes no row. Exit
status: 0 match, 1 differ, 2 the solve cannot be verified or the new solve failed or was stopped.

A sixth worker command, `pricing-demo-worker play-data {set}` (`make play-data SET={set}`),
turns a Play set into stored days. `RunPlaySet` (`application/use_cases/run_play_set.py`)
composes the Lab's own use cases and never runs a step: it queues runs and reads them every
`PLAY_DATA_POLL_S` seconds, and the running worker executes them (AD-3). It resolves the data set
once (`latest`: the newest `created_at`), finds the instance version whose data set is that one
and whose parameters are the package defaults with each parameter the set names, or creates and
builds it, resolves the date (`first-tuesday`: the first Tuesday among the dates offered), then
creates one pricing version per day named `play/{set}/{day id}/{inputs hash}` and queues its day
run. The inputs hash (`domain/play_data.py`) is the first 12 hex of the sha256 of the day's goals,
stock rule, stock scale, day, date, levels and instance version id: a version is reused only
under that exact name, a day whose inputs changed gets a new version, and the old one is kept,
never changed. A second call queues nothing for a finished day and runs the unpriced slots of an
ended day again, one at a time in time order (`RunPricingSlot`). It writes
`play/out/{set}/runs.json` (`infrastructure/play_sets/runs_report.py`): the data set id, the
instance version, the date and per day its version, latest run, state and failed slots with their
codes. A slot run it cannot queue again (the graph changed since the day run, for
instance) stops that day's re-run and its reason is printed on stderr; the other days are still
reported. Exit status: 0 every day succeeded, 3 a slot failed, 1 a refusal (no report). When
every day succeeded, `play-data` then runs the export below with its own folders (`--sets-dir`,
`--out-dir` as the play-data root, `--bundle-dir`) and prints the bundle's folder as its last
line; a refused export goes to stderr and `play-data` exits 1. Exit 3 exports nothing.

A seventh worker command, `pricing-demo-worker play-export {set}`, writes the Play bundle's core
files from the set's stored days (story p2-2, PA-6). `ExportPlaySet`
(`application/use_cases/export_play_set.py`) reads only what `play-data` stored for the set as
it is now: the data set id of `{play-data root}/{set}/runs.json` (never `latest`, so a data set
imported between the two commands changes nothing), the built instance version of that data set
with the set's parameters (`application/play_instance_lookup.py`, the lookup `play-data` uses;
never created), the date `runs.json` resolved when the set says `first-tuesday`, and for each day
the finished version named after the hash of its current inputs; a stale version is never read.
Every figure is computed in `domain/play_export.py` under the conventions of the epic's SPEC:
riders of 100, the till, the mean bike price on carried trips, the price against the flat price,
the totals over the steps present, the stops on the reference day, the traveller's pair, the
board of the computed days only, the city facts and the provenance. The flat days group the days
by the key of their `flat` simulation at each step: `flat` is the reference day's, a day whose key
differs has its own `flat-{id}`, and the export refuses (`FlatKeysDiffer`) when two days it groups
together disagree. The car cost per km of the city facts is a demonstrator figure (rule
`car-cost-per-km v1`: the least-squares slope of the stored car options' cost against their
distance), read from the model's output. `FilePlayBundles` (`infrastructure/play_bundle/files.py`)
writes `manifest.json`, `city.json`, `days.json`, `pairs.json`, `geometry.json`, `who-pays.json`
and one `day-{id}.json` per day (every flat day included) into a temporary folder, renames it to `{bundle root}/{bundle_id}/` and updates
`{bundle root}/index.json`; it writes nothing outside the bundle root (default
`web/public/play/`, `--bundle-dir`; the play-data root is `--play-data-dir`, default `play/out/`).
Exit status: 0 with the bundle's folder printed, 1 a refusal on stderr (nothing written).
Until the real bundle is exported (Q-A6), the committed `web/public/play/` holds the sample
bundle (`data: sample`), the export of `play/sets/sample.yaml` on the fake adapters, which
`tests/integration/test_sample_bundle.py` reproduces and regenerates with
`PLAY_SAMPLE_BUNDLE=write make test-integration` (story p2-4).

The export also writes `pairs.json`, `geometry.json` and `who-pays.json` (story p2-3); their
content enters the `bundle_id` hash. `pairs.json.traveller` and `.worked_example` are both the
pair `traveller_pair` returns for the traveller stop. For every day id (every flat day included)
and step, each bike + PT option of the pair is listed with a status (G-27): `carried` when the
step offers it and travellers take it, `offered_nobody` when offered with no traveller,
`not_offered` when the step's offers do not hold it. An offer whose option the city does not hold
appears in the day file but not in `pairs.json`, which lists the city's options. The tipping price
and the best other option are read from the solve's stored `tipping-price v1` (p1-4);
`minutes_saved_vs_best_other` is a demonstrator figure (rule `minutes-saved v1`: the fastest
option of the best other mode minus the offer's minutes, the time rule of
`option_prices.option_travel_time_s`). `trip_key` is the offer's legs (mode and from/to stop
names), so the same trip has one key at every step. `split` counts the pair's simulated
travellers per option on the day and on its flat day (a flat day is compared with itself; a
missing flat step is a gap). PT alone costs the fare; a car option costs its stored car cost,
without the parking fee, which is per day (`manifest.city.parking_fee_chf`). `geometry.json` holds,
under `{HHMM}/{arc_id}`, the stored `route_options.geometry` of every option the day files and
`pairs.json` name and of every PT alone and car option, simplified to at most 10 m of deviation
(Douglas-Peucker, `domain/polyline.py`), rounded to 5 decimals and kept `[lat, lon]` as stored;
an option with no stored line has an empty polyline, so the key exists. `who-pays.json` gives per
day and origin hub the traveller-weighted mean of the price against flat (the per-trip
difference of `price_vs_flat_same_trips_chf`) over the day's `steps_present`, and the travellers
paying more and less (simulation figures); a flat day, a day with no carried trip and a day whose
hubs are all within CHF 0.05 of zero is `{"not_separable": true}`. The export refuses when two
days were priced on different instances at a step (`InstanceKeysDiffer`,
`play_instance_keys_differ`), and when two bike + PT options of the pair at one step have the
same `trip_key`, or both have no legs (`TripKeyNotUnique`, `play_trip_key_not_unique`).

The GTFS copy is shaped: after copying, the import hands the copy and the `.osm.pbf` to the
`BusShapeMatcher` port, and `ZipTimetableShapes` writes the tool's `shapes.txt` and the
`shape_id` of the bus trips (route types 3 and 700-799) into the copy; every other entry stays
byte for byte as in the source zip, and `gtfs_sha256` is taken after the rewrite. The real
adapter, `DockerPfaedleMatcher`, runs pfaedle (image `PRICING_DEMO_SHAPE_TOOL_IMAGE`, pinned by
digest) in a container, moving the files with `docker cp` so that it works with any Docker
daemon, and keeps only `shapes.txt` and the trips' `shape_id` from its output; the fake
(`FakeBusShapeMatcher`) draws each bus trip through its stops and needs no Docker. A matcher that
cannot run, exits non-zero or produces no bus shape does not fail the import: the copy stays the
source zip and the data set records `bus_shapes = none`. The columns `bus_shapes`
(`generated` or `none`), `bus_shapes_reason` (set exactly when `none`) and `shape_tool_image`
record the outcome and the tool; the refresh carries them over with the reused copy.

### City instances

A city instance is a named set of parameters on one data set, saved as numbered versions that
never change once saved. Three tables hold it (`city_instances`, `instance_versions`,
`package_fingerprints`), and `pair_constants` holds the constants of its hub pairs: each
candidate pair's baseline travellers at 100 % and parking time, rule `baseline-per-pair v1`
(model-notes entry 32). `RecordPairConstants` writes them once per built version: the worker
calls it when a build run ends `succeeded` (`ProcessNextRun`'s `record_pair_constants`) and, at
its start after the recovery, for every built version that has none (`RunWorker`'s
`pair_constants`); a failure is logged and changes no run. Right after that backfill, before
its first collection, the worker fills the service dates of every city data set imported
before they were stored (`RunWorker`'s `service_dates`, `BackfillServiceDates`: the dates of
the stored GTFS copy's `calendar.txt` and `calendar_dates.txt`, which the import stores for a
new data set in `city_datasets.service_dates`); a data set whose copy cannot be read is logged
and stays null. The candidate pairs come from the
`CandidatePairs` port (`PackageCandidatePairs`, the package's `generate_od_pairs` in a stage
child; `FakeCandidatePairs`, the fake city's 24 pairs). The instance version resource answers
`baseline {lowest, highest, total}`: the bounds of a pair's baseline and the sum of the stored
ones, null while there is none. The
instance's id is the slug of its name, fixed at creation (`Geneva 3 km` becomes `geneva-3km`);
a version is `{instance}.v{n}`. Its routing moment is its data set's: `first_period` derives the
one period (`{version}.mon-08`) the rule check and the build plan read, no table stores it and
the instance resource does not list it.
`city_instances.next_number` is taken and incremented in the
transaction that creates a draft, under a row lock, so a discarded number is never used
again. A partial unique index allows one draft per instance. The 14 parameters are typed
`double precision` columns of `instance_versions`: a value is stored as sent, so a seed of
1.5 is kept and reported as a broken rule. A `BEFORE UPDATE` trigger (declared in the
migration only) raises when a row with `status = 'sealed'` has any parameter column changed.
`runs.instance_version_id` is a foreign key to the version; `run_steps.slot_id` names the slot
of a pricing or simulation run's step (null for a build step).

The ten rules a draft is checked against live in `domain/instance_rules.py`; every `PATCH` of
a draft answers with their results, each naming two values, and with "what changes" against
the version the draft is based on. A rule reports, it never corrects.

At start and with every heartbeat the worker records the package it runs
(`RecordPackageFingerprint`, port `PackageFingerprints`): the sha256 over the package's source
files and the repository commit, `git_dirty`, the version from `pyproject.toml` and the
dataclass defaults of `PipelineConfig`, `InstanceParams` and `OptimizerParams`, and the twelve
choice-model coefficients of the solver (`choice_coefficients`, read with `ast` from the solver's
source), read in child processes by `infrastructure/pricing_model/package_fingerprint.py`. The row
is insert-if-new (a row recorded before the column existed gets its coefficients once), and
its fingerprint is also written on the worker's `workers` row (no foreign key: the e2e reset
truncates both tables). The API reads the latest row for "start from the package defaults".
The fake adapter set records a fixed fingerprint whose defaults are constants copied from the
package.

### Pricing versions

A pricing version holds the goals of one built instance version under a letter, and a day: its
date (`date`, null until set), its first and last slot times (`from`, `to`, `HHMM`) and the
minutes between two slots (`every`), with `origin` (`one_period` for a version priced as the one
period before days, migrated to a one-slot day; `day` otherwise). Two tables hold it
(`pricing_versions`, `pricing_version_slots`: one row per slot, id `{version}.{HHMM}`, its
`time`, demand `level` and `is_last`); `pricing_versions.id` is
`{instance version}.{letter}`, and `instance_versions.next_pricing_letter` is taken and
incremented under a row lock in the transaction that creates a draft (`PricingVersions` port,
`PostgresPricingVersions` and `FakePricingVersions`, one contract suite), so a letter is never
reused; letters past Z go on as AA, AB. `POST /api/v1/instance-versions/{id}/pricing-versions`
(`CreatePricingVersion`) needs a built version (`instance_not_built` otherwise) and starts from
the provisional goals, keeping the fare, parking fee, options shown and flat price of the last
sealed pricing version, or copies `based_on`: its goals, and its day with its date and slot
levels when it was set up as a day (`origin = day`), the default day when it was priced as one
period (`copied_day`). A new draft starts with the default day (`default_day`: no date, `0600`
to `1800` every 60, 13 slots at level 100). The grid is the server's: `POST` and `PATCH` take
`day {date, from, to, every}` and `levels {HHMM: level}`, and `next_day` (`domain/
pricing_versions.py`) derives the slots with `day_grid(from, to, every)` (`domain/day_grid.py`,
anchored at `from`, the last grid time ≤ `to` `is_last`); `levels` is complete (a grid time
absent from it is 100), and a `day` without `levels` keeps the stored level of each time still
on the grid. The refusals come in this order, the first answering and nothing stored: 422
`time_not_allowed` (`from`, then `to`, off the 15-min grid of 0000 … 2345), `every_not_allowed`
(not 15, 30, 60 or 120), `to_not_after_from`, `slot_not_on_grid`, `level_not_allowed` (not 10 to
300 in steps of 10); then, only when the request sets a non-null date other than the stored
one (`date_changed`), `ListServiceDates` is read (its 409s) and a date not among them is 422
`date_not_offered`. A save that leaves the date as stored never reads the dates, so the autosave
works while the trip planner is down. `update_draft` writes the day columns and replaces the slot
rows in one transaction under the version's row lock. Every answer lists each slot with its
`travellers {per_pair_low, per_pair_high, total}` (`travellers_at` of `domain/
pair_constants.py`: `slot_travellers` of the instance version's `baseline_bounds`, and the sum
over its `pair_constants`, null while it has none). A draft whose day has no date (the default
day) cannot run: its `POST …/runs` answers `date_not_set`. The eight goals are `double precision` columns stored as sent;
a `BEFORE UPDATE` trigger (in the migrations only) raises when a sealed row has one of them or
one of its day columns (`date`, `from`, `to`, `every`) changed (`origin` and the name stay
free), and a trigger on `pricing_version_slots` refuses an insert, an update of `time`, `level`
or `is_last`, or a delete of a sealed version's slot while the version row exists (deleting the
version still removes its slots by the cascade). `PATCH` answers the rule results of
`domain/pricing_rules.py` (every amount 0 or more, options shown at least 1), each failure
naming its value. The state of a
version (`draft`, `queued`, `running`, `failed`, `cancelled`, `result`) is `version_state`
(`domain/pricing_versions.py`), the first rule that holds: `draft` when not sealed; `queued`
(with `queue_position`) or `running` (with `slots_ended`) while its day run is; `result` once a
slot is priced (`slots_priced` of `slots_total`); `cancelled` when it has no day run or its day
run was cancelled before a slot ended; `failed` otherwise. Its day run is its latest `pricing`
run of scope `day` that a worker claimed (`was_claimed`) or that is still queued; a slot re-run
never moves a `failed` or `cancelled` version except to `result` when it prices its slot. A
slot is priced (`is_priced`, `domain/slot_states.py`) when it has a solve with a solution and
both simulations under one same rule, of any rule version. `GET
/pricing-versions/{id}/slots` (`ListPricingVersionSlots`) answers each slot merged across the
pricing runs by `merged_slot_state` (its state in the active run, else `done` when priced,
else from the latest ended run that touched it) and the same state fields. `runs.pricing_version_id` is a foreign key to `pricing_versions.id`.
Deleting a pricing version removes its slots (with the `slot_steps` and `slot_summaries` rows of
its slots, which do not cascade), finished runs and their steps in one transaction (`run_active` while a run of it is queued or running). `DELETE` of an instance
version or of a city instance answers 409 `has_pricing_versions` (with `pricing_version_ids`)
while pricing versions exist, unless `?including_pricing_versions=true` is sent.

A version also holds a stock rule and a stock scale (story p1-3; `pricing_versions.stock_rule`,
text, check `seeded` or `chained-stock`, default `seeded`; `stock_scale`, double, check 1 to 2,
default 1; rows stored before them are `seeded` at 1, revision `b3e9f1c7a052`). `POST` sets them
(absent: `based_on`'s, else `seeded` and 1) and `PATCH` on a draft changes them (absent:
unchanged; `null` is `validation_failed`); the domain refuses another value with 422
`stock_rule_not_allowed` or `stock_scale_not_allowed` before anything is stored, after
`version_sealed` on a sealed version. `GET` answers both. They are set by `play-data`; the Lab's
screens do not show them. The seal trigger freezes both on a sealed version, beside the goals
and the day. What they do to a slot is under "Pricing runs" (the start stock of a slot).

### Play sets

The days Play needs are written in one committed file per set, `play/sets/{set}.yaml`
(`working-day.yaml`, `sample.yaml` for the fake city's full Play, `fixture.yaml` for the
tests). The radius, the board, D3's value and the levels live only in the set file; the pilot
G-3 decides them (ARCHITECTURE.md § 12), and no value of a set is repeated in code. A set holds
`set` (its id, equal to the file name), `scenario` (1 or 2), `data` (`sample` or `computed`),
`instance` (`name`, `dataset` = `latest` or a data set id, and any of the 14 city-instance
parameters by their API names; absent ones stay at the package defaults), `day` (`from`, `to`,
`every`, `date` = `first-tuesday` or `YYYY-MM-DD`, `levels` by `HHMM`), `fixed_goals` (pricing
goals held in every day), `stock_rule` (`seeded` or `chained-stock`), `board` (`decisions`, each
with `id`, `label_key`, `goal` or `stock_scale: true`, `options` of `{id, value}` and
`optional`; `cells`: `all` for the product, or a list of maps of decision id to option id) and
`extra_days` (each with `id`, `kind` = `model_default` or `city_card`, `label_key`, `goals`, an
optional `based_on` another extra day and `reference: true` on exactly one of them). Every `HHMM`
and the date are quoted: unquoted, YAML reads `0600` as the octal integer 384, and the loader
refuses it. A key written twice in one map, or a file that is not UTF-8 YAML, is refused too
(PyYAML alone would keep the last value of a repeated key).

`domain/play_sets.py` is pure: `play_set_from_mapping` turns a parsed document into a frozen
`PlaySet` or raises `PlaySetRefused` (422 `play_set_refused`), naming the field as a dotted path
(`board.cells[3].d2`, `extra_days[1].based_on`, `day.levels.0830`) and the value. `days_of`
lists the cells in board order, then the extra days; a cell's id is
`d1-{option}_d2-{option}_…`, one segment per decision that is not optional or has more than one
option (so `_d5-` appears only when D5 offers a choice); an extra day keeps its own id. A day's
goals are the fixed goals, then the cell's options, or the `based_on` chain from its root down
and the day's own; its stock scale is the cell's `stock_scale` option, else 1. The `PlaySets`
port (`load(set_id)`) has the adapter `infrastructure/play_sets/yaml_files.py` (`YamlPlaySets`,
the only module that imports `yaml`; an id other than `[a-z0-9-]+` or a missing file is
`PlaySetNotFound`, 404 `play_set_not_found`) and the fake `InMemoryPlaySets`; one contract suite
runs against both. The worker command `play-data` (below) is what reads it.

### Slot summaries

Each priced slot's numbers (ARCHITECTURE.md § 6.1 of the initiative) are stored once in
`slot_summaries`, keyed by slot, derivation version (`SLOT_SUMMARY_DERIVATION_VERSION`), rule id
and rule version, the numbers as jsonb, each an `OptionalNumber` `{value, unit, source, group}`
whose value is null where it would divide by zero or nothing is offered. `domain/slot_summary.py`
is the only module that computes a row (`summarise_slot`, reusing `summarise_result`,
`simulated_goals` and `offered_rides`); `slot_reading` reads a slot `summarised`,
`not_summarised` (priced, no row for the current derivation and rule) or `not_priced`. The
inputs are read by `application/slot_summary_inputs.py`, through the slot's `slot_steps` rows,
its solve and the failed queries of the run step that produced its routes. Step 5b
(`TravellerSimulationStepExecutor`, in `execute` and in `keep`) hands the row to
`Simulations.store(new, links, summary=row)`, which writes it in the transaction of the links,
insert on conflict do nothing; a `simulation` run under a new rule adds a row beside the old
one. The `SlotSummaries` port (`put`, `current`; `PostgresSlotSummaries`,
`InMemorySlotSummaries`) serves the backfill: `BackfillSlotSummaries` writes the row of every
priced slot with both simulations under the worker's current rule and no current row, at the
worker's start before its first claim (`RunWorker`'s `backfill_slot_summaries`; an unreadable
slot is logged and skipped) and in `pricing-demo-worker backfill-slot-summaries` (exit 1 when a
slot was skipped, each on stderr with its id). The Alembic revision writes no row.
The station figures of a row (`stations_empty_start`, `stations_full_start` and the balance
term) read the slot's actual start stock: `SlotSummaryInputs` passes the instance's stations
with the `model_prices` start stock of the slot (`StartStocks`, `start_stock.with_start`), and
the row holds `bikes_added` and `bikes_not_fitted` (unit `bikes`, source `derived`; 0 and 0 for
a slot with no start stock of its own, null for a chained slot after the first) from
`more-bikes v1`. These two names were added without a change of formula: the derivation stays
1 and a row stored before them reads them as absent. A chained slot whose previous slot has no
end stock under the rule gets no row (`SlotInputsMissing`).

### The day of a version

`GET /api/v1/pricing-versions/{id}/day` (`GetDay`) answers a version whose day run has started:
every slot with its level, its state (`waiting_again` or `running_again` while a run of scope
`slot` on it is queued or running, or a run of scope `slots` has the slot waiting or running,
`again_state` of `domain/slot_states.py`; else `slot_reading` over `is_priced`), the failure of the
latest run that touched it (`merged_slot_state`) and its current summary; the day's figures;
and the compute time. `GET /api/v1/pricing-versions/{id}/hub-pair-slot-prices`
(`ListHubPairSlotPrices`) answers the mean bike price of every candidate hub pair
(`pair_constants`) at every slot (`priced`, from the slot's solve rows and route options by
`offered_rides` and `derived_pair_bike_rides`; `no_bike_option`; `not_priced`). Both share the
guard of `application/day_guard.py`: 404 `pricing_version_not_found`, 409 `no_result` for a
draft, a day run queued and never claimed, or no day run. `domain/day_figures.py` computes the
day's figures from the `summarised` slots only, each a `DayNumber` (`OptionalNumber` with
`runs`, the slots in the figure): the means weighted by each slot's model bike rides (never a
mean of slot means; null over no ride), the lowest and highest price with their slot, option
and floor group (prices equal within 1e-9, the earliest slot on a tie), the modal split and the
car-share change in points, profit, ridership and mean price paid with the model's prices and
the flat price and their difference (model minus flat); stations empty or full per slot only.
`domain/compute_time.py` gives one row per (slot, ended run) in which a step of the slot
started (`kept` reads `reused`; no duration from a null time), the totals, and the instance
build, outside every total. The day reads at most 15 statements whatever the slot count:
`PricingVersions.get` and `slots_of`, the system status, `SlotSummaries.current` once for every
slot, `RunRepository.runs_of_pricing_version` (the runs, then their steps),
`Solves.priced_inputs_of` (the solves, then the simulation links: what `is_priced` reads) and
`Builds.latest_succeeded_build_run`; never a solve row or a simulation row
(`tests/integration/test_day_load.py`).

### Pricing runs: a day run, four steps per slot

`POST /api/v1/pricing-versions/{id}/runs` (`RunPricingVersion`) checks, in this order, that the
version exists (`pricing_version_not_found`), that a draft breaks no rule (`rule_broken`, whose
problem document carries `pricing_failures`), that its day has a date (`date_not_set`), that no
run of it is queued or running (`run_active`), that a sealed version has no day run and was
not priced as one period (`already_run`), that the trip planner the worker reports reads the
frozen bike feed (`bike_feed_live`) and that `can_run_pricing` holds (`component_unavailable`: storage, the runner,
the package and the solver; the trip planner is not needed: each slot's routes step fails on its
own while it is down). It then, in one transaction (`PricingVersions.queue_run`, under the
version's row lock), seals the draft when its goals are still the ones checked and inserts a
`pricing` run of scope `day` (`runs.scope`; `runs.slot_id` names the slot of a run of scope
`slot`, check `ck_runs_scope`) whose steps are `plan_day_run(slots)` (`domain/day_runs.py`): for
the slot at index i, in time order, positions 4i+1 … 4i+4 `routes` (3), `travellers_and_bikes`
(4), `pricing_model` (5) and `traveller_simulation` (5b), each naming its slot and queued with
no input key. The answer is 202 with the run and `Location: /api/v1/runs/{id}`.
`GET /api/v1/runs/{id}` answers the run's `scope`, `slot`, each step's `slot` (`HHMM`) and
`slots[]`, the state of each slot read from its steps by `slot_state` (`domain/day_runs.py`).

The worker runs a slot's `routes` and `travellers_and_bikes` with the build's executor
(`BuildStepExecutor`). Their keys (`slot_step_inputs` of `domain/build_plan.py`) read the
instance version's stored `area` and `hubs` links (never keys recomputed now), the slot's own
routes step's key, and the slot's moment: the routes key holds `routing_moment {date, time,
direction: depart_at, override: "depart-at v1"}`, so a migrated arrive-by artefact is never
kept for a slot; the travellers key holds `demand {level, rule: "baseline-per-pair v1"}`. A step
whose key has an ingested artefact is `kept` (from another version of the same instance on the
same date and slot time, or an earlier run). Either way the slot's `slot_steps` row is written
(`Artifacts.link_slot`, an upsert) before the step's end is recorded; a day run never links an
artefact to the instance version, and the slot's pricing model and simulation read its instance
through that row.
A day never runs again once it has a day run, whatever its end: a failed slot runs again alone
through `POST /api/v1/pricing-versions/{id}/slots/{HHMM}/runs` (`RunPricingSlot`), a `pricing`
run of scope `slot` with that slot's four steps (`plan_day_run` of the one slot; steps whose
artefact is stored come back `kept`) that carries the day run's `graph_manifest_sha256`, so its
routes step fails `graph_changed` on another graph. Its refusals, in order:
`pricing_version_not_found`, `slot_unknown`, `no_day_run`, `date_not_served`, `run_active`,
`slot_priced`, `component_unavailable` when the worker has not reported the trip planner,
`graph_changed` (no manifest, none recorded by the day run, or another hash) and
`component_unavailable` by `can_run_pricing`. Every slot not priced (failed, or not run because
the run stopped) runs again in one run through
`POST /api/v1/pricing-versions/{id}/unpriced-slots/runs` (`RunUnpricedSlots`): a `pricing` run of
scope `slots` (no `slot_id`; check `ck_runs_scope`, migration `d4a8b6e1f372`) whose steps are
`plan_day_run` of those slots (`not_priced` of `domain/day_runs.py`), carrying the day run's hash
as a slot run does; it is never the day run (`day_run_of` reads scope `day` only). The worker
runs one run at a time and a version has one queued or running run at most
(`uq_runs_active_subject`), so slots never run side by side: the slots of this run are priced
one after the other, a failed step failing its slot only, as in a day run. Its refusals are
those of a slot run without `slot_unknown`, `all_slots_priced` in place of `slot_priced`.
"Run again" (the same request as the first run) stays only for a day run cancelled while queued
and never claimed, which is no day run.

The worker registers two executors (`worker/main.py`, `register_pricing_steps`); each is also the
step's keeper.

- `PricingModelStepExecutor` computes the solve's key (`domain/pricing_keys.py`: the seven solver
  goals, the fixed solver inputs, the step-4 artefact key and the package fingerprint;
  the flat price is not an input) and writes it to the run step. A stored solve with that key
  (`Solves.is_stored`) makes the step `kept` ("kept: these goals were already solved on this
  instance") and gives the version its own `solves` row (`Solves.link_stored`). Otherwise it
  probes the solver again and reports the answer (a `limited` solver fails the step with
  `solver_size_limited`, an `unavailable` one with `stage_error`), copies the step-4 artefact's
  `Instance_1.json` into a working directory, solves through the `PricingSolver` port, stores the
  named output files as an artefact of step `pricing_model` and, in one transaction
  (`Solves.store`), the artefact row, the rows of `solve_rows` (a `PT+Bike` row only for an offered
  option, of which a pair has at most "options shown"; `PT-Only` and `Car` rows for every option,
  outside that count: model-notes entries 14, 33 and 34), the `gamma` of each hub pair in `solve_ods`
  and the version's `solves` row for the slot, whose id is the slot's (quality and provenance). The same transaction stores the
  solve's `result_summaries` row for the current `DERIVATION_VERSION`: `domain/derived_result.py`
  computes every number the demonstrator derives from the rows (the read model's options, bike
  movements, stations, hubs and hub pairs), each under a `derived_*` name, and the package's own
  `optimizer.summarize` record is stored beside it as it was written. A kept solve adds a summary
  only when none exists for its derivation version. A failed store or computation is
  `stage_error`; the working directory stays after a failure. After the solve and before its
  files move, the `TippingPrices` port computes the tipping price and the best other option of
  each offered option (its `PT+Bike` rows) from the working `Instance_1.json` at the version's
  `pt_fare_chf` and `car_parking_fee_chf` (rule `tipping-price v1`, `domain/tipping_prices.py`;
  the fake in the fake set, the package in a stage child in the real one); the same transaction
  stores them in `option_tipping_prices`, keyed by the solve's key and the option, deleted with
  the artefact. A failure fails the step with its code and stores nothing; a stop stops it. A
  stored solve that has `PT+Bike` rows and no tipping prices is not kept: the step solves it
  again and adds them. No route reads them; the export does (epic p2).
- `TravellerSimulationStepExecutor` builds the simulation's instance from the read model
  (`domain/simulation_inputs.py`), runs the rule behind the `TravellerSimulation` port
  (`BalancedScore`, `balanced-score` v1, provisional until Q-39) with the model's prices and with
  the flat price, and stores in one transaction (`Simulations.store`) each new simulation with its
  four child tables and both links of `pricing_version_simulations`. A simulation is content-keyed
  (`simulation_key`, `simulation_inputs` version 2, `"inputs_version": 2`: the slot's instance
  key, which carries its date, time and level, and no period; the rule with its version and
  parameters, the scheme, the solve key or the flat price, the fare and the parking fee), so
  versions of one instance with the same instance key, flat price, fare and parking fee share
  one `flat` row; a stored key is reused and, when both are stored, the step is `kept` ("kept:
  already simulated with the same prices and rule"). Rows stored under version 1 (which named
  the period the slot was) keep their keys and their links, never re-keyed: a slot whose two
  schemes are already linked under the current rule (id, version and parameters) is `kept` with
  those links as they are, so a migrated version re-simulated under its own rule finds its
  stored simulations again. A
  stopped step writes nothing; a broken check fails it with `simulation_check_failed` and the
  solve stays. A car option needs its cost and parking time, which step 4's ingestion now stores
  in `route_options`; an artefact ingested earlier has nulls, and its simulation fails with
  `stage_error`.

**The start stock of a slot** (story p1-3; `domain/start_stock.py`, `application/start_stocks.py`
`StartStocks`). A version with the stock rule `seeded` at scale 1 has none: its keys, its
instance file and its results are those of a version before stock rules existed. Otherwise
every slot has one, by station: `seeded` at a scale above 1 gives each slot its seeded draw
under `more-bikes v1` (min(capacity, round half up(scale × seeded)), capacities unchanged);
`chained-stock` gives slot 1 its seeded draw (× the scale, rules `chained-stock v1` and
`more-bikes v1`) and slot n > 1 the end stock (`simulation_stations.bikes_end`) its version's
simulation of slot n − 1 left, capped at capacity (`chained-stock v1`). The previous slot is the
one before in the version's slot order and its link is the one of the same scheme under the
rule the simulation step uses: the solve and the `model_prices` simulation read the
`model_prices` chain, the `flat` simulation the `flat` chain. The stock reaches the solve
(`SolveRequest.station_inventory`: both solver adapters write it into the working
`Instance_1.json`, model-notes "Input overrides of the adapter"), each scheme's simulation
instance, the result summary and the slot summary; its rules and sha256 are in the solve key
and both simulation keys (`"start_stock": {rules, sha256}`, absent without one), so a chained
slot never reuses a seeded result and versions with the same flat key and flat start stock
share their `flat` simulations. A chained slot whose previous slot has no end stock (it failed,
or is not simulated under the current rule) fails its `pricing_model` or `traveller_simulation`
step with `previous_slot_missing` (slot code `previous_slot_missing`) before anything is probed
or copied: the slot only fails and the run goes on; a later run of the unpriced slots, in time
order, heals the chain. A `simulation` run under another rule makes no solve: a chained slot
keeps the solve made from the `model_prices` chain of the rule it was priced under, while its
two simulations and its slot summary start from the chain of the new rule (a limit, left as
it is).

A run succeeds only when both steps are done or kept. The `pricing_model` step has an executor in
both sets: the fake `PricingSolver` in the fake set, and in the real set `PackagePricingSolver`
(`infrastructure/pricing_model/pricing_solver.py`), which runs the stage `pricing_model` of the
stage child (`InstancePipeline.optimize` of the unmodified package, then `solve_facts.json` with the
Gurobi version and the platform) and reads the child's `stdout.log` and
`optimization_instance_results.json` into a `Solve` (`solve_reading.read_solve`): the size-limit
error printed by the package is `solver_size_limited`, no result or a status without a solution is
`solver_no_solution`, a `TIME_LIMIT` solve with a solution is a result with `time_limit_reached`.
The simulation is the demonstrator's own domain code and runs in both sets. The rule is read
from a callable, once per step execution (`simulation_rule_source` in `worker/main.py`): the real
set returns `BalancedScore()`; the fake set returns `FakeSimulationRule(fake_settings).current()`,
which reads the staged `pricing_model.simulation_rule` of the fake settings. The worker records the
rule it uses (`{id, version, parameters}`, `SimulationRule.record()`) on its
`workers.simulation_rule` at its start and with every heartbeat, so a staged rule shows within one
heartbeat. The fake `PricingSolver` (`infrastructure/fakes/pricing_solver.py`)
computes its rows from a fixed formula of the version's goals, offers fewer options than the flat
scheme does (none from hub `H6`, and at most "options shown" PT + bike options per pair beside
every PT-only option, as the package counts them) and labels its provenance `fake`.

#### Simulating a stored version again

"The rule" is the triple (rule id, rule version, rule parameters), the value `SimulationRule`
(`domain/traveller_simulation.py`). `GET /api/v1/system-status` carries it as `simulation_rule`:
the `workers.simulation_rule` of the worker with the latest heartbeat, `null` when that
heartbeat is not live (`ReportedComponents.simulation_rule`, `SystemStatus.simulation_rule`).

`POST /api/v1/pricing-versions/{id}/simulations` (`SimulatePricingVersion`) checks, in this order,
that the version exists (`pricing_version_not_found`), that no run of it of any kind is queued or
running (`run_active`, `PricingVersions.active_run_id`), that it has a priced slot
(`PricingVersions.priced_slots`, else `no_result`), that `can_simulate` holds
(`component_unavailable`: storage and the runner only, so a missing solver, package or trip
planner does not refuse it) and that at least one slot is a target (`simulation_current`). The
targets are the priced slots whose two schemes are not both linked under the live worker's rule
(id, version and parameters); with no rule reported, every priced slot. A slot that is not
priced is never a target, even with a solve (a slot whose day run failed at
`traveller_simulation`): only a slot re-run prices it. It queues a run of kind `simulation`,
scope `day`, with one `traveller_simulation` step (5b) per target slot in slot order, through
`queue_run(run, None, None)`; each step reads its slot's stored solve, so no solve and no solver
probe happen. The run follows the slot rules of a day run (a failed slot does not fail it; a
cancel stops one step; the give-up fails one step) but makes no date check at its claim, and it
is never the version's day run: `day_run_of`, `version_state`, `already_run` and `no_day_run`
read pricing runs only. The new
simulations and links sit beside the old ones: a link is keyed by the rule id and version too, and
the test-control rule is always version 2 or later so that a staged rule never replaces a link of
version 1. `GET /api/v1/pricing-versions/{id}/simulations` (`ListPricingVersionSimulations`) lists
every stored link with its rule and `rule_current`. The version's state derives from its pricing
runs only (`latest_run`, `_last_run_states`): a simulation run never changes it.

Deleting a pricing version also removes its `solves` rows and its links to simulations
(`pricing_version_simulations`) in the same transaction. The version marked in `showcase` (one row
at most, port `Showcase`) is refused with `IsShowcase` (`409 is_showcase`) under the version's row
lock; the foreign key cascades, so `DeleteInstanceVersion` and `DeleteCityInstance` read the
port first and refuse with `IsShowcase` when the showcased version is below the target, before
`run_active` and `has_pricing_versions`. That read is outside the deletion's transaction: a
`PUT /showcase` committed between the two would still be cascaded away.

The result routes (`GET /pricing-versions/{id}/result`, `/hub-pair-results`, `/hub-results`) read
the stored summary, never recompute it: `ResultLookup` says a slot has a result when it is priced
(`is_priced`, the predicate the version's state reads), a pricing run priced it (`priced_by`, the
run its provenance names), the slot's solve has a summary of the current derivation version and
both schemes have a simulation of the slot. The version's latest pricing run never decides it: a
slot run again (queued, running, failed or cancelled) or a day run cancelled after a slot ended
leaves every priced slot its result. `?period=` names the slot through the one slot parser,
`resolve_slot` (`domain/slots.py`): an `HHMM` of the version's slots; on a version of origin
`one_period` also its legacy period id `{instance version}.mon-08` or the key `mon-08`
(`slot_resolved_from_legacy`); anything else is `SlotUnknown` (`422 slot_unknown`). Absent selects
the first slot with a result (`slot_defaulted`), a slot without one selects the first slot with
one (`slot_not_priced`), no slot with a result is `ResultNotFound` (`404 no_result`). Every answer
carries `slot` (`HHMM`), the version's `date` and the three flags. The hub-pair results read the
slot's options through its `slot_steps` row. The result shows
the latest simulation of each scheme and every number as `{value, unit, source, group}`; the
solve's quality, the objective's terms and the package summary (`advanced.package_metrics`, every
metric of `domain/package_metrics.py` in the notebook's order) are in the advanced group only.

`GET /api/v1/comparisons?pricing_versions=a,b[,c,d]&period=` (`ComparePricingVersions`) puts two to
four finished versions of one instance version side by side at one time of day, across dates and
slot grids. It checks, in this order, the count (`VersionCountOutOfRange`, `422
version_count_out_of_range`), that each id exists (`404`), that the versions share an instance
version (`DifferentInstances`, `409 different_instances`), that each has a priced slot
(`lookup.priced_times`; `409 no_result`) and the time asked: a well-formed `HHMM` is read in every
version, whether or not it is a slot of it; a legacy key (`mon-08` or the period id) reads `0830`
in every version (`slot_resolved_from_legacy`) when one of them has the origin `one_period`
(the slot parser `parse_slot` of that version); anything else is `422 slot_unknown`. Without
`period` it compares the earliest priced slot time among the versions (`slot_defaulted`). Each
version is read once through `GetDay` (the reading of a version's day, never a second one): its
`slot_present`, its `slot_state` (`priced` for a `summarised` or `not_summarised` slot, else
`not_priced`), its `nearest_slots` (`nearest_slots` of `domain/comparison.py`: the latest priced
slot before the time and the earliest after it) and its `day_line` (every slot, `priced` with the
slot summary's mean bike price, `not_summarised` or `not_priced`). Only the versions priced at the
time enter the table: their results (`ResultLookup.find_exact`), rows, best values, flat references
(one per flat simulation key and cost of one ride: two references may read the same stored flat
simulation, each with its profit computed from its own cost) and identical-solve groups; the
per-pair and per-hub differences are those of the last two of them, none (and
`pair_differences.a`, `.b` null) with fewer than two. A version without the time, or not pricing
it, is never refused for it; a time no version prices answers every version with an empty table.
Nothing is stored: all of it is computed in `domain/comparison.py` from the stored results on each
request.

### The traveller view's reads

Four routes answer the traveller view from PostgreSQL alone, so it works when the trip planner
is down (NFR-2): none of their use cases has a trip-planner, solver or worker port. They read
through one port, `TripReads` (`area` of an instance version; `slot_hub_pairs`, `pair_options`,
`pair_failures` of a slot, and `pair_options_by_slot` of several slots at once, read only through
their `slot_steps` rows), implemented by
`StoredTripReads` over the stored ports (instances, artefacts, read model, route failures, runs);
`PostgresTripReads` and the in-memory fake `InMemoryTripReads` only wire it, and
`tests/contract/test_trip_reads.py` runs one suite against both. `ReadModel.route_options_of_pair`
reads the options of one pair without loading the instance's options. The failures of a pair are
those the step that produced the slot's `routes` artefact (`artifacts.run_id`) recorded: its
position is `routes_step_position` (`domain/runs.py`), step 3 of a build, else the run's routes
step whose slot time is the artefact's routing time. A slot that kept another version's artefact
finds the failures that version's run recorded.

`GET /api/v1/trip-quotes?pricing_version=&period=&from=lat,lon&to=lat,lon` (`QuoteTrip`) quotes a
trip hub to hub at one slot, `period` read by the one slot parser; `from` and `to` are each
optional, one at least. It checks, in this order, the points (`NoPoint`, `MalformedPoint`:
`422 no_point`, `422 malformed_point`), the version (`404 pricing_version_not_found`), the slot
(`SlotUnknown`, `422 slot_unknown`) and the result (`404 no_result`). Per point,
`domain/trip_quotes.py` decides in this order: farther than the instance version's radius from its
centre, `outside_zone`; farther than `NO_HUB_MARGIN_M` (300 m) from every hub outline (0 inside,
metres in a local equirectangular projection centred on the point), `no_hub_here` with the hub of
the nearest outline and the distance from it; else `matched` to the hub with the nearest centre
(haversine). A hub has no place name in the package: its `hub_name` is its stop nearest to its
centre, or its nearest bike station when it has no stop. The quote's `status` is the first that
applies: `one_point`, `outside_zone`, `no_hub_here`, `same_hub`, `under_minimum_distance` (the
distance between the two centres is under the instance version's `min_od_distance_m`, the package's
rule), `no_route` (a `pt_bike` row in `route_failures`), `removed_by_quality_check` (the pair is not
in `hub_pairs`), `no_bike_option` (no PT + bike option has a solve row with a bike price: the
PT-only and car options are still returned) and `priced`. Every status answers 200. Options are the
offered PT + bike options and the pair's PT-only and car options; the price is `option_price`, the
duration `option_travel_time_s` (the simulation uses the same function), the flow and the bike
price come from the solve rows, and `most_taken` marks the largest flow of each mode (a tie goes
to the lower arc id). `no_car_option` is true on a `car` route failure or without a stored car
option. Every number is `{value, unit, source, group}` with group `headline`.

`GET /api/v1/trip-quotes/day?pricing_version=&from=lat,lon&to=lat,lon` (`QuoteTripDay`, S-6 row 3)
prices the trip at every slot of the version in one answer. It refuses as `/trip-quotes` does
(`422 no_point`, `422 malformed_point`, `404 pricing_version_not_found`, `404 no_result` when no
slot is priced) and answers `status`, the slot-independent part of the quote's status
(`pair_status` of `domain/trip_quotes.py`: `one_point` … `under_minimum_distance`, else `hub_pair`),
the points, the hubs and `min_trip_distance_m` as `/trip-quotes`, and, for a hub pair, `slots`:
every slot in time order with `state` (`not_priced` when the slot is not priced, the § 3.3
predicate; `no_bike_option` when it is and the pair has no offered PT + bike option at it, which
covers no route at that slot and a pair removed by the check; else `priced`), `price` (the
cheapest offered PT + bike option's `option_price`, the function of `/trip-quotes`) and
`cheapest` (every priced slot whose price rounded to 0.01 CHF is the row's lowest; `day_row`). It
reads the version's solve rows of the pair once (`Solves.pair_rows_by_slot`, one statement) and
the slots' options of the pair once (`TripReads.pair_options_by_slot`:
`Artifacts.links_of_slots` and `ReadModel.route_options_of_pair_in`, two statements), whatever the
slot count; `tests/integration/test_trip_quote_day_load.py` pins the statement count.

`GET /api/v1/place-names?instance_version=&q=` lists the stop and bike-station names of the
instance version that belong to a hub and match `q` (case and accents ignored; at least two
characters; a parent station and its platforms are one line; names that start with `q` first; at
most 10). `GET /api/v1/route-options?pricing_version=&period=&origin_hub=&destination_hub=` lists
the stored options of a pair of the version's slot (`period` read by the one slot parser, the
options through the slot's `slot_steps` `travellers_and_bikes` row; `404 no_result` when no slot
has a result) with their legs (`line_kind` `street_path` |
`timetable_shape` | `straight_line`, and a GeoJSON `LineString` of `[lon, lat]` positions) and the
data set's `bus_shapes` flag; the stored leg geometry is `[lat, lon]` pairs.

### Builds and the artefact store

`POST /api/v1/instance-versions/{id}/builds` (`BuildInstanceVersion`) checks, in this order,
that the version exists, that a draft breaks no rule, that no run of the version is queued or
running, that its latest build has not succeeded, and that the components its plan needs are
available. It then, in one transaction (`Builds.queue_build`), seals the draft and inserts a
`build` run with four `pending` `run_steps`; a sealed version whose build failed or was
cancelled is queued again without sealing. The one-active-run index turns a racing second
request into `run_active`.

A step's **input key** is the sha256 of the canonical JSON (sorted keys, compact, a whole
number written without a decimal) of: the step name, the parameters it reads
(`domain/build_plan.py`: `STEP_PARAMETERS`), the keys of the steps it reads, the snapshot
hashes it reads (the timetable and bike-station hashes for `area`, the timetable's for `hubs`,
the trip planner's graph manifest for `routes`), a slot's moment and level (the slot steps 3
and 4) and the package fingerprint. `otp_workers` is not in any key. A key is null while the
fingerprint (or, for a slot's steps 3 and 4, the graph manifest) is unknown; the step is then planned as rebuilt and the
plan's `build_verdict` says which component lacks it. The API computes the plan from what is
stored (`application/build_planning.py`); the worker computes it again for each step and writes
the key it finds to the run step, so the stored artefacts, not the plan the API made earlier,
decide `kept`.

A **working directory** `var/data/runs/{run}/{step}/` holds a step while it runs, with the
upstream artefacts copied in by the file names the package expects (copies, made writable,
because the package rewrites its inputs). On success the step's outputs move to
`var/data/artifacts/{step}/{key}/` through a temporary sibling name and a rename, so no partial
folder is ever visible; the files are made `0444` and the folder `0555`. One `artifacts` row
holds the key, the step, the canonical inputs, each file's name, sha256 and size, the path
(relative to the data directory) and the package fingerprint; the folder is never changed. A
key whose folder exists is reused: same key, same content. The working directory is deleted on
success and on a stop, and kept on a failure. Once the outputs are stored the worker ingests them
into the read model (§ Read model) and only then writes the step's `instance_version_steps` row
(version, step, key; unique on version and step), so the steps already done are readable while
the run goes on and a link always names an ingested artefact. A slot's routes and travellers
artefacts are linked in `slot_steps` (slot, step, key).

`ProcessNextRun` asks a step's keeper (`StepKeeper`, implemented by `BuildStepExecutor` with
the executor) before it starts the step; a step whose key has an ingested artefact moves
`pending` to `kept` at once and costs nothing. The city is prepared through the `CityPreparation` port;
its fake and the pricing-model adapter implement it.

### Deleting, and the collection

`DELETE /api/v1/instance-versions/{id}` and `DELETE /api/v1/city-instances/{id}` answer 204
(`Builds.delete_version`, `Builds.delete_instance`). In one transaction each locks the instance
row and the version rows (the order `create_draft` and `queue_build` lock in), refuses with
`run_active` (409, naming the run) while a build run of any of those versions, or a run of one
of their pricing versions, is queued or running, then with `has_pricing_versions` (409, naming
the pricing versions) unless `?including_pricing_versions=true` is sent, then deletes the pricing
versions with their runs, then the runs with their steps (route failures cascade), the versions
(`instance_version_steps` and `pair_constants` cascade; `based_on_id` of a surviving version is set to null) and,
when no version is left, the instance. A saved, failed or cancelled version goes the same way as
a draft. `next_number` is never decreased, so a number is never reused.

What the deletion leaves, the worker's collection removes (`CollectUnreferenced`): at its start
and every 10 minutes (`COLLECT_EVERY`, on the injected clock) it deletes, one transaction per
artefact, each `artifacts` row no `instance_version_steps` or `slot_steps` row references (its read-model rows
go with it by `ON DELETE CASCADE`; the link is checked again under a row lock, so an artefact
linked meanwhile stays), then its read-only folder under `var/data/artifacts/`, and the
`var/data/runs/{run}/` working directories of runs that no longer exist (never a
`runs/verify-{uuid}/`: the `verify` command removes its own). While any run is
queued or running no artefact is removed: a step stores an artefact before it links it, and a
step that keeps or re-ingests an unreferenced artefact reads it before it links it. A folder is
renamed away (`{key}.removing-…`) before it is removed, so a removal that stops half-way never
leaves a partial folder under the key's name. A failure is logged, the pass goes on, and the next tick tries again. An artefact a `solves`
row references (`solves.input_key`) is not unreferenced, and removing one removes its `solve_rows` and
`solve_ods` by cascade. The same pass first removes the simulations no `pricing_version_simulations`
row links (`Simulations.remove_unlinked`, their child rows cascade), under the same rule that no
run is active.

### Read model

The tables every screen reads, none of which needs a file: `stations`, `hubs` and
`station_hubs` (keyed by the `area` and `hubs` artefacts), `hub_pairs`, `route_options`,
`station_bikes` and `option_station_deltas` (keyed by the `travellers_and_bikes` artefact), each
with a foreign key `ON DELETE CASCADE` to `artifacts.input_key`, `route_pairs` (the hub pairs the
routes step routed, keyed by the `routes` artefact so that the map can draw them while the last
step still runs) and `route_failures`. The API reads PostgreSQL only; it never opens an artefact
folder. An artefact stored before the `route_pairs` migration has no such rows: its pair lines
appear with step 4.

**Ingestion.** After a step's outputs are stored, `StepIngestion` reads the artefact's files
through `ArtifactFiles.read_json` (the last step also reads the routes artefact's
`od_routes.json` and `od_geometry.json`), builds the rows and the step's counts with the pure
readers of `domain/read_model.py`, and `ReadModel.ingest` writes them in one transaction: the
key's rows are replaced, then `artifacts.counts` and `artifacts.ingested_at` are set. The link
is written after it. A failure (a file that is missing or malformed, a database error) rolls
the transaction back, fails the step with `stage_error` and leaves the artefact row and folder
where they are. `ingested_at` decides `kept`: the next build of the version finds the artefact
without it, runs the step as an ingest-only rerun (no working directory, no call to the
preparation) and counts and rows are those a fresh build would write.

**Counts.** The step's counts are stored on its `artifacts` row and on its run step: `area`
`stops` and `bike_stations`; `hubs` `hubs`; `routes` `hub_pairs_requested`,
`hub_pairs_with_routes`, `hub_pairs_removed`, `queries` (two per pair requested),
`queries_failed`, `failure_pct` (`queries_failed` / `queries` × 100) and `retries`;
`travellers_and_bikes` `hub_pairs`, `travellers`, `bike_stations` and `options` per mode. The
artefact also keeps the run that produced it (`run_id`) and the counts that run's step reported
(`reported_counts`): an ingest-only rerun, which has no preparation to ask, reads them back.
`GET /instance-versions/{id}` derives its headline numbers from these: `stops`, `bike_stations`
and `hubs` for a build of its two steps, and also `hub_pairs_with_routes`, `travellers` and the
routes summary for a version built with steps 1–4 before the day runs; they are null until every
build step of the version is linked to an ingested artefact. A slot's routes and travellers are
read through its `slot_steps` rows; the result answers the open slot's `hub_pairs_with_routes`.
`GET /instance-versions/{id}/route-pairs` lists the pairs of the version's linked `routes` artefact
(`[]` for a build of two steps), written by the routes step's ingestion in its transaction.
`GET /instance-versions/{id}/dates` (`ListServiceDates`) answers the dates a day may be priced
on: the data set's stored service dates within the service window of the graph manifest the
worker reports (`build_config`), with the window; the first failing check answers 409, in the
order trip planner ready (`trip_planner_unavailable`), manifest present (`dates_unavailable`),
manifest of the data set's timetable (`timetable_mismatch`), frozen bike feed
(`bike_feed_live`), window readable and service dates stored (`dates_unavailable`). The
resource carries `build_run_id`, the id of the version's latest build run (null for a draft or a
version never built), so a reload or a direct link finds the run to follow. The resource also carries `created_at` (when the version was created, for the one-draft message), `sealed_at` (the instant the version was saved, null for a draft) and `package_defaults` (for a draft, the latest package fingerprint's defaults with the data set's preset centre and radius, derived by `build_view` through `parameters_from_defaults`; null for a saved version or while no fingerprint is recorded), so "Restore the package defaults" needs no other read.

**Route failures.** `CityPreparation.prepare` calls `route_failed` once per failed
trip-planner query as it happens; the executor writes one `route_failures` row for each (run,
run step, slot (null for a build's step), pair, query `pt_bike` | `car`, kind `technical` | `no_route`, message,
attempts) and clears the step's rows before a routes step starts. The run's `failure_pct` is set
when the routes step is done or kept. A kept routes step has no failures of its own: its
summary and `GET /runs/{run_id}/route-failures` name the run that produced the routes
(`artifacts.run_id`).

**`line_kind`.** Each leg of a `route_options` row records `street` for a street mode
(`BICYCLE`, `CAR`, `FOOT`, `WALK`), and for a transit leg `shape` when its public code is in the
set of routes that have a shape in the data set's timetable (`FeedShapes`), `straight`
otherwise. A leg also keeps the trip planner's `line` (its public code), `from_place` and
`to_place` (an empty string is null), so an option can be named by its legs ("Tram 12 → Rive ·
bike Rive → Eaux-Vives"); they sit in the `legs` JSONB beside `line_kind`, and a row stored
before they were kept reads them back as null.

### Persistence

PostgreSQL through SQLAlchemy 2 and psycopg 3. Repositories implement ports and return
domain objects; no ORM object leaves `infrastructure/persistence/`. Every table is declared
on the one `MetaData` of `persistence/metadata.py`, whose naming convention names every
constraint and index. The schema changes only through Alembic migrations, generated against
that metadata and applied at start-up by `make dev`, `make up` and the e2e stack.

## Web (`web/`)

```
web/
  package.json  astro.config.mjs  tsconfig.json  eslint.config.js  vitest.config.ts  Dockerfile  nginx.conf
  src/
    domain/                    types and pure functions: no React, no fetch, no window
    application/
      ports/                   interfaces the use cases need
      use-cases/               plain functions that take their ports as arguments
    infrastructure/
      api/                     HTTP adapters; generated/ holds the types from the contract
      play/                    http-play-bundle-source.ts, the schema check (bundle-schema.ts)
      play/generated/          the Play bundle's types, from contracts/play-bundle.schema.json's definition
      storage/                 the browser-storage adapters: layout preferences, play-progress.ts
    presentation/
      assets/  components/  hooks/  layouts/  map/  styles/
      play/                    Play's shell and screens (PlayCity S-3, PlayDecisions and DecisionCard S-4, PlayMap, PlayDay S-5 with PlayDayMap, PlayPlayer, DayCharts, PlayDayStop, PlayDayEnd, usePlayClock, PlayCompare S-6 with CompareCharts and CompareMap, PlayDebrief S-7 with DebriefResearch and DebriefTicket); i18n/ holds en.ts and fr.ts
    composition/               builds the adapters once; one island per page wraps its components in the provider
    pages/                     Astro routes: a layout and one island each
```

Unit tests sit beside the file they test (`thing.test.ts`).

### Allowed imports

| Folder | May import | Never imports |
| --- | --- | --- |
| `domain` | nothing | every other folder, `react`, browser globals |
| `application` | `domain` | `infrastructure`, `presentation`, `react` |
| `infrastructure` | `application`, `domain` | `presentation` |
| `presentation` | `application`, `domain` | `infrastructure` (adapters arrive through `composition`) |
| `composition` | everything | — |
| `pages` | `presentation`, `composition` | `infrastructure`, `application`, `domain` |

These rules are ESLint boundaries in `eslint.config.js`, run by `make check`. A source file
outside these six folders fails the lint. So does `fetch` (or any other network global)
outside `infrastructure`, and `window`, `document` or browser storage in `domain` and
`application`.

- The generated API types stay inside `infrastructure/api/`. An adapter maps a response to a
  domain type; a component never sees a wire type. The browser's `fetch` is called in one
  file, `infrastructure/api/browser-fetch.ts`; adapters receive it, so tests pass a fake.
- Components receive their gateways through a React context. The provider and its hook live
  in `presentation/hooks/` and are typed by the ports in `application/ports/`; `composition/`
  builds the real gateways and tests pass fakes through the same provider. React context
  does not cross Astro islands, so a page has one island, defined in `composition/`, that
  holds the provider and the page's components.
- Astro renders the page shell; everything interactive is a React island. Routing inside the
  Lab is in the URL hash, so the build stays static.
- The Lab is one page with one island, `composition/LabIsland.tsx` (mounted with `client:only`,
  because it reads the hash and the browser's storage). It wraps `App` (Home or `LabShell`) in the gateways
  provider and a TanStack Query client. Server state (the system status, refetched every 10 s)
  goes through TanStack Query hooks in `presentation/hooks/` that call the use cases.
- The router is the URL hash: `domain/route.ts` parses and serialises `#/lab…` routes
  (`#/lab/{instance version}/pricing|day|result/{letter}`, `compare/{letters}`,
  `traveller/{instance version}/{letter}`, each with an optional `?period=`) and, through
  `domain/play-route.ts`, exactly `#/play` and `#/play/1` … `#/play/5` as Play; and
  `presentation/hooks/useHashRoute.ts` follows `hashchange` (`useLabRoute` reads Home and Play as
  `#/lab`, `usePlayRoute` any other route as S-2). A hash that is neither (none, `#/`,
  `#/play/later`, `#/labx`) parses to Home and is kept; only a malformed `#/lab…` link is replaced
  by `#/lab`. Home reads `GET /api/v1/showcase` through `getShowcase` (the pricing gateway),
  `loadShowcase` and `useShowcase`. With a showcase Home draws its own non-interactive map
  (`HomeMap`, created through the injected map factory, `homeLayers`); with Play's `PlayMap`, it
  is one of the two views that create a map besides the Lab's pane. The stat tile
  (`ShowcaseTile`) is kept in code but not rendered (D-4, story p4-1). Home is in English and
  French from Play's dictionaries (`home.*`) and Play's stored preference (`useHomePlay`, which
  reads Play's gateways, and only `index.json` for the Play card's "Sample data" chip); its Lab
  card stays English.
- Play (`presentation/play/`, story p3-1). `App` renders `PlayShell` on a Play route: one shell
  (top bar with "← Home", the guarded tracker, EN | FR, Aa and the "Sample data" chip; the stage;
  the footer) around S-2 (`PlayEntry`) or the step card of S-3 … S-7 (`PlayStepCard`, the slot the
  screen stories fill, ending with `TicketStrip` on S-3 … S-6) beside the map region. Play reads only
  its bundle, never `/api` (PI-1): the `PlayBundleSource` port (`HttpPlayBundleSource` reads
  `/play/index.json` and `/play/{bundle id}/{file}` and checks every document with `parseDocument`
  against `contracts/play-bundle.schema.json`, which it imports as raw text through
  `import.meta.glob` so that Vite inlines it at build — the web image gets `contracts/` as an
  additional build context — and maps it to `domain/play-bundle.ts`; no generated type leaves
  `infrastructure/play/`) feeds `loadPlayBundle` (the index's default bundle or the bundle on screen, then `manifest.json`,
  `city.json`, `days.json` and `day-flat.json`, once per source), and `usePlayFile` reads the lazy
  files (`pairs.json` and `geometry.json` on steps 1 … 5, `who-pays.json` on step 5, `day-{id}.json`
  when a screen asks). A failed file shows "Play could not load its results. Try again." and its
  Try again reads the failed files again; the progress is not touched. The `PlayProgressStore` port
  (`LocalStoragePlayProgress` in `infrastructure/storage/play-progress.ts`) keeps the progress
  under `play.v1.{bundle_id}` and the language and Aa under `play.v1.prefs`; progress it cannot read,
  or whose decisions and options are not on `manifest.board`, is removed, and without storage it
  keeps both in memory for the visit. A deep link above `max(1, furthest)` is replaced (no history
  entry) by that step. `PlayGatewaysProvider` hands both ports to Play (`composition/gateways.ts`,
  `createPlayGateways`; the Lab's `Gateways` is not extended). Every string comes from
  `presentation/play/i18n/en.ts` (the key type) or `fr.ts` (typed by it, so a missing key fails
  `astro check`), with the fixed claims under `claim.*`; the language sets `<html lang>` (`en` again
  when Play is left), and Play's Aa sets its own root to 20 px instead of 15 px, apart from the
  Lab's Aa. Text rules (hour sentence, city sentence, pills from producer ids with the "Sample data
  ·" prefix, missing step) are pure functions of `domain/play-text.ts` and `domain/play-states.ts`.
- Play's S-3 and S-4 (story p3-2). `PlayCity` (S-3) states the city's facts, the flat day (its
  problem sentence, the bar of 100 travellers, the till and the stations empty or full) and one
  traveller's trip from `pairs.json`'s worked example with a slider that is not scored;
  `PlayDecisions` (S-4) draws one `DecisionCard` per decision of `manifest.board` in the drawn
  order (D2, D1, D3, D4, D5), "Your plan", the P-1 slider and "Start the day →". The rules are
  pure functions of `domain/play-board.ts` (the drawn order, the greyed D1 and the one option it
  resolves to, the cell lookup whose `day_id` names the day, never built from the decisions) and
  `domain/play-city.ts` (the flat day's facts, each station's state at a step, the worked example
  and the demonstrator's car cost of the trip, named so). `PlayMap` creates its own
  non-interactive map through the injected map factory with `presentation/map/play-layers.ts`
  (lines, hubs, stations, and rings on the stations empty or full at the end of the traveller
  stop's step) and names those stations in `data-empty-stations` and `data-full-stations`.
  `TicketStrip` reads the flat day in one line on S-3 and the decisions in drawn order on S-4 …
  S-6. The e2e test bundles live in `e2e/fixtures/play/` (no D3, with D5, who-pays separable and
  not, scenario 2): `e2e/support/play-fixtures.ts` routes each scenario's files with
  `page.route` over the committed sample bundle, which stays unchanged, and `bundle.test.ts`
  checks every fixture file against the schema.
- Play's S-5 (story p3-3). `PlayDayStage` reads the visitor's day (`day-{id}.json`) and the flat
  day through `usePlayFile` when the visitor presses Start, then plays the day: `usePlayClock`
  (3 s per 60 minutes at 1×, one step at a time under reduced motion, Space and the arrow keys)
  drives `PlayPlayer` (clock, play/pause, speed, previous/next, the timeline with the demand line
  and the stop marks), `PlayDayMap` (one non-interactive map per view through the injected map
  factory with `presentation/map/play-day-layers.ts`; an SVG overlay places the travellers' marks,
  or the line flows under reduced motion, and the station gauges through `MapHandle.project`;
  line and station popovers) and the side panel (counters, "This step", `DayCharts`, the drawer
  that opens at the end). The rules are pure functions of `domain/play-clock.ts` (positions,
  stepping, seeking, the clock label, ticks and stop marks), `domain/play-counters.ts` (the
  counters as sums of the steps played and present in both days, the "This step" line, the
  drawer's series) and `domain/play-marks.ts` (marks per 10 travellers, line flows, each station's
  stock at a step, a null step keeping the last stock, the popovers). The fixture
  `e2e/fixtures/play/flat-null-step/` gives the flat day a step with no stored result.
- S-5's stops and the end of the day (story p3-4). The adapter maps the manifest's stops with
  their `inputs` and the evening's `stations` per day id (`PlayStopRecord`), the traveller's
  block of `pairs.json` with each trip's legs and the split (`PlayPairsRecord`), and
  `geometry.json`'s routes by `{HHMM}/{arc_id}` (`PlayGeometry`); `PlayDayStage` reads both
  lazy files before it starts. The stop rule is in `domain/play-clock.ts` (`stopIndices`,
  `stopReached`): a frame or a → step that reaches a stop's step start holds the day there, and
  each stop opens once per visit (`usePlayClock` keeps the opened stops, never stored; its
  controls are inert while a stop is open; `resume()` plays on). `PlayDayStop` shows the open
  stop in the side panel (a bottom sheet below 980 px): the traveller's menu, pick
  (`usePlay().setPick` into `progress.pick0800`), consequence, D-2 and R-1, the quiet step's
  R-3, the evening's R-4, filled from `domain/play-menu.ts`; `PlayDayMap` marks the stop's pair,
  rings the evening's stations and draws the picked trip's route. At the end, `PlayDayEnd` holds
  the end-of-day sentences, the P-1 answer line and T-S5 from `domain/play-end-of-day.ts`, the
  demonstrator's reading of `days.json` (signs of `net_change_vs_flat`, the till from the
  counters, the stations as a range over the stored steps, never summed).
- S-6, compare by one lever (story p3-5). The adapter also maps each day's
  `totals.mean_bike_price_chf` and `more_bikes` (null when absent), the manifest's
  `extra_days` and the index's `scenario` and `pairs_with`; `loadPlayBundle` keeps every index
  entry as `core.bundles`. `PlayCompare` asks P-2 first, then shows one row per option of the
  chosen lever with the other decisions held at the visitor's, through `CompareCharts` (who
  rides, the bike price, the till, the stations per step, never summed), R-2, the city cards
  (and an integrated-ticket card when a scenario-2 bundle pairs with this one, below) and Go deeper;
  `CompareMap` shows one compared row's day on the map, its day file read lazily. The rules
  are pure functions of `domain/play-compare.ts` (rows, P-2's answer, R-2's variant, the added
  bikes, city cards, Go deeper's dots and table) and `domain/play-charts.ts` (stacked segments,
  bar scales from zero, station series and their shared top).
- S-7, what it means (story p3-6). The adapter now maps `who-pays.json` per day id: a day's
  hubs (`HubPays`: name, mean price against the flat price, riders paying more and less) or
  not separable (`WhoPaysDay`); a day the file does not hold reads as not separable. `PlayDebrief`
  asks P-3 (kept as `predictions.p3`), then shows who pays more or less from the five starting
  places of the visitor's own day with the most riders (or, on a day not separable, no P-3 and
  real cities first); `DebriefResearch` holds what the research found (each report sentence with
  its page, its why apart under it, Play's own lines from `days.json`, T-3, the R4 note, the HAL
  line) and Go deeper (the model named by `manifest.step_minutes`); `DebriefTicket` sets each
  decision, the pick and P-1 … P-3 beside what the stored days give; then the poll (kept as
  `predictions.poll`, no right answer), T-S7 and Play again · Home. S-7 keeps no ticket strip.
  The rules are pure functions of `domain/play-debrief.ts` (places and their sums, P-3's result
  and tone, the signs at CHF precision, limit (b), whether C-4 and the menu line were seen on the
  stored D2 and D4 rows, the research groups, the ticket's cells).
- Scenario 2 in Play (story p5-2, AC-10). The adapter maps the index's `board_hash` as
  `boardHash`. `scenarioPartner` (`domain/play-compare.ts`) is the pairing rule: from a scenario-1
  bundle (or one without a scenario), the scenario-2 entry whose `pairs_with` names it; from a
  scenario-2 bundle, the scenario-1 entry its `pairs_with` names; in both cases only with the same
  `board_hash` and the same `data`. Without a partner (the committed index) no screen of Play or
  Home names scenario 2. `PlayProvider` holds the bundle on screen for the visit (the index
  default on arrival and after a reload): `loadPlayBundle(source, bundleId?)` loads the default
  or that bundle of the index, once per source and per bundle, and the progress, the lazy files
  and Play again follow `core.indexEntry.id`. `ScenarioSwitch` ("A working day | An integrated
  ticket", two native radios) sits on S-5 and S-6; it reads the partner's core ahead
  (`usePartnerCore`) and shows only when `canSwitch` (`domain/play-progress.ts`) finds the
  visitor's cell on the partner's board. Choosing the other option writes `switchProgress` (the
  decisions, predictions and 08:00 pick, the furthest step at least the one on screen) under
  `play.v1.{partner id}` and puts the partner on screen at the same step; the bundle left keeps
  its own progress. On a scenario-1 bundle with a partner, S-6's integrated-ticket card shows
  (its title and line) and S-7's "Play again with an integrated ticket" clears the partner's
  progress and opens its entry, in the order of Play again. The scenario-2 test bundle is the
  `e2e/fixtures/play/scenario-2/` fixture; none is committed under `web/public/play/`.
- The layout the visitor chooses (menu, map, share per view, Advanced view, Aa) goes through the
  `LayoutPreferences` port; `infrastructure/storage/` holds the one `localStorage` adapter and
  `composition/gateways.ts` hands it `window.localStorage`.
- The map ([D-9](decisions.md)): `presentation/map/` holds the map pane, the map context (a
  view declares its sources and layers with `useMapLayers` and where to look with
  `useMapFit`; it never creates a map), the narrow `MapHandle` the components use, the
  basemap style and the pure `l1Layers(...)`. `maplibre-gl` and `pmtiles` are imported only in
  `composition/map-factory.ts`, which `LabIsland` injects. `LabShell` mounts the pane once; hiding the
  map hides the pane without unmounting the map, and a `ResizeObserver` resizes the map and
  fits the study circle when the pane's width changes or the pane is shown again. Under
  `prefers-reduced-motion` the map has no fade and its camera jumps. The basemap file
  `web/public/basemap/{dataset}.pmtiles` comes from `make basemap`; the web sends
  `HEAD /basemap/{dataset}.pmtiles` through the `BasemapGateway` and, only on a 200, uses it;
  otherwise the style is the ground colour alone. The `CityDatasetGateway` reads
  `GET /api/v1/city-datasets` for the data set whose preset circle the map fits when no
  instance version is open.
- The saved city instance view (L-1). `CityInstanceGateway` (port; `HttpCityInstanceGateway`
  reads `/city-instances`, `/instance-versions/{id}` and its `stations`, `hubs`, `hub-pairs`,
  `/city-datasets` and `/runs/{id}/route-failures`) feeds the use cases of
  `application/use-cases/load-instance-view.ts`. Every sentence of the view is built by a pure
  function of `domain/l1-text.ts`, so components only place text. `LabShell` decides from the
  menu whether an instance link names an existing version (while the menu is pending the card
  shows the skeleton, when its read fails "The city instance could not be read: {message}", and
  "Nothing at this link" only once it has answered without the version), shows `InstanceMenu`
  once the menu has answered ("No instance yet" only for an empty list), puts no date chip in
  the top bar (each view names its own date and slot; Results for full day, Results per time slot
  and Compare carry the slot selector instead, below), and gives
  `InstanceView` the card: it shows the skeleton while its reads are pending, declares
  `l1Layers(...)` and the study circle's fit, and, for "Show on map" on a route failure, the dotted
  red `unroutedPairLayer(...)` and a legend entry (`useMapLegend`) that `MapPane` lists over the
  map. `presentation/hooks/useCityInstances.ts` holds the queries and the writes.
- Creating and editing an instance (L-1 forms). The gateway also creates an instance
  (`POST /city-instances`), creates a draft (`POST /city-instances/{id}/versions`, a 409
  `draft_exists` names the existing one), patches (`PATCH /instance-versions/{id}`), discards and
  builds; the use cases are in `application/use-cases/edit-draft.ts`. A link to a draft version
  shows `DraftForm`: the edit form, or the new-instance form when the draft is number 1 (Name
  read-only, City data, Start from). Before the first `POST` the new-instance form is a state of
  `#/lab` (`NewInstanceForm`). Every sentence is built in `domain/draft-text.ts`: the heading, the
  save box, the rule lines with their units, the banners, the primary's note. Typed values
  and dragged ones are saved by `useAutosave`: one `PATCH` 500 ms after the last change,
  never two at once, and "Save and build" awaits the flushed one before the `POST`; the answer
  of a `PATCH` feeds the rules box, the save box and the table of changes, never the inputs.
  The draft's map has two markers (centre, and the radius on the circle's east edge) added
  through `MapHandle.addMarker` by `useMapHandles`; the real handle uses MapLibre's `Marker`.
- Following a build (L-1 building, queued, failed and cancelled). `InstanceView` chooses the card
  by the version's `state`: `queued`, `building` and `failed` show `BuildingView`, `cancelled`
  `CancelledCard`, `ready` the saved view. `RunGateway` (port; `HttpRunGateway` reads `/runs/{id}`
  and `/runs?state=queued,running` and sends `PUT /runs/{id}/cancellation`) feeds
  `application/use-cases/follow-run.ts`. `presentation/hooks/useRuns.ts` polls the open run every
  2 s while it is queued or running, and `/runs?state=queued,running` every 2 s while it lists a
  run and every 15 s otherwise; the version, the menu, the run list and the map's data are read
  again when a step or the run changes state. The elapsed clock is the browser's clock offset
  by the `server_time` of the last answer, ticking each second and held at the last answer while
  `runner.alive` is false. Every sentence is built in `domain/run-text.ts`. The map draws stations
  once step 1 is done or kept, the hubs once step 2 is, and the hub-pair lines once step 3 is
  (from `/route-pairs` until `/hub-pairs` answers pairs). `RunLine` in the menu writes the run in
  progress, the silent runner, or, when a build ended while another view was open, "✓ {name}
  ready · Open"; the menu rows read `● building`, `◷ queued · 2nd`, `✕ failed`. Under
  `prefers-reduced-motion` only the ● spinner stops.
- The pricing goals (L-2). `PricingGateway` (port; `HttpPricingGateway` reads and writes
  `/instance-versions/{id}/pricing-versions` and `/pricing-versions/{id}`, and posts `/runs`; an
  in-memory fake in `fake-pricing-gateway.ts`) feeds `application/use-cases/edit-pricing-draft.ts`
  and the hooks of `presentation/hooks/usePricingVersions.ts`. `LabShell` resolves
  `#/lab/{instance version}/pricing/{letter}` like an instance link, shows `PricingGoalsForm` (and
  "Available when the instance is built." for a version that is not built) and hides the map pane
  without changing the stored choice; the `result` route (L-3, below) is recognised for every
  version state. Every sentence and figure (cost message, weight bars, ranking line, example ride,
  number line, rules lines, banners, menu states) is a pure function of
  `domain/pricing-goals-text.ts`. The goals and the Name save through the generic `useAutosave` (one
  `PATCH` 500 ms after the last change; the Name rides in the same map). Step 1, "Day to price"
  (S-1, `DayToPrice`), sets the day: the date field lists `GET /instance-versions/{id}/dates`
  (`CityInstanceGateway.dates`, `useServiceDates`; a 409 disables it with its cause, and
  `DatesFix` shows "How to fix" under it: the numbered steps of `datesRefusal(code, data set id)`,
  each command as code with a Copy button, to run from `demo/`; for `bike_feed_live`,
  `timetable_mismatch` and `dates_unavailable` they rebuild the graph from the instance's data
  set (`make otp-graph DATASET={id}`) and restart the trip planner, which serves the graph it
  loaded until then), From, To and Every, and the slot cells with their demand levels; every sentence and
  figure of it is a pure function of `domain/day-text.ts`, and the slot line, the travellers and
  the grid are read from the version's answer, never computed again in the web. The day and the
  levels are saved by their own writer, `presentation/hooks/useDayWrites.ts`: a `PATCH` `{day}`
  or `{levels}` alone (500 ms after a From, To, Every or level change, at once for a date),
  never mixed with each other or with a goal, chained through the autosave's `after` so that no
  two `PATCH`es of the form overlap; a failed write shows the stored day again. "Run the pricing
  model · {n} slots" is enabled when the draft's date is one the dates route answered and its
  rules pass; it is disabled, with the reason at its field or in its note slot ("Choose a date to
  run the day."), while a date is missing, the dates route is refused or empty, To is not after
  From, a day write is unsettled or the run's request is pending. Its flush awaits the autosave,
  then the day writes, before the `POST`; a refused `POST` acts on its `code`. `PricingDetailsPanel` is the 400 px "How the model reads these
  values" panel. A pricing version also carries `kept_from` (the sealed version its kept values came
  from; column `pricing_versions.kept_from_id`) and `last_duration_s` (the last done `pricing_model`
  step on the same data set and radius).
- Following a day run (S-2: L-2 queued, running, one slot running again, ended, failed and
  cancelled). `LabShell` shows `PricingRunView` for a sealed version whose `state` is `queued`,
  `running`, `failed`, `cancelled` or `result` (a `draft` keeps `PricingGoalsForm`; a `result`
  version shows `DayView` on the day route and `PricingResultView` on the result route); `PricingRunView` reads the version and
  the instance view and renders `DayRunView` in every state. The version carries `run_id` (its
  latest pricing run; null for a draft), `day_run_id` (its day run, `day_run_of`: a slot run again
  never replaces it; the failed or cancelled card reads it, so a slot re-run that failed or was
  cancelled leaves the day's strip, failed lines and re-run buttons) and the state counts `slots_ended`, `slots_priced` and
  `slots_total`; the view follows that run with `useRun` and the version's slots
  (`GET /pricing-versions/{id}/slots`, `usePricingSlots`, each slot with its state, its failure
  and its `mean_bike_price` at the current derivation version) every 2 s while the run is queued
  or running, so a reload keeps every state. The heading, the progress line, the slot strip
  (`SlotStrip`: one cell per slot, 13 on one line at 1024 px, sideways scroll above 25 with the
  running slot kept in view, its pulse off under `prefers-reduced-motion`), the panel of the
  running slot's four steps, the failed slots' messages, the ended day's "Run {time} again" and
  "Run this slot again" (`POST /pricing-versions/{id}/slots/{HHMM}/runs`, offered on a version
  whose `origin` is `day`) and the cards of a failed or cancelled day are written by
  `domain/day-run-text.ts`. With two or more slots not priced, the ended day and the failed or
  cancelled card (with its strip) add "Run the {n} failed slots again" ("Run the {n} slots not
  priced again" when one did not run; `runSlotsAgainLabel`), which posts
  `PricingGateway.runUnpricedSlots` (`POST /pricing-versions/{id}/unpriced-slots/runs`, one run of
  scope `slots`; `usePricingActions().runUnpriced`); while that run is queued or running the view
  heads it "Running {times} again · now {time} · about … left" with the strip's cells waiting and
  running (the worker prices one slot at a time). Above the run, in every state, `RunParameters`
  shows the version's day, goals and each slot's level as entered, as text in an open
  `<details>` "Run parameters" (`domain/run-parameters-text.ts`), nothing editable. The time left
  reads the instance version's `last_slot_duration_s`
  (the sum of the four step durations of the most recent slot on the same city instance and hubs
  artefact with no step kept, `last_slot_duration` of `domain/day_runs.py`). "Duplicate" posts
  `based_on`; the cancelled card's "Run again" posts the run again only when
  `offersRunAgain(run, version)` holds (cancelled while queued and never claimed, `origin` `day`).
  The end of a run never navigates: S-2 stays on its ended state, and "Open the results for full
  day" opens Results for full day, `#/lab/{instance version}/day/{letter}`; elsewhere
  `useEndedRun` makes `RunLine` write "✓ Version {letter}: day ready · {n} of {N} slots · Open",
  whose "Open" opens the same day route (a simulation run keeps "result ready"). While a day runs the run line reads
  "● Version {letter} · slot {k} of {N} · {time} · {elapsed}". The menu's pricing rows carry the
  day line as their accessible description and the states with their counts. The fake pricing
  model holds `pricing_model` through `hold_at` like a build step (`infrastructure/fakes/hold.py`).
- Results for full day (S-3). `GET /pricing-versions/{id}/day` is read through
  `PricingGateway.day` (`null` on the API's 404 and on its 409 `no_result`; `HttpPricingGateway`
  maps the generated `DayResource` to the domain type `domain/day.ts`) by `usePricingDay`, which
  reads it again every 2 s while a slot is `waiting_again` or `running_again`. On
  `#/lab/{instance version}/day/{letter}` (`?period=` kept), `LabShell` shows `DayView` for a
  `result` version (no map pane; the crumb is `dayBreadcrumb`), `PricingGoalsForm` for a draft and
  `PricingRunView` for any other state, as the L-2 route does. The menu row of a version with a
  result opens the day route; under the open version with a result `InstanceMenu` adds three
  children, "Pricing goals and run" (its L-2 route, which the row does not open), "Results for
  full day" (the day route) and "Results per time slot" (the result route at the first priced
  slot), and `aria-current="page"` marks the child whose view is open (the row of a version
  without a result at any of its links). On the day and result routes the crumb's version name
  is a link to the L-2 route (`linkedBreadcrumb` of `domain/day-view-text.ts`), and `DayView`'s
  foot ends with "Pricing goals and run": a version with a result always leads back to its L-2. Every sentence and tile line of S-3 (scope, note box, insight
  sentence, "What is priced", the five tiles with their signs and inks, "not computed yet") is a
  pure function of `domain/day-view-text.ts`; the geometry and words of the lead chart and of the
  modal split per slot (column kinds and gaps, step line, last-slot dot, band, the selected slot,
  the slot detail line, the caption, the per-slot mode shares the demonstrator derives from a
  slot's stored travellers, the Tables) are pure functions of `domain/day-chart.ts`. The tiles read
  the day figures (`day_figures`), never a plain mean of slot means. Selecting a column replaces
  the history entry with `?period={HHMM}`; a double-click opens that slot's result route. Both
  charts keep 13 slots on one line at 1024 px (with Aa too) and scroll 25 sideways there with the
  selected column kept in view; transitions stop under `prefers-reduced-motion`.
  Below the modal split per slot, `DayView` shows level 2 — "Modal split over the day" (L-3's
  `StackedBar`s on one scale, from `day_figures.modal_split_*.travellers`) and "The day against the
  flat price" (profit, ridership, mean bike price paid, each model, flat and the signed change of
  `day_figures`) side by side, then "Stations empty or full, per slot" (paired bars per slot and
  its Table, never a day total) — then "Compute time, every run" from the day's `compute_time`
  (`DayComputeTime` of `domain/day.ts`: one row per (slot, run), "reused", "failed", the totals and
  the note on the city instance build). With the Advanced view on it adds the slot-by-slot table,
  the reliability table (solver status in `solverStatusText` words) and the link "Mean bike price
  per hub pair and slot ({p} hub pairs × {s} slots) →", which opens and closes
  `HubPairSlotTable` under it: a table, no chart, styled by `HubPairTable.module.css` and sorted by
  the generic `sortRows`/`nextSort` of `domain/hub-pair-table.ts`, its rows and cells pure
  functions of `domain/hub-pair-slot-table.ts`. `PricingGateway.hubPairSlotPrices` reads `GET
  …/hub-pair-slot-prices` (`null` on 404 and 409 `no_result`) through `useHubPairSlotPrices`,
  enabled when the link first renders and never read again (no refetch, no retry; invalidated
  only when a followed run changes state): {p} is its pair count, "—" while it is read or when the
  read fails, and the panel shows that same answer, or its loading or error line, on every open.
  These tables keep 13 slots at 1024 px, their cells wrapping between words, and scroll sideways
  inside their box above that (25 slots, or 13 with Aa). The card's foot has two actions, "Open
  {slot} · results per time slot", which opens the selected slot's result route, and "Compare
  versions →", which opens Compare with this version picked at the selected slot (L-4's off state
  with fewer than two finished versions). Every string of
  these parts is a pure function of `domain/day-view-text.ts`.
- Reading the result (L-3). `GET /pricing-versions/{id}/result` is read through
  `PricingGateway.result` (`null` on the API's 404 `no_result`; `HttpPricingGateway` maps the
  generated `PricingResultResponse` to the domain type `domain/pricing-result.ts`, which holds only
  what L-3 shows) by `usePricingResult` (keeps the previous result as placeholder data;
  invalidated with the pricing version). On `#/lab/{instance version}/result/{letter}`, `LabShell`
  shows `PricingResultView` for a `result` version (the crumb is `resultBreadcrumb`, "… › Results
  per time slot"), `PricingGoalsForm` for a draft and `PricingRunView` for a queued, running,
  failed or cancelled one. The view reads the link's `?period=` and names only the slot the API
  answered (S-4): the title "Results per time slot · Version {letter} at {HH:MM}", the scope with
  the slot's next slot, level and travellers per hub pair (`scopeSlotOf`, `scopeLine`; the last
  slot reads "departures at {HH:MM} only", a migrated version the § 10.1 label), the station line,
  the map legend; one info line each for the last slot, for `slotDefaulted` (the link names no
  slot) and for `slotNotPriced` (the slot named is not priced); the link is never rewritten. Every
  wording, the insight
  rounding (`carShareChangePoints`, also for Home's tile), the caption, the tile arithmetic (the
  change is the difference of the shown figures, so figure − change = flat holds on screen) and the
  tile lines are pure functions of `domain/result-text.ts`; the three modes, their order, colours
  and icons are `MODES` of `domain/pricing-result.ts`. Every bar is drawn on the scale of the
  period's travellers; the grey SIMULATION tag and the blue PRICING MODEL'S RESULT tag are one
  `SourceTag` (`presentation/components/SourceTag.tsx`), the blue one only next to a number the
  model made.
- Price and flow per hub pair, and the result map (L-3). `PricingGateway.hubPairResults` and
  `hubResults` read `/hub-pair-results` and `/hub-results` (`null` on 404) through
  `useHubPairResults` and `useHubResults`. `PricingResultView` ends with a link-styled disclosure
  "Price and flow per hub pair ({n} hub pairs, {m} with a bike option offered)" ({n} is L-1's
  count of hub pairs with routes, {m} the rows with an offered bike option) that opens
  `HubPairTable`: one row per pair, six sortable columns, a row's offered options under it named
  by their legs, and "Show on map". Rows, counts, sorting, option names, the map measures and the
  legend are pure functions of `domain/hub-pair-table.ts`. `ResultMap` renders nothing in the card:
  it declares, on the one shared map, `l3Layers(...)` (the study circle and one green disc per hub;
  size and colour from `t`, the hub's value over the largest one) and, for the pair shown,
  `pairLineLayer(...)` as one declaration (so the line sits above the dimmed discs), and its fit;
  its "Map shows" selector and legend go over the map through `useMapPanel` of `MapContext`
  (declared like `useMapLegend`, with a memoised node). `LabShell` shows the map on the result route
  of a version in state `result` (L-2 and any other result route still have none) and keeps its
  share under the view key `result`, 36 % by default (`DEFAULT_MAP_SHARES`), apart from L-1's
  `instance`.
- The Advanced view (L-3). With the menu foot's Advanced view switch on, `PricingResultView`
  adds `ResultAdvanced` after the hub-pair link: "What the solver maximised", "Solver",
  "Traveller simulation" (with "Earlier simulations of this version" from `GET …/simulations`, read
  through `PricingGateway.simulations` and `usePricingSimulations` only when the switch is on),
  "The package's own summary (optimizer/metrics.py)", "Parameters used", "Choice-model
  coefficients" and "About this result". Every wording and row is a pure function of
  `domain/advanced-text.ts`; `solverStatusText` words `TIME_LIMIT` as "stopped with a solution" so
  that no screen names a solver time limit. The block names the timetable operator and the
  bike-station source from the result's `provenance.timetable_operator` and
  `provenance.bike_stations_source_url`.
- The researchers' metrics (L-3). The last section of `PricingResultView`, with the Advanced view on
  or off: `PackageMetricsTable` shows `advanced.package_metrics` under the package's names, unchanged,
  with the meaning of each from `domain/package-metrics-text.ts`. It is not shown when no summary is
  stored.
- L-3 older rule, duplicate and delete. When a shown simulation has `ruleCurrent` false and the
  current rule is known (`useCurrentSimulationRule`: the last rule `/system-status` named, kept
  because the API names none while no runner is alive), `PricingResultView` shows the box of
  `domain/older-rule-text.ts` above the simulation group, dims the simulated bars and tiles
  (`data-older-rule`) and suffixes the source line. "Simulate again" calls
  `PricingGateway.simulate` (a simulation run, no solve); while that run is queued or running the
  box shows its line from `useActiveRuns`, the menu row `● simulating` (`pricingMenuState`), and
  the end is seen by `usePricingList`, which reads the result again. L-3's action bar holds
  "← Results for full day" (the day route at the slot shown), "Compare versions →" (primary; it
  and "Open in the traveller view" carry `?period=` of the slot shown), "Duplicate", "Use on the home page" (`PricingGateway.setShowcase`
  through `useSetShowcase`, shown while the version is not the showcase) and `PricingVersionDelete`, which wraps `DeleteConfirm` (its
  `blockedNote` shows the showcase note without a confirmation; its `refusalNote` maps `run_active` and
  `is_showcase`) over `PricingGateway.remove`; `VersionDelete` and the menu row do the same with
  `useShowcaseHold` for the instance version and the instance; the failed and cancelled cards of
  `PricingRunView` carry the same "Delete…".
- The slot selector (S-4, UX-SPEC § Route, Top bar). On the day, result and compare routes of a
  built instance version `LabShell` puts `SlotSelector` in the top bar after the crumb: "{date} · ‹
  {HH:MM} ▾ ›", a group named "Time slot" whose ‹ and › ("Previous slot", "Next slot") step over
  the priced slots and are off at the ends, and whose ▾ opens a listbox of every slot in time
  order (a slot not priced struck through, written "not priced" and disabled; the last slot "·
  departures at {HH:MM} only" unless the version is migrated; the selected slot scrolled into
  view). Its options, steps and date part are pure functions of `domain/slot-selector.ts`, read
  from each version's `GET …/slots` (`priced`) and `GET …/{id}` (grid, `is_last`, date, origin);
  on Compare it lists the union of the compared versions' times (`usePricingSlotsOf`), a time
  choosable when one of them prices it, and its date part joins the letters ("C and D"). The slot
  it shows is the view's: the result's `slot` (the same `usePricingResult` query), the S-3 chart's
  `selectedSlot`, or the comparison's `slot`. Choosing writes the route's `period` through
  `navigate`, so reload and back keep it; L-1, L-2, the traveller view and Home have none.
- Comparing versions at a slot (S-5). The pills name each version's date ("✓ C · Tue 11 Mar
  2025"), a note names the dates when they differ, and the scope line keeps the date only when the
  versions share one. `CompareDayLines` draws, above the insight title, one step line per version
  on clock time from its `dayLine` (a slot not priced, not summarised or over no ride is a break,
  never a zero; last slots as dots; each line labelled "{letter} · {date}"), the flat prices
  dashed and the selector's slot as a green line, with its Table view; above 25 slot times it
  scrolls sideways with that line in view. The table, the bars and the insight title ("At
  {slot}, …") read only the versions priced at the slot (`pricedVersions`); with fewer than two
  there is no title, no differences and no `CompareMap`. A version without a column gets a panel
  under the table, in letter order: "No slot at {time} in Version {x}: …" with "Compare at" its
  nearest slots (`?period=` through the route), or "{time} is not priced in Version {x}.". A link
  without `?period=` says which slot it shows (`slotDefaulted`). Results for full day (S-3) ends
  with "Compare versions →" after its open-slot action, at the selected slot.
- Comparing versions (L-4). The route `#/lab/{instance version}/compare/{letters}` is a view,
  `CompareView`, built from one `GET /comparisons` answer: `PricingGateway.compare` (the HTTP
  adapter maps the generated `ComparisonResponse` to `domain/comparison.ts`; the fake builds the
  same shape from its stored versions), the use case `compareVersions` (letters to ids) and
  `useComparison` (TanStack Query, previous answer kept as placeholder data under the skeleton;
  a finished "Simulate {x} again" invalidates it). Every wording, the insight title, the
  flat-column headers and the table's groups, rows and cells are pure functions of
  `domain/comparison-text.ts`; `compareRoute` writes the letters in letter order, and ticking a
  pill rewrites the hash in place (`useHashRoute().replace`, no history entry). `LabShell` keeps
  the off state (fewer than two finished versions) in state keyed by the instance version, as it
  does for `creating`, and gives L-4 its own map share (`COMPARE_VIEW`, 34 %). The stacked bars
  and their legend are shared with L-3 in `StackedBars.tsx`. Where prices differ: the comparison
  carries `pairDifferences` and `hubDifferences` (read from the answer, never recomputed), and
  `CompareDifferences` lists the ten hub pairs with the largest price difference under the table
  (or, when the two last versions share one solve, the sentence that no hub pair price differs,
  with the insight title naming what the flat price moves). `CompareMap` renders nothing in the
  card: through the map context it declares `l4-layers.ts` (the study circle, the hubs' outlines
  and one disc per hub, coloured and sized by `domain/diverging-scale.ts`, symmetric around 0)
  and, over the map, the "Map shows" selector and the legend; "Show on map" draws one pair with
  L-3's `pairLineLayer`. "Export the table (CSV)" saves the table as a file without a request:
  `domain/comparison-csv.ts` (`buildComparisonCsv`, `comparisonCsvFileName`) reads the rows and
  columns from `tableGroups` and `comparisonColumns` (each row carries its CSV `unit` and its
  `source`, written through `SOURCE_LABELS` of `domain/result-text.ts`), and
  `presentation/download.ts` saves the text through a Blob and a temporary link.
- Trip options and prices (L-5, choice part). The route `#/lab/traveller/{instance version}/{letter}`
  is a view, `TravellerView`, of one finished pricing version: `LabShell` resolves the link against
  `useTravellerChoices` (`loadTravellerChoices`: the menu's built instance versions, each one's
  `PricingGateway.list`, kept to `state = result` by `finishedVersionChoices` of
  `domain/traveller.ts`, in the menu's order). The menu item opens the current link's version when
  it is finished, else the first finished one; a link to a version that exists but is not finished
  is replaced by the first finished version's route, an unknown one reads "Nothing at this link".
  `TripGateway` (port; `HttpTripGateway` reads `/place-names`, `/trip-quotes` and
  `/trip-quotes/day` on the generated types; `fake-trip-gateway.ts` for tests) feeds
  `usePlaceNames` (250 ms debounce, from two characters), `useTripDayQuote` (the trip's day row,
  keyed by the version and the points only) and `useTripQuote` (the quote of the points at the
  chosen slot, the previous answer kept while the next is read; nothing is asked before a slot is
  chosen). The view keeps its two points; a version switch pushes the route, keeping the chosen
  slot when the new version has it, and quotes the same points again, and `nextPrevious` keeps the
  old quote for a struck-through `<del>` price for another version of the same instance version
  ("3.00 CHF") or another slot of the same version ("06:00: 2.70", `struckPrice`). The map's click comes through the map
  context (`MapHandle.onClick`, `useMapClick`) and `l5-layers.ts` declares the study circle, the
  hubs' outlines and the bike stations; L-5 has its own map share (`TRAVELLER_VIEW`, 44 %).
  Row 3, "Leave at" (S-6), lists one button per slot of the version (`leaveAtRows` of
  `domain/traveller.ts`): a slot `GET …/slots` reads as not priced is written "not priced in this
  version" and disabled; with the day row of a hub pair each row carries its price, a bar on one
  scale for the day and "Cheapest", or "no bike option at this time". `?period=HHMM` selects the
  row of a priced slot, and choosing a row writes it; without it no row is selected. The top bar
  reads "Traveller view › Version {letter} · {date}" (`travellerCrumb`), the version list offers
  day and migrated versions with their date, and a migrated version (`one_period`) reads its slot
  as "arriving by" in row 3, the heading and the notes (`travellerNotes(slot, origin)`). L-3's
  action bar holds "Open in the traveller view" after "Compare versions →", and S-3's foot after
  its own "Compare versions →", both at the slot shown. A priced quote shows, under the
  scope line, a heading naming both hubs and one card per mode (car, PT + shared bike, PT; an
  `OptionCard` each) of the `most_taken` option: price, duration line, an `aria-hidden` leg
  strip, the make-up and, on the bike card, the tag "SET BY THE PRICING MODEL" and the button
  that lists the other offered bike options. The three notes follow the cards. All of it is
  formatted by `domain/trip-options.ts` from the quote's own fields (no number is computed in the
  view), which also words the no-price messages of the points (same hub, outside the zone, under
  the minimum distance, read from the day row); a chosen slot whose quote is `no_bike_option`,
  `no_route` or `removed_by_quality_check` shows its heading, scope and notes with
  `noBikeOption(letter, slot)` in the bike card's place, and the route options are asked for
  `priced` and `no_bike_option` only. The view reads stored data only and shows no component banner. The head of
  each card is a toggle button (`aria-pressed`): the PT + bike card is pressed when a quote shows
  (`defaultCard` of `domain/trip-route.ts`; the PT card without a bike option), and the pressed
  card lists its legs, one line each (`legLine`). The pressed option's route comes from
  `TripGateway.routeOptions` (`/route-options`, `useRouteOptions`, the item with the option's
  `arcId`); `l5-layers.ts` draws one line layer per leg kind present (`ROUTE_STYLES`: car, public
  transport, shared-bike dashed, walking dotted; geometry as stored, so street paths, timetable
  shapes and straight stop-to-stop lines), and the outlines of the two matched hubs solid above the
  dashed ones. The pins A and B are markers (`useMapPins`) at the points, and the legend lists the
  leg kinds present with the sentence on straight tram and train legs (`useMapLegend(entries,
  note)`, `LegendEntry.dash`, `straightLegsSentence(busShapes)`). The map fits the route and the
  pins with 40 px padding (`useMapFit(bounds, padding)`; a jump under reduced motion, through
  `MapPane`'s one rule).
- The footer's statement, the model's source line and the "Run unmodified." switch are in
  `domain/footer.ts` (Home and Play read their English and French from the i18n keys); the
  funding mark is a bundled file in `presentation/assets/`.
- Styling is plain CSS on the SUM tokens in `presentation/styles/tokens.css` (light mode
  only), with a CSS module per component. Fonts are bundled; nothing is loaded from a CDN.

## Configuration

Every setting of the API and of the worker is an environment variable prefixed
`PRICING_DEMO_`, read once in `api/.../infrastructure/config/`, where its default is. The
worker reads the same settings as the API and chooses its adapters the same way. A person sets ports and options in
`.env` (documented in `.env.example`); the Makefile and the Compose files derive the API's
settings from them. The web build takes none: it calls `/api`.

## What is deliberately not decided here

The skeleton proves the layers, the tooling and one request from the screen to the
database. How runs are queued and executed, and where the worker runs, are settled by
[D-12 and D-10](decisions.md); the artefact store by [D-8](decisions.md) and the
[Builds and the artefact store](#builds-and-the-artefact-store) section. The data model of
pricing versions is described in [Pricing versions](#pricing-versions); the results of their runs
belong to the initiative's architecture step, which builds on this document.
