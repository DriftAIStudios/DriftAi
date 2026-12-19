"""Owner isolation and anonymous AI budget protection (no network)."""
import pytest
from fastapi.testclient import TestClient
import main
import db

@pytest.fixture
def accounts(monkeypatch, tmp_path):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("CALENDAR_DB_PATH", str(tmp_path / "calendar.sqlite"))
    def verify(token):
        if token not in ("alice", "bob"):
            raise main.auth.AuthInvalidTokenError("invalid")
        return {"verified": True, "user": {"id": token}}
    monkeypatch.setattr(main.auth, "verify_google_token", verify)
    with TestClient(main.app) as c:
        yield c

def test_ownership(accounts):
    c = accounts
    payload = {"session_id": "user:bob", "date": "2026-12-18", "title": "Private"}
    assert c.get("/api/calendar").status_code == 401
    assert c.post("/api/calendar", json=payload).status_code == 401
    c.cookies.set("__Host-drift-session", "alice")
    event = c.post("/api/calendar", json=payload)
    assert event.status_code == 201
    event_id = event.json()["id"]
    assert c.get("/api/calendar?session_id=user:bob").json()[0]["id"] == event_id
    c.cookies.set("__Host-drift-session", "bob")
    assert c.get("/api/calendar?session_id=user:alice").json() == []
    assert c.patch(f"/api/calendar/{event_id}", json={"title":"stolen"}).status_code == 404
    assert c.put(f"/api/calendar/{event_id}", json={"title":"stolen"}).status_code == 404
    assert c.delete(f"/api/calendar/{event_id}").status_code == 404
    c.cookies.set("__Host-drift-session", "alice")
    assert c.patch(f"/api/calendar/{event_id}", json={"title":"owned"}).json()["title"] == "owned"
    assert c.delete(f"/api/calendar/{event_id}").status_code == 204
    assert c.get("/api/calendar").json() == []
    c.cookies.set("__Host-drift-session", "invalid")
    assert c.get("/api/calendar").status_code == 401


def test_cross_origin_mutation_rejected(accounts):
    c = accounts
    c.cookies.set("__Host-drift-session", "alice")
    assert c.post("/api/calendar", headers={"origin": "https://evil.example"}, json={"date":"2026-12-18","title":"test"}).status_code == 403


def test_guest_cannot_trigger_paid_llm(accounts, monkeypatch):
    from test_api import CHAT, BRIEF
    import llm
    monkeypatch.setenv("OPENAI_API_KEY", "fake-do-not-use")
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    async def forbidden(*args, **kwargs):
        pytest.fail("Guest unexpectedly triggered paid LLM")
    monkeypatch.setattr(llm, "ask", forbidden)
    assert accounts.post("/api/bots/chat", json=CHAT).headers["x-reply-source"] == "rules"
    assert accounts.post("/api/decision-brief", json=BRIEF).headers["x-memo-source"] == "rules"
