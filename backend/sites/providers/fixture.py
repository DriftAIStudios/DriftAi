"""Deterministic test responses for loopback development and offline tests. Never a live model.

Each recording is a synthetic authoring turn keyed by a phrase in the user's message. A message with no
recording fails visibly; nothing is invented to fill the gap. Tokens such as [fixture:refusal] in the
message select explicit failures so every error path can be exercised without a network.
"""

from __future__ import annotations

import asyncio
import copy
import json
import re
from pathlib import Path

from ..config import SiteSettings
from .base import Cancellation, ProviderError, ProviderResult, RunLimits, SiteContext, Usage

HERE = Path(__file__).resolve().parent.parent / "fixtures"


def _load(name: str) -> dict:
    return json.loads((HERE / name).read_text(encoding="utf-8"))


TELESCOPE = {
    "kind": "create",
    "document": {
        "schemaVersion": 1, "name": "Telescope Repair Workshop",
        "theme": {"palette": "slate", "display": "serif", "density": "airy", "corners": "soft"},
        "pages": [{
            "id": "home", "label": "Home", "title": "Telescope Repair Workshop | A workshop that travels",
            "description": "A traveling workshop for telescopes that need cleaning, alignment or a careful look.",
            "sections": [
                {"id": "intro", "kind": "hero", "heading": "Telescope repairs that come to you.",
                 "body": "A traveling workshop for telescopes that need cleaning, alignment or a careful look. Describe what you see through the eyepiece and the visit is planned around it.",
                 "layout": "split", "art": "spark", "link": {"label": "See what the workshop repairs", "target": "services"}},
                {"id": "services", "kind": "group", "heading": "What the workshop can look at", "layout": "rows", "items": [
                    {"id": "optics", "title": "Optics cleaning", "body": "Dust, film and fingerprints on mirrors, lenses and eyepieces, handled with care."},
                    {"id": "collimation", "title": "Collimation", "body": "Bringing mirrors and lenses back into line so stars look like points again."},
                    {"id": "mounts", "title": "Mounts and tripods", "body": "Stiff axes, wobbly legs and slipping clutches on the mount that carries the telescope."},
                    {"id": "focusers", "title": "Focusers", "body": "Gritty, sticky or slipping focusers, adjusted or cleaned."}]},
                {"id": "visit", "kind": "group", "heading": "How a visit works", "layout": "steps", "items": [
                    {"id": "describe", "title": "Describe the problem", "body": "Share the telescope type and what changed. A photo of the setup helps."},
                    {"id": "plan", "title": "Plan the visit", "body": "Agree on a place with room to set the telescope up indoors."},
                    {"id": "check", "title": "Check it together", "body": "The work happens with you there, with an explanation of what was found."}]},
                {"id": "next", "kind": "cta", "heading": "Start with a description",
                 "body": "Write down what you notice when you observe. It is the best way to begin.",
                 "link": {"label": "Review the services", "target": "services"}},
            ]}],
    },
    "assumptions": ["The business name is a placeholder until you share yours.",
                    "Every service and visit step is suggested copy for you to review.",
                    "No service area, prices, phone numbers or credentials are shown."],
}

TELESCOPE_EDIT = {"kind": "edit", "assumptions": [], "operations": [
    {"op": "setTheme", "theme": {"palette": "midnight", "display": "serif", "density": "airy", "corners": "soft"}},
    {"op": "replaceText", "target": "intro", "field": "heading", "value": "Clear skies start with clear optics."}]}

TELESCOPE_FAQ = {"kind": "edit", "assumptions": ["The answers are suggested copy and keep the earlier restrictions."], "operations": [
    {"op": "insertSection", "page": "home", "after": "visit", "section": {
        "id": "questions", "kind": "faq", "heading": "Questions before a visit", "items": [
            {"id": "travel", "title": "Where does the workshop travel?", "body": "Ask about your area when you get in touch. The service area is not listed yet."},
            {"id": "ready", "title": "What should I have ready?", "body": "The telescope, its eyepieces and any accessories you normally use with it."},
            {"id": "kinds", "title": "Which telescopes can be looked at?", "body": "Describe yours first, including its type and mount, so the visit can be planned."}]}}]}

