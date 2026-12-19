"""Acceptance: an unfamiliar business, follow-ups, grounded answers, constraints, exact text, versions and export."""

import hashlib
from html.parser import HTMLParser

from conftest import Harness

TELESCOPE = "Design a website for a traveling telescope repair workshop. No prices, phone numbers or invented credentials."


def count(h, table, where="1=1"):
    with h.store.tx(write=False) as tx:
        return tx.one(f"SELECT count(*) AS n FROM {table} WHERE {where}")["n"]


def started(h):
    c = h.client()
    c.new_project()
    return c


def test_unfamiliar_business_produces_real_downloadable_bytes(h):
    c = started(h)
    s = c.turn(TELESCOPE)
    assert s["state"] == "ready" and s["origin"] == "fixture" and s["published"] is False
    assert [e["stage"] for e in s["events"]] == ["queued", "planning", "rendering", "validating", "ready"]
    assert "Kept your rules" in s["reply"] and "no prices" in s["reply"]
    version = c.version()
    assert version["origin"] == "fixture" and version["rendererVersion"] == "drift-static-4"
    assert {x["rule"] for x in version["constraints"]} == {"no_prices", "no_phone", "no_credentials"}
    kinds = [x["kind"] for x in version["outline"]]
    assert kinds[0] == "hero" and "group" in kinds and len(kinds) >= 4
    art = c.artifact()
    assert art.status_code == 200 and art.headers["content-type"] == "application/octet-stream"
    assert art.headers["cache-control"] == "private, no-store" and art.headers["x-content-type-options"] == "nosniff"
    assert "attachment" in art.headers["content-disposition"]
    assert hashlib.sha256(art.content).hexdigest() == version["artifact"]["sha256"] == art.headers["x-artifact-sha256"]
    assert len(art.content) == version["artifact"]["bytes"]
    export = c.artifact(kind="export")
    assert export.content == art.content  # the exact bytes that were reviewed
    html = art.content.decode()
    assert '<html lang="en">' in html and 'name="viewport"' in html and html.count("<h1") == 1
    for banned in ("$", "phone", "certified", "<script", "<form", "http://", "https://"):
        assert banned not in html.split("<body", 1)[1]
    assert "telescope" in html.lower() and "Spoke" not in html  # tailored, not one of the nine local templates


def test_compound_edit_changes_two_things_and_nothing_else(h):
    c = started(h)
    c.turn(TELESCOPE)
    v1 = c.version()
    s = c.turn("Make it midnight blue and change only the headline to Clear skies start with clear optics.")
    assert s["state"] == "ready" and s["revision"] == 2
    assert s["reply"] == "I changed the colour palette to midnight and changed the headline. Everything else is unchanged."
    v2 = c.version()
    assert v2["parent"] == v1["versionId"]
    assert {d["path"] for d in v2["diff"]} == {"theme.palette", "intro.heading"}
    a, b = v1["document"], v2["document"]
    b_check = {**b, "theme": a["theme"]}
    b_check["pages"] = [{**b["pages"][0], "sections": [dict(b["pages"][0]["sections"][0], heading=a["pages"][0]["sections"][0]["heading"])] + b["pages"][0]["sections"][1:]}]
    assert b_check == a
    assert c.version(v1["versionId"])["document"] == a  # immutable


def test_one_invalid_operation_commits_nothing(h):
    c = started(h)
    c.turn(TELESCOPE)
    head = c.head
    s = c.turn("Make it midnight blue and change only the headline to Clear skies start with clear optics. [fixture:invalid-op]")
    assert s["state"] == "failed" and s["versionId"] is None and s["headVersion"] == head and s["revision"] == 1
    assert "nothing changed" in s["reply"]
    assert c.artifact(head).status_code == 200
    assert count(h, "site_usage", "attempt>0") == 3  # create, then two attempts for the rejected edit


