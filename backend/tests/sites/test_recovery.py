"""Retries, races, lost workers, storage outages and corrupted bytes. Every failure leaves the last good version in place."""

import asyncio

import pytest

from sites.repository import StorageError

TELESCOPE = "Design a website for a traveling telescope repair workshop. No prices, phone numbers or invented credentials."
EDIT = "Make it midnight blue and change only the headline to Clear skies start with clear optics."


def rows(h, sql, params=()):
    with h.store.tx(write=False) as tx:
        return tx.q(sql, params)


def count(h, table, where="1=1", params=()):
    return rows(h, f"SELECT count(*) AS n FROM {table} WHERE {where}", params)[0]["n"]


@pytest.fixture
def drafted(h):
    c = h.client()
    c.new_project()
    c.turn(TELESCOPE)
    return c


def test_lost_202_is_replayed_and_a_changed_payload_is_refused(h, drafted):
    c = drafted
    key = h.key()
    body = {"clientMessageId": "c-lost-0001", "message": EDIT, "baseVersion": c.head, "expectedRevision": 1, "selectedNodeId": None, "replyTo": None}
    first = c.post(f"/projects/{c.project}/messages", body, key=key)
    assert first.status_code == 202
    h.drain()
    again = c.post(f"/projects/{c.project}/messages", body, key=key)  # the browser never saw the first 202
    assert again.status_code == 202 and again.json() == first.json()
    assert count(h, "site_jobs", "project_id=?", (c.project,)) == 2  # the create and this one; no duplicate job
    changed = c.post(f"/projects/{c.project}/messages", dict(body, message="Something else"), key=key)
    assert changed.status_code == 409 and changed.json()["error"]["code"] == "idempotency_mismatch"


def test_double_click_and_two_tabs(h, drafted):
    a = drafted
    b = h.client()  # the same person in a second tab
    b.session()
    b.project, b.head, b.revision = a.project, a.head, a.revision
    first = a.say(EDIT)
    assert first.status_code == 202
    second = a.say(EDIT)  # double click: a fresh key and message id
    assert second.status_code == 409 and second.json()["error"]["code"] == "active_job"
    assert second.json()["error"]["detail"]["jobId"] == first.json()["jobId"]
    other = b.say("Keep those constraints and add a FAQ")
    assert other.status_code == 409 and other.json()["error"]["code"] == "active_job"
    h.drain()
    stale = b.say("Keep those constraints and add a FAQ")
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "stale_base"
    detail = stale.json()["error"]["detail"]
    assert detail["revision"] == 2 and detail["headVersion"] != a.head
    b.head, b.revision = detail["headVersion"], detail["revision"]
    assert b.turn("Keep those constraints and add a FAQ")["state"] == "ready"
    assert count(h, "site_versions") == 3


def test_a_cursor_the_job_never_issued_returns_a_snapshot(h, drafted):
    c = drafted
    r = c.say("What services did you include?")
    h.drain()
    job = r.json()["jobId"]
    full = c.job(job).json()
    tail = c.job(job, after=full["events"][1]["seq"]).json()
    assert [e["seq"] for e in tail["events"]] == [e["seq"] for e in full["events"][2:]] and not tail["snapshot"]
    future = c.job(job, after=999).json()
    assert future["snapshot"] and future["events"] == full["events"]
    assert c.job(job, after=-1).status_code in (200, 422)


def test_a_dead_worker_is_replaced_and_its_provider_attempt_is_kept_for_reconciliation(h, drafted):
    c = drafted
    r = c.say(EDIT)
    dead = h.service.claim("dead-worker")
    assert dead["job_id"] == r.json()["jobId"]
    h.service.begin_attempt(dead)  # it had sent the request when it vanished
    assert h.drain() == []  # the lease has not expired yet
    h.clock.advance(h.settings.lease_seconds + 1)
    replacement = h.service.claim("replacement")
    assert replacement["fence"] == dead["fence"] + 1
    # The superseded worker wakes up and tries to finish: its fence is stale, so nothing changes.
    assert h.service.commit_version(dead, document={}, changes=[], constraints=[], assumptions=[], artifact=b"x", report={},
                                    reply="late", origin="fixture", sources=[]) == "lost"
    assert h.service.finish(dead, "failed", reply="late") == "lost"
    assert asyncio.run(h.orchestrator.run(replacement, __import__("sites.providers.base", fromlist=["Cancellation"]).Cancellation())) == "ready"
    usage = {u["attempt"]: u["state"] for u in rows(h, "SELECT attempt, state FROM site_usage WHERE job_id=?", (dead["job_id"],))}
    assert usage[1] == "reconcile" and usage[2] == "settled" and usage[0] == "released"
    labels = [e["label"] for e in c.job(dead["job_id"]).json()["events"]]
    assert "Picking the request back up" in labels
    assert count(h, "site_versions") == 2