RECORDINGS: list[tuple[tuple[str, ...], dict]] = [
    (("telescope",), TELESCOPE),
    (("spoke", "spanner"), _load("spoke-01-create.json")),
    (("clear optics",), TELESCOPE_EDIT),
    (("better ride",), _load("spoke-02-edit.json")),
    (("add a faq",), TELESCOPE_FAQ),
    (("price calculator",), _load("telescope-07-estimator.json")),
    (("collimation to",), {"kind": "edit", "assumptions": [], "operations": [{"op": "setAmount", "target": "job_collimation", "amount": 70}]}),
    (("add a questions",), _load("spoke-06-insert.json")),
    (("what evidence",), {"kind": "answer", "evidence": ["intro", "services", "visit"],
                          "answer": "You supplied the kind of business and three restrictions: no prices, no phone numbers and no invented credentials. "
                                    "The services and visit steps are suggested copy that I wrote from that description. None of it is verified."}),
    (("real customer",), {"kind": "answer", "evidence": ["services"],
                          "answer": "No. The listed services are suggestions based on the kind of business you described. None came from customer requests or reviews."}),
    (("what services", "telescope"), {"kind": "answer", "evidence": ["optics", "collimation", "mounts", "focusers"],
                                      "answer": "Four suggested services: optics cleaning, collimation, mounts and tripods, and focusers."}),
    (("what services",), _load("spoke-03-answer.json")),
    (("move the section",), {"kind": "clarify", "question": "Which section should move, and where should it go?"}),
    (("questions above",), {"kind": "edit", "assumptions": [], "operations": [{"op": "moveSection", "target": "questions", "after": "services"}]}),
    (("book an appointment", "send emails"), _load("spoke-05-unsupported.json")),
]


def _photo_turn(text: str, payload: dict) -> dict | None:
    """Stand-in replies about photos. Which photos exist is only known at run time, so these are built, not recorded."""
    doc, photos = payload.get("currentDocument"), payload.get("photos") or []
    if doc is None or "photo" not in text.split() and "photos" not in text.split():
        return None
    sections = doc["pages"][0]["sections"]
    hero = sections[0]
    if any(word in text.split() for word in ("off", "without")):
        slots = [node["id"] for s in sections for node in (s, *s.get("items", ())) if node.get("photo")]
        wanted = [hero["id"]] if ("top" in text.split() and hero.get("photo")) else slots
        if not wanted:
            return {"kind": "answer", "evidence": [], "answer": "There is no photo on the page to take off."}
        return {"kind": "edit", "assumptions": [], "operations": [{"op": "setPhoto", "target": t, "photo": "none"} for t in wanted]}
    if not photos:
        return {"kind": "answer", "evidence": [], "answer": "This draft has no photos yet. Add one with Photos, next to the message box, then ask again."}
    if "gallery" in text.split():
        taken = {s["id"] for s in sections} | {i["id"] for s in sections for i in s.get("items", ())}
        if "photo_gallery" in taken:
            return {"kind": "answer", "evidence": ["photo_gallery"], "answer": "The page already has a photo gallery."}
        items = [{"id": f"shot_{n + 1}", "art": "none", "caption": p["description"], "photo": p["id"]} for n, p in enumerate(photos[:6])]
        return {"kind": "edit", "assumptions": ["The captions are your own descriptions of the photos."], "operations": [
            {"op": "insertSection", "page": doc["pages"][0]["id"], "after": sections[1]["id"],
             "section": {"id": "photo_gallery", "kind": "gallery", "heading": "In pictures", "items": items}}]}
    return {"kind": "edit", "assumptions": [], "operations": [{"op": "setPhoto", "target": hero["id"], "photo": photos[0]["id"]}]}


def _norm(text: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9& ]+", " ", text.lower()).split())