def test_only_scope_violation_and_constraint_violation_are_refused(h):
    c = started(h)
    c.turn(TELESCOPE)
    s = c.turn("Make it midnight blue and change only the headline to Clear skies start with clear optics. [fixture:extra]")
    assert s["state"] == "failed" and s["error"]["code"] == "scope" and s["revision"] == 1
    s = c.turn("Make it midnight blue and change only the headline to Clear skies start with clear optics. [fixture:phone]")
    assert s["state"] == "failed" and s["revision"] == 1 and s["error"]["code"] in ("scope", "constraint")


def test_questions_answer_from_the_draft_without_a_version(h):
    c = started(h)
    c.turn(TELESCOPE)
    before = count(h, "site_versions")
    s = c.turn("What services did you include?")
    assert s["state"] == "answered" and s["versionId"] is None and s["revision"] == 1
    assert "optics cleaning" in s["reply"]
    s = c.turn("Were those real customer requests?")
    assert s["state"] == "answered" and s["reply"].startswith("No.")
    s = c.turn("What evidence did you use?")
    assert "suggested copy" in s["reply"] and "None of it is verified" in s["reply"]
    assert count(h, "site_versions") == before
    msgs = c.get(f"/projects/{c.project}/messages").json()["messages"]
    answer = [m for m in msgs if m["kind"] == "answer"][-1]
    assert answer["versionId"] is None


def test_constraints_carry_into_follow_ups(h):
    c = started(h)
    c.turn(TELESCOPE)
    s = c.turn("Keep those constraints and add a FAQ")
    assert s["state"] == "ready" and "Questions before a visit" in s["reply"]
    v = c.version()
    assert {x["rule"] for x in v["constraints"]} == {"no_prices", "no_phone", "no_credentials"}
    assert [x["id"] for x in v["outline"]] == ["intro", "services", "visit", "questions", "next"]


def test_clarification_binds_the_reply_and_creates_no_version(h):
    c = started(h)
    c.turn(TELESCOPE)
    c.turn("Keep those constraints and add a FAQ")
    s = c.turn("Move the section")
    assert s["state"] == "needs_input" and s["revision"] == 2
    pending = c.get(f"/projects/{c.project}").json()["pendingClarification"]
    assert pending["messageId"] == s["replyMessageId"] and pending["question"].startswith("Which section")
    bad = c.say("Put the questions above how a visit works", reply_to="m_notthequestion")
    assert bad.status_code == 422
    s = c.turn("Put the questions above how a visit works", reply_to=pending["messageId"])
    assert s["state"] == "ready" and "reordered the sections" in s["reply"]
    assert [x["id"] for x in c.version()["outline"]][:3] == ["intro", "services", "questions"]
    assert c.get(f"/projects/{c.project}").json()["pendingClarification"] is None


