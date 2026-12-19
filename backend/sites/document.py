"""Site document rules that a schema cannot prove: structure, bounded edits, diffs, constraints, grounding."""

from __future__ import annotations

import copy
import json
import re
import unicodedata
from typing import Any, Iterable

from pydantic import ValidationError

from .contracts import parse_document

PAGE_LIMIT = 1
MAX_DOCUMENT_BYTES = 48 * 1024
RESERVED_IDS = {"top"}
BODY_FIELDS = ("body",)  # the only fields that may carry line breaks
SECTION_TEXT = ("heading", "body", "note", "total")
CHILD_TEXT = ("title", "body", "caption", "price")
SYMBOLS = {"usd": "$", "gbp": "£", "eur": "€", "cad": "$", "aud": "$", "inr": "₹", "jpy": "¥"}


def money(currency: str, amount: int) -> str:
    """An amount as the page shows it. Whole units, no separators, so it reads the same as the running total."""
    return f"{SYMBOLS[currency]}{amount}"


def children(section: dict) -> Iterable[dict]:
    """Every addressable node inside a section: list items, and an estimator's questions with their options."""
    yield from section.get("items", ())
    for group in section.get("groups", ()):
        yield group
        yield from group["options"]


class DocumentError(ValueError):
    """A document or edit that must not be committed. `code` is safe to show."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


# ───────── text walking ─────────

def text_fields(doc: dict) -> list[tuple[str, str, str]]:
    """Every user-visible string as (node id, field, text). The site name uses node id 'site'."""
    out = [("site", "name", doc["name"])]
    for page in doc["pages"]:
        for f in ("label", "title", "description"):
            out.append((page["id"], f, page[f]))
        for s in page["sections"]:
            for f in SECTION_TEXT:
                if f in s:
                    out.append((s["id"], f, s[f]))
            if s.get("link"):
                out.append((s["id"], "label", s["link"]["label"]))
            for item in children(s):
                for f in CHILD_TEXT:
                    if f in item:
                        out.append((item["id"], f, item[f]))
                if item.get("amount"):   # a price is text too: it is checked against constraints and against what the user supplied
                    out.append((item["id"], "amount", money(s["currency"], item["amount"])))
    return out


def node_index(doc: dict) -> dict[str, dict]:
    """id -> {'type': page|section|item, 'node': ..., 'page': ..., 'section': ...}. Raises on a duplicate."""
    index: dict[str, dict] = {}

    def add(node_id: str, entry: dict) -> None:
        if node_id in index or node_id in RESERVED_IDS or node_id == "site":
            raise DocumentError("duplicate_id", f"The id “{node_id}” is used twice or is reserved.")
        index[node_id] = entry

    for page in doc["pages"]:
        add(page["id"], {"type": "page", "node": page, "page": page})
        for s in page["sections"]:
            add(s["id"], {"type": "section", "node": s, "page": page})
            for item in children(s):
                add(item["id"], {"type": "item", "node": item, "page": page, "section": s})
    return index


def photo_ids(doc: dict | None) -> list[str]:
    """The project photos a page shows, in the order they appear. Each id is listed once."""
    seen: list[str] = []
    for page in (doc or {}).get("pages", ()):
        for s in page["sections"]:
            for node in (s, *s.get("items", ())):
                if node.get("photo") and node["photo"] not in seen:
                    seen.append(node["photo"])
    return seen


def photo_slots(doc: dict) -> list[tuple[str, str]]:
    """Every place a photo is shown as (node id, photo id), in page order. A photo used twice appears twice."""
    return [(node["id"], node["photo"]) for page in doc["pages"] for s in page["sections"] for node in (s, *s.get("items", ())) if node.get("photo")]


def photo_places(doc: dict) -> list[dict]:
    """Every part of the page that can show a photo, in page order, with words a person can pick it by."""
    places = []
    for page in doc["pages"]:
        for n, s in enumerate(page["sections"]):
            if s["kind"] == "hero":
                places.append({"node": s["id"], "label": "Top of the page" if n == 0 else f"“{s['heading']}”", "photo": s.get("photo")})
            elif s["kind"] == "text":
                places.append({"node": s["id"], "label": f"Beside “{s['heading']}”", "photo": s.get("photo")})
            elif s["kind"] == "gallery":
                places.extend({"node": i["id"], "label": f"“{s['heading']}”, picture {k}", "photo": i.get("photo")} for k, i in enumerate(s["items"], 1))
    return places


def _drop_empty_photos(doc: dict) -> None:
    """A page with no photo in a slot has no "photo" key there, so pages without photos are stored exactly as before."""
    for page in doc["pages"]:
        for s in page["sections"]:
            for node in (s, *s.get("items", ())):
                if "photo" in node and not node["photo"]:
                    del node["photo"]


def check_text(node_id: str, field: str, text: str) -> None:
    for ch in text:
        cat = unicodedata.category(ch)
        if ch == "\n" and field in BODY_FIELDS:
            continue
        # Controls, lone surrogates, private use, unassigned code points, and direction overrides that can disguise text.
        if cat in ("Cc", "Cs", "Co", "Cn") or ch in "\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\u2028\u2029\ufeff":
            raise DocumentError("unsafe_text", f"“{node_id}.{field}” contains a character that cannot be published.")


def validate_document(raw: Any, *, page_limit: int = PAGE_LIMIT) -> dict:
    """Return a normalized document dict or raise DocumentError. Never repairs or drops content."""
    try:
        doc = parse_document(raw).model_dump()
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(p) for p in first["loc"])
        raise DocumentError("invalid_document", f"The page data is not valid at {where}.") from exc
    _drop_empty_photos(doc)
    if len(doc["pages"]) > page_limit:
        raise DocumentError("page_limit", f"This builder makes one-page sites for now, and this draft needs {len(doc['pages'])} pages. Nothing was dropped or saved.")
    index = node_index(doc)
    for node_id, field, text in text_fields(doc):
        check_text(node_id, field, text)
    for page in doc["pages"]:
        sections = page["sections"]
        heroes = [s for s in sections if s["kind"] == "hero"]
        if len(heroes) != 1 or sections[0]["kind"] != "hero":
            raise DocumentError("hero_rule", "Each page needs exactly one hero section, and it must come first.")
        if len(sections) < 2:
            raise DocumentError("thin_page", "A page needs at least one section after the hero.")
        for s in sections:
            if s.get("layout") == "tabs" and len(s["items"]) < 2:
                raise DocumentError("thin_tabs", f"“{s['id']}” uses tabs, which need at least two items.")
            for g in s.get("groups", ()):
                if g["mode"] == "one" and len(g["options"]) < 2:
                    raise DocumentError("thin_choice", f"“{g['id']}” asks the visitor to pick one, so it needs at least two options.")
        links = [(s["id"], s["link"]) for s in sections if s.get("link")]
        if not links:
            raise DocumentError("no_next_step", "The page needs one working next step, such as a link to a section.")
        for owner, link in links:
            target = index.get(link["target"])
            if not target or target["type"] != "section" or target["page"] is not page or link["target"] == owner:
                raise DocumentError("dangling_link", f"The link in “{owner}” does not point at another section on its page.")
    if len(json.dumps(doc, ensure_ascii=False).encode("utf-8")) > MAX_DOCUMENT_BYTES:
        raise DocumentError("document_too_large", "The page is too large to save.")
    return doc


# ───────── bounded edits ─────────

def _editable(entry: dict, field: str) -> tuple[dict, str]:
    """Map (node, field) to the dict and key that hold the text, or raise."""
    node, kind = entry["node"], entry["type"]
    if kind == "page" and field in ("label", "title", "description"):
        return node, field
    if kind == "section":
        if field in SECTION_TEXT and field in node:
            return node, field
        if field == "label" and node.get("link"):
            return node["link"], "label"
    if kind == "item" and field in CHILD_TEXT and field in node:
        return node, field
    raise DocumentError("field_not_editable", f"“{node.get('id')}” has no editable “{field}”.")


def _find_section(doc: dict, section_id: str) -> tuple[dict, int]:
    for page in doc["pages"]:
        for i, s in enumerate(page["sections"]):
            if s["id"] == section_id:
                return page, i
    raise DocumentError("unknown_target", f"There is no section “{section_id}”.")


def _position(page: dict, after: str | None) -> int:
    if after is None:
        return 0
    for i, s in enumerate(page["sections"]):
        if s["id"] == after:
            return i + 1
    raise DocumentError("invalid_position", f"“{after}” is not a section on that page.")


def apply_operations(doc: dict, operations: Iterable[dict], *, page_limit: int = PAGE_LIMIT) -> dict:
    """Apply every operation to a copy and validate the result. All or nothing."""
    draft = copy.deepcopy(doc)
    for op in operations:
        kind = op["op"]
        if kind == "renameSite":
            draft["name"] = op["name"]
        elif kind == "setTheme":
            draft["theme"] = dict(op["theme"])
        elif kind == "replaceText":
            entry = node_index(draft).get(op["target"])
            if not entry:
                raise DocumentError("unknown_target", f"There is no “{op['target']}” in this draft.")
            holder, key = _editable(entry, op["field"])
            holder[key] = op["value"]
        elif kind == "replaceArt":
            entry = node_index(draft).get(op["target"])
            if not entry or "art" not in entry["node"]:
                raise DocumentError("unknown_target", f"“{op['target']}” has no artwork to replace.")
            entry["node"]["art"] = op["art"]
        elif kind == "setPhoto":
            entry = node_index(draft).get(op["target"])
            node = entry["node"] if entry else {}
            if entry is None or not (node.get("kind") in ("hero", "text") or "art" in node):
                raise DocumentError("unknown_target", f"“{op['target']}” cannot show a photo. Photos go on the hero, a text section or a gallery item.")
            if op["photo"] == "none":
                node.pop("photo", None)
            else:
                node["photo"] = op["photo"]
        elif kind == "setAmount":
            entry = node_index(draft).get(op["target"])
            if not entry or "amount" not in entry["node"]:
                raise DocumentError("unknown_target", f"“{op['target']}” has no amount to change.")
            entry["node"]["amount"] = op["amount"]
        elif kind == "insertSection":
            page = next((p for p in draft["pages"] if p["id"] == op["page"]), None)
            if not page:
                raise DocumentError("unknown_target", f"There is no page “{op['page']}”.")
            page["sections"].insert(_position(page, op["after"]), copy.deepcopy(op["section"]))
        elif kind == "moveSection":
            page, i = _find_section(draft, op["target"])
            if op["after"] == op["target"]:
                raise DocumentError("invalid_position", "A section cannot be moved after itself.")
            section = page["sections"].pop(i)
            page["sections"].insert(_position(page, op["after"]), section)
        elif kind == "removeSection":
            page, i = _find_section(draft, op["target"])
            page["sections"].pop(i)
        else:  # the contract already rejects this; never guess
            raise DocumentError("unknown_operation", "That change is not supported.")
    return validate_document(draft, page_limit=page_limit)


# ───────── structural diff ─────────

def diff(before: dict | None, after: dict) -> list[dict]:
    """What actually changed, by stable id. Entries: {path, change, group} with group text|theme|structure|art|name."""
    if before is None:
        return [{"path": "site", "change": "created", "group": "structure"}]
    out: list[dict] = []
    if before["name"] != after["name"]:
        out.append({"path": "site.name", "change": "changed", "group": "name"})
    for key in ("palette", "display", "density", "corners"):
        if before["theme"][key] != after["theme"][key]:
            out.append({"path": f"theme.{key}", "change": "changed", "group": "theme", "to": after["theme"][key]})
    a, b = node_index(before), node_index(after)
    for node_id in a.keys() - b.keys():
        out.append({"path": node_id, "change": "removed", "group": "structure"})
    for node_id in b.keys() - a.keys():
        out.append({"path": node_id, "change": "added", "group": "structure"})
    for node_id in a.keys() & b.keys():
        x, y = a[node_id]["node"], b[node_id]["node"]
        for field in ("label", "title", "description", "heading", "body", "caption", "price", "note", "total", "amount"):
            if x.get(field) != y.get(field):
                out.append({"path": f"{node_id}.{field}", "change": "changed", "group": "text"})
        for field in ("layout", "kind", "currency", "mode"):
            if x.get(field) != y.get(field):
                out.append({"path": f"{node_id}.{field}", "change": "changed", "group": "structure"})
        if x.get("art") != y.get("art"):
            out.append({"path": f"{node_id}.art", "change": "changed", "group": "art"})
        if x.get("photo") != y.get("photo"):
            out.append({"path": f"{node_id}.photo", "change": "changed", "group": "art", "to": y.get("photo") or "none"})
        if (x.get("link") or None) != (y.get("link") or None):
            xl, yl = x.get("link") or {}, y.get("link") or {}
            if xl.get("label") != yl.get("label"):
                out.append({"path": f"{node_id}.label", "change": "changed", "group": "text"})
            if xl.get("target") != yl.get("target"):
                out.append({"path": f"{node_id}.link", "change": "changed", "group": "structure"})
    order = lambda d: [[s["id"] for s in p["sections"]] + [[i["id"] for i in children(s)] for s in p["sections"]] for p in d["pages"]]  # noqa: E731
    kept = lambda d, other: [[s["id"] for s in p["sections"] if s["id"] in other] for p in d["pages"]]  # noqa: E731
    if kept(before, b) != kept(after, a):
        out.append({"path": "sections", "change": "moved", "group": "structure"})
    elif order(before) != order(after) and not any(e["change"] in ("added", "removed") for e in out):
        out.append({"path": "items", "change": "moved", "group": "structure"})
    return sorted(out, key=lambda e: (e["group"], e["path"]))


_THEME_WORDS = re.compile(r"\b(colou?rs?|theme|palette|fonts?|typeface|dark|light|midnight|cobalt|paper|sand|plum|coral|slate|forest|butter|rose|ink|ocean|ember|blue|navy|"
                          r"purple|pink|red|green|warm|cool|serif|sans|mono|spacing|compact|airy|corners?|rounded|square)\b", re.I)
_ONLY = re.compile(r"\b(?:only|just)\s+(?:the\s+|change\s+the\s+)?(headline|heading|title|name|colou?rs?|theme|palette|font|artwork|image|picture|photo)\b", re.I)


def scope_violations(message: str, changes: list[dict], document: dict) -> list[str]:
    """Paths an edit touched that an “only the …” request did not allow."""
    match = _ONLY.search(message)
    if not match:
        return []
    word = match.group(1).lower()
    hero_ids = {p["sections"][0]["id"] for p in document["pages"]}
    theme_ok = bool(_THEME_WORDS.search(message))
    bad: list[str] = []
    for c in changes:
        group, path = c["group"], c["path"]
        if group == "theme":
            allowed = theme_ok
        elif word in ("headline", "heading", "title"):
            allowed = group == "text" and path.endswith(".heading") and (word != "headline" or path.split(".")[0] in hero_ids)
        elif word == "name":
            allowed = group == "name"
        elif word in ("artwork", "image", "picture", "photo"):
            allowed = group == "art"
        else:
            allowed = False
        if not allowed:
            bad.append(path)
    return bad


# ───────── constraint ledger ─────────

_NEGATION = re.compile(r"\b(?:no|without|never (?:include|mention|add|use|show)|(?:do not|don't|dont) (?:include|mention|add|use|show|invent))\b([^.!?\n]{0,120})", re.I)
_ALLOW = re.compile(r"\b(?:you (?:can|may)(?: now)? (?:add|include|show|mention|use)|(?:please )?(?:add|include|show)(?: the| our| my)?|allow|"
                    r"it'?s (?:ok|okay|fine) to (?:add|include|show|mention))\b([^.!?\n]{0,80})", re.I)
RULES: dict[str, dict] = {
    "no_prices": {"words": re.compile(r"\b(prices?|pricing|costs?|rates?|fees?)\b", re.I),
                  "label": "no prices",
                  "found": re.compile(r"[$£€¥₹]\s?\d|\b\d+(?:[.,]\d+)?\s?(?:usd|eur|gbp|dollars?|euros?|pounds?|bucks)\b|\b(?:from|only|just)\s+\d", re.I)},
    "no_phone": {"words": re.compile(r"\b(phone|telephone|numbers?)\b", re.I),
                 "label": "no phone numbers",
                 "found": re.compile(r"(?<![\w.])\+?\d[\d\s().-]{6,}\d(?![\w])")},
    "no_testimonials": {"words": re.compile(r"\b(testimonials?|reviews?|quotes? from)\b", re.I),
                        "label": "no testimonials or reviews",
                        "found": re.compile(r"\b(testimonials?|reviews?|rated|stars?)\b|[★☆]|[“\"][^”\"]{12,}[”\"]\s*[—–-]\s*\w", re.I)},
    "no_credentials": {"words": re.compile(r"\b(credentials?|certifications?|certificates?|awards?|accreditations?|licen[sc]es?)\b", re.I),
                       "label": "no invented credentials",
                       "found": re.compile(r"\b(certified|certification|licen[sc]ed|accredited|award[- ]winning|awards?|insured|qualified)\b", re.I)},
    "no_email": {"words": re.compile(r"\b(e-?mails?|email addresses?)\b", re.I),
                 "label": "no email addresses",
                 "found": re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")},
    "no_address": {"words": re.compile(r"\b(address(?:es)?|locations?)\b", re.I),
                   "label": "no street addresses",
                   "found": re.compile(r"\b\d{1,5}\s+\w+(?:\s\w+)?\s(?:street|st|avenue|ave|road|rd|lane|ln|boulevard|blvd|drive|dr)\b", re.I)},
}


def extract_constraints(message: str, message_id: str) -> list[dict]:
    found: dict[str, dict] = {}
    for clause in _NEGATION.finditer(message):
        for rule, spec in RULES.items():
            if spec["words"].search(clause.group(1)):
                found[rule] = {"rule": rule, "label": spec["label"], "sourceMessage": message_id}
    return list(found.values())


def released_constraints(message: str) -> set[str]:
    """Rules the user clearly lifted in this message. A negated clause never lifts anything."""
    negated = " ".join(m.group(0) for m in _NEGATION.finditer(message))
    out: set[str] = set()
    for clause in _ALLOW.finditer(message):
        if clause.group(0) in negated:
            continue
        for rule, spec in RULES.items():
            if spec["words"].search(clause.group(1)):
                out.add(rule)
    return out


def merge_constraints(existing: list[dict], message: str, message_id: str) -> list[dict]:
    released = released_constraints(message)
    kept = {c["rule"]: c for c in existing if c["rule"] not in released}
    for c in extract_constraints(message, message_id):
        kept.setdefault(c["rule"], c)
    return sorted(kept.values(), key=lambda c: c["rule"])


def constraint_violations(doc: dict, constraints: list[dict]) -> list[dict]:
    out = []
    for c in constraints:
        spec = RULES.get(c["rule"])
        if not spec:
            continue
        for node_id, field, text in text_fields(doc):
            if spec["found"].search(text):
                out.append({"rule": c["rule"], "label": spec["label"], "path": f"{node_id}.{field}"})
    return out


# ───────── grounding ─────────

_NUMBER = re.compile(r"\d[\d.,:/-]*\d|\d")
_CONTACT = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+|\bhttps?://\S+|\bwww\.\S+|\b[\w-]+\.(?:com|net|org|io|co|shop|store|app)\b", re.I)
_CLAIM = re.compile(r"\b(award[- ]winning|awards?|certified|certification|licen[sc]ed|accredited|insured|guarantee[ds]?|money[- ]back|"
                    r"testimonials?|rated|five[- ]star|5[- ]star|#1|number one|best in|years of experience|trusted by|as seen (?:in|on)|"
                    r"same[- ]day|24/7|open (?:daily|every day))\b", re.I)


def _norm(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).lower().split())


def ungrounded_claims(fields: Iterable[tuple[str, str, str]], user_texts: list[str]) -> list[dict]:
    """Figures, contact details and credential-like promises in `fields` that no user message supplied."""
    corpus = _norm(" \n ".join(user_texts))
    out = []
    for node_id, field, text in fields:
        for pattern, kind in ((_NUMBER, "figure"), (_CONTACT, "contact"), (_CLAIM, "claim")):
            for m in pattern.finditer(text):
                if _norm(m.group(0)) not in corpus:
                    out.append({"path": f"{node_id}.{field}", "kind": kind})
                    break
    return out


def classify_sources(doc: dict, user_messages: list[tuple[str, str]]) -> list[dict]:
    """Label each visible string as supplied by a user message or as suggested copy. Never promotes a guess."""
    normalized = [(mid, _norm(text)) for mid, text in user_messages]
    rows = []
    for node_id, field, text in text_fields(doc):
        needle = _norm(text)
        source = next((mid for mid, hay in normalized if len(needle) >= 3 and needle in hay), None)
        rows.append({"node": node_id, "field": field,
                     "sourceType": "user_message" if source else "suggested",
                     "reference": source, "confidence": "supplied" if source else "suggested"})
    return rows


def outline(doc: dict) -> list[dict]:
    """Server-authored section outline for accessible selection controls."""
    return [{"id": s["id"], "kind": s["kind"], "heading": s["heading"], "page": p["id"]} for p in doc["pages"] for s in p["sections"]]
