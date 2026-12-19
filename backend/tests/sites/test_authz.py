"""Identity, ownership, request hygiene, limits and fail-closed configuration."""

import secrets
from dataclasses import replace

import pytest

from conftest import ORIGIN, fixture_settings
from sites.config import SiteSettings
from sites.identity import SESSION_COOKIE

TELESCOPE = "Design a website for a traveling telescope repair workshop. No prices, phone numbers or invented credentials."
EDIT = "Make it midnight blue and change only the headline to Clear skies start with clear optics."


@pytest.fixture
def drafted(h):
    c = h.client()
    c.new_project()
    c.turn(TELESCOPE)
    return c


def test_another_owner_sees_nothing(h, drafted):
    a = drafted
    b = h.client("owner-b")
    b.session()
    job = a.say(EDIT).json()["jobId"]
    paths = [f"/projects/{a.project}", f"/projects/{a.project}/messages", f"/projects/{a.project}/versions",
             f"/projects/{a.project}/versions/{a.head}", f"/projects/{a.project}/versions/{a.head}/artifact",
             f"/projects/{a.project}/versions/{a.head}/export", f"/projects/{a.project}/jobs/{job}"]
    for path in paths:
        r = b.get(path)
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found", path
    b.project, b.head, b.revision = a.project, a.head, a.revision
    assert b.say(EDIT).status_code == 404
    assert b.post(f"/projects/{a.project}/jobs/{job}/cancel", {}).status_code == 404
    assert b.post(f"/projects/{a.project}/restore", {"targetVersion": a.head, "expectedHead": a.head, "expectedRevision": 1}).status_code == 404
    assert b.get("/projects").json()["projects"] == []
    assert a.get("/projects/not-an-id!").status_code == 404


def test_guest_and_bad_sessions(h, drafted):
    guest = h.client(None)
    r = guest.get("/projects")
    assert r.status_code == 401 and r.json()["error"]["code"] == "sign_in_required"
    forged = h.client(None)
    forged.http.cookies.set(SESSION_COOKIE, "owner-a.9999999999.deadbeef")
    assert forged.get("/projects").json()["error"]["code"] == "session_expired"
    expired = h.client(None)
    expired.http.cookies.set(SESSION_COOKIE, h.verifier.mint("owner-a", ttl=-10))
    assert expired.get("/projects").status_code == 401
    # Headers and query values are never identity.
    sneaky = h.client(None)
    r = sneaky.http.get(f"/api/sites/v1/projects/{drafted.project}", headers={"X-User-Id": "owner-a", "Authorization": "Bearer owner-a"},
                        params={"owner": "owner-a"})
    assert r.status_code == 401


def test_writes_need_exact_origin_csrf_and_a_key(h, drafted):
    c = drafted
    body = {"clientMessageId": "c-hyg-0001", "message": EDIT, "baseVersion": c.head, "expectedRevision": 1, "selectedNodeId": None, "replyTo": None}
    url = f"/api/sites/v1/projects/{c.project}/messages"

    def post(**headers):
        base = {"Origin": ORIGIN, "Idempotency-Key": h.key(), "X-Drift-CSRF": c.csrf}
        base.update(headers)
        return c.http.post(url, json=body, headers={k: v for k, v in base.items() if v is not None})

    assert post(Origin=None).json()["error"]["code"] == "origin_denied"
    assert post(Origin="https://evil.example").json()["error"]["code"] == "origin_denied"
    assert post(Origin="http://127.0.0.1:5174.evil.example").status_code == 403
    assert post(**{"X-Drift-CSRF": None}).json()["error"]["code"] == "csrf_invalid"
    assert post(**{"X-Drift-CSRF": c.csrf[:-2] + "xx"}).json()["error"]["code"] == "csrf_invalid"
    assert post(**{"Idempotency-Key": None}).json()["error"]["code"] == "idempotency_key_required"
    assert post(**{"Idempotency-Key": "short"}).status_code == 400
    # A CSRF token is bound to the session it was issued for.
    other = h.client(None)  # same person, a different session token
    other.http.cookies.set(SESSION_COOKIE, h.verifier.mint("owner-a", ttl=1800))
    other.session()
    assert post(**{"X-Drift-CSRF": other.csrf}).json()["error"]["code"] == "csrf_invalid"
    assert c.http.get(f"/api/sites/v1/projects/{c.project}", headers={"Origin": "https://evil.example"}).status_code == 200  # reads are cookie-scoped


