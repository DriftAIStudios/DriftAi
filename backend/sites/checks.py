"""Artifact policy. Parses the rendered bytes and refuses anything outside a small allowlist.

The renderer is trusted, but its output is still checked: a version is committed only if this passes.
"""

from __future__ import annotations

import base64
import hashlib
import re
from html.parser import HTMLParser

from .document import money, photo_slots, text_fields
from .photos import DATA_PREFIX, data_uri
from .renderer import MAX_ARTIFACT_BYTES, options


class ArtifactError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


VOID = {"meta", "input", "img"}
TAGS = {"html", "head", "meta", "title", "style", "body", "a", "header", "nav", "ul", "ol", "li", "main", "section", "div",
        "h1", "h2", "h3", "p", "footer", "figure", "figcaption", "svg", "path", "circle", "rect", "ellipse",
        "details", "summary",   # a question that opens and closes with no script
        "input", "label", "fieldset", "legend", "span",
        "img"}   # only the project's own photos, embedded in the file; see the image check below   # choices that switch a tab or add to an estimate, also with no script
GLOBAL = {"id", "class", "aria-label", "aria-labelledby", "aria-hidden"}
ATTRS = {
    "html": {"lang"}, "meta": {"charset", "name", "content", "http-equiv"}, "a": {"href"},
    "svg": {"viewbox", "focusable"}, "path": {"d"}, "circle": {"cx", "cy", "r"},
    "rect": {"x", "y", "width", "height", "rx"}, "ellipse": {"cx", "cy", "rx", "ry"},
    "input": {"type", "name", "checked"}, "label": {"for"},
    "img": {"src", "alt", "width", "height"},
}
SUM_RULE = re.compile(r"#([a-z][a-z0-9_]{0,39}):checked\{counter-increment:est (\d+)\}")
SHAPE_VALUE = re.compile(r"^[A-Za-z0-9 .,-]*$")
ID_VALUE = re.compile(r"^[a-z][a-z0-9_]{0,39}(-h)?$")
CLASS_VALUE = re.compile(r"^[a-z0-9 -]+$")
META_NAMES = {"viewport", "description", "generator"}


