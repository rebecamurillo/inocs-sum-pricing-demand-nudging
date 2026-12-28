from collections.abc import Collection, Iterable, Mapping, Sequence
from datetime import datetime

from sqlalchemy import Connection, Engine, delete, extract, func, insert, select, update
from sqlalchemy.exc import IntegrityError

from pricing_demo.domain.builds import DraftChanged, RunActive
from pricing_demo.domain.city_instances import InstanceVersionNotFound, Number, VersionSealed
from pricing_demo.domain.pricing_versions import (
    DEFAULT_STOCK_SCALE,
    GOAL_NAMES,
    INTERMODAL_FARE,
    SEEDED,
    DraftDay,
    DraftSlot,
    IsShowcase,
    Origin,
    PricingGoals,
    PricingVersion,
    PricingVersionNotFound,
    PricingVersionSummary,
    Slot,
    StockRule,
    UnknownBasedOn,
    VersionDay,
    VersionState,
    pricing_letter,
    pricing_version_id,
    state_of_version,
)
from pricing_demo.domain.runs import Run, RunKind, RunState, StepName, StepState
from pricing_demo.domain.slot_states import SlotSimulation, is_priced
from pricing_demo.infrastructure.persistence.run_repository import (
    run_of,
    run_values,
    step_values,
    steps_of,
    steps_query,
)
from pricing_demo.infrastructure.persistence.tables import (
    city_instances,
    instance_versions,
    pricing_version_simulations,
    pricing_version_slots,
    pricing_versions,
    run_steps,
    runs,
    showcase,
    slot_steps,
    slot_summaries,
    solves,
)

ACTIVE_SUBJECT_INDEX = "uq_runs_active_subject"

# "B" before "AA": a longer letter is a later one.
LETTER_ORDER = (func.length(pricing_versions.c.letter), pricing_versions.c.letter)


def _version(row) -> PricingVersion:  # type: ignore[no-untyped-def]
    return PricingVersion(
        id=row.id,
        instance_version_id=row.instance_version_id,
        letter=row.letter,
        name=row.name,
        status=row.status,
        based_on_id=row.based_on_id,
        kept_from_id=row.kept_from_id,
        goals=PricingGoals(
            **{name: getattr(row, name) for name in GOAL_NAMES},
            flat_price_kind=row.flat_price_kind,
            pt_fare_intermodal_chf=row.pt_fare_intermodal_chf,
        ),
        created_at=row.created_at,
        sealed_at=row.sealed_at,
        origin=row.origin,
        day=VersionDay(row.date, getattr(row, "from"), row.to, row.every),
        stock_rule=row.stock_rule,
        stock_scale=row.stock_scale,
    )


def slot_values(version_id: str, slots: Iterable[DraftSlot]) -> list[dict[str, object]]:
    """The `pricing_version_slots` rows of a version's day."""
    return [
        {
            "id": f"{version_id}.{item.time}",
            "pricing_version_id": version_id,
            "time": item.time,
            "level": item.level,
            "is_last": item.is_last,
        }
        for item in slots
    ]


def pricing_version_values(version: PricingVersion) -> dict[str, object]:
    return {
        "id": version.id,
        "instance_version_id": version.instance_version_id,
        "letter": version.letter,
        "name": version.name,
        "status": version.status,
        "based_on_id": version.based_on_id,
        "kept_from_id": version.kept_from_id,
        **version.goals.as_dict(),
        "flat_price_kind": version.goals.flat_price_kind,
        "pt_fare_intermodal_chf": version.goals.pt_fare_intermodal_chf,
        "created_at": version.created_at,
        "sealed_at": version.sealed_at,
        "origin": version.origin,
        "stock_rule": version.stock_rule,
        "stock_scale": version.stock_scale,
        **(
            {}
            if version.day is None
            else {
                "date": version.day.date,
                "from": version.day.from_,
                "to": version.day.to,
                "every": version.day.every,
            }
        ),
    }


