"""The endpoints, with a stand-in for Claude. No network and no cost."""

import json

import anthropic
import httpx2
import pytest
from fastapi.testclient import TestClient

import coach
import main

BODY = {"scenario": "cafe", "levers": {"price": 5, "adSpend": 40, "wage": 18}}
GOOD = {
    "category": "Labor Step Cliff", "headline": "You pay a fourth barista to sit idle.", "explanation": "Because.",
    "nextMove": {"text": "Raise the price to $5.75.", "levers": {"price": 5.75, "adSpend": 40, "wage": 18}},
}


@pytest.fixture
def client():
    main._calls.clear()
    return TestClient(main.app)


@pytest.fixture
def claude(monkeypatch):
    """Answer Claude requests with `reply`, and keep what was sent."""
    sent, real = [], anthropic.Anthropic

    def install(reply: dict | str, stop="end_turn", status=200):
        def handler(request):
            sent.append((request, json.loads(request.content)))
            if status != 200:
                return httpx2.Response(status, json={"type": "error", "error": {"type": "api_error", "message": "no"}})
            text = reply if isinstance(reply, str) else json.dumps(reply)
            return httpx2.Response(200, json={
                "id": "msg_1", "type": "message", "role": "assistant", "model": coach.MODEL_ID, "stop_reason": stop, "stop_sequence": None,
                "content": [{"type": "text", "text": text}], "usage": {"input_tokens": 1, "output_tokens": 1},
            })
        monkeypatch.setattr(anthropic, "Anthropic", lambda **kw: real(
            api_key="test", http_client=anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(handler)), **{**kw, "max_retries": 0}))
        return sent
    return install


def test_simulate(client):
    r = client.post("/api/simulate", json=BODY)
    assert r.status_code == 200 and r.json()["driftGap"] == -106.65


@pytest.mark.parametrize("levers", [{"price": 99, "adSpend": 40, "wage": 18}, {"price": 5, "adSpend": -5, "wage": 18}, {"price": 5}])
def test_bad_levers_are_refused(client, levers):
    assert client.post("/api/simulate", json={**BODY, "levers": levers}).status_code == 422


def test_diagnose(client, claude):
    sent = claude(GOOD)
    r = client.post("/api/diagnose", json=BODY)
    assert r.status_code == 200, r.text
    assert r.json()["source"] == "claude"
    assert r.json()["nextMove"]["expectedProfit"] == 240.35  # from the engine, not from Claude
    request, body = sent[0]
    assert body["model"] == "claude-opus-5-5" and body["fallbacks"] == "default"
    assert body["output_config"]["effort"] == "low" and body["output_config"]["format"]["type"] == "json_schema"
    assert "server-side-fallback-2026-07-01" in request.headers["anthropic-beta"]
    assert json.loads(body["messages"][0]["content"])["optimal"]["price"] == 5.75


@pytest.mark.parametrize("kw", [
    {"reply": {**GOOD, "nextMove": {"text": "x", "levers": {"price": 12, "adSpend": 40, "wage": 18}}}},
    {"reply": '{"category": "Labor'}, {"reply": GOOD, "stop": "refusal"}, {"reply": "", "stop": "refusal"},
    {"reply": GOOD, "status": 401}, {"reply": GOOD, "status": 429}, {"reply": GOOD, "status": 500},
])
def test_unusable_answers_become_503(client, claude, kw):
    claude(**kw)
    r = client.post("/api/diagnose", json=BODY)
    assert r.status_code == 503 and "sign-in set up" not in r.text


def test_diagnoses_are_capped(client, claude, monkeypatch):
    claude(GOOD)
    monkeypatch.setattr(main, "PER_MINUTE", 2)
    assert [client.post("/api/diagnose", json=BODY).status_code for _ in range(3)] == [200, 200, 429]
