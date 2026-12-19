"""A separate test application: the site router, a signed test identity and a disposable store. Outbound network is blocked."""

from __future__ import annotations

import asyncio
import itertools
import os
import secrets
import socket
from dataclasses import replace
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sites.config import SiteSettings
from sites.identity import SESSION_COOKIE, SignedTestSessionVerifier
from sites.orchestrator import Orchestrator
from sites.providers.fixture import FixtureProvider
from sites.repository import SiteStore
from sites.router import build_router
from sites.service import SiteService
from sites.worker import Worker

ORIGIN = "http://127.0.0.1:5174"


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """Fixture tests must never reach a network. Loopback test servers are the only exception."""
    real = socket.socket.connect

    def guarded(self, address):
        host = address[0] if isinstance(address, tuple) else address
        if host not in ("127.0.0.1", "::1", "localhost") and not str(host).startswith("/"):
            raise AssertionError(f"blocked outbound connection to {host}")
        return real(self, address)

    monkeypatch.setattr(socket.socket, "connect", guarded)
    for key in list(os.environ):
        if key.startswith("SITE_") or key in ("ANTHROPIC_API_KEY", "DATABASE_URL"):
            monkeypatch.delenv(key, raising=False)


class Clock:
    def __init__(self):
        self.now = datetime(2026, 12, 19, 12, 0, tzinfo=timezone.utc)

    def __call__(self):
        return self.now

    def advance(self, seconds: float):
        self.now += timedelta(seconds=seconds)


def fixture_settings(db_url: str, **overrides) -> SiteSettings:
    base = SiteSettings(mode="fixture", database_url=db_url, allowed_origins=(ORIGIN,), csrf_secret=secrets.token_hex(32),
                        retention_days=30, user_daily_limit=50, fixture_local_only=True, heartbeat_seconds=0.05,
                        job_deadline_seconds=120, lease_seconds=30)
    return replace(base, **overrides)


class Harness:
    def __init__(self, tmp_path, **overrides):
        self.clock = Clock()
        self.settings = fixture_settings(f"sqlite:///{tmp_path}/sites.db", **overrides)
        self.store = SiteStore(self.settings.database_url)
        self.store.apply_migrations_to_empty_database()
        self.service = SiteService(self.store, self.settings, clock=self.clock)
        self.verifier = SignedTestSessionVerifier(secrets.token_bytes(32))
        self.provider = FixtureProvider(self.settings)
        self.orchestrator = Orchestrator(self.service, self.provider)
        self.worker = Worker(self.service, self.orchestrator, worker_id="test-worker")
        self.service.worker_beat("test-worker")
        app = FastAPI()
        app.include_router(build_router(verifier=self.verifier, service=self.service))
        self.app = app
        self._keys = itertools.count(1)

    def client(self, subject: str | None = "owner-a") -> "Client":
        return Client(self, subject)

    def work(self) -> str | None:
        return asyncio.run(self.worker.run_one())

    def drain(self) -> list[str]:
        out = []
        while (state := self.work()) is not None:
            out.append(state)
        return out

    def key(self) -> str:
        return f"idem-{next(self._keys):06d}-{secrets.token_hex(4)}"


class Client:
    def __init__(self, h: Harness, subject: str | None):
        self.h = h
        self.http = TestClient(h.app, base_url="http://127.0.0.1:8787")
        if subject:
            self.http.cookies.set(SESSION_COOKIE, h.verifier.mint(subject))
        self.csrf = None
        self.project = None
        self.head = None
        self.revision = 0
        self._msg = itertools.count(1)

    def session(self):
        r = self.http.get("/api/sites/v1/session")
        if r.status_code == 200:
            self.csrf = r.json()["csrfToken"]
        return r

    def headers(self, key: str | None = None, **extra):
        h = {"Origin": ORIGIN, "Idempotency-Key": key or self.h.key()}
        if self.csrf:
            h["X-Drift-CSRF"] = self.csrf
        h.update(extra)
        return h

    def post(self, path: str, body=None, key: str | None = None, **headers):
        return self.http.post("/api/sites/v1" + path, json=body, headers=self.headers(key, **headers))

    def get(self, path: str, **kw):
        return self.http.get("/api/sites/v1" + path, **kw)

    def new_project(self):
        self.session()
        r = self.post("/projects", {"consentVersion": "2026-12", "displayName": "Test"})
        assert r.status_code == 201, r.text
        self.project = r.json()["projectId"]
        self.head, self.revision = None, 0
        return self.project

    def say(self, message: str, *, key: str | None = None, reply_to: str | None = None, selected: str | None = None, base=..., revision=None):
        body = {"clientMessageId": f"c{next(self._msg):04d}{secrets.token_hex(3)}", "message": message,
                "baseVersion": self.head if base is ... else base, "expectedRevision": self.revision if revision is None else revision,
                "selectedNodeId": selected, "replyTo": reply_to}
        return self.post(f"/projects/{self.project}/messages", body, key=key)

    def edit(self, node: str, field: str, text: str):
        body = {"clientMessageId": f"e{next(self._msg):04d}{secrets.token_hex(3)}", "baseVersion": self.head, "expectedRevision": self.revision,
                "edit": {"node": node, "field": field, "text": text}}
        return self.post(f"/projects/{self.project}/messages", body)

    def job(self, job_id: str, after: int = 0):
        return self.get(f"/projects/{self.project}/jobs/{job_id}", params={"after": after})

    def turn(self, message: str, **kw) -> dict:
        """Send, let the worker finish, and return the terminal poll."""
        r = self.say(message, **kw)
        assert r.status_code == 202, r.text
        self.h.drain()
        status = self.job(r.json()["jobId"]).json()
        assert status["terminal"], status
        self.head, self.revision = status["headVersion"], status["revision"]
        return status

    def artifact(self, version: str | None = None, kind: str = "artifact"):
        return self.get(f"/projects/{self.project}/versions/{version or self.head}/{kind}")

    def version(self, version: str | None = None) -> dict:
        return self.get(f"/projects/{self.project}/versions/{version or self.head}").json()


@pytest.fixture
def h(tmp_path):
    return Harness(tmp_path)
