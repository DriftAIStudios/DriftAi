"""One job from claim to terminal state: plan, apply, render, check, commit. The provider's turn is untrusted throughout."""

from __future__ import annotations

import asyncio
import logging
import random
import re
from typing import Any

from pydantic import ValidationError

from . import document as D
from .checks import ArtifactError, check_artifact
from .context import build_context
from .contracts import parse_turn
from .providers.base import Cancellation, ProviderError, RunLimits, WebsiteProvider
from .renderer import render
from .repository import StorageError
from .service import MAX_PROVIDER_ATTEMPTS, JobStop, SiteService

log = logging.getLogger("drift.sites.worker")
# Provider mode refuses to start without SITE_MAX_OUTPUT_TOKENS, so this default only ever reaches the fixture.
FIXTURE_OUTPUT_TOKENS = 8000

UNSUPPORTED = {
    "scope": "That is outside what this website builder can do. I can change the page's text, sections, colours and layout.",
    "external_action": "I can't publish, send, book or connect anything from here. Publication needs a separate, approved publishing flow, "
                       "which is not available yet. You can export this version as an HTML file.",
    "insufficient_permission": "That needs a permission this project does not have.",
    "unsafe_request": "I can't help with that request.",
}
PROVIDER_FAILURES = {
    "refusal": "The model declined this request, so nothing changed. Try rewording it.",
    "output_limit": "The draft was cut off before it finished, so nothing changed. Try asking for a smaller change.",
    "authentication": "The website builder could not reach its model. Nothing changed and you were not charged for a draft.",
    "permission": "The website builder could not reach its model. Nothing changed.",
    "billing": "The website builder could not reach its model. Nothing changed.",
    "model_unavailable": "The configured model is not available. Nothing changed.",
    "unexpected_model": "A different model answered than the one this builder uses, so the result was discarded. Nothing changed.",
    "invalid_request": "The request to the model was rejected. Nothing changed.",
    "request_too_large": "This project is too large to send in one request. Nothing changed.",
    "no_recording": "Test mode has no recorded response for that message, so nothing changed. No live AI is connected.",
}
# Narrow, deterministic routes that never need a model.
DIRECT = [
    # An instruction to publish, not copy that mentions publishing ("we publish books" must reach the model).
    (re.compile(r"^\s*(please\s+|now\s+|ok(ay)?,?\s+|can you\s+|could you\s+)*(publish|deploy|launch)(\s+(it|this|that|the (site|page|website|draft)|my (site|page|website)))?(\s+(now|live|online|please))*\s*[.!?]*\s*$"
                r"|\b(go live|put (it|this) online|make (it|this) live|(publish|deploy|launch) (it|this|the (site|page|website)|my (site|page|website)))\b", re.I),
     "unsupported", "external_action"),
    (re.compile(r"^\s*(how (do|can) i )?(download|export|save) (it|this|the (site|page|draft|file))\b", re.I), "answered",
     "Use Export HTML in the preview to download this exact version. The file is the same one you are previewing."),
]