class FixtureProvider:
    """Only constructible in a configuration that passed the fixture safety checks."""

    name = "fixture"

    def __init__(self, settings: SiteSettings):
        if settings.mode != "fixture" or not settings.fixture_local_only or settings.hosted or not settings.accepting():
            raise RuntimeError("the fixture provider runs only in an acknowledged loopback test configuration")
        self._flaky: set[str] = set()

    def lookup(self, message: str, has_document: bool, context: str = "") -> dict | None:
        """The first key must be in the message. Later keys may also come from the project data, such as the site's name."""
        text, about = _norm(message), _norm(context)
        for keys, turn in RECORDINGS:
            if keys[0] in text and all(k in text or k in about for k in keys[1:]) and (turn["kind"] == "create") != has_document:
                return copy.deepcopy(turn)
        return None

    async def propose(self, *, context: SiteContext, limits: RunLimits, abort: Cancellation) -> ProviderResult:
        message = context.message
        tokens = set(re.findall(r"\[fixture:([a-z-]+)\]", message))
        usage = Usage(input_tokens=context.estimated_tokens, output_tokens=0)
        if abort.cancelled:
            raise ProviderError("cancelled", origin="fixture")
        if "slow" in tokens:  # holds until stopped or out of time, to exercise cancellation during inference
            try:
                await asyncio.wait_for(abort.wait(), timeout=limits.timeout_seconds)
            except asyncio.TimeoutError:
                raise ProviderError("timeout", billing="none", origin="fixture") from None
            raise ProviderError("cancelled", origin="fixture")
        if "flaky" in tokens and message not in self._flaky:
            self._flaky.add(message)
            raise ProviderError("overloaded", retry_after=0.05, origin="fixture")
        for token, code in (("refusal", "refusal"), ("timeout", "timeout"), ("auth", "authentication"), ("model", "model_unavailable"),
                            ("quota", "rate_limited"), ("server", "server_error")):
            if token in tokens:
                raise ProviderError(code, retry_after=0.05 if code in ProviderError.RETRYABLE else None, origin="fixture")
        if "malformed" in tokens:
            return ProviderResult(turn={"kind": "edit", "operations": "<b>not a list</b>"}, origin="fixture", request_id=None,
                                  stop_reason="end_turn", model="fixture", usage=usage)
        payload = json.loads(context.user.split("\n", 1)[1])
        turn = _photo_turn(_norm(message), payload) or self.lookup(message, context.has_document, context.user)
        if turn is None:
            raise ProviderError("no_recording", origin="fixture")
        if "invalid-op" in tokens and turn["kind"] == "edit":
            turn["operations"].append({"op": "replaceText", "target": "missing_node", "field": "heading", "value": "Never applied"})
        if "extra" in tokens and turn["kind"] == "edit":
            turn["operations"].append({"op": "replaceText", "target": "intro", "field": "body", "value": "An unrequested change."})
        if "phone" in tokens and turn["kind"] == "edit":
            turn["operations"].append({"op": "replaceText", "target": "intro", "field": "body", "value": "Call 555 0100 to book."})
        if "photo" in tokens and turn["kind"] == "edit":   # a picture that is not one of this draft's photos
            turn["operations"].append({"op": "setPhoto", "target": payload["currentDocument"]["pages"][0]["sections"][0]["id"], "photo": "photo_99"})
        if turn["kind"] == "create" and payload.get("photos"):   # a first draft opens with the first photo the user added
            turn["document"]["pages"][0]["sections"][0]["photo"] = payload["photos"][0]["id"]
        if "price" in tokens and turn["kind"] == "edit":   # an amount the user never gave
            for op in turn["operations"]:
                for group in op.get("section", {}).get("groups", ()):
                    group["options"][0]["amount"] = 999
        if "pages" in tokens and turn["kind"] == "create":
            extra = copy.deepcopy(turn["document"]["pages"][0])
            extra["id"], extra["label"] = "about", "About"
            for s in extra["sections"]:
                s["id"] = "about_" + s["id"]
                if s.get("link"):
                    s["link"]["target"] = "about_" + s["link"]["target"]
                for item in s.get("items", ()):
                    item["id"] = "about_" + item["id"]
            turn["document"]["pages"].append(extra)
        if "markup" in tokens and turn["kind"] == "create":
            turn["document"]["pages"][0]["sections"][0]["heading"] = "<script>alert('x')</script> Tom & Jerry's “Optics” 望遠鏡 🔭"
        return ProviderResult(turn=turn, origin="fixture", request_id=None, stop_reason="end_turn", model="fixture", usage=usage)
