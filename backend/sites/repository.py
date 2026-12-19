"""Storage for the website service: one transactional store, PostgreSQL in production, SQLite for isolated fixtures.

The two engines differ in types and locking, so each difference is named in a Dialect instead of being hidden.
PostgreSQL locks rows (FOR UPDATE, SKIP LOCKED). SQLite takes one write lock per transaction (BEGIN IMMEDIATE),
which is a stronger guarantee with less concurrency. This module never touches Calendar or the business tables.
"""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterator

MIGRATIONS = Path(__file__).with_name("migrations")
TYPES = {
    "postgres": {"ts": "TIMESTAMPTZ", "json": "JSONB", "bytes": "BYTEA", "bool": "BOOLEAN"},
    "sqlite": {"ts": "TEXT", "json": "TEXT", "bytes": "BLOB", "bool": "INTEGER"},
}


class StorageError(RuntimeError):
    """The store could not complete an operation. Callers must not report success."""


MIGRATION_FILES = ("0001_site_schema.sql.tmpl", "0002_site_photos.sql.tmpl")   # in order; the last one sets the newest version
SCHEMA_PHOTOS = 2                                                                # the version that adds site_photos


def render_migration(engine: str, name: str = "0001_site_schema.sql.tmpl") -> str:
    tag, other = ("--@pg ", "--@sqlite ") if engine == "postgres" else ("--@sqlite ", "--@pg ")
    lines = []
    for line in (MIGRATIONS / name).read_text(encoding="utf-8").splitlines():
        if line.startswith(other):
            continue
        lines.append(line[len(tag):] if line.startswith(tag) else line)
    sql = "\n".join(lines) + "\n"
    for token, value in TYPES[engine].items():
        sql = sql.replace("{{" + token + "}}", value)
    return sql


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


class Tx:
    """One open transaction. Values go in and come out as Python datetimes, dicts, bools and bytes."""

    def __init__(self, store: "SiteStore", conn: Any):
        self.store, self.conn = store, conn

    def q(self, sql: str, params: tuple = ()) -> list[dict]:
        cur = self.conn.execute(self.store._sql(sql), tuple(self.store._in(p) for p in params))
        cols = [d[0] for d in cur.description]
        return [dict(zip(cols, row)) for row in cur.fetchall()]

    def one(self, sql: str, params: tuple = ()) -> dict | None:
        rows = self.q(sql, params)
        return rows[0] if rows else None

    def x(self, sql: str, params: tuple = ()) -> int:
        cur = self.conn.execute(self.store._sql(sql), tuple(self.store._in(p) for p in params))
        return cur.rowcount

    # typed readers
    @staticmethod
    def ts(value: Any) -> datetime | None:
        if value is None or isinstance(value, datetime):
            return value
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc)

    @staticmethod
    def js(value: Any) -> Any:
        return json.loads(value) if isinstance(value, (str, bytes)) else value

    @staticmethod
    def blob(value: Any) -> bytes:
        return bytes(value)


class Json:
    """Marks a value to be stored as a JSON document."""

    def __init__(self, value: Any):
        self.value = value


class SiteStore:
    def __init__(self, url: str):
        if not url:
            raise StorageError("SITE_DATABASE_URL is not set")
        self.url = url
        self.engine = "sqlite" if url.startswith("sqlite:") else "postgres"
        self.for_update = " FOR UPDATE" if self.engine == "postgres" else ""
        self.skip_locked = " FOR UPDATE SKIP LOCKED" if self.engine == "postgres" else ""
        self.fault: Callable[[str], None] | None = None  # tests inject storage failures here
        if self.engine == "sqlite":
            self._path = url[len("sqlite:///"):] if url.startswith("sqlite:///") else url[len("sqlite:"):]
            if not self._path:
                raise StorageError("SQLite needs a file path")
        elif not url.startswith(("postgresql://", "postgres://")):
            raise StorageError("unsupported database URL")

    # ---- dialect ----

    def _sql(self, sql: str) -> str:
        return sql.replace("?", "%s") if self.engine == "postgres" else sql

    def _in(self, value: Any) -> Any:
        if isinstance(value, Json):
            text = json.dumps(value.value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
            if self.engine == "postgres":
                from psycopg.types.json import Jsonb
                return Jsonb(value.value)
            return text
        if isinstance(value, datetime) and self.engine == "sqlite":
            return iso(value)
        return value

    def point(self, name: str) -> None:
        if self.fault:
            self.fault(name)

    def _connect(self) -> Any:
        if self.engine == "sqlite":
            conn = sqlite3.connect(self._path, timeout=15, isolation_level=None, check_same_thread=False)
            conn.execute("PRAGMA foreign_keys=ON")
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA busy_timeout=15000")
            return conn
        import psycopg
        conn = psycopg.connect(self.url, autocommit=True, connect_timeout=5, prepare_threshold=None)
        conn.execute("SET search_path TO site")
        return conn

    @contextmanager
    def tx(self, write: bool = True) -> Iterator[Tx]:
        """A short transaction. Never hold one across a provider call, rendering or any network work."""
        try:
            self.point("connect")
            conn = self._connect()
        except StorageError:
            raise
        except Exception as exc:
            raise StorageError("website storage is unreachable") from exc
        try:
            conn.execute("BEGIN IMMEDIATE" if self.engine == "sqlite" and write else "BEGIN")
            tx = Tx(self, conn)
            yield tx
            self.point("commit")
            conn.execute("COMMIT")
        except BaseException as exc:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            if isinstance(exc, (sqlite3.Error,)) or type(exc).__module__.startswith("psycopg"):
                raise StorageError("website storage failed") from exc
            raise
        finally:
            conn.close()

    # ---- schema ----

    def schema_version(self) -> int | None:
        try:
            with self.tx(write=False) as tx:
                row = tx.one("SELECT max(version) AS v FROM site_schema_version")
                return row["v"] if row else None
        except StorageError:
            return None

    def apply_migrations_to_empty_database(self) -> None:
        """Create the schema in a database that has no site tables. Refuses to touch an existing one.

        Meant for disposable test databases. A real deployment reviews and runs the SQL file by hand.
        """
        if self.schema_version() is not None:
            raise StorageError("the site schema already exists; refusing to migrate an existing database")
        sql = "".join(render_migration(self.engine, name) for name in MIGRATION_FILES)
        conn = self._connect()
        try:
            if self.engine == "sqlite":
                conn.executescript("BEGIN;\n" + sql + "COMMIT;")
            else:
                conn.execute("RESET search_path")
                conn.execute("BEGIN")
                conn.execute(sql)
                conn.execute("COMMIT")
        except Exception as exc:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            raise StorageError("could not create the site schema") from exc
        finally:
            conn.close()