class PostgresPricingVersions:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def create_draft(
        self,
        instance_version_id: str,
        name: str | None,
        goals: PricingGoals,
        day: DraftDay,
        based_on_id: str | None,
        created_at: datetime,
        kept_from_id: str | None = None,
        stock_rule: StockRule = SEEDED,
        stock_scale: Number = DEFAULT_STOCK_SCALE,
    ) -> PricingVersion:
        with self._engine.begin() as connection:
            # The row lock serialises two drafts of one instance version, and a deletion of it:
            # each takes its own letter.
            index = connection.execute(
                select(instance_versions.c.next_pricing_letter)
                .where(instance_versions.c.id == instance_version_id)
                .with_for_update()
            ).scalar()
            if index is None:
                raise InstanceVersionNotFound(instance_version_id)
            # The source is checked again under a lock: deleted since the use case read it, the
            # foreign key of `based_on_id` would otherwise refuse the insert.
            if based_on_id is not None and (
                connection.execute(
                    select(pricing_versions.c.id)
                    .where(
                        pricing_versions.c.id == based_on_id,
                        pricing_versions.c.instance_version_id == instance_version_id,
                    )
                    .with_for_update(key_share=True)
                ).scalar()
                is None
            ):
                raise UnknownBasedOn(based_on_id)
            # The version the kept values came from may have been deleted since the use case
            # read it: the draft then keeps the values and names no source.
            if kept_from_id is not None and kept_from_id != based_on_id:
                kept_from_id = connection.execute(
                    select(pricing_versions.c.id)
                    .where(pricing_versions.c.id == kept_from_id)
                    .with_for_update(key_share=True)
                ).scalar()
            connection.execute(
                update(instance_versions)
                .where(instance_versions.c.id == instance_version_id)
                .values(next_pricing_letter=index + 1)
            )
            letter = pricing_letter(index)
            version = PricingVersion(
                id=pricing_version_id(instance_version_id, letter),
                instance_version_id=instance_version_id,
                letter=letter,
                name=name or f"Version {letter}",
                status="draft",
                based_on_id=based_on_id,
                kept_from_id=kept_from_id,
                goals=goals,
                created_at=created_at,
                origin="day",
                day=VersionDay(day.date, day.from_, day.to, day.every),
                stock_rule=stock_rule,
                stock_scale=stock_scale,
            )
            connection.execute(insert(pricing_versions).values(pricing_version_values(version)))
            connection.execute(insert(pricing_version_slots), slot_values(version.id, day.slots))
            return version

    def get(self, version_id: str) -> PricingVersion | None:
        with self._engine.connect() as connection:
            row = connection.execute(
                select(pricing_versions).where(pricing_versions.c.id == version_id)
            ).first()
        return _version(row) if row else None

    def slot_ids(self, version_id: str) -> Sequence[str]:
        with self._engine.connect() as connection:
            return list(
                connection.execute(
                    select(pricing_version_slots.c.id)
                    .where(pricing_version_slots.c.pricing_version_id == version_id)
                    .order_by(pricing_version_slots.c.time)
                ).scalars()
            )

    def slots_of(self, version_id: str) -> Sequence[Slot]:
        with self._engine.connect() as connection:
            return [
                Slot(row.id, row.time, row.level, row.is_last)
                for row in connection.execute(
                    select(pricing_version_slots)
                    .where(pricing_version_slots.c.pricing_version_id == version_id)
                    .order_by(pricing_version_slots.c.time)
                )
            ]

    def set_origin(self, version_id: str, origin: Origin) -> None:
        """Set the version's origin, nothing else (the e2e suite's seam)."""
        with self._engine.begin() as connection:
            connection.execute(
                update(pricing_versions)
                .where(pricing_versions.c.id == version_id)
                .values(origin=origin)
            )

    def list_for(self, instance_version_id: str) -> Sequence[PricingVersionSummary]:
        with self._engine.connect() as connection:
            rows = connection.execute(
                select(pricing_versions)
                .where(pricing_versions.c.instance_version_id == instance_version_id)
                .order_by(*LETTER_ORDER)
            ).all()
            states = _version_states(connection, [(row.id, row.status) for row in rows])
        return [PricingVersionSummary(_version(row), states[row.id]) for row in rows]

    def pricing_runs(self, version_id: str) -> Sequence[Run]:
        with self._engine.connect() as connection:
            return _pricing_runs(connection, [version_id]).get(version_id, [])

    def priced_slots(self, version_id: str) -> frozenset[str]:
        with self._engine.connect() as connection:
            return _priced_slots(connection, [version_id]).get(version_id, frozenset())

    def version_state(self, version_id: str) -> VersionState:
        with self._engine.connect() as connection:
            status = connection.execute(
                select(pricing_versions.c.status).where(pricing_versions.c.id == version_id)
            ).scalar()
            if status is None:
                raise PricingVersionNotFound(version_id)
            return _version_states(connection, [(version_id, status)])[version_id]

    def previous_sealed(self, instance_version_id: str) -> PricingVersion | None:
        with self._engine.connect() as connection:
            row = connection.execute(
                select(pricing_versions)
                .where(
                    pricing_versions.c.instance_version_id == instance_version_id,
                    pricing_versions.c.status == "sealed",
                )
                .order_by(*(item.desc() for item in LETTER_ORDER))
                .limit(1)
            ).first()
        return _version(row) if row else None

    def update_draft(
        self,
        version_id: str,
        changes: Mapping[str, Number | None],
        name: str | None = None,
        day: DraftDay | None = None,
        stock_rule: StockRule | None = None,
        stock_scale: Number | None = None,
    ) -> PricingVersion:
        with self._engine.begin() as connection:
            status = connection.execute(
                select(pricing_versions.c.status)
                .where(pricing_versions.c.id == version_id)
                .with_for_update()
            ).scalar()
            if status is None:
                raise PricingVersionNotFound(version_id)
            if status == "sealed":
                raise VersionSealed(version_id)
            values: dict[str, object] = {**changes, **({} if name is None else {"name": name})}
            if stock_rule is not None:
                values["stock_rule"] = stock_rule
            if stock_scale is not None:
                values["stock_scale"] = stock_scale
            if day is not None:
                values.update(date=day.date, to=day.to, every=day.every)
                values["from"] = day.from_
            if values:
                connection.execute(
                    update(pricing_versions)
                    .where(pricing_versions.c.id == version_id)
                    .values(**values)
                )
            if day is not None:
                # A draft has no solve or simulation referencing its slots. It may have slot
                # steps: a run attempt links its inputs before it queues, and one that never
                # queued leaves them. They are re-derived by the next attempt, so they go with
                # the slots, which are replaced whole.
                connection.execute(
                    delete(slot_steps).where(
                        slot_steps.c.slot_id.in_(
                            select(pricing_version_slots.c.id).where(
                                pricing_version_slots.c.pricing_version_id == version_id
                            )
                        )
                    )
                )
                connection.execute(
                    delete(pricing_version_slots).where(
                        pricing_version_slots.c.pricing_version_id == version_id
                    )
                )
                connection.execute(
                    insert(pricing_version_slots), slot_values(version_id, day.slots)
                )
            row = connection.execute(
                select(pricing_versions).where(pricing_versions.c.id == version_id)
            ).one()
        return _version(row)

    def last_pricing_model_duration_s(self, dataset_id: str, radius_m: float) -> float | None:
        seconds = extract("epoch", run_steps.c.finished_at - run_steps.c.started_at)
        query = (
            select(seconds)
            .select_from(
                run_steps.join(runs, runs.c.id == run_steps.c.run_id)
                .join(pricing_versions, pricing_versions.c.id == runs.c.pricing_version_id)
                .join(
                    instance_versions,
                    instance_versions.c.id == pricing_versions.c.instance_version_id,
                )
                .join(city_instances, city_instances.c.id == instance_versions.c.instance_id)
            )
            .where(
                runs.c.kind == RunKind.PRICING.value,
                run_steps.c.step == StepName.PRICING_MODEL.value,
                run_steps.c.state == StepState.DONE.value,
                run_steps.c.started_at.is_not(None),
                run_steps.c.finished_at.is_not(None),
                city_instances.c.dataset_id == dataset_id,
                instance_versions.c.radius_m == radius_m,
            )
            .order_by(run_steps.c.finished_at.desc(), run_steps.c.id.desc())
            .limit(1)
        )
        with self._engine.connect() as connection:
            found = connection.execute(query).scalar()
        return None if found is None else float(found)

    def latest_run(self, version_id: str) -> Run | None:
        query = (
            select(runs)
            .where(runs.c.kind == RunKind.PRICING.value, runs.c.pricing_version_id == version_id)
            .order_by(runs.c.queued_at.desc(), runs.c.id.desc())
            .limit(1)
        )
        with self._engine.connect() as connection:
            row = connection.execute(query).mappings().first()
            if row is None:
                return None
            steps = steps_of(connection.execute(steps_query([row["id"]])).mappings())
        return run_of(row, steps.get(row["id"], ()))

    def active_run_id(self, version_id: str) -> str | None:
        with self._engine.connect() as connection:
            return active_run_of(connection, [version_id])

    def queue_run(self, run: Run, seal_at: datetime | None, checked: PricingGoals | None) -> None:
        version_id = run.subject.id
        try:
            with self._engine.begin() as connection:
                # The row lock orders this request after a concurrent edit or deletion of the
                # draft, and before any that comes later (they lock the same row).
                status = connection.execute(
                    select(pricing_versions.c.status)
                    .where(pricing_versions.c.id == version_id)
                    .with_for_update()
                ).scalar()
                if status is None:
                    raise PricingVersionNotFound(version_id)
                if seal_at is not None and status == "draft":
                    seal = update(pricing_versions).where(pricing_versions.c.id == version_id)
                    if checked is not None:
                        # Seal only the values the rules were checked on.
                        seal = seal.where(
                            *(
                                pricing_versions.c[name] == value
                                for name, value in checked.as_dict().items()
                            ),
                            # Nullable, so not in `as_dict()`: null must match null.
                            pricing_versions.c[INTERMODAL_FARE].is_not_distinct_from(
                                checked.pt_fare_intermodal_chf
                            ),
                        )
                    sealed = connection.execute(seal.values(status="sealed", sealed_at=seal_at))
                    if sealed.rowcount == 0:
                        raise DraftChanged(version_id)
                # A draft another request sealed meanwhile is not sealed again; the run that
                # request queued then refuses this insert (`uq_runs_active_subject`).
                connection.execute(insert(runs).values(run_values(run)))
                connection.execute(
                    insert(run_steps), [step_values(run.id, item) for item in run.steps]
                )
        except IntegrityError as error:
            if getattr(getattr(error.orig, "diag", None), "constraint_name", None) != (
                ACTIVE_SUBJECT_INDEX
            ):
                raise
            with self._engine.connect() as connection:
                active = active_run_of(connection, [version_id])
            raise RunActive(active or "") from error

    def delete(self, version_id: str) -> None:
        with self._engine.begin() as connection:
            locked = connection.execute(
                select(pricing_versions.c.id)
                .where(pricing_versions.c.id == version_id)
                .with_for_update()
            ).scalar()
            if locked is None:
                raise PricingVersionNotFound(version_id)
            marked = connection.execute(
                select(showcase.c.pricing_version_id).where(
                    showcase.c.pricing_version_id == version_id
                )
            ).scalar()
            if marked is not None:
                raise IsShowcase(version_id)
            remove_pricing_versions(connection, [version_id])

    def letters_by_instance_version(
        self, instance_version_ids: Collection[str]
    ) -> Mapping[str, Sequence[str]]:
        if not instance_version_ids:
            return {}
        found: dict[str, list[str]] = {}
        with self._engine.connect() as connection:
            for instance_version, letter in connection.execute(
                select(pricing_versions.c.instance_version_id, pricing_versions.c.letter)
                .where(pricing_versions.c.instance_version_id.in_(list(instance_version_ids)))
                .order_by(pricing_versions.c.instance_version_id, *LETTER_ORDER)
            ):
                found.setdefault(instance_version, []).append(letter)
        return found


