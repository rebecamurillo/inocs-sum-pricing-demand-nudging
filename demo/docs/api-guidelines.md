# API guidelines — the dynamic pricing demonstrator

The conventions every route follows. The contract itself is `contracts/openapi.json`,
generated from the code by `make contract`. The Play bundle's schema
(`contracts/play-bundle.schema.json`) is generated the same way and is not part of the HTTP API.

## Resources and routes

- Everything is under `/api/v1`. A breaking change needs `/api/v2`; within `v1`, fields are
  added, never renamed or removed.
- Paths name resources with plural nouns in kebab-case and never verbs:
  `/api/v1/city-instances/{id}/versions`. Nesting stops at one level below the owner.
- Methods mean what HTTP says: `GET` reads and changes nothing, `POST` creates, `PUT`
  replaces, `PATCH` changes part, `DELETE` removes. `GET`, `PUT` and `DELETE` are idempotent.
- JSON field names are `snake_case`. Identifiers are opaque strings. Times are ISO 8601 in
  UTC. A number that has a unit says it in its name (`radius_m`, `duration_s`).
- A route does three things: validate the request, call one use case, map the result. It
  holds no rule.
- A slot of a pricing version's day is named by its time `HHMM` in every request and response
  field (`slot`); the database names it by its id `{pricing version}.{HHMM}` (`slot_id`). Only
  the query parameter of the read routes is called `period`: one parser (`resolve_slot`) reads
  it everywhere and every answer says which slot it shows (`slot`, the version's `date`,
  `slot_defaulted`, `slot_not_priced`, `slot_resolved_from_legacy`). The periods of before days
  were replaced by slots in one change of `v1` (story h1-1), with the web and the e2e suite in
  the same change.

## Status codes

| Case | Code |
| --- | --- |
| Read or change succeeded with a body | `200` |
| Created | `201` with a `Location` header |
| Accepted, the work continues on the server | `202` with a `Location` header to the resource that reports its progress |
| Succeeded, nothing to return | `204` |
| The request is malformed or fails validation | `422` |
| The resource does not exist | `404` |
| The request conflicts with stored state (a rule between values, a version in use) | `409` |
| A component the request needs is unavailable (trip planner, solver) | `503` |

One exception: `GET /api/v1/instance-versions/{id}/dates` answers `409
trip_planner_unavailable` (not `503`) when the trip planner is not ready, beside its other
409 codes, because the dates offered depend on the trip planner's reported state.

## Long work

Building a city instance or running the model takes minutes. Such a request returns `202`
at once; the work continues on the server and is a resource of its own with a state, the
running step, the finished steps and, on failure, the step and the reason. The client reads
it again to follow progress. Leaving the page changes nothing.

A request that queues a run (`POST /api/v1/instance-versions/{id}/builds`, whose run has the
build's two steps `area` and `hubs`; `POST /api/v1/pricing-versions/{id}/runs`, whose day run
has four steps per slot) answers `202` with the run as its body. Asking again after a failure is
the same `POST`: the steps already done come back as `kept`. A pricing or simulation run names
its `scope` (`day`, `slot`, or `slots` for a pricing run of the slots not priced of an ended
day) and lists its `slots`, each with the state its steps give it.

The pattern: the `202` carries a `Location` header naming the run, `GET /api/v1/runs/{id}`
reads it, and `PUT /api/v1/runs/{id}/cancellation` asks it to stop. A separate worker
process executes the run ([D-12](decisions.md)); the API only stores and reads it, so a
request never waits for the work and a restart of the API does not stop it.

## Errors

Every error body is a problem document (RFC 9457, `application/problem+json`):

```json
{
  "type": "https://sum-project.eu/problems/component-unavailable",
  "title": "The trip planner is not reachable",
  "status": 503,
  "detail": "No answer from http://otp:8080/otp/gtfs/v1 within 2 s.",
  "code": "component_unavailable",
  "errors": [{ "field": "radius_m", "message": "must be greater than 0" }]
}
```

- `code` is a stable machine-readable name; the web app decides what to show from it.
- `title` and `detail` state the fact and its cause in plain English; `errors` is present
  for validation failures only.
- The domain raises typed errors; one mapping in `interface/http/` turns each type into its
  status and `code`. A route never builds an error response by hand and never raises an
  HTTP exception to report a rule: it lets the typed error through.
- Every error class has its entry in that mapping, for the exact class and never through a
  parent class; a test fails when one is missing. An
  error that reaches the mapping without an entry is a fault of the server: `500`.
