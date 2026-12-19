"""The opt-in Anthropic adapter against a fake transport. No request leaves this machine; nothing here proves the live API."""

import asyncio
import copy
import json
from dataclasses import replace

import httpx
import pytest

from conftest import Harness
from sites.providers.anthropic import API_URL, AnthropicProvider
from sites.providers.base import Cancellation, ProviderError, RunLimits, SiteContext
from sites.providers.fixture import TELESCOPE, TELESCOPE_EDIT

MODEL = "claude-opus-5-5"
FAKE_KEY = "test-placeholder-not-a-credential"
BRIEF = "Design a website for a traveling telescope repair workshop. No prices, phone numbers or invented credentials."


def provider_settings(base):
    return replace(base, mode="provider", provider="anthropic", model=MODEL, allowed_models=(MODEL,), api_key=FAKE_KEY)


def message(turn, *, stop="end_turn", model=MODEL, usage=(1200, 900), extra_blocks=()):
    return {"id": "msg_test", "type": "message", "role": "assistant", "model": model, "stop_reason": stop,
            "content": [*extra_blocks, {"type": "text", "text": turn if isinstance(turn, str) else json.dumps(turn)}],
            "usage": {"input_tokens": usage[0], "output_tokens": usage[1]}}


class Recorder:
    def __init__(self, *responses):
        self.responses, self.requests = list(responses), []

    def __call__(self, request: httpx.Request):
        self.requests.append(request)
        r = self.responses.pop(0) if len(self.responses) > 1 else self.responses[0]
        return r(request) if callable(r) else r


def ok(turn, **kw):
    return httpx.Response(200, json=message(turn, **kw), headers={"request-id": "req_test_1"})


CONTEXT = SiteContext(system="system", user='{"message":"hi"}', message="hi", has_document=False, allowed_kinds=("create",), estimated_tokens=10)
LIMITS = RunLimits(max_output_tokens=4000, timeout_seconds=0.3)


def propose(h, recorder, context=CONTEXT, limits=LIMITS, abort=None):
    p = AnthropicProvider(provider_settings(h.settings), transport=httpx.MockTransport(recorder))
    return asyncio.run(p.propose(context=context, limits=limits, abort=abort or Cancellation()))


def walk(node):
    if isinstance(node, dict):
        yield node
        for v in node.values():
            yield from walk(v)
    elif isinstance(node, list):
        for v in node:
            yield from walk(v)


def test_the_adapter_refuses_incomplete_configuration(h):
    good = provider_settings(h.settings)
    for bad in (replace(good, api_key=""), replace(good, model="claude-other"), replace(good, mode="fixture"), replace(good, provider="other")):
        with pytest.raises(RuntimeError):
            AnthropicProvider(bad)


def test_request_shape_is_one_structured_output_call(h):
    rec = Recorder(ok(TELESCOPE))
    result = propose(h, rec)
    assert len(rec.requests) == 1
    req = rec.requests[0]
    assert req.method == "POST" and str(req.url) == API_URL
    assert req.headers["x-api-key"] == FAKE_KEY and req.headers["anthropic-version"] == "2026-10-21"
    assert "anthropic-beta" not in req.headers
    body = json.loads(req.content)
    assert set(body) == {"model", "max_tokens", "system", "messages", "output_config"}  # no sampling, no fallbacks, no tools
    assert body["model"] == MODEL and body["max_tokens"] == 4000
    fmt = body["output_config"]["format"]
    assert fmt["type"] == "json_schema"
    nodes = list(walk(fmt["schema"]))
    assert not any(k in n for n in nodes for k in ("oneOf", "minLength", "maxLength", "maxItems", "$schema"))
    assert all(n.get("additionalProperties") is False for n in nodes if n.get("type") == "object" and "properties" in n)
    assert result.turn == TELESCOPE and result.origin == "provider" and result.usage.input_tokens == 1200
    assert result.request_id == "req_test_1" and result.model == MODEL