def _pricing_runs(connection: Connection, ids: list[str]) -> dict[str, list[Run]]:
    """The pricing runs of each version, with their steps, by `(queued_at, id)`: two queries."""
    if not ids:
        return {}
    rows = list(
        connection.execute(
            select(runs)
            .where(runs.c.kind == RunKind.PRICING.value, runs.c.pricing_version_id.in_(ids))
            .order_by(runs.c.queued_at, runs.c.id)
        ).mappings()
    )
    steps = (
        steps_of(connection.execute(steps_query([row["id"] for row in rows])).mappings())
        if rows
        else {}
    )
    found: dict[str, list[Run]] = {}
    for row in rows:
        found.setdefault(row["pricing_version_id"], []).append(
            run_of(row, steps.get(row["id"], ()))
        )
    return found


def _priced_slots(connection: Connection, ids: list[str]) -> dict[str, frozenset[str]]:
    """The slots of each version for which `is_priced` holds: two queries."""
    if not ids:
        return {}
    solutions = {
        (version, slot): count > 0
        for version, slot, count in connection.execute(
            select(solves.c.pricing_version_id, solves.c.slot_id, solves.c.sol_count).where(
                solves.c.pricing_version_id.in_(ids)
            )
        )
    }
    simulated: dict[tuple[str, str], list[SlotSimulation]] = {}
    for version, slot, scheme, rule_id, rule_version in connection.execute(
        select(
            pricing_version_simulations.c.pricing_version_id,
            pricing_version_simulations.c.slot_id,
            pricing_version_simulations.c.price_scheme,
            pricing_version_simulations.c.rule_id,
            pricing_version_simulations.c.rule_version,
        ).where(pricing_version_simulations.c.pricing_version_id.in_(ids))
    ):
        simulated.setdefault((version, slot), []).append(
            SlotSimulation(scheme, rule_id, rule_version)
        )
    priced: dict[str, set[str]] = {}
    for (version, slot), has_solution in solutions.items():
        if is_priced(has_solution, simulated.get((version, slot), [])):
            priced.setdefault(version, set()).add(slot)
    return {version: frozenset(slots) for version, slots in priced.items()}