- Every error the framework produces itself (unknown route, wrong method, unreadable body,
  failed validation) is a problem document too, and the contract documents `422` as one.
- A problem document may carry one named extension member that identifies what the request
  conflicts with or what blocks it: `draft_id` on `draft_exists` (the draft the instance
  already has), `run_id` on `run_active` (the run in progress), `failures` on `rule_broken`
  (each broken rule with both values it compares), `pricing_failures` on `rule_broken` of a
  pricing version (each broken rule with its goal, value and message), `reasons` on
  `component_unavailable`
  (each missing component with its reason) and `pricing_version_ids` on `has_pricing_versions`
  (the pricing versions that block a deletion, in letter order). `already_run` (409) has no
  extension member: the version has its day run (a claimed or still queued day run, whatever
  its end, or the version was priced as one period); a failed slot runs again alone through
  `POST /pricing-versions/{id}/slots/{HHMM}/runs`, which answers, the first that holds,
  `404 pricing_version_not_found`, `422 slot_unknown`, `409 no_day_run` (a draft, or no ended
  day run), `409 date_not_served` (on this route only: the day run failed because the trip
  planner does not serve its date), `409 run_active`, `409 slot_priced` (the slot already has a
  solve with a solution and both simulations), `503 component_unavailable` (the worker has not
  reported the trip planner), `409 graph_changed` (no graph manifest known, none recorded by the
  day run, or another one) and `503 component_unavailable` (a component a pricing run needs).
  None of `no_day_run`, `date_not_served`, `slot_priced` and `graph_changed` has an extension
  member. Every slot not priced runs again in one run (scope `slots`, the slots one after the
  other) through `POST /pricing-versions/{id}/unpriced-slots/runs`, with the same refusals in the
  same order but `422 slot_unknown`, and `409 all_slots_priced` (no extension member) in place of
  `409 slot_priced`. `no_result` (409 on `/simulations`: the version has
  no priced slot) and `simulation_current` (409: every priced slot has both schemes under the
  current rule) have none either. `no_result` is also a 404, on the three
  result routes (`/result`, `/hub-pair-results`, `/hub-results`): the version has no priced slot
  (`is_priced`), or its solve, its summary or one of its two simulations is missing. The
  version's latest pricing run never decides it: a slot run again, queued, running, failed or
  cancelled, leaves every priced slot its result. The two day routes (`/day`,
  `/hub-pair-slot-prices`) answer `no_result` as a 409, never a 404: the version is a draft,
  its day run is queued and no worker has claimed it, or it has no day run (every day run it had
  was cancelled while queued); an unknown version is `404 pricing_version_not_found`.
  `is_showcase` (409) refuses the deletion of the showcased pricing version, of its instance version and of its city instance (before `run_active` and `has_pricing_versions`); `no_showcase` (404)
  answers `GET /showcase` when none is marked. Neither has an extension member.
  `GET /comparisons` answers `409 different_instances` (the versions belong to different instance
  versions), `409 no_result` (a version has no priced slot; the three result routes answer `404`
  instead), `422 version_count_out_of_range` (fewer than two or more than four ids) and `422
  slot_unknown` (`period` is neither an `HHMM` nor the legacy key of a version priced as one
  period). A well-formed `HHMM` that is not a slot of a version, or not priced in it, is never
  refused: that version answers `slot_present: false` or `slot_state: "not_priced"`. None has an
  extension member.
  A pricing version's day is refused, on `POST` and `PATCH`, with the first of `422
  time_not_allowed`, `every_not_allowed`, `to_not_after_from`, `slot_not_on_grid`,
  `level_not_allowed`, then (only when the request sets another date) the four 409 codes of the
  dates route and `422 date_not_offered`; each `detail` names the value refused, and none has an
  extension member.
- A stack trace or an internal path never reaches a response.

## Lists

A list answers `{ "items": [...] }`, ordered and documented as such. Paging
(`limit`, `cursor`) is added to a list when its size is not bounded by design, not before.

## Routes outside the contract

- `GET /api/health` answers `200` as soon as the process serves requests. It checks nothing
  else and is what the containers' health checks call. What works and what does not is the
  business of `GET /api/v1/system-status`.
- `/api/test-control/…` is mounted only with the fake adapters and is used by the e2e suite
  alone (`docs/testing.md`).

Neither appears in `contracts/openapi.json`.

## Text in responses

A response carries identifiers and values, not sentences for the screen: the web app owns
the labels. `title` and `detail` of a problem are the exception, written for a person
reading a log or a failed request.