@pytest.mark.parametrize("response, code, billing", [
    (lambda r: ok(TELESCOPE, stop="refusal"), "refusal", "billed"),
    (lambda r: ok(TELESCOPE, stop="max_tokens"), "output_limit", "billed"),
    (lambda r: ok(TELESCOPE, model="claude-sonnet-5"), "unexpected_model", "billed"),
    (lambda r: ok(TELESCOPE, stop="tool_use"), "unexpected_stop", "billed"),
    (lambda r: ok(TELESCOPE, extra_blocks=[{"type": "tool_use", "id": "t", "name": "x", "input": {}}]), "unexpected_stop", "billed"),
    (lambda r: ok("   "), "empty_response", "billed"),
    (lambda r: ok("{not json"), "malformed_response", "billed"),
    (lambda r: httpx.Response(200, text="<html>proxy</html>", headers={"content-type": "text/html"}), "malformed_response", "unknown"),
    (lambda r: httpx.Response(200, json={"type": "error"}), "malformed_response", "unknown"),
    (lambda r: httpx.Response(400, json={"type": "error", "error": {"type": "invalid_request_error", "message": "Schema is too complex"}}), "invalid_request", "none"),
    (lambda r: httpx.Response(401, json={"type": "error"}), "authentication", "none"),
    (lambda r: httpx.Response(402, json={"type": "error"}), "billing", "none"),
    (lambda r: httpx.Response(403, json={"type": "error"}), "permission", "none"),
    (lambda r: httpx.Response(404, json={"type": "error"}), "model_unavailable", "none"),
    (lambda r: httpx.Response(413, json={"type": "error"}), "request_too_large", "none"),
    (lambda r: httpx.Response(500, json={"type": "error"}), "server_error", "none"),
    (lambda r: httpx.Response(502, text="<html>bad gateway</html>"), "server_error", "none"),
    (lambda r: httpx.Response(529, json={"type": "error"}), "overloaded", "none"),
])
def test_every_failure_is_a_distinct_safe_error(h, response, code, billing):
    rec = Recorder(response)
    with pytest.raises(ProviderError) as info:
        propose(h, rec)
    err = info.value
    assert err.code == code and err.billing == billing and str(err) == code  # no upstream text in the error
    assert len(rec.requests) == 1  # never retried or rerouted here


def test_rate_limit_carries_retry_after(h):
    rec = Recorder(httpx.Response(429, json={"type": "error"}, headers={"retry-after": "7", "request-id": "req_rl"}))
    with pytest.raises(ProviderError) as info:
        propose(h, rec)
    assert info.value.code == "rate_limited" and info.value.retry_after == 7.0 and info.value.retryable and info.value.request_id == "req_rl"


def test_connection_failure_timeout_and_cancel(h):
    def refuse(request):
        raise httpx.ConnectError("refused", request=request)

    with pytest.raises(ProviderError) as info:
        propose(h, Recorder(refuse))
    assert info.value.code == "network" and info.value.billing == "none"

    async def hang(request):
        await asyncio.sleep(30)

    with pytest.raises(ProviderError) as info:
        propose(h, Recorder(hang), limits=RunLimits(max_output_tokens=10, timeout_seconds=0.05))
    assert info.value.code == "timeout" and info.value.billing == "unknown"

    async def scenario():
        abort = Cancellation()
        p = AnthropicProvider(provider_settings(h.settings), transport=httpx.MockTransport(Recorder(hang)))
        task = asyncio.create_task(p.propose(context=CONTEXT, limits=RunLimits(10, 10), abort=abort))
        await asyncio.sleep(0.05)
        abort.cancel("cancel")
        return await asyncio.wait_for(task, 2)

    with pytest.raises(ProviderError) as info:
        asyncio.run(scenario())
    assert info.value.code == "cancelled" and info.value.billing == "unknown"


@pytest.fixture
def ph(tmp_path):
    """The worker path with the adapter injected. Prices are test numbers, not real rates."""
    h = Harness(tmp_path, price_input_micros_per_mtok=3_000_000, price_output_micros_per_mtok=15_000_000, max_output_tokens=8000)
    return h