def _queue_positions(connection: Connection) -> dict[str, int]:
    """The 1-based rank of each queued run among the queued runs, by queue time."""
    return {
        run_id: rank
        for rank, run_id in enumerate(
            connection.execute(
                select(runs.c.id)
                .where(runs.c.state == RunState.QUEUED.value)
                .order_by(runs.c.queued_at, runs.c.id)
            ).scalars(),
            start=1,
        )
    }


def _version_states(
    connection: Connection, versions: list[tuple[str, str]]
) -> dict[str, VersionState]:
    """`version_state` of each `(id, status)`, in a number of queries that does not grow with
    the versions or their slots."""
    ids = [version for version, _ in versions]
    if not ids:
        return {}
    slot_ids: dict[str, list[str]] = {}
    for version, slot in connection.execute(
        select(pricing_version_slots.c.pricing_version_id, pricing_version_slots.c.id)
        .where(pricing_version_slots.c.pricing_version_id.in_(ids))
        .order_by(pricing_version_slots.c.time)
    ):
        slot_ids.setdefault(version, []).append(slot)
    found_runs = _pricing_runs(connection, ids)
    priced = _priced_slots(connection, ids)
    positions = _queue_positions(connection)
    return {
        version: state_of_version(
            status,  # type: ignore[arg-type]
            slot_ids.get(version, []),
            found_runs.get(version, []),
            priced.get(version, frozenset()),
            positions,
        )
        for version, status in versions
    }


