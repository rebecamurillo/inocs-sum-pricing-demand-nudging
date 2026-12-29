# Running the demonstrator live

How to run the whole demonstrator on your own machine: real routes from OpenTripPlanner, the
unmodified pricing model, Gurobi and the Lab. It was run this way on 2026-11-30 on macOS (Apple
silicon). It has not been run on Linux or Windows.

Run every command from `demo/` unless it says otherwise.

## What you need

| You need | Where it comes from | Note |
| --- | --- | --- |
| Docker with Compose v2, [uv](https://docs.astral.sh/uv/), Node 22, GNU Make | install them | Node 24 also worked, with a warning. uv installs Python 3.13. |
| About 5 GB of disk and an internet connection | | Docker images, 1.4 GB of map downloads, the bike-station feed |
| A full Gurobi licence on the host | [Gurobi academic licences](https://www.gurobi.com/academia/academic-program-and-licenses/) | A named-user licence does not work inside Docker, so the worker runs on the host. See [Gurobi version](#gurobi-version). |
| The street extract (`.osm.pbf`) | **you download it** | not in the repository |
| The Geneva timetable (GTFS) | **already in the repository** | nothing to download |
| The bike stations (GBFS) | downloaded by `make city-data` | Donkey Republic, Geneva |

## The data, and what happens to each file

### Streets: the `.osm.pbf`

Put one file in `otp/data/`. The folder must hold exactly one; any name works as long as it ends
in `.osm.pbf`. It is used as it is: nothing filters or converts it. Three steps read it:

| Step | What it does with the streets |
| --- | --- |
| `make city-data` | reads the box in the file's header (it limits where an instance can be placed) and draws the bus lines on the streets |
| `make otp-graph` | the walking, cycling and driving network of OpenTripPlanner |
| `make basemap` | the grey map background |

The extract used on 2026-11-30: a rectangle drawn on <https://extract.bbbike.org/>, format
"Protocolbuffer (PBF)", longitude 5.956 to 6.310, latitude 46.131 to 46.317, 18 MB, sha256
`e8605b27565ff2a4692f3a2ea87e72148fdc46f6eab832322faa3a8fde1395fa`. BBBike serves the streets of
the day, so a new download of the same rectangle is a different file. To use the same streets,
ask a colleague for that file instead.

### Timetable: the GTFS

The import uses
`../Geneva_Complete_Link_Instances_and_Optimization/OTP2_Geneva_Instances/tpg_gtfs.zip`, the feed
the research team committed. It covers the operator TPG only (76 bus and 5 tram routes) and is
valid from 2024-12-15 to 2025-12-13. Trips are routed for Monday 2025-03-10, arriving by 08:30; this
date is inside the feed and provisional (question Q-29, for the model's author).

The zip is never changed. `make city-data` copies it to `api/var/data/datasets/{data set}/`, and
[pfaedle](https://github.com/ad-freiburg/pfaedle), in Docker, adds the shapes of the bus trips to
the copy. Trams keep no shape: the map draws them as straight lines between stops. `make
otp-graph` then copies that copy to `otp/data/gtfs.zip`.

**Why not the national Swiss feed?** We downloaded it (`gtfs_complete_CH.zip`, published by SBB)
and decided against it:

| | Feed in the repository | Swiss national feed |
| --- | --- | --- |
| Operators | 1 (TPG) | 476 |
| Stops | 5,795, Geneva area | 70,062, across Europe |
| `stop_times.txt` | 41 MB | 2 GB; the import and the model load the timetable in memory |
| Valid | 2024-12-15 to 2025-12-13 | 2025-12-14 to 2026-12-12, after the routing date |
| Trains | no | yes |

It would only be needed for trains or for the 2026 timetable. Nobody has tried it. It would take:

1. filtering it to the Geneva area (no script for this exists in the repository);
2. importing the result with
   `uv --directory api run pricing-demo-worker import-city-data --gtfs /absolute/path/filtered.zip`
   (start the database first with `docker compose up -d --wait db`);
3. changing the routing date `GENEVA_ROUTING_MOMENT` in
   `api/src/pricing_demo/domain/city_datasets.py` to a day inside that feed.

Never put a second GTFS zip in `otp/data/`: `make otp-graph` refuses to run.

### Shared bikes: the GBFS

Nothing to download by hand. The Donkey Republic feed
(<https://stables.donkey.bike/api/public/gbfs/2/donkey_ge/gbfs.json>) is read once:

- `make city-data` stores a snapshot of the stations (622 on 2026-11-30) in the data set. The model
  groups and prices these.
- `make otp-graph` writes a frozen copy of that snapshot under `otp/data/gbfs/` (every station
  open, with bikes and docks at capacity) and points `otp/data/router-config.json` at it.
  OpenTripPlanner reads that copy, never the provider's feed.

Routes therefore depend only on the timetable, the streets, the stations snapshot and the time:
the same data set gives the same routes on any day and on any machine.

## Set up, once

```sh
make install
cp .env.example .env        # then edit it, see below
# put the .osm.pbf in otp/data/
make city-data              # under 1 minute
make otp-graph              # under 1 minute
make basemap                # about 3 minutes, downloads 1.4 GB the first time
```

**Docker memory.** OpenTripPlanner gets 8 GB by default, and Docker must be allowed more than that.
When Docker has less, set `OTP_HEAP=4g` in `.env`: 4 GB built and served this data with Docker at
7.7 GB.

### Gurobi version

The project pins `gurobipy` 14. A licence issued for another version stops the solver with:

```
GurobiError: Version number is 14.0, license is for version 13.0
```

Either get a licence for version 14, or install the version of your licence in the local
environment (13.0.3 was used on 2026-11-30):

```sh
uv pip install --python api/.venv/bin/python gurobipy==13.0.3
export UV_NO_SYNC=1         # in every terminal you run make from
```

Without `UV_NO_SYNC=1`, the next `make` command puts version 14 back; `make install` always does,
so repeat the first line after it. A result records the Gurobi version that computed it.

## Run

```sh
make dev                    # Ctrl-C stops the API, the worker and the web app
make down                   # stops the database and OpenTripPlanner; the data is kept
```

Open <http://localhost:4400>. Before building, check that everything answers:

```sh
curl -s http://localhost:8100/api/v1/system-status
curl -s -X POST http://localhost:8080/otp/gtfs/v1 -H 'Content-Type: application/json' \
  -d '{"query":"{ vehicleRentalStations { stationId } }"}'
```

The first must report the six components `available`, up to 30 seconds after the start. The second
must list stations: with an empty list, no trip has a bike and there is nothing to price.

## Create an instance and price it

1. Open the Lab and click **+ New** next to "City instances".
2. Give it a name (for example "Geneva 1 km"), keep the Geneva city data, and keep **Start from** on
   "The model package's default values".
3. Set **Radius** (in km, 1 to 5). The centre is Geneva's, already filled in.
4. Set **Minimum trip distance** to `501`. The package's default (500 m) equals the default grouping
   distance, and the Lab requires it to be greater. 501 was chosen as the smallest change to the
   defaults; it is not a value from the model's author.
5. Click **Save as v1 and build**.
6. When it is built, click **+ New pricing version**, set the goals, and click **Run the pricing
   model · 08:00–09:00**.
7. To see one trip, its options and its route, open **Trip options and prices**. To show the result
   on the home page, click **Use on the home page** on it.

Start with 1 km. What to expect, with seed 42 and Version A (measured on 2026-11-30; the 3 km version
had a lowest price of 0.65 instead of the default 0.6, and other work ran on the machine meanwhile;
the pricing figures, from "Hub pairs with a bike option offered" down, are those of the model before
its update of 2026-12-15, `docs/model-notes.md`, and were not measured again):

| | 1 km | 3 km |
| --- | --- | --- |
| Hub pairs to route | 650 | 24,056 |
| Build | about 50 s | 53 minutes |
| Hub pairs kept | 357 | 20,149 |
| Bike options | 793 | 94,968 |
| Hub pairs with a bike option offered | 164 | 15,919 |
| Pricing run (solve and simulations) | 3 s | 14 minutes |
| Of which the solver | under 1 s, `OPTIMAL` | 7 s, `OPTIMAL` |

Pairs are missing for two reasons, both normal: the package removes a pair without a
public-transport trip, and a pair without a car route (61 in the 1 km run, around three hubs).

## Play data

`make play-data SET=working-day` creates and runs every day of the Play set
`play/sets/working-day.yaml`: it finds or builds the set's city instance version, creates one
pricing version per day, queues each day's run and waits until every run has ended. It never
runs the model itself: the worker does.

Before it:

- the Gurobi licence on the host (see [What you need](#what-you-need));
- the trip planner running on the frozen bike feed (`make otp-graph`, then `make dev` or
  `docker compose --profile otp up --detach otp`);
- `make worker` running in another terminal.

Expected time (`ARCHITECTURE.md` § 3.2 of the initiative, estimates from one measurement on the
earlier model): at 1 km with 60-min steps, the full board (54 + 2 days) takes about 50 minutes;
with 30-min steps about 1.6 hours; at 3 km about 7.5 days.

It writes `play/out/{set}/runs.json`: the data set id it resolved, the instance version, the
date, and for each day its pricing version, its latest run, its state and its failed slots with
their failure codes. It exits 0 when every day succeeded and 3 when a slot failed. Run the same
command again to retry: a finished day is reused, and the failed slots of a day are run again one
at a time in time order; a slot that can no longer be run again (the trip planner's graph was
rebuilt since its day run) is named on stderr and its day stays failed. A changed set (radius, a
board value, a goal) gives its days new names, so new versions are created and run; the old
versions are kept and not used.

**Do not run `make otp-graph` or `make city-data` between two calls for one set.** A day is
tied to the graph its day run started on: after a rebuild its unpriced slots can no longer be
run again (the day stays failed), and days whose routes were computed on two graphs are
refused together by the export. A new data set (`make city-data`; the set says
`dataset: latest`) makes every day of the set a new day: all of them are computed again.

While it waits, the command writes its progress to stderr, each line with the time since its
start; stdout keeps the result (one line per day, the path of `runs.json`, the bundle's folder):

```
[0:00:02] 56 days: 0 already finished, not computed again; 0 with unpriced slots, run again; 56 queued or running, waited for.
[0:01:10] 1 of 56 days done. d1-0_d2-0_d3-no_d4-1 succeeded.
[0:02:03] 2 of 56 days done. d1-0_d2-0_d3-no_d4-3 failed (0900 pricing_model solver_no_solution; 1000 pricing_model previous_slot_missing). Failed so far: d1-0_d2-0_d3-no_d4-3.
```

One day's failure does not stop the others. The exit codes:

| Exit | Meaning | What to do |
| --- | --- | --- |
| 0 | every day succeeded and the bundle is written | — |
| 1 | the command or the export was refused; the reason is on stderr | fix the reason, run it again |
| 3 | a slot failed; stderr lists the failed days with their unpriced slots; no bundle | run it again: only those slots are run |
| 4 | `NO_WORKER=stop` was given and no worker reported | `make worker`, then run it again |
| 130 | Ctrl-C | run it again |

Whatever stopped it, the same command resumes: the runs already queued stay queued and a
running worker goes on with them, a day that has finished is not computed again, and nothing
is lost.

When no worker has reported for 60 seconds while runs wait, the command says so, with the way
to start one, and goes on waiting. The options:

| `make` variable | Effect |
| --- | --- |
| `NO_WORKER=stop` | exit 4 then, instead of waiting |
| `NO_WORKER_AFTER=120` | that many seconds instead of 60 |
| `OUT_DIR=play/out` | the folder of `{set}/runs.json` (from `demo/`) |
| `BUNDLE_DIR=play/out/probe-bundle` | the folder the bundle and its `index.json` are written to, instead of `web/public/play/` |

`play/out/` is not committed: `runs.json` names versions and runs of one machine's database.

**A probe first.** `play/sets/working-day-probe.yaml` is `working-day.yaml` with 4 of its 54
cells (D1 "0" and "8", D2 "0" and "1") and its two extra days: 6 days and 78 solves instead of
56 and 728. It routes the 13 hours and exports a bundle, so it shows on real data, in a fraction
of the time, whether the export is refused and how large the files are:

```sh
make play-data SET=working-day-probe BUNDLE_DIR=play/out/probe-bundle
```

Its days are days of the full set with the same inputs. `make play-data SET=working-day`
afterwards finds the same city instance version and keeps the routes, the travellers, the
solves and the simulations the probe stored; it creates its own pricing versions.

After the bundle is written (by `play-data` or `play-export`), stderr gets its size: the number
of files, the total as written and at gzip level 6 (as the site serves it), the first paint
(`manifest.json` + `city.json` + `days.json`), the largest day file, `geometry.json` and
`pairs.json`. A line starting with `Warning:` follows when the bundle is over 100 MB or one file
over 50 MB as written: GitHub refuses a file over 100 MB and a Pages site over 1 GB. The size
never refuses the export.

When every day succeeded it then writes the set's Play bundle: `web/public/play/{bundle id}/`
(`manifest.json`, `city.json`, `days.json`, `pairs.json`, `geometry.json`, `who-pays.json` and
one `day-{id}.json` per day, the flat days included) and the entry of
`web/public/play/index.json`, and prints the bundle's folder last. To write the bundle again
from the stored days without running anything, run
`uv --directory api run pricing-demo-worker play-export working-day`; it reads
`play/out/working-day/runs.json` and refuses when a day of the set is not stored under its
current inputs.

## Publishing Play on GitHub Pages

The workflow `.github/workflows/pages.yml` publishes one GitHub Pages site for the repository.
The web app, built as a static site, is its landing page; the static demos of `site/` are
beside it:

```
https://<owner>.github.io/<repository>/                           Home and Play
https://<owner>.github.io/<repository>/mockups.html               site/index.html, the list of static demos
https://<owner>.github.io/<repository>/dynamic-pricing-mockups/   site/dynamic-pricing-mockups/
```

Every other entry of `site/` is published under its own name too. The workflow fails when the
app's build holds a file or folder of the same name (`mockups.html` included), and when a
published file is missing or empty.

That site has no API. Home asks for no showcase, the Lab card and the `#/lab…` addresses say
that the Lab runs on a computer with the full stack and link `demo/README.md`, and Play reads
the bundle files committed under `web/public/play/`.

**Sample data is not published.** While the `default` of `web/public/play/index.json` names a
sample bundle (its id starts with `sample-`), the workflow does not build the app: it publishes
`site/` alone, as before, with `site/index.html` as the landing page, and prints the notice
"The demonstrator is not published: Play still has sample data". Committing a computed bundle
as the default and pushing `main` is what publishes the demonstrator. To publish it with the
sample data anyway, start the workflow by hand (Actions → pages → Run workflow) with
`publish_sample` ticked; the next push to `main` publishes `site/` alone again while the
default is still a sample bundle.

To publish a bundle:

1. `make play-data SET=working-day` (above) writes `web/public/play/{set}-{hash}/` and updates
   `web/public/play/index.json`, whose `default` names the bundle Play opens.
2. Commit both: the new folder `demo/web/public/play/{set}-{hash}/` with every file in it, and
   `demo/web/public/play/index.json`. A bundle folder that `index.json` no longer lists can be
   deleted in the same commit. Nothing else is needed: the database and `play/out/` stay on the
   machine.
3. Push to `main`. The workflow runs on a push to `main` that changes `site/**`, `demo/web/**`,
   `demo/contracts/**` or the workflow file, and can be started by hand (Actions → pages → Run
   workflow). With a computed bundle as the default it builds `demo/web` with Node 22 and
   deploys the app at the root of the site.

Set once, in the repository on GitHub: Settings → Pages → Build and deployment → Source =
**GitHub Actions**.

Inside `demo/` a `.json` file is ordinary Git content (`demo/.gitattributes`); at the repository
root `*.json` goes to Git LFS. `git check-attr filter -- demo/web/public/play/index.json` must
answer `unspecified`. The workflow fails, naming the files, when a published `.json` is an LFS
pointer.

To see the static site before pushing, from `demo/`:

```sh
PUBLIC_BASE_PATH=/<repository>/ PUBLIC_STATIC_SITE=1 npm --prefix web run build
mkdir -p /tmp/pages
cp -R web/dist /tmp/pages/<repository>
cp -R ../site/dynamic-pricing-mockups /tmp/pages/<repository>/dynamic-pricing-mockups
cp ../site/index.html /tmp/pages/<repository>/mockups.html
python3 -m http.server 4393 --bind 127.0.0.1 --directory /tmp/pages
# http://127.0.0.1:4393/<repository>/ ; Ctrl-C stops the server
npm --prefix web run build    # web/dist is the default build again
```

This shows the app whatever its bundle is: the guard on sample data is the workflow's.

`PUBLIC_BASE_PATH` is the path the site is served under (default `/`), `PUBLIC_STATIC_SITE=1`
builds the site with no API. Both are read at build time only; without them the build is the
one the local stack serves. The link to `demo/README.md` points at the repository named by
`PUBLIC_REPOSITORY_URL`, which the workflow sets.

## Read the results with care

- The simulation's rule (half price, half travel time) is a **placeholder** until the model's author
  defines one. In the 1 km run the model's prices did worse under it than a flat 1 CHF price: 473
  bike rides against 522, and a profit of 45 CHF against 209.
- The number of travellers, the bikes at each station and the parking times are **drawn at random**
  from the instance's ranges and seed. They are not measurements.
- A shared bike is priced only together with public transport. A trip by shared bike alone is not in
  the model.
- **Metrics of the researchers' notebook**, at the bottom of a result, is the package's own summary,
  unchanged. Two of its names mislead: "Avg Number of Transfers" is in **minutes**, and Revenue,
  Profit and Approximated Profit multiply the price by the ride's minutes with a fixed cost of 0.5,
  so they differ from the amounts on the rest of the page.

## When something goes wrong

| What you see | Cause and answer |
| --- | --- |
| "Version number is 14.0, license is for version …" | see [Gurobi version](#gurobi-version) |
| OpenTripPlanner stops at start, or is killed | less Docker memory than `OTP_HEAP`: lower it in `.env` |
| `make otp-graph` refuses another timetable | a second `*gtfs*.zip` is in `otp/data/`: move it elsewhere |
| A built instance has no bike option | OpenTripPlanner has no stations: run `make otp-graph`, then `docker compose --profile otp restart otp`, and build again |
| The system status reads the trip planner `limited`, or the date field says the graph reads the live bike feed | the graph was built before the frozen bike feed: run `make otp-graph` once, then `docker compose --profile otp restart otp`, then reload the page after the worker's next report (30 s) |
| The date field says the graph was built from another timetable | it was built from another data set: `make otp-graph DATASET=<the instance's data set>`, then `docker compose --profile otp restart otp`, then reload |
| The date field says the graph has no manifest or no service window, or the service dates are not stored | `make otp-graph DATASET=<the instance's data set>`, `docker compose --profile otp restart otp`, then restart the worker (Ctrl-C and `make dev` again; under `make up`, `docker compose restart worker`), which stores the service dates at its start; then reload |
| The date field says the trip planner does not answer | `docker compose --profile otp up --detach otp` (it needs `otp/data/graph.obj`), and `make worker` when no worker runs; then reload |
| A build failed | **Run again from …** keeps the steps that are done |
| A failure says the machine may be out of memory, signal 15 | the same message appears when somebody stopped the app during the run |
| The map has no streets | `make basemap` was not run for the current data set |

When the dates cannot be offered, the date field of a pricing version shows the cause and, under
it, "How to fix": the same steps, numbered, each command with a Copy button.

Do not run `make otp-graph`, or restart the trip planner, while a pricing run is running: a slot
still to run fails on a new graph (`graph_changed`) or on a trip planner that does not answer.
Run it once after the change to the frozen bike feed: the manifest then names the frozen feed and
its hash, the routes key changes and the next pricing run asks the trip planner for every hub
pair's routes again, once. Running it later with other data does the same. `make otp-graph`
writes the new graph; the running trip planner serves the graph it loaded until
`docker compose --profile otp restart otp`.

## Where things are kept

All of it is ignored by git, so none of it reaches a colleague through the repository.

| What | Where |
| --- | --- |
| Street extract, graph, OpenTripPlanner configuration | `otp/data/` |
| Data sets, built instances, runs | `api/var/data/` and the Docker volume `pricing-demo_db-data`; they belong together |
| Map background | `web/public/basemap/` |
| Map downloads, kept for the next `make basemap` | `var/planetiler/` |
| Local settings | `.env` |
