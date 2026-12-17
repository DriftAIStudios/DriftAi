"""Saves anonymized snapshots & calendar events.

Uses PostgreSQL when DATABASE_URL is configured (with lazy psycopg import so
minimal/serverless environments don't crash), and falls back to a local SQLite
database for calendar CRUD when Postgres is not connected.
"""

from __future__ import annotations

import hashlib
import logging
import os
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

log = logging.getLogger("uvicorn.error")

_pool: Any = None
_sqlite_lock = threading.Lock()
_sqlite_conn: sqlite3.Connection | None = None


def _default_sqlite_path() -> str:
    return os.environ.get("CALENDAR_DB_PATH") or str(Path(__file__).with_name("drift_calendar.db"))


def _get_sqlite() -> sqlite3.Connection:
    global _sqlite_conn
    if _sqlite_conn is None:
        path = _default_sqlite_path()
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS calendar_events (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                date TEXT NOT NULL,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                amount REAL NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT 'manual',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS calendar_events_session_date_idx ON calendar_events (session_id, date)"
        )
        conn.commit()
        _sqlite_conn = conn
    return _sqlite_conn


def start() -> None:
    """Non-blocking startup. Opens Postgres pool in background if DATABASE_URL is set."""
    global _pool
    url = os.environ.get("DATABASE_URL")
    if not url:
        log.info("DATABASE_URL is not set; plans will not be saved and calendar uses local SQLite.")
        return
    try:
        from psycopg_pool import ConnectionPool

        # prepare_threshold=None keeps this working behind Supabase's transaction pooler.
        _pool = ConnectionPool(
            url,
            min_size=0,
            max_size=5,
            timeout=5,
            open=False,
            kwargs={"prepare_threshold": None, "connect_timeout": 5},
        )
        _pool.open(wait=False)
    except Exception:
        log.exception("Could not initialize Postgres connection pool; continuing without Postgres.")
        _pool = None


def stop() -> None:
    global _pool, _sqlite_conn
    if _pool:
        try:
            _pool.close()
        except Exception:
            pass
        _pool = None
    with _sqlite_lock:
        if _sqlite_conn is not None:
            try:
                _sqlite_conn.close()
            except Exception:
                pass
            _sqlite_conn = None


def enabled() -> bool:
    return _pool is not None


def anonymize(session_id: str) -> str:
    return hashlib.sha256((os.environ.get("SESSION_SALT", "") + session_id).encode()).hexdigest()


def _run(statements: list[tuple[str, tuple]]) -> None:
    if not _pool:
        return
    try:
        with _pool.connection() as conn:
            for sql, args in statements:
                conn.execute(sql, args)
    except Exception:  # saving is best effort; the caller already has their answer
        log.exception("Could not save to the database")


def _jsonb(value: Any) -> Any:
    from psycopg.types.json import Jsonb

    return Jsonb(value)


def save_plan(session_id: str, business_type: str, plan_label: str, inputs: dict, result: dict) -> None:
    if not _pool:
        return
    sid = anonymize(session_id)
    _run([
        ("""insert into public.business_profiles (session_id, business_type, inputs_json) values (%s, %s, %s)
            on conflict (session_id, business_type) do update set inputs_json = excluded.inputs_json""",
         (sid, business_type, _jsonb(inputs))),
        ("""insert into public.saved_scenarios (session_id, plan_label, inputs_json, net_daily_profit, optimal_daily_profit, drift_gap)
            values (%s, %s, %s, %s, %s, %s)""",
         (sid, plan_label, _jsonb(inputs), result["net_daily_profit"], result["optimal_daily_profit"], result["drift_gap"])),
    ])


def save_brief(session_id: str, memo: dict) -> None:
    if not _pool:
        return
    _run([("insert into public.decision_briefs (session_id, verdict, memo_json) values (%s, %s, %s)",
           (anonymize(session_id), memo["verdict"], _jsonb(memo)))])


def save_message(session_id: str, bot_id: str, user_message: str, bot_reply: str, inputs: dict) -> None:
    """`user_message` must already be redacted."""
    if not _pool:
        return
    _run([("insert into public.bot_messages (session_id, bot_id, user_message, bot_reply, inputs_snapshot_json) values (%s, %s, %s, %s, %s)",
           (anonymize(session_id), bot_id, user_message.replace("\x00", ""), bot_reply.replace("\x00", ""), _jsonb(inputs)))])


# ───────── Calendar Events CRUD (Postgres with SQLite fallback) ─────────

def _row_to_event(row: Any) -> dict:
    return {
        "id": row["id"] if isinstance(row, sqlite3.Row) else row[0],
        "date": str(row["date"] if isinstance(row, sqlite3.Row) else row[1]),
        "title": row["title"] if isinstance(row, sqlite3.Row) else row[2],
        "category": row["category"] if isinstance(row, sqlite3.Row) else row[3],
        "amount": float(row["amount"] if isinstance(row, sqlite3.Row) else row[4]),
        "notes": (row["notes"] if isinstance(row, sqlite3.Row) else row[5]) or "",
        "source": (row["source"] if isinstance(row, sqlite3.Row) else row[6]) or "manual",
    }