def test_body_hygiene(h, drafted):
    c = drafted
    url = f"/api/sites/v1/projects/{c.project}/messages"
    headers = c.headers()
    r = c.http.post(url, content=b"message=hi", headers=dict(headers, **{"Content-Type": "application/x-www-form-urlencoded"}))
    assert r.status_code == 415
    r = c.http.post(url, content=b"{not json", headers=dict(c.headers(), **{"Content-Type": "application/json"}))
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_json"
    r = c.http.post(url, content=b'{"message":"' + b"a" * 40000 + b'"}', headers=dict(c.headers(), **{"Content-Type": "application/json"}))
    assert r.status_code == 413
    base = {"clientMessageId": "c-hyg-0002", "baseVersion": c.head, "expectedRevision": 1, "selectedNodeId": None, "replyTo": None}
    r = c.post(f"/projects/{c.project}/messages", dict(base, message=EDIT, owner="owner-b"))
    assert r.status_code == 422 and r.json()["error"]["detail"]["field"] == "owner"
    r = c.post(f"/projects/{c.project}/messages", dict(base, message="   \n "))
    assert r.status_code == 422 and r.json()["error"]["message"] == "Write a message first."
    r = c.post(f"/projects/{c.project}/messages", dict(base, message="🔭" * 326))  # 652 UTF-16 units
    assert r.status_code == 422 and r.json()["error"]["message"] == "Messages can be up to 650 characters."
    r = c.post(f"/projects/{c.project}/messages", dict(base, message="🔭" * 325))  # exactly 650 units
    assert r.status_code == 202


def test_revoked_membership_stops_access_and_running_work(h, drafted):
    c = drafted
    job = c.say(EDIT).json()["jobId"]
    with h.store.tx() as tx:
        tx.x("UPDATE site_members SET status='revoked'")
    assert h.drain() == ["cancelled"]
    assert c.get(f"/projects/{c.project}").status_code == 404
    with h.store.tx(write=False) as tx:
        assert tx.one("SELECT state FROM site_jobs WHERE job_id=?", (job,))["state"] == "cancelled"
        assert tx.one("SELECT count(*) AS n FROM site_versions")["n"] == 1


def test_daily_quota_refuses_before_any_model_call(tmp_path):
    from conftest import Harness
    h = Harness(tmp_path, user_daily_limit=2)
    c = h.client()
    c.new_project()
    c.turn(TELESCOPE)
    c.turn("What services did you include?")
    r = c.say(EDIT)
    assert r.status_code == 429 and r.json()["error"]["code"] == "quota_exceeded"
    assert int(r.headers["Retry-After"]) == 12 * 3600  # the harness clock is 12:00 UTC
    with h.store.tx(write=False) as tx:
        assert tx.one("SELECT count(*) AS n FROM site_usage WHERE attempt>0")["n"] == 2
    h.clock.advance(12 * 3600 + 1)
    assert c.say(EDIT).status_code == 202


def test_project_cap_and_create_idempotency(h):
    c = h.client()
    c.session()
    key = h.key()
    first = c.post("/projects", {"consentVersion": "2026-12"}, key=key)
    again = c.post("/projects", {"consentVersion": "2026-12"}, key=key)
    assert first.status_code == 201 and again.json() == first.json()
    assert c.post("/projects", {"consentVersion": "2026-12", "displayName": "x" * 200}).status_code == 422


@pytest.mark.parametrize("overrides, env, problem", [
    ({"fixture_local_only": False}, {}, "fixture_not_acknowledged"),
    ({}, {"FLY_APP_NAME": "driftai-api"}, "fixture_on_hosted_runtime"),
    ({}, {"CF_PAGES": "1"}, "fixture_on_hosted_runtime"),
    ({"allowed_origins": ("https://driftai.pages.dev",)}, {}, "fixture_origin_not_loopback"),
    ({"database_url": "postgresql://db.internal:5432/drift"}, {}, "fixture_database_not_local"),
    ({"api_key": "placeholder-not-a-key"}, {}, "fixture_with_provider_key"),
    ({"csrf_secret": "short"}, {}, "csrf_secret_unset"),
])
def test_fixture_mode_fails_closed(tmp_path, monkeypatch, overrides, env, problem):
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    s = replace(fixture_settings(f"sqlite:///{tmp_path}/x.db"), **overrides)
    if env:
        s = replace(s, hosted=SiteSettings.from_env().hosted)
    assert problem in s.problems() and not s.accepting()
    from sites.providers.fixture import FixtureProvider
    with pytest.raises(RuntimeError):
        FixtureProvider(s)


def test_provider_mode_refuses_unknown_cost_or_limits(tmp_path):
    s = replace(fixture_settings(f"sqlite:///{tmp_path}/x.db"), mode="provider", provider="anthropic", model="claude-opus-5-5",
                allowed_models=("claude-opus-5-5",), api_key=None, daily_spend_limit_micros=0, price_input_micros_per_mtok=0,
                price_output_micros_per_mtok=0, max_output_tokens=0)
    problems = s.problems()
    for code in ("provider_key_unset", "spend_limit_unset", "cost_unknown", "provider_requires_postgres"):
        assert code in problems, code
    assert "model_not_allowlisted" in replace(s, model="claude-something-else").problems()


def test_env_parsing_never_exposes_the_key(monkeypatch):
    monkeypatch.setenv("SITE_BUILDER_MODE", "provider")
    monkeypatch.setenv("SITE_PROVIDER_API_KEY", "sk-test-" + secrets.token_hex(8))
    s = SiteSettings.from_env()
    assert "sk-test" not in repr(s) and s.mode == "provider" and not s.accepting()