def use(h, recorder):
    h.orchestrator.provider = AnthropicProvider(provider_settings(h.settings), transport=httpx.MockTransport(recorder))
    h.orchestrator.sleep = lambda s: asyncio.sleep(0)


def test_worker_commits_a_provider_draft_and_settles_its_cost(ph):
    h = ph
    other = h.client("owner-b")
    other.new_project()
    with h.store.tx() as tx:  # owner-b's private words, which must never reach owner-a's request
        tx.x("INSERT INTO site_messages (message_id, project_id, seq, actor, kind, body, created_at) VALUES ('m_private', ?, 1, 'user', 'message', 'SECRET-OWNER-B-NOTE', ?)",
             (other.project, h.clock()))
    rec = Recorder(ok(TELESCOPE), ok(TELESCOPE_EDIT, usage=(3000, 400)))
    use(h, rec)
    c = h.client()
    c.new_project()
    s = c.turn(BRIEF)
    assert s["state"] == "ready" and s["origin"] == "provider"
    assert c.version()["origin"] == "provider"
    s = c.turn("Make it midnight blue and change only the headline to Clear skies start with clear optics.")
    assert s["state"] == "ready" and s["revision"] == 2
    sent = [json.loads(r.content) for r in rec.requests]
    assert len(sent) == 2 and all("SECRET-OWNER-B-NOTE" not in json.dumps(b) for b in sent)
    assert "Telescope Repair Workshop" in sent[1]["messages"][0]["content"]  # the edit sees the current draft
    with h.store.tx(write=False) as tx:
        u = tx.q("SELECT attempt, state, input_tokens, output_tokens, cost_micros, provider_request_id FROM site_usage WHERE attempt>0 ORDER BY created_at")
    assert [x["state"] for x in u] == ["settled", "settled"]
    assert (u[0]["input_tokens"], u[0]["output_tokens"], u[0]["provider_request_id"]) == (1200, 900, "req_test_1")
    assert u[0]["cost_micros"] == 0  # this service runs in fixture mode, which never charges
    priced = provider_settings(h.settings)
    assert priced.cost_micros(1200, 900) == (1200 * 3_000_000 + 900 * 15_000_000 + 999_999) // 1_000_000 == 17_100
    assert priced.reserve_micros() == 2 * ((12000 * 3_000_000 + 8000 * 15_000_000) // 1_000_000 + 1)
    caps = c.get("/capabilities").json()
    assert caps["readiness"]["provider"] == "not_applicable"  # the service itself is in fixture mode; provider readiness is never faked


def test_worker_reports_a_refusal_without_rerouting(ph):
    h = ph
    rec = Recorder(ok(TELESCOPE, stop="refusal"))
    use(h, rec)
    c = h.client()
    c.new_project()
    s = c.turn(BRIEF)
    assert s["state"] == "failed" and s["error"]["code"] == "refusal" and s["revision"] == 0
    assert len(rec.requests) == 1


def test_worker_retries_a_rate_limit_once_within_budget(ph):
    h = ph
    rec = Recorder(httpx.Response(429, json={"type": "error"}, headers={"retry-after": "0"}))
    use(h, rec)
    c = h.client()
    c.new_project()
    s = c.turn(BRIEF)
    assert s["state"] == "failed" and s["error"]["code"] == "rate_limited"
    assert len(rec.requests) == 2  # one retry; the hidden-retry budget is zero


def test_worker_rejects_an_unsafe_provider_document(ph):
    h = ph
    bad = copy.deepcopy(TELESCOPE)
    bad["document"]["pages"][0]["sections"][0]["body"] = "Certified master technicians since 1998. Call 555 0100."
    rec = Recorder(ok(bad))
    use(h, rec)
    c = h.client()
    c.new_project()
    s = c.turn(BRIEF)
    assert s["state"] == "failed" and s["revision"] == 0 and len(rec.requests) == 2  # one corrective attempt, then stop
    second = json.loads(rec.requests[1].content)
    assert "rejected" in second["messages"][0]["content"].lower() or "constraint" in second["messages"][0]["content"].lower()