def list_calendar_events(session_id: str | None = None) -> list[dict]:
    sid = anonymize(session_id) if session_id else None
    if _pool:
        try:
            with _pool.connection() as conn:
                if sid:
                    rows = conn.execute(
                        "select id, date, title, category, amount, notes, source from public.calendar_events where session_id = %s order by date, id",
                        (sid,),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "select id, date, title, category, amount, notes, source from public.calendar_events order by date, id"
                    ).fetchall()
                return [_row_to_event(r) for r in rows]
        except Exception:
            log.exception("Could not read calendar events from Postgres; falling back to SQLite.")

    with _sqlite_lock:
        conn = _get_sqlite()
        if sid:
            rows = conn.execute(
                "SELECT id, date, title, category, amount, notes, source FROM calendar_events WHERE session_id = ? ORDER BY date, id",
                (sid,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id, date, title, category, amount, notes, source FROM calendar_events ORDER BY date, id"
            ).fetchall()
        return [_row_to_event(r) for r in rows]


def create_calendar_event(data: dict) -> dict:
    event_id = f"ev-{uuid.uuid4().hex[:12]}"
    sid = anonymize(data.get("session_id") or "default")
    now = datetime.now(timezone.utc).isoformat()
    event = {
        "id": event_id,
        "date": data["date"],
        "title": data["title"],
        "category": data.get("category", "decision"),
        "amount": float(data.get("amount", 0.0)),
        "notes": data.get("notes", "") or "",
        "source": data.get("source", "manual"),
    }
    if _pool:
        try:
            with _pool.connection() as conn:
                conn.execute(
                    """insert into public.calendar_events (id, session_id, date, title, category, amount, notes, source)
                       values (%s, %s, %s, %s, %s, %s, %s, %s)""",
                    (event_id, sid, event["date"], event["title"], event["category"], event["amount"], event["notes"], event["source"]),
                )
            return event
        except Exception:
            log.exception("Could not insert calendar event into Postgres; falling back to SQLite.")

    with _sqlite_lock:
        conn = _get_sqlite()
        conn.execute(
            """INSERT INTO calendar_events (id, session_id, date, title, category, amount, notes, source, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (event_id, sid, event["date"], event["title"], event["category"], event["amount"], event["notes"], event["source"], now, now),
        )
        conn.commit()
    return event


def update_calendar_event(event_id: str, patch: dict) -> dict | None:
    allowed = {k: v for k, v in patch.items() if k in ("date", "title", "category", "amount", "notes", "source") and v is not None}
    if "amount" in allowed:
        allowed["amount"] = float(allowed["amount"])
    now = datetime.now(timezone.utc).isoformat()

    if _pool:
        try:
            with _pool.connection() as conn:
                if allowed:
                    sets = ", ".join(f"{col} = %s" for col in allowed)
                    vals = [*allowed.values(), event_id]
                    row = conn.execute(
                        f"""update public.calendar_events set {sets}, updated_at = now()
                            where id = %s
                            returning id, date, title, category, amount, notes, source""",
                        vals,
                    ).fetchone()
                else:
                    row = conn.execute(
                        "select id, date, title, category, amount, notes, source from public.calendar_events where id = %s",
                        (event_id,),
                    ).fetchone()
                return _row_to_event(row) if row else None
        except Exception:
            log.exception("Could not update calendar event in Postgres; falling back to SQLite.")

    with _sqlite_lock:
        conn = _get_sqlite()
        if allowed:
            sets = ", ".join(f"{col} = ?" for col in allowed)
            vals = [*allowed.values(), now, event_id]
            cur = conn.execute(
                f"UPDATE calendar_events SET {sets}, updated_at = ? WHERE id = ?",
                vals,
            )
            conn.commit()
            if cur.rowcount == 0:
                return None
        row = conn.execute(
            "SELECT id, date, title, category, amount, notes, source FROM calendar_events WHERE id = ?",
            (event_id,),
        ).fetchone()
        return _row_to_event(row) if row else None


def delete_calendar_event(event_id: str) -> bool:
    if _pool:
        try:
            with _pool.connection() as conn:
                cur = conn.execute("delete from public.calendar_events where id = %s", (event_id,))
                return cur.rowcount > 0
        except Exception:
            log.exception("Could not delete calendar event from Postgres; falling back to SQLite.")

    with _sqlite_lock:
        conn = _get_sqlite()
        cur = conn.execute("DELETE FROM calendar_events WHERE id = ?", (event_id,))
        conn.commit()
        return cur.rowcount > 0