def active_run_of(connection: Connection, pricing_version_ids: list[str]) -> str | None:
    found = connection.execute(
        select(runs.c.id)
        .where(runs.c.pricing_version_id.in_(pricing_version_ids))
        .where(runs.c.state.in_(["queued", "running"]))
        .order_by(runs.c.queued_at, runs.c.id)
        .limit(1)
    ).scalar()
    return None if found is None else str(found)


def remove_pricing_versions(connection: Connection, ids: list[str]) -> None:
    """Inside the transaction that holds the rows: refuse while a run is active, then remove
    the versions' solves and links to simulations, the runs (steps first), the `slot_steps`
    and `slot_summaries` rows of their slots and the versions (slots cascade; neither of those
    tables does); runs go before the versions so the
    foreign key of `runs.pricing_version_id` never blocks an allowed deletion, and the runs'
    steps before the slots they name."""
    if not ids:
        return
    active = active_run_of(connection, ids)
    if active is not None:
        raise RunActive(active)
    connection.execute(
        delete(pricing_version_simulations).where(
            pricing_version_simulations.c.pricing_version_id.in_(ids)
        )
    )
    connection.execute(delete(solves).where(solves.c.pricing_version_id.in_(ids)))
    run_ids = select(runs.c.id).where(runs.c.pricing_version_id.in_(ids))
    connection.execute(delete(run_steps).where(run_steps.c.run_id.in_(run_ids)))
    connection.execute(delete(runs).where(runs.c.pricing_version_id.in_(ids)))
    slot_ids = select(pricing_version_slots.c.id).where(
        pricing_version_slots.c.pricing_version_id.in_(ids)
    )
    connection.execute(delete(slot_steps).where(slot_steps.c.slot_id.in_(slot_ids)))
    connection.execute(delete(slot_summaries).where(slot_summaries.c.slot_id.in_(slot_ids)))
    connection.execute(delete(pricing_versions).where(pricing_versions.c.id.in_(ids)))