class _Audit(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.stack: list[str] = []
        self.ids: list[str] = []
        self.hrefs: list[str] = []
        self.labelled: list[str] = []
        self.inputs = 0
        self.images: list[dict] = []
        self.prices: list[str] = []     # the text of every element that shows a price, exactly as a browser would read it
        self._price_depth = 0
        self.headings: list[int] = []
        self.text: list[str] = []
        self.style: list[str] = []
        self.title: list[str] = []
        self.meta: list[dict] = []
        self.lang = ""
        self.counts: dict[str, int] = {}

    def fail(self, code: str, message: str):
        raise ArtifactError(code, message)

    def handle_starttag(self, tag, attrs):
        if tag not in TAGS:
            self.fail("forbidden_element", f"The page contains a <{tag}> element.")
        self.counts[tag] = self.counts.get(tag, 0) + 1
        allowed = GLOBAL | ATTRS.get(tag, set())
        seen = {}
        for name, value in attrs:
            value = value or ""
            if name not in allowed or name.startswith("on") or name in seen:
                self.fail("forbidden_attribute", f"The page contains a “{name}” attribute on <{tag}>.")
            seen[name] = value
            if name == "id":
                if not ID_VALUE.match(value):
                    self.fail("bad_id", "The page contains an unexpected id.")
                self.ids.append(value)
            elif name == "class" and not CLASS_VALUE.match(value):
                self.fail("bad_class", "The page contains an unexpected class.")
            elif name == "class" and value in ("price", "amt"):
                self.prices.append("")
                self._price_depth = len(self.stack) + 1
            elif name == "href":
                if not value.startswith("#") or not ID_VALUE.match(value[1:]):
                    self.fail("forbidden_url", "The page links somewhere other than its own sections.")
                self.hrefs.append(value[1:])
            elif name in ("aria-labelledby", "for"):
                self.labelled.append(value)
            elif name == "aria-hidden" and value != "true":
                self.fail("forbidden_attribute", "The page hides something in an unexpected way.")
            elif tag == "input" and ((name == "type" and value not in ("radio", "checkbox")) or (name == "name" and not ID_VALUE.match(value))
                                     or (name == "checked" and value)):
                self.fail("forbidden_input", "The page contains a field that is not a simple choice.")
            elif tag in ("path", "circle", "rect", "ellipse", "svg") and name not in GLOBAL and not SHAPE_VALUE.match(value):
                self.fail("bad_shape", "The page contains unexpected artwork data.")
        if tag == "input":   # a choice only: it has no value, belongs to no form and sends nothing anywhere
            if seen.get("type") not in ("radio", "checkbox") or "id" not in seen:
                self.fail("forbidden_input", "The page contains a field that is not a simple choice.")
            self.inputs += 1
        if tag == "img":     # a picture comes from inside the file or not at all
            if not seen.get("src", "").startswith(DATA_PREFIX) or set(seen) != {"src", "alt", "width", "height"}:
                self.fail("forbidden_image", "The page contains a picture that is not one of the draft's own photos.")
            self.images.append(seen)
        if tag == "html":
            self.lang = seen.get("lang", "")
        if tag == "meta":
            if "http-equiv" in seen and seen["http-equiv"].lower() != "content-security-policy":
                self.fail("forbidden_meta", "The page contains a redirect or other active meta tag.")
            if "name" in seen and seen["name"] not in META_NAMES:
                self.fail("forbidden_meta", "The page contains an unexpected meta tag.")
            self.meta.append(seen)
        if tag in ("h1", "h2", "h3"):
            self.headings.append(int(tag[1]))
        if tag not in VOID:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if not self.stack or self.stack[-1] != tag:
            self.fail("unbalanced_markup", "The page markup is not well formed.")
        self.stack.pop()
        if len(self.stack) < self._price_depth:
            self._price_depth = 0

    def handle_data(self, data):
        where = self.stack[-1] if self.stack else ""
        if self._price_depth:
            self.prices[-1] += data
        if where == "style":
            self.style.append(data)
        elif where == "title":
            self.title.append(data)
            self.text.append(data)
        else:
            self.text.append(data)

    def handle_comment(self, data):
        self.fail("forbidden_comment", "The page contains a comment.")

    def handle_pi(self, data):
        self.fail("forbidden_markup", "The page contains a processing instruction.")

    def unknown_decl(self, data):
        self.fail("forbidden_markup", "The page contains an unexpected declaration.")


def check_artifact(data: bytes, doc: dict, photos: dict | None = None) -> dict:
    """Return a verification report or raise ArtifactError. `doc` is the validated document the bytes claim to show.

    `photos` is what the renderer was given: id -> {"body", "alt", "width", "height"}. The size limit applies to the
    markup; embedded photos are counted separately and must be exactly those photos.
    """
    photos = photos or {}
    wanted = []
    for _node, photo_id in photo_slots(doc):
        if photo_id not in photos:
            raise ArtifactError("image_mismatch", "The page shows a photo that is not in the draft.")
        p = photos[photo_id]
        wanted.append({"src": data_uri(p["body"]), "alt": p["alt"], "width": str(p["width"]), "height": str(p["height"])})
    embedded = sum(len(w["src"]) for w in wanted)
    if not data or len(data) - embedded > MAX_ARTIFACT_BYTES:
        raise ArtifactError("artifact_size", "The page is empty or too large.")
    try:
        html = data.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ArtifactError("artifact_encoding", "The page is not valid UTF-8.") from exc
    if not html.startswith("<!doctype html>\n"):
        raise ArtifactError("missing_doctype", "The page has no HTML doctype.")
    audit = _Audit()
    audit.feed(html)
    audit.close()
    if audit.stack:
        raise ArtifactError("unbalanced_markup", "The page markup is not well formed.")
    if audit.lang != "en":
        raise ArtifactError("missing_language", "The page does not declare its language.")
    if audit.counts.get("h1") != 1:
        raise ArtifactError("heading_rule", "The page must have exactly one main heading.")
    if any(b - a > 1 for a, b in zip(audit.headings, audit.headings[1:])) or audit.headings[0] != 1:
        raise ArtifactError("heading_order", "The page headings skip a level.")
    if audit.counts.get("title") != 1 or not "".join(audit.title).strip():
        raise ArtifactError("missing_title", "The page has no title.")
    if audit.counts.get("style") != 1 or audit.counts.get("main") != 1:
        raise ArtifactError("structure", "The page structure is not what the renderer produces.")
    if len(set(audit.ids)) != len(audit.ids):
        raise ArtifactError("duplicate_id", "The page repeats an id.")
    ids = set(audit.ids)
    for target in audit.hrefs + audit.labelled:
        if target not in ids:
            raise ArtifactError("dangling_link", "A link on the page goes nowhere.")
    if not any(m.get("name") == "viewport" for m in audit.meta) or not any("charset" in m for m in audit.meta):
        raise ArtifactError("missing_viewport", "The page is missing its viewport or charset.")
    csp = [m.get("content", "") for m in audit.meta if m.get("http-equiv")]
    css = "".join(audit.style)
    expected = base64.b64encode(hashlib.sha256(css.encode("utf-8")).digest()).decode("ascii")
    if len(csp) != 1 or "default-src 'none'" not in csp[0] or f"'sha256-{expected}'" not in csp[0] \
            or "form-action 'none'" not in csp[0] or "base-uri 'none'" not in csp[0] or "unsafe" in csp[0] or "http" in csp[0]:
        raise ArtifactError("policy", "The page content security policy is missing or does not match its styles.")
    # Pictures: exactly the draft's photos, in order, with their owner's description, and allowed by the policy only when present.
    if audit.images != wanted:
        raise ArtifactError("image_mismatch", "A picture on the page is not the photo in the draft.")
    if ("img-src" in csp[0]) != bool(wanted) or (wanted and "img-src data:" not in [part.strip() for part in csp[0].split(";")]):
        raise ArtifactError("policy", "The page allows pictures it does not have, or has pictures it does not allow.")
    if re.search(r"url\(|@import|expression\(|javascript:|https?:", css, re.I):
        raise ArtifactError("forbidden_css", "The page styles load or run something.")
    # The only arithmetic on the page is the estimator's, and it must be exactly the amounts in the document.
    if sorted((node, int(amount)) for node, amount in SUM_RULE.findall(css)) != sorted(options(doc)) or css.count("counter-increment:est") != len(options(doc)):
        raise ArtifactError("estimate_mismatch", "The page adds up amounts that are not in the draft.")
    # Prices are short, so "appears somewhere on the page" is not enough for them: each one is compared exactly, in order.
    expected = []
    for s in doc["pages"][0]["sections"]:
        expected += [" ".join(i["price"].split()) for i in s.get("items", ()) if "price" in i]
        expected += [money(s["currency"], o["amount"]) if o["amount"] else "Included" for g in s.get("groups", ()) for o in g["options"]]
    if [" ".join(p.split()) for p in audit.prices] != expected:
        raise ArtifactError("price_mismatch", "A price on the page is not the one in the draft.")
    # Every string the document holds must come back from a real parser exactly as written.
    seen = " ".join(" ".join(audit.text).split())
    seen_attr = " ".join(" ".join(m.get("content", "") for m in audit.meta).split())
    page_id = doc["pages"][0]["id"]
    for node_id, field, text in text_fields(doc):
        if node_id == page_id and field == "label":
            continue  # rendered as the navigation's accessible name
        hay = seen_attr if node_id == page_id and field == "description" else seen
        for line in text.split("\n"):
            if line.strip() and " ".join(line.split()) not in hay:
                raise ArtifactError("text_mismatch", f"The text of “{node_id}.{field}” did not survive rendering unchanged.")
    return {
        "ok": True, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
        "headings": len(audit.headings), "links": len(audit.hrefs), "ids": len(ids),
        "checks": ["size", "utf8", "doctype", "allowlist", "language", "headings", "title", "anchors", "viewport", "csp", "css", "estimate", "prices", "images", "text"],
        "choices": audit.inputs, "photos": len(wanted), "photoBytes": embedded,
    }