def test_repeated_worker_loss_ends_in_a_clear_failure(h, drafted):
    c = drafted
    r = c.say(EDIT)
    for i in range(3):
        assert h.service.claim(f"dying-{i}")
        h.clock.advance(h.settings.lease_seconds + 1)
    assert h.drain() == []
    s = c.job(r.json()["jobId"]).json()
    assert s["state"] == "failed" and s["error"]["code"] == "worker_retries_exhausted" and s["revision"] == 1


def test_deadline_passes_while_queued(h, drafted):
    c = drafted
    r = c.say(EDIT)
    h.clock.advance(h.settings.job_deadline_seconds + 1)
    h.drain()
    s = c.job(r.json()["jobId"]).json()
    assert s["state"] == "failed" and s["error"]["code"] == "deadline_exceeded" and s["headVersion"] == c.head


def test_duplicate_completion_changes_nothing(h, drafted):
    c = drafted
    r = c.say(EDIT)
    job = h.service.claim("w")
    from sites.providers.base import Cancellation
    assert asyncio.run(h.orchestrator.run(job, Cancellation())) == "ready"
    versions = count(h, "site_versions")
    assert h.service.commit_version(job, document={}, changes=[], constraints=[], assumptions=[], artifact=b"x", report={},
                                    reply="again", origin="fixture", sources=[]) == "ready"
    assert count(h, "site_versions") == versions and h.service.claim("w") is None
    assert c.job(r.json()["jobId"]).json()["revision"] == 2


def failing_at(name, times=1):
    left = {"n": times}

    def fault(point):
        if point == name and left["n"] > 0:
            left["n"] -= 1
            raise StorageError(f"injected failure at {name}")
    return fault


def test_storage_outage_at_commit_rolls_back_and_the_job_recovers(h, drafted):
    c = drafted
    r = c.say(EDIT)
    h.store.fault = failing_at("commit_version")
    with pytest.raises(StorageError):
        h.work()
    assert count(h, "site_versions") == 1 and count(h, "site_artifacts") == 1
    assert h.client("owner-b").get(f"/projects/{c.project}").status_code == 404  # other owners still see nothing
    assert c.get(f"/projects/{c.project}").json()["revision"] == 1
    h.clock.advance(h.settings.lease_seconds + 1)
    assert h.drain() == ["ready"]
    s = c.job(r.json()["jobId"]).json()
    assert s["state"] == "ready" and s["revision"] == 2 and s["verified"] is True


def test_storage_outage_while_accepting_leaves_nothing_behind(h, drafted):
    c = drafted
    h.store.fault = failing_at("accept")
    key = h.key()
    body = {"clientMessageId": "c-outage-01", "message": EDIT, "baseVersion": c.head, "expectedRevision": 1, "selectedNodeId": None, "replyTo": None}
    r = c.post(f"/projects/{c.project}/messages", body, key=key)
    assert r.status_code == 503 and r.json()["error"]["retryable"] is True
    assert count(h, "site_jobs", "active") == 0 and count(h, "site_messages", "client_message_id='c-outage-01'") == 0
    retry = c.post(f"/projects/{c.project}/messages", body, key=key)
    assert retry.status_code == 202


def test_storage_unreachable_reads_say_so(h, drafted):
    c = drafted
    h.store.fault = failing_at("connect", times=100)
    r = c.get(f"/projects/{c.project}")
    assert r.status_code == 503 and r.json()["error"]["retryable"] is True
    caps = c.get("/capabilities").json()
    assert caps["enabled"] is False and "storage_unreachable" in caps["reasons"]


def test_corrupted_artifact_is_never_served(h, drafted):
    c = drafted
    good = c.artifact().content
    with h.store.tx() as tx:
        tx.x("UPDATE site_artifacts SET body=? WHERE project_id=?", (good.replace(b"Telescope", b"Telescape", 1), c.project))
    r = c.artifact()
    assert r.status_code == 500 and r.json()["error"]["code"] == "artifact_corrupt"
    assert c.artifact(kind="export").status_code == 500
    job = rows(h, "SELECT job_id FROM site_jobs WHERE project_id=? AND state='ready'", (c.project,))[0]["job_id"]
    assert h.service.verify_committed(job) is False
    assert c.job(job).json()["verified"] is False
