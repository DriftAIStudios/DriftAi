"""The same store on a disposable PostgreSQL cluster created for this test run and deleted afterwards.

The cluster lives in a new temporary folder, listens on a Unix socket only (no TCP), and is never an existing
database. If PostgreSQL binaries are not installed, these tests are reported as skipped, not passed.
"""

import asyncio
import json
import os
import secrets
import shutil
import subprocess
import tempfile
import threading
from dataclasses import replace
from pathlib import Path

import httpx
import pytest

from conftest import ORIGIN, Clock, Client
from sites.config import SiteSettings
from sites.identity import SignedTestSessionVerifier
from sites.orchestrator import Orchestrator
from sites.providers.anthropic import AnthropicProvider
from sites.providers.fixture import TELESCOPE, TELESCOPE_EDIT
from sites.repository import SiteStore, StorageError
from sites.router import build_router
from sites.service import SiteService
from sites.worker import Worker

BIN = next((Path(d) for d in ("/opt/homebrew/bin", "/usr/local/bin", "/usr/lib/postgresql/16/bin", "/usr/bin") if (Path(d) / "initdb").exists()), None)
MODEL = "claude-opus-5-5"
BRIEF = "Design a website for a traveling telescope repair workshop. No prices, phone numbers or invented credentials."

pytestmark = pytest.mark.skipif(BIN is None, reason="PostgreSQL binaries (initdb, pg_ctl) are not installed")


@pytest.fixture(scope="module")
def cluster():
    root = Path(tempfile.mkdtemp(prefix="drift-pg-"))
    data, sock = root / "data", root / "s"
    sock.mkdir()
    env = dict({k: v for k, v in os.environ.items() if not k.startswith("PG")}, LC_ALL="C", LANG="C")
    run = lambda *a: subprocess.run(a, check=True, capture_output=True, env=env, timeout=120)  # noqa: E731
    port = str(54000 + secrets.randbelow(900))
    try:
        run(str(BIN / "initdb"), "-D", str(data), "-U", "drift_test", "--auth=trust", "--no-instructions", "-E", "UTF8")
        run(str(BIN / "pg_ctl"), "-D", str(data), "-w", "-l", str(root / "log"), "-o", f"-k {sock} -c listen_addresses='' -p {port}", "start")
        run(str(BIN / "createdb"), "-h", str(sock), "-p", port, "-U", "drift_test", "drift_sites")
        yield f"postgresql://drift_test@/drift_sites?host={sock}&port={port}", (sock, port)
    finally:
        subprocess.run([str(BIN / "pg_ctl"), "-D", str(data), "-m", "fast", "-w", "stop"], capture_output=True, env=env, timeout=60)
        shutil.rmtree(root, ignore_errors=True)


@pytest.fixture
def database(cluster):
    url, (sock, port) = cluster
    name = "t_" + secrets.token_hex(4)
    env = dict({k: v for k, v in os.environ.items() if not k.startswith("PG")}, LC_ALL="C", LANG="C")
    subprocess.run([str(BIN / "createdb"), "-h", str(sock), "-p", port, "-U", "drift_test", name], check=True, capture_output=True, env=env)
    yield url.replace("/drift_sites?", f"/{name}?")


class PgHarness:
    """Like the SQLite harness, but in provider mode with a fake Anthropic transport. Spend limits are test numbers."""

    def __init__(self, url, transport, **overrides):
        self.clock = Clock()
        self.settings = replace(SiteSettings(
            mode="provider", database_url=url, allowed_origins=(ORIGIN,), csrf_secret=secrets.token_hex(32), retention_days=30,
            user_daily_limit=50, provider="anthropic", model=MODEL, allowed_models=(MODEL,), api_key="test-placeholder-not-a-credential",
            daily_spend_limit_micros=1_000_000, max_output_tokens=4000, price_input_micros_per_mtok=3_000_000,
            price_output_micros_per_mtok=15_000_000, heartbeat_seconds=0.05), **overrides)
        assert self.settings.problems() == [], self.settings.problems()
        self.store = SiteStore(url)
        self.store.apply_migrations_to_empty_database()
        self.service = SiteService(self.store, self.settings, clock=self.clock)
        self.verifier = SignedTestSessionVerifier(secrets.token_bytes(32))
        self.orchestrator = Orchestrator(self.service, AnthropicProvider(self.settings, transport=transport), sleep=lambda s: asyncio.sleep(0))
        self.worker = Worker(self.service, self.orchestrator, worker_id="pg-worker")
        self.service.worker_beat("pg-worker")
        from fastapi import FastAPI
        self.app = FastAPI()
        self.app.include_router(build_router(verifier=self.verifier, service=self.service))
        self._n = 0

    def client(self, subject="owner-a"):
        return Client(self, subject)

    def key(self):
        self._n += 1
        return f"pg-idem-{self._n:06d}-{secrets.token_hex(4)}"

    def drain(self):
        out = []
        while (s := asyncio.run(self.worker.run_one())) is not None:
            out.append(s)
        return out


