"""Regression tests for defects found in review of the first version of this service."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import replace
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sites import service as service_module
from sites.config import SiteSettings
from sites.identity import SESSION_COOKIE, SignedTestSessionVerifier
from sites.orchestrator import DIRECT, Orchestrator, _describe
from sites.providers.anthropic import provider_schema
from sites.repository import Tx
from sites.router import build_router
from sites.worker import Worker

from conftest import ORIGIN, Harness

BRIEF = "Design a website for a traveling telescope repair workshop. No prices, phone numbers or invented credentials."
ROOT = Path(__file__).resolve().parents[3]


def one(h, sql, params=()):
    with h.store.tx(write=False) as tx:
        return tx.one(sql, params)


# ───────── the schema sent to the provider ─────────

def _objects(node, names=False):
    """Every schema object, skipping the name maps whose keys are property or definition names."""
    if isinstance(node, dict):
        if not names:
            yield node
        for key, value in node.items():
            yield from _objects(value, names=not names and key in ("properties", "$defs", "definitions"))
    elif isinstance(node, list):
        for value in node:
            yield from _objects(value)


def test_provider_schema_keeps_every_required_property():
    schema = provider_schema()
    assert {"title"} <= set(schema["$defs"]["Item"]["properties"])
    assert {"title", "description"} <= set(schema["$defs"]["Page"]["properties"])
    for obj in _objects(schema):
        if "required" in obj:
            assert set(obj["required"]) <= set(obj.get("properties", {})), obj["required"]
        if obj.get("type") == "object":
            assert obj.get("additionalProperties") is False


def test_provider_schema_stays_inside_the_documented_limits():
    schema = provider_schema()
    unsupported = {"oneOf", "not", "minLength", "maxLength", "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "$schema"}
    optional = unions = 0
    for obj in _objects(schema):
        assert not unsupported & set(obj), sorted(unsupported & set(obj))
        assert obj.get("minItems", 0) in (0, 1)
        if "anyOf" in obj:  # anyOf may not share an object with type or properties
            assert not {"type", "properties", "required", "items"} & set(obj)
        props = obj.get("properties", {})
        optional += len(set(props) - set(obj.get("required", [])))
        unions += sum(1 for p in props.values() if "anyOf" in p or isinstance(p.get("type"), list))
    assert optional <= 24 and unions <= 16, (optional, unions)


def test_the_two_schema_copies_are_identical():
    assert (ROOT / "contracts" / "BuilderTurn.schema.json").read_bytes() == (ROOT / "backend" / "sites" / "BuilderTurn.schema.json").read_bytes()


# ───────── one defect ends one job, never the worker ─────────

def test_a_change_without_a_summary_phrase_still_gets_a_reply(h):
    c = h.client()
    c.new_project()
    c.turn(BRIEF)
    doc = Tx.js(one(h, "SELECT document FROM site_versions WHERE version_id=?", (c.head,))["document"])
    assert _describe([{"group": "layout", "change": "changed", "path": "intro.layout"}], doc) == "I updated the page. Everything else is unchanged."


class Exploding:
    name = "fixture"

    async def propose(self, **_):
        raise RuntimeError("private text that must never be logged")


def test_an_unexpected_error_fails_the_job_and_the_worker_keeps_going(h, caplog):
    c = h.client()
    c.new_project()
    first = c.turn(BRIEF)
    assert first["state"] == "ready"
    good = Worker(h.service, h.orchestrator, worker_id="test-worker")
    h.worker = Worker(h.service, Orchestrator(h.service, Exploding()), worker_id="test-worker")
    with caplog.at_level(logging.INFO):
        status = c.turn("Make it midnight blue and change only the headline to Clear skies start with clear optics.")
    assert status["state"] == "failed" and status["error"]["code"] == "internal_error"
    assert status["headVersion"] == first["headVersion"] and status["revision"] == 1
    assert "nothing changed" in status["reply"]
    assert "private text" not in caplog.text and "RuntimeError" in caplog.text
    h.worker = good  # the queue is not stuck: the next request runs normally
    assert c.turn("What evidence did you use?")["state"] == "answered"


# ───────── retries ─────────

def test_a_job_waiting_to_retry_stays_with_its_worker_until_the_lease_expires(h):
    c = h.client()
    c.new_project()
    assert c.say(BRIEF).status_code == 202
    job = h.service.claim("worker-1")
    assert h.service.schedule_retry(job, 5) == "ok"
    row = one(h, "SELECT state, next_run_at FROM site_jobs WHERE job_id=?", (job["job_id"],))
    assert row["state"] == "retry_wait" and Tx.ts(row["next_run_at"]) == h.clock() + timedelta(seconds=5)
    h.clock.advance(6)
    assert h.service.claim("worker-2") is None, "the delay has passed but worker-1 still holds the lease"
    assert h.service.advance(job, "planning") == "ok"
    assert h.service.schedule_retry(job, 5) == "ok"
    h.clock.advance(h.settings.lease_seconds + 1)
    taken = h.service.claim("worker-2")
    assert taken and taken["job_id"] == job["job_id"] and taken["fence"] == job["fence"] + 1
    assert h.service.schedule_retry(job, 1) == "lost", "the first worker is told it lost the job, not that the user stopped it"


def test_running_out_of_time_is_reported_as_a_failure_not_as_stopped_and_the_worker_stays_visible(h):
    c = h.client()
    c.new_project()
    first = c.turn(BRIEF)
    r = c.say("Keep those constraints and add a FAQ [fixture:slow]")
    seen = {}

    async def go():
        task = asyncio.create_task(h.worker.run_one())
        await asyncio.sleep(0.15)
        h.clock.advance(60)  # a long job: far past the 'worker seen' window, inside the job deadline
        await asyncio.sleep(0.2)
        seen["capabilities"] = h.service.capabilities()
        h.clock.advance(120)  # now past the deadline
        return await asyncio.wait_for(task, 5)

    assert asyncio.run(go()) == "failed"
    assert seen["capabilities"]["enabled"] is True, seen["capabilities"]["reasons"]
    status = c.job(r.json()["jobId"]).json()
    assert status["state"] == "failed" and status["error"]["code"] == "deadline_exceeded"
    assert "took too long" in status["reply"] and "Stopped" not in status["reply"]
    assert status["headVersion"] == first["headVersion"]


# ───────── writes follow the same readiness rule ─────────

def test_restore_is_refused_when_the_configuration_is_not_accepting(h):
    c = h.client()
    c.new_project()
    v1 = c.turn(BRIEF)["versionId"]
    c.turn("Make it midnight blue and change only the headline to Clear skies start with clear optics.")
    h.service.settings = replace(h.settings, retention_days=0)  # a missing or mistyped retention setting
    r = c.post(f"/projects/{c.project}/restore", {"targetVersion": v1, "expectedHead": c.head, "expectedRevision": c.revision})
    assert r.status_code == 503 and r.json()["error"]["code"] == "builder_unavailable"
    h.service.settings = h.settings
    assert c.get(f"/projects/{c.project}").json()["revision"] == 2, "the project is still there and unchanged"
    assert h.service.purge_expired() == 0


def test_every_route_answers_503_when_the_builder_is_off():
    app = FastAPI()
    app.include_router(build_router(settings_factory=lambda: SiteSettings.from_env({})))
    http = TestClient(app, base_url="http://127.0.0.1:8787")
    assert http.get("/api/sites/v1/capabilities").json()["reasons"] == ["builder_off"]
    assert http.get("/api/sites/v1/projects").status_code == 503
    for origin in (ORIGIN, "https://example.invalid"):
        r = http.post("/api/sites/v1/projects", json={"consentVersion": "2026-12"}, headers={"Origin": origin, "Idempotency-Key": "k" * 20})
        assert r.status_code == 503 and r.json()["error"]["code"] == "builder_unavailable"


# ───────── input hygiene ─────────

def test_text_that_storage_cannot_hold_is_refused_as_invalid_not_as_an_outage(h):
    c = h.client()
    c.new_project()
    r = c.say("Design a site\x00 for a workshop")
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_request"
    raw = '{"clientMessageId":"c0001abcdef","message":"Design a site \\ud800 now","baseVersion":null,"expectedRevision":0,"selectedNodeId":null,"replyTo":null}'
    r = c.http.post(f"/api/sites/v1/projects/{c.project}/messages", content=raw.encode(), headers=c.headers(**{"Content-Type": "application/json"}))
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_request"
    assert c.get(f"/projects/{c.project}/messages").json()["messages"] == []


def test_a_non_ascii_csrf_token_is_a_403_not_a_crash(h):
    c = h.client()
    c.new_project()
    r = c.http.post(f"/api/sites/v1/projects/{c.project}/messages", json={}, headers={"Origin": ORIGIN, "Idempotency-Key": h.key(), "X-Drift-CSRF": "9999999999.\xe9".encode("latin-1")})
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_invalid"


def test_not_found_is_a_fresh_error_each_time(h):
    assert not hasattr(service_module, "NOT_FOUND")
    a, b = service_module.not_found(), service_module.not_found()
    assert a is not b and a.status == b.status == 404
    c = h.client()
    c.session()
    assert [c.get("/projects/p_missing").status_code for _ in range(3)] == [404, 404, 404]


@pytest.mark.parametrize("text,refused", [
    ("Publish it", True), ("publish", True), ("Please deploy the site now", True), ("ok, go live", True), ("Can you launch my website?", True),
    ("Put it online", True), ("Add a line saying we publish books for children", False), ("Mention that we deploy solar panels", False),
    ("Add a section about our launch party", False),
])
def test_only_an_instruction_to_publish_is_refused_without_a_model(text, refused):
    assert bool(DIRECT[0][0].search(text)) is refused


# ───────── blocking work stays off the event loop ─────────

class LoopProbe(SignedTestSessionVerifier):
    on_loop = None

    def verify(self, token):
        try:
            asyncio.get_running_loop()
            LoopProbe.on_loop = True
        except RuntimeError:
            LoopProbe.on_loop = False
        return super().verify(token)


def test_session_checks_and_handlers_run_off_the_event_loop(tmp_path):
    h = Harness(tmp_path)
    probe = LoopProbe(b"x" * 32)
    app = FastAPI()
    app.include_router(build_router(verifier=probe, service=h.service))
    http = TestClient(app, base_url="http://127.0.0.1:8787")
    http.cookies.set(SESSION_COOKIE, probe.mint("owner-a"))
    assert http.get("/api/sites/v1/session").status_code == 200
    assert LoopProbe.on_loop is False


# ───────── settings ─────────

def test_bad_timing_settings_are_reported_not_raised():
    base = {"SITE_BUILDER_MODE": "fixture", "SITE_DATABASE_URL": "sqlite:///x.db", "SITE_ALLOWED_ORIGINS": ORIGIN, "SITE_CSRF_SECRET": "s" * 32,
            "SITE_RETENTION_DAYS": "30", "SITE_USER_DAILY_LIMIT": "5", "SITE_FIXTURE_LOCAL_ONLY": "true"}
    assert SiteSettings.from_env(base).problems() == []
    assert "limits_invalid" in SiteSettings.from_env({**base, "SITE_HEARTBEAT_SECONDS": "soon"}).problems()
    assert "lease_shorter_than_two_heartbeats" in SiteSettings.from_env({**base, "SITE_LEASE_SECONDS": "15", "SITE_HEARTBEAT_SECONDS": "10"}).problems()


@pytest.mark.parametrize("url,local", [
    ("sqlite:///x.db", True), ("postgresql://u@127.0.0.1/db", True), ("postgresql://u@/db?host=/tmp/sock&port=5", True),
    ("postgresql://u@db.internal/db", False), ("postgresql://u@localhost/db?hostaddr=10.0.0.9", False), ("postgresql://u@/db", False),
])
def test_only_an_explicit_loopback_or_socket_database_counts_as_local(url, local):
    assert SiteSettings(database_url=url).database_is_local() is local


# ───────── housekeeping ─────────

def test_old_retry_keys_are_removed(h):
    c = h.client()
    c.new_project()
    count = lambda: one(h, "SELECT count(*) AS n FROM site_idempotency")["n"]  # noqa: E731
    assert count() == 1
    h.clock.advance(86400)
    h.service.purge_expired()
    assert count() == 1, "a day-old key is still inside the retry window"
    h.clock.advance(2 * 86400)
    h.service.purge_expired()
    assert count() == 0
    assert c.get(f"/projects/{c.project}").status_code == 200