def _describe(changes: list[dict], doc: dict) -> str:
    if changes and changes[0]["change"] == "created":
        page = doc["pages"][0]
        names = ", ".join(s["heading"] for s in page["sections"][1:4])
        return f"I drafted {doc['name']}: a one-page site with {len(page['sections'])} sections, including {names}."
    parts: list[str] = []
    theme = [c for c in changes if c["group"] == "theme"]
    if theme:
        palette = next((c.get("to") for c in theme if c["path"] == "theme.palette"), None)
        parts.append(f"changed the colour palette to {palette}" if palette and len(theme) == 1 else "changed the theme")
    index = {s["id"]: s for p in doc["pages"] for s in p["sections"]}
    named = {c["id"]: c.get("title") for p in doc["pages"] for s in p["sections"] for c in D.children(s) if c.get("title")}
    hero = doc["pages"][0]["sections"][0]["id"]
    inside = {c["id"]: s["heading"] for p in doc["pages"] for s in p["sections"] for c in D.children(s)}
    for c in changes:
        node, _, field = c["path"].partition(".")
        if c["group"] == "name":
            parts.append(f"renamed the site to {doc['name']}")
        elif c["group"] == "text":
            word = "price" if field in ("amount", "price") else field
            what = ("the headline" if (node == hero and field == "heading") else f"the {word} of “{index[node]['heading']}”" if node in index
                    else f"the {word} of “{named[node]}”" if node in named else f"the {word} of {node}")
            parts.append(f"changed {what}")
        elif c["group"] == "art" and field == "photo":
            where = "the top of the page" if node == hero else f"“{index[node]['heading']}”" if node in index else f"“{inside[node]}”" if node in inside else node
            parts.append(f"took the photo off {where}" if c.get("to") == "none" else f"put your photo on {where}")
        elif c["group"] == "art":
            parts.append(f"changed the artwork in {node}")
        elif c["change"] == "added" and node in index:
            parts.append(f"added “{index[node]['heading']}”")
        elif c["change"] == "removed":
            parts.append(f"removed {node}")
        elif c["path"] == "sections":
            parts.append("reordered the sections")
    seen: list[str] = []
    for p in parts:
        if p not in seen:
            seen.append(p)
    if not seen:  # a change this summary has no words for, such as a new list item or a different layout
        seen.append("updated the page")
    text = "I " + (", ".join(seen[:-1]) + " and " + seen[-1] if len(seen) > 1 else seen[0]) + "."
    return text + " Everything else is unchanged."


def _stopped(abort: Cancellation) -> JobStop:
    """Why the run was interrupted: the lease was lost, time ran out, or the user pressed Stop."""
    if abort.reason == "lost":
        return JobStop("lost")
    if abort.reason == "deadline":
        return JobStop("failed", "deadline_exceeded", "That took too long, so I stopped. Your last version is unchanged.")
    return JobStop("cancelled")


class Rejected(Exception):
    """The model's turn cannot be committed. `feedback` goes back to the model on a second attempt."""

    def __init__(self, code: str, feedback: str, reply: str):
        super().__init__(code)
        self.code, self.feedback, self.reply = code, feedback, reply