def fake(*turns):
    seq = list(turns)

    def handler(request):
        turn, usage = seq.pop(0) if len(seq) > 1 else seq[0]
        return httpx.Response(200, headers={"request-id": "req_pg"}, json={
            "type": "message", "role": "assistant", "model": MODEL, "stop_reason": "end_turn",
            "content": [{"type": "text", "text": json.dumps(turn)}], "usage": {"input_tokens": usage[0], "output_tokens": usage[1]}})
    return httpx.MockTransport(handler)


def test_refuses_to_migrate_an_existing_schema(database):
    store = SiteStore(database)
    store.apply_migrations_to_empty_database()
    assert store.schema_version() == 2
    with pytest.raises(StorageError):
        store.apply_migrations_to_empty_database()


def test_provider_mode_flow_with_spend_accounting(database):
    h = PgHarness(database, fake((TELESCOPE, (1200, 900)), (TELESCOPE_EDIT, (3000, 400))))
    c = h.client()
    assert c.get("/capabilities").json()["readiness"]["provider"] == "configured_unverified"
    c.new_project()
    s = c.turn(BRIEF)
    assert s["state"] == "ready" and s["origin"] == "provider"
    s = c.turn("Make it midnight blue and change only the headline to Clear skies start with clear optics.")
    assert s["state"] == "ready" and s["revision"] == 2
    art = c.artifact()
    assert art.status_code == 200 and art.headers["x-artifact-sha256"] == c.version()["artifact"]["sha256"]
    with h.store.tx(write=False) as tx:
        u = tx.q("SELECT attempt, state, cost_micros FROM site_usage WHERE attempt>0 ORDER BY created_at")
    assert [x["cost_micros"] for x in u] == [h.settings.cost_micros(1200, 900), h.settings.cost_micros(3000, 400)]
    caps = c.get("/capabilities").json()
    assert caps["readiness"]["provider"] == "turn_completed" and caps["status"] == "AI draft · Private"
    r = c.post(f"/projects/{c.project}/restore", {"targetVersion": c.version()["parent"], "expectedHead": c.head, "expectedRevision": 2})
    assert r.status_code == 201 and r.json()["revision"] == 3


def test_spend_limit_refuses_before_dispatch(database):
    h = PgHarness(database, fake((TELESCOPE, (1200, 900))), daily_spend_limit_micros=1)
    c = h.client()
    c.new_project()
    r = c.say(BRIEF)
    assert r.status_code == 429 and r.json()["error"]["code"] == "quota_exceeded"
    with h.store.tx(write=False) as tx:
        assert tx.one("SELECT count(*) AS n FROM site_usage")["n"] == 0


def test_one_active_job_per_project_is_enforced_by_the_database(database):
    h = PgHarness(database, fake((TELESCOPE, (1, 1))))
    c = h.client()
    c.new_project()
    assert c.say(BRIEF).status_code == 202
    with pytest.raises(StorageError):
        with h.store.tx() as tx:
            row = tx.one("SELECT * FROM site_jobs WHERE active")
            tx.x("INSERT INTO site_jobs (job_id, workspace_id, project_id, issuer, subject, message_id, kind, payload, base_version, expected_revision, state, active, "
                 "next_run_at, deadline, created_at, updated_at) VALUES ('j_dup',?,?,?,?,?,'message','{}',NULL,0,'queued',TRUE,now(),now(),now(),now())",
                 (row["workspace_id"], row["project_id"], row["issuer"], row["subject"], row["message_id"]))


def test_concurrent_workers_never_claim_the_same_job(database):
    h = PgHarness(database, fake((TELESCOPE, (1, 1))), daily_spend_limit_micros=10_000_000)  # six reservations
    jobs = []
    for i in range(6):
        c = h.client(f"owner-{i}")
        c.new_project()
        jobs.append(c.say(BRIEF).json()["jobId"])
    claimed, barrier = [], threading.Barrier(6)

    def grab(n):
        barrier.wait()
        job = h.service.claim(f"w{n}")
        if job:
            claimed.append(job["job_id"])

    threads = [threading.Thread(target=grab, args=(n,)) for n in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert len(claimed) == len(set(claimed)) and set(claimed) <= set(jobs) and claimed


def test_concurrent_submits_for_one_project_accept_exactly_one(database):
    h = PgHarness(database, fake((TELESCOPE, (1, 1))))
    tabs = [h.client() for _ in range(5)]
    tabs[0].new_project()
    for t in tabs[1:]:
        t.session()
        t.project = tabs[0].project
    results, barrier = [], threading.Barrier(5)

    def send(t):
        barrier.wait()
        results.append(t.say(BRIEF).status_code)

    threads = [threading.Thread(target=send, args=(t,)) for t in tabs]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert sorted(results) == [202, 409, 409, 409, 409]


def test_the_daily_request_limit_holds_for_different_projects_submitted_at_once(database):
    """The limit is counted across projects, so the project row lock alone does not protect it."""
    h = PgHarness(database, fake((TELESCOPE, (1, 1))), user_daily_limit=2)
    tabs = [h.client() for _ in range(6)]
    for t in tabs:
        t.new_project()
    assert len({t.project for t in tabs}) == 6
    results, barrier = [], threading.Barrier(6)

    def send(t):
        barrier.wait()
        results.append(t.say(BRIEF).status_code)

    threads = [threading.Thread(target=send, args=(t,)) for t in tabs]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert sorted(results) == [202, 202, 429, 429, 429, 429]