class Collect(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tags, self.text = set(), []

    def handle_starttag(self, tag, attrs):
        self.tags.add(tag)

    def handle_data(self, data):
        self.text.append(data)


def test_exact_text_stays_literal_in_chat_preview_and_download(h):
    c = started(h)
    c.turn(TELESCOPE)
    exact = "<script>alert(1)</script> Tom & \"Jerry's\" 望遠鏡 🔭 </p><img src=x onerror=alert(2)>"
    r = c.edit("intro", "heading", exact)
    assert r.status_code == 202
    h.drain()
    s = c.job(r.json()["jobId"]).json()
    assert s["state"] == "ready" and s["origin"] == "direct_edit"
    assert s["reply"].startswith("Direct edit applied")
    c.head, c.revision = s["headVersion"], s["revision"]
    msgs = c.get(f"/projects/{c.project}/messages").json()["messages"]
    assert msgs[-2]["text"] == "Heading: " + exact and msgs[-2]["origin"] == "direct_edit"
    v = c.version()
    assert v["document"]["pages"][0]["sections"][0]["heading"] == exact
    assert {(x["node"], x["sourceType"]) for x in v["sources"] if x["field"] == "heading" and x["node"] == "intro"} == {("intro", "user_message")}
    parsed = Collect()
    parsed.feed(c.artifact().content.decode())
    assert exact in "".join(parsed.text)
    assert not parsed.tags & {"script", "img", "iframe", "form", "link", "object"}
    assert count(h, "site_usage", "attempt>0") == 1  # the direct edit never reached a model


def test_publish_and_no_op_are_honest(h):
    c = started(h)
    c.turn(TELESCOPE)
    s = c.turn("Publish it")
    assert s["state"] == "unsupported" and "publishing flow" in s["reply"] and s["published"] is False
    r = c.edit("intro", "heading", c.version()["document"]["pages"][0]["sections"][0]["heading"])
    h.drain()
    s = c.job(r.json()["jobId"]).json()
    assert s["state"] == "answered" and "already matches" in s["reply"] and s["revision"] == 1
    s = c.turn("Write me a poem about the moon")
    assert s["state"] == "failed" and "No live AI" in s["reply"] and s["revision"] == 1  # nothing invented


def test_restore_creates_a_new_head_without_a_model(h):
    c = started(h)
    c.turn(TELESCOPE)
    v1 = c.version()
    c.turn("Make it midnight blue and change only the headline to Clear skies start with clear optics.")
    attempts = count(h, "site_usage", "attempt>0")
    stale = c.post(f"/projects/{c.project}/restore", {"targetVersion": v1["versionId"], "expectedHead": v1["versionId"], "expectedRevision": 1})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "stale_base"
    r = c.post(f"/projects/{c.project}/restore", {"targetVersion": v1["versionId"], "expectedHead": c.head, "expectedRevision": 2})
    assert r.status_code == 201 and r.json()["revision"] == 3 and r.json()["origin"] == "restore"
    c.head, c.revision = r.json()["headVersion"], 3
    v3 = c.version()
    assert v3["restoredFrom"] == v1["versionId"] and v3["document"] == v1["document"]
    assert v3["artifact"]["sha256"] == v1["artifact"]["sha256"]
    assert count(h, "site_usage", "attempt>0") == attempts
    history = c.get(f"/projects/{c.project}/versions").json()
    assert [v["number"] for v in history["versions"]] == [3, 2, 1]


def test_create_is_only_for_an_empty_project_and_extra_pages_are_refused(h):
    c = started(h)
    s = c.turn("Design a website for a traveling telescope repair workshop [fixture:pages]")
    assert s["state"] == "failed" and s["revision"] == 0 and "one-page" in s["reply"]


def test_delete_revokes_access_and_purges_after_grace(h):
    c = started(h)
    c.turn(TELESCOPE)
    r = c.http.request("DELETE", f"/api/sites/v1/projects/{c.project}", json={"confirm": "delete", "expectedRevision": 1}, headers=c.headers())
    assert r.status_code == 202 and r.json()["status"] == "pending_purge"
    assert c.get(f"/projects/{c.project}").status_code == 404
    assert c.artifact().status_code == 404
    assert h.service.purge_expired() == 0
    h.clock.advance(8 * 86400)
    assert h.service.purge_expired() == 1
    for table in ("site_projects", "site_versions", "site_artifacts", "site_messages", "site_jobs", "site_sources"):
        assert count(h, table) == 0, table


def test_capabilities_are_truthful(h, tmp_path):
    caps = h.client().get("/capabilities").json()
    assert caps["enabled"] and caps["status"] == "Test response · No live AI" and caps["publish"] is False
    assert caps["readiness"]["provider"] == "not_applicable"
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from sites.config import SiteSettings
    from sites.router import build_router

    app = FastAPI()
    app.include_router(build_router(settings_factory=SiteSettings.from_env, verifier=h.verifier))  # env is scrubbed: mode off
    off = TestClient(app, base_url="http://127.0.0.1:8787")
    caps = off.get("/api/sites/v1/capabilities").json()
    assert not caps["enabled"] and caps["modes"] == ["local"] and "builder_off" in caps["reasons"]
    r = off.post("/api/sites/v1/projects", json={"consentVersion": "2026-12"}, headers={"Origin": "http://127.0.0.1:5174"})
    assert r.status_code in (403, 503)  # off: no origin is allowed and no service exists
