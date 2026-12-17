"""Saves anonymized snapshots. A missing or broken database never stops an answer."""

import hashlib
import logging
import os

from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

log = logging.getLogger("uvicorn.error")
_pool: ConnectionPool | None = None


def start() -> None:
    global _pool
    url = os.environ.get("DATABASE_URL")
    if not url:
        log.warning("DATABASE_URL is not set, so plans will not be saved.")
        return
    # prepare_threshold=None keeps this working behind Supabase's transaction pooler.
    _pool = ConnectionPool(url, min_size=0, max_size=5, timeout=5, open=False, kwargs={"prepare_threshold": None, "connect_timeout": 5})
    _pool.open(wait=False)


def stop() -> None:
    global _pool
    if _pool:
        _pool.close()
        _pool = None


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


def save_plan(session_id: str, business_type: str, plan_label: str, inputs: dict, result: dict) -> None:
    sid = anonymize(session_id)
    _run([
        ("""insert into public.business_profiles (session_id, business_type, inputs_json) values (%s, %s, %s)
            on conflict (session_id, business_type) do update set inputs_json = excluded.inputs_json""",
         (sid, business_type, Jsonb(inputs))),
        ("""insert into public.saved_scenarios (session_id, plan_label, inputs_json, net_daily_profit, optimal_daily_profit, drift_gap)
            values (%s, %s, %s, %s, %s, %s)""",
         (sid, plan_label, Jsonb(inputs), result["net_daily_profit"], result["optimal_daily_profit"], result["drift_gap"])),
    ])


def save_brief(session_id: str, memo: dict) -> None:
    _run([("insert into public.decision_briefs (session_id, verdict, memo_json) values (%s, %s, %s)",
           (anonymize(session_id), memo["verdict"], Jsonb(memo)))])


def save_message(session_id: str, bot_id: str, user_message: str, bot_reply: str, inputs: dict) -> None:
    """`user_message` must already be redacted."""
    _run([("insert into public.bot_messages (session_id, bot_id, user_message, bot_reply, inputs_snapshot_json) values (%s, %s, %s, %s, %s)",
           (anonymize(session_id), bot_id, user_message.replace("\x00", ""), bot_reply.replace("\x00", ""), Jsonb(inputs)))])
