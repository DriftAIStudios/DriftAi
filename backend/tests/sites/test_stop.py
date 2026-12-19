"""Stop at every stage, provider failures and retries. The previous good version always survives."""

import asyncio

import pytest

from sites.providers.base import ProviderResult

TELESCOPE = "Design a website for a traveling telescope repair workshop. No prices, phone numbers or invented credentials."
EDIT = "Make it midnight blue and change only the headline to Clear skies start with clear optics."


def usage(h, job_id):
    with h.store.tx(write=False) as tx:
        return {u["attempt"]: u["state"] for u in tx.q("SELECT attempt, state FROM site_usage WHERE job_id=?", (job_id,))}


@pytest.fixture
def drafted(h):
    c = h.client()
    c.new_project()
    c.turn(TELESCOPE)
    return c


def cancel(c, job_id):
    return c.post(f"/projects/{c.project}/jobs/{job_id}/cancel", {})


def test_stop_while_queued(h, drafted):
    c = drafted
    job = c.say(EDIT).json()["jobId"]
    key = h.key()
    r = c.post(f"/projects/{c.project}/jobs/{job}/cancel", {}, key=key)
    assert r.status_code == 200 and r.json()["result"] == "accepted" and r.json()["state"] == "cancelled"
    assert h.drain() == []
    s = c.job(job).json()
    assert s["state"] == "cancelled" and s["reply"] == "Stopped. No changes applied." and s["revision"] == 1
    assert usage(h, job) == {0: "released"}
    replay = c.post(f"/projects/{c.project}/jobs/{job}/cancel", {}, key=key)  # a retried stop with the same key is replayed
    assert replay.json() == r.json()
    assert cancel(c, job).json()["result"] == "already_terminal"


def test_stop_during_inference(h, drafted):
    c = drafted
    job = c.say(EDIT + " [fixture:slow]").json()["jobId"]

    async def scenario():
        task = asyncio.create_task(h.worker.run_one())
        for _ in range(100):
            await asyncio.sleep(0.02)
            if usage(h, job).get(1) == "dispatched":
                break
        assert c.job(job).json()["state"] == "planning"
        r = cancel(c, job)
        assert r.json()["result"] == "accepted" and r.json()["state"] == "cancel_requested"
        return await asyncio.wait_for(task, 5)

    assert asyncio.run(scenario()) == "cancelled"
    s = c.job(job).json()
    assert s["state"] == "cancelled" and s["versionId"] is None and s["revision"] == 1
    assert [e["stage"] for e in s["events"]][-2:] == ["cancel_requested", "cancelled"]
    assert c.artifact().status_code == 200


def test_stop_after_ready_reports_already_committed(h, drafted):
    c = drafted
    job = c.say(EDIT).json()["jobId"]
    h.drain()
    r = cancel(c, job)
    assert r.json()["result"] == "already_committed" and r.json()["versionId"] and r.json()["revision"] == 2


def test_stop_between_validation_and_commit(h, drafted):
    c = drafted
    job = c.say(EDIT).json()["jobId"]
    original = h.service.commit_version

    def stop_then_commit(j, **kw):
        cancel(c, job)  # the stop lands after checks pass, before the commit transaction
        return original(j, **kw)

    h.service.commit_version = stop_then_commit
    assert h.work() == "cancelled"
    assert c.job(job).json()["versionId"] is None and c.get(f"/projects/{c.project}").json()["revision"] == 1


class LateProvider:
    """Answers correctly, but only after the stop arrived."""
    name = "fixture"

    def __init__(self, inner):
        self.inner = inner

    async def propose(self, *, context, limits, abort):
        result: ProviderResult = await self.inner.propose(context=context, limits=limits, abort=abort)
        abort.cancel("cancel")
        return result


def test_a_late_provider_answer_never_beats_a_stop(h, drafted):
    c = drafted
    job = c.say(EDIT).json()["jobId"]
    h.orchestrator.provider = LateProvider(h.provider)
    assert h.work() == "cancelled"
    s = c.job(job).json()
    assert s["state"] == "cancelled" and s["revision"] == 1
    assert usage(h, job)[1] == "settled"  # the answer was received and is accounted for, but not applied


def test_failed_follow_up_keeps_the_previous_version(h, drafted):
    c = drafted
    head = c.head
    for token, code in (("refusal", "refusal"), ("auth", "authentication"), ("model", "model_unavailable"), ("malformed", "invalid_turn")):
        s = c.turn(f"{EDIT} [fixture:{token}]")
        assert s["state"] == "failed" and s["error"]["code"] == code, (token, s)
        assert s["headVersion"] == head and s["revision"] == 1 and s["versionId"] is None
    assert c.artifact(head).status_code == 200


def test_retryable_failure_retries_once_then_succeeds(h, drafted):
    c = drafted
    s = c.turn(EDIT + " [fixture:flaky]")
    assert s["state"] == "ready" and s["revision"] == 2
    stages = [e["stage"] for e in s["events"]]
    assert stages.count("retry_wait") == 1 and stages[-1] == "ready"
    assert usage(h, s["jobId"]) == {0: "released", 1: "released", 2: "settled"}


def test_retryable_failure_is_bounded(h, drafted):
    c = drafted
    s = c.turn(EDIT + " [fixture:server]")
    assert s["state"] == "failed" and s["error"]["code"] == "server_error" and s["revision"] == 1
    assert len(usage(h, s["jobId"])) == 3  # the reservation and exactly two attempts


def test_no_recording_is_an_honest_failure(h, drafted):
    s = drafted.turn("Turn this into a bakery site")
    assert s["state"] == "failed" and s["error"]["code"] == "no_recording" and "No live AI" in s["reply"]
