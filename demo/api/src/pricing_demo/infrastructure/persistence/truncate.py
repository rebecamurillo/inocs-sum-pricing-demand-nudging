from sqlalchemy import Engine, MetaData, text
from sqlalchemy.exc import OperationalError

# How many times the statement is sent when PostgreSQL ends it for a deadlock.
DEADLOCK_ATTEMPTS = 5
_DEADLOCK_DETECTED = "40P01"


def truncate_all(engine: Engine, metadata: MetaData) -> None:
    """Empty every table of `metadata` in one statement and restart its identity counters.

    Tables outside `metadata` (alembic_version) are left alone.

    `TRUNCATE` locks the tables one after the other. A transaction in progress that holds one
    of them and then needs another (the worker inserting a row whose foreign key reads its
    parent table, while it still runs what the reset deletes) can be waiting for this
    statement while this statement waits for it: PostgreSQL then ends one of the two with
    `deadlock detected`. When it ends this one, nothing was emptied and the other transaction
    goes on, so the statement is sent again, `DEADLOCK_ATTEMPTS` times at most; the last
    failure, and any other error, is raised.
    """
    if not metadata.tables:
        return
    prepare = engine.dialect.identifier_preparer.format_table
    names = ", ".join(prepare(table) for table in metadata.sorted_tables)
    statement = text(f"TRUNCATE {names} RESTART IDENTITY CASCADE")
    for attempt in range(1, DEADLOCK_ATTEMPTS + 1):
        try:
            with engine.begin() as connection:
                connection.execute(statement)
            return
        except OperationalError as error:
            deadlock = getattr(error.orig, "sqlstate", None) == _DEADLOCK_DETECTED
            if not deadlock or attempt == DEADLOCK_ATTEMPTS:
                raise