class Orchestrator:
    def __init__(self, service: SiteService, provider: WebsiteProvider | None, *, sleep=asyncio.sleep):
        self.service, self.provider, self.sleep = service, provider, sleep

    def _check(self, job: dict) -> None:
        state = self.service.peek(job)
        if state == "cancel":
            raise JobStop("cancelled")
        if state == "lost":
            raise JobStop("lost")
        if state == "deadline":
            raise JobStop("failed", "deadline_exceeded", "That took too long, so I stopped. Your last version is unchanged.")

    def _stage(self, job: dict, stage: str) -> None:
        result = self.service.advance(job, stage)
        if result == "cancel":
            raise JobStop("cancelled")
        if result == "lost":
            raise JobStop("lost")

    async def run(self, job: dict, abort: Cancellation) -> str:
        try:
            return await self._run(job, abort)
        except JobStop as stop:
            if stop.state == "lost":
                return "lost"
            if stop.state == "cancelled":
                return self.service.finish(job, "cancelled")
            if stop.state == "conflict":
                return self.service.finish(job, "conflict", reply="This draft changed somewhere else while I was working, so I did not apply this change.",
                                           kind="failure", origin="system",
                                           error={"code": "stale_base", "retryable": False, "message": "This draft changed in another tab. Review the latest version first."})
            return self.service.finish(job, "failed", reply=stop.message or "I could not finish that. Your last version is unchanged.", kind="failure",
                                       origin="system", error={"code": stop.code or "failed", "retryable": True, "message": "The request could not be completed."})
        except StorageError:
            raise  # the lease expires and the job is picked up again once storage is back
        except Exception as exc:  # a defect must end this one job, never the worker; the message may hold user text, so only the type is logged
            log.error("job crashed job=%s error=%s", job["job_id"], type(exc).__name__)
            return self.service.finish(job, "failed", reply="Something went wrong on our side, so nothing changed. Your last version is unchanged.",
                                       kind="failure", origin="system",
                                       error={"code": "internal_error", "retryable": False, "message": "The request could not be completed."})

    async def _run(self, job: dict, abort: Cancellation) -> str:
        loaded = self.service.load(job)
        if job["kind"] == "literal_edit":
            if "place" in job["payload"]:
                op = {"op": "setPhoto", "target": job["payload"]["place"]["node"], "photo": job["payload"]["place"]["photo"]}
            else:
                edit = job["payload"]["edit"]
                op = {"op": "replaceText", "target": edit["node"], "field": edit["field"], "value": edit["text"]}
            try:
                return self._commit_edit(job, loaded, [op], [], "direct_edit", message_text="")
            except Rejected as r:
                return self.service.finish(job, "failed", reply=r.reply, kind="failure", origin="direct_edit",
                                           error={"code": r.code, "retryable": False, "message": r.reply})
        text = loaded["message"]["text"]
        for pattern, state, value in DIRECT:
            if pattern.search(text):
                if state == "unsupported":
                    return self.service.finish(job, "unsupported", reply=UNSUPPORTED[value], kind="unsupported", origin="system")
                if loaded["document"] is not None:
                    return self.service.finish(job, "answered", reply=value, kind="answer", origin="system")
        if self.provider is None:
            raise JobStop("failed", "provider_unavailable", "The website builder has no model configured. Nothing changed.")
        feedback = None
        while True:
            self._check(job)
            context = build_context(loaded, max_tokens=self.service.settings.max_context_tokens, feedback=feedback)
            if context is None:
                raise JobStop("failed", "context_too_large", "This project has grown too large for one request. Export it and start a new project.")
            remaining = (job["deadline"] - self.service.clock()).total_seconds()
            if remaining < 2:
                raise JobStop("failed", "deadline_exceeded", "That took too long, so I stopped. Your last version is unchanged.")
            attempt = self.service.begin_attempt(job)
            limits = RunLimits(max_output_tokens=self.service.settings.max_output_tokens or FIXTURE_OUTPUT_TOKENS, timeout_seconds=max(1.0, remaining - 1))
            try:
                result = await self.provider.propose(context=context, limits=limits, abort=abort)
            except ProviderError as err:
                settle = {"none": "released", "billed": "settled", "unknown": "reconcile"}[err.billing]
                self.service.settle_attempt(job, attempt, state=settle, input_tokens=err.usage.input_tokens, output_tokens=err.usage.output_tokens,
                                            request_id=err.request_id)
                log.info("provider attempt failed job=%s attempt=%s code=%s", job["job_id"], attempt, err.code)
                if err.code == "cancelled" or abort.cancelled:
                    raise _stopped(abort)
                if err.retryable and attempt < MAX_PROVIDER_ATTEMPTS:
                    delay = min(err.retry_after if err.retry_after is not None else 1.0 + random.random(), 20.0)
                    if (job["deadline"] - self.service.clock()).total_seconds() > delay + 5:
                        waiting = self.service.schedule_retry(job, delay)
                        if waiting != "ok":
                            raise JobStop("lost" if waiting == "lost" else "cancelled")
                        await self._wait(delay, abort)
                        self._stage(job, "planning")
                        continue
                reply = PROVIDER_FAILURES.get(err.code, "The model did not finish, so nothing changed. Your last version is unchanged.")
                return self.service.finish(job, "failed", reply=reply, kind="failure", origin=result_origin(self.provider),
                                           error={"code": err.code, "retryable": err.retryable, "message": reply})
            self.service.settle_attempt(job, attempt, state="settled", input_tokens=result.usage.input_tokens,
                                        output_tokens=result.usage.output_tokens, request_id=result.request_id)
            if abort.cancelled:
                raise _stopped(abort)  # a late answer never beats a stop
            try:
                return self._apply(job, loaded, result.turn, result.origin)
            except Rejected as r:
                log.info("turn rejected job=%s attempt=%s code=%s", job["job_id"], attempt, r.code)
                if attempt < MAX_PROVIDER_ATTEMPTS and (job["deadline"] - self.service.clock()).total_seconds() > 10:
                    feedback = r.feedback
                    continue
                return self.service.finish(job, "failed", reply=r.reply, kind="failure", origin=result.origin,
                                           error={"code": r.code, "retryable": False, "message": r.reply})

    async def _wait(self, delay: float, abort: Cancellation) -> None:
        try:
            await asyncio.wait_for(abort.wait(), timeout=delay)
        except asyncio.TimeoutError:
            return
        raise _stopped(abort)

    def _apply(self, job: dict, loaded: dict, raw: Any, origin: str) -> str:
        try:
            turn = parse_turn(raw).model_dump()
        except ValidationError:
            raise Rejected("invalid_turn", "The turn did not match the schema.", "The model's answer was not a valid change, so nothing changed.") from None
        kind = turn["kind"]
        doc = loaded["document"]
        if kind == "unsupported":
            return self.service.finish(job, "unsupported", reply=UNSUPPORTED[turn["reason"]], kind="unsupported", origin=origin)
        if kind == "clarify":
            return self.service.finish(job, "needs_input", reply=turn["question"], kind="clarify", origin=origin,
                                       detail={"pendingRequest": loaded["message"]["id"]})
        if kind == "answer":
            if doc is None:
                raise Rejected("answer_without_draft", "There is no document yet; answer kinds need one.", "There is no draft to answer from yet.")
            index = D.node_index(doc)
            missing = [e for e in turn["evidence"] if e not in index]
            if missing:
                raise Rejected("bad_evidence", f"Evidence ids {missing} do not exist. Cite only ids in currentDocument.",
                               "The answer cited parts of the page that do not exist, so I did not show it.")
            return self.service.finish(job, "answered", reply=turn["answer"], kind="answer", origin=origin,
                                       detail={"evidence": [{"id": e, "type": index[e]["type"], "text": index[e]["node"].get("heading") or index[e]["node"].get("title")
                                                             or index[e]["node"].get("label")} for e in turn["evidence"]]})
        if kind == "create":
            if doc is not None:
                return self.service.finish(job, "unsupported", kind="unsupported", origin=origin,
                                           reply="This project already has a draft. Start a new project for a different website.")
            return self._commit(job, loaded, None, turn["document"], turn["assumptions"], origin)
        if doc is None:
            raise Rejected("edit_without_draft", "There is no document yet; return a create turn.", "There is no draft to edit yet.")
        return self._commit_edit(job, loaded, turn["operations"], turn["assumptions"], origin, message_text=loaded["message"]["text"])

    def _commit_edit(self, job: dict, loaded: dict, operations: list[dict], assumptions: list[str], origin: str, message_text: str) -> str:
        doc = loaded["document"]
        try:
            after = D.apply_operations(doc, operations)
        except D.DocumentError as e:
            raise Rejected(e.code, f"An operation failed: {e.message} Apply nothing else.", f"I couldn't apply that change, so nothing changed. {e.message}") from None
        changes = D.diff(doc, after)
        if not changes:
            return self.service.finish(job, "answered", reply="That already matches the current draft, so nothing changed.", kind="answer", origin=origin)
        extra = D.scope_violations(message_text, changes, after) if message_text else []
        if extra:
            raise Rejected("scope", f"The request limited the change, but the turn also changed {extra}. Return only the requested change.",
                           "The proposed change touched more than you asked for, so I did not apply it.")
        return self._commit(job, loaded, doc, after, assumptions, origin, changes=changes)

    def _commit(self, job: dict, loaded: dict, before: dict | None, doc: Any, assumptions: list[str], origin: str, changes: list[dict] | None = None) -> str:
        try:
            doc = D.validate_document(doc)
        except D.DocumentError as e:
            raise Rejected(e.code, e.message, f"The proposed page did not pass its checks, so nothing changed. {e.message}") from None
        message = loaded["message"]
        constraints = loaded["constraints"] if origin == "direct_edit" else D.merge_constraints(loaded["constraints"], message["text"], message["id"])
        violations = D.constraint_violations(doc, constraints)
        if violations:
            v = violations[0]
            raise Rejected("constraint", f"The page breaks the constraint '{v['label']}' at {v['path']}.",
                           f"The proposed page broke your rule “{v['label']}”, so I did not apply it.")
        # A page may only show this draft's own photos, and a removed photo cannot be placed anywhere new.
        library = {p["id"]: p for p in loaded.get("photos", ())}
        shown, already = D.photo_ids(doc), set(D.photo_ids(before))
        for photo_id in shown:
            if photo_id not in library or (photo_id not in already and not library[photo_id]["active"]):
                raise Rejected("unknown_photo", f"There is no photo “{photo_id}”. Use only the ids listed under photos, or none.",
                               "The proposed page used a photo that is not in this draft, so nothing changed.")
        if origin != "direct_edit":
            # What the user typed to describe a photo is theirs, like a message.
            texts = [t for _, t in loaded["user_messages"]] + [p["alt"] for p in library.values()]
            # Only new or changed text is checked; unchanged text passed this check when it was first committed.
            prior = set(D.text_fields(before)) if before else set()
            claims = D.ungrounded_claims([f for f in D.text_fields(doc) if f not in prior], texts)
            if claims:
                raise Rejected("ungrounded", f"Remove figures, contact details or credential claims the user did not supply (at {claims[0]['path']}).",
                               "The proposed page included a figure, contact detail or claim you did not supply, so I did not apply it.")
        changes = changes or D.diff(before, doc)
        self._check(job)
        self._stage(job, "rendering")
        pictures = self.service.photo_bodies(job, shown)
        if set(pictures) != set(shown):
            raise JobStop("failed", "photo_missing", "A photo on this page is no longer available, so nothing changed.")
        artifact = render(doc, pictures)
        self._check(job)
        self._stage(job, "validating")
        try:
            report = check_artifact(artifact, doc, pictures)
        except ArtifactError as e:
            raise JobStop("failed", e.code, "The page failed its safety checks, so nothing changed.") from None
        sources = D.classify_sources(doc, loaded["user_messages"])
        if origin == "direct_edit":
            edited = {(c["path"].split(".")[0], c["path"].split(".")[1]) for c in changes if c["group"] == "text"}
            prior = {(s["node"], s["field"]): s for s in loaded["sources"]}
            sources = [dict(s, sourceType="user_message", confidence="supplied", reference=job["message_id"]) if (s["node"], s["field"]) in edited
                       else dict(s, **({"sourceType": prior[(s["node"], s["field"])]["sourceType"]} if (s["node"], s["field"]) in prior else {}))
                       for s in sources]
        reply = "Direct edit applied: " + _describe(changes, doc)[2:] if origin == "direct_edit" else _describe(changes, doc)
        if before is None and constraints:
            reply += " Kept your rules: " + ", ".join(c["label"] for c in constraints) + "."
        if before is None and assumptions:
            reply += " Suggested copy is marked for your review."
        state = self.service.commit_version(job, document=doc, changes=changes, constraints=constraints, assumptions=assumptions,
                                            artifact=artifact, report=report, reply=reply, origin=origin, sources=sources,
                                            photos={k: v["body"] for k, v in pictures.items()})
        if state == "ready" and not self.service.verify_committed(job["job_id"]):
            log.error("committed version failed readback job=%s", job["job_id"])
        return state


def result_origin(provider: WebsiteProvider | None) -> str:
    return "fixture" if provider is not None and provider.name == "fixture" else "provider"
