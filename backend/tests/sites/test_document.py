"""Document rules, renderer and artifact policy, offline."""

import copy
import json
from html.parser import HTMLParser
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator
from pydantic import ValidationError

from sites import document as D
from sites.checks import ArtifactError, check_artifact
from sites.contracts import parse_turn
from sites.providers.anthropic import provider_schema
from sites.renderer import PALETTES, render

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((ROOT / "contracts" / "BuilderTurn.schema.json").read_text())
EXAMPLES = [json.loads(p.read_text()) for p in sorted((ROOT / "contracts" / "examples").glob("*.json"))]
CREATE = EXAMPLES[0]


def doc():
    return D.validate_document(copy.deepcopy(CREATE["document"]))


def test_pydantic_contract_matches_json_schema_on_examples_and_invalid_turns():
    validator = Draft202012Validator(SCHEMA)
    for turn in EXAMPLES:
        assert validator.is_valid(turn)
        parse_turn(turn)
    original, answer = EXAMPLES[0], EXAMPLES[2]
    bad = [dict(original, published=True), dict(answer, versionId="x"), dict(original, document=dict(original["document"], pages=[])),
           {"kind": "edit", "operations": [], "assumptions": []}, {"kind": "edit", "operations": [{"op": "publish"}], "assumptions": []},
           {"kind": "edit", "operations": [{"op": "removeSection", "target": "../path"}], "assumptions": []},
           {"kind": "answer", "answer": "   ", "evidence": []}, {"kind": "create", "document": {"html": "<div>"}, "assumptions": []},
           {"kind": "unsupported", "reason": "paid_upgrade"}]
    for item in bad:
        assert not validator.is_valid(item)
        with pytest.raises(ValidationError):
            parse_turn(item)


def test_provider_schema_uses_only_the_supported_subset():
    text = json.dumps(provider_schema(SCHEMA))
    for keyword in ('"oneOf"', '"minLength"', '"maxLength"', '"maxItems"', '"$schema"'):
        assert keyword not in text
    assert '"anyOf"' in text and '"additionalProperties": false' in text
    assert all(v in (0, 1) for v in _values(provider_schema(SCHEMA), "minItems"))


def _values(node, key):
    if isinstance(node, dict):
        for k, v in node.items():
            if k == key:
                yield v
            yield from _values(v, key)
    elif isinstance(node, list):
        for v in node:
            yield from _values(v, key)


@pytest.mark.parametrize("mutate,code", [
    (lambda d: d["pages"][0]["sections"].reverse(), "hero_rule"),
    (lambda d: d["pages"][0]["sections"][2].update(id="intro"), "duplicate_id"),
    (lambda d: d["pages"][0]["sections"][0]["link"].update(target="nowhere"), "dangling_link"),
    (lambda d: d["pages"][0]["sections"][0]["link"].update(target="intro"), "dangling_link"),
    (lambda d: d["pages"].append(copy.deepcopy(d["pages"][0])), "page_limit"),
    (lambda d: d["pages"][0]["sections"][0].update(heading="Bad \u202e text"), "unsafe_text"),
    (lambda d: d["pages"][0]["sections"][0].update(heading="Line\nbreak"), "unsafe_text"),
    (lambda d: d["pages"][0]["sections"][0].update(color="red"), "invalid_document"),
    (lambda d: d["pages"][0]["sections"][0].update(link=None), "no_next_step"),
])
def test_document_rules_reject(mutate, code):
    d = copy.deepcopy(CREATE["document"])
    mutate(d)
    with pytest.raises(D.DocumentError) as err:
        D.validate_document(d)
    assert err.value.code == code


def test_extra_pages_are_refused_not_dropped():
    d = copy.deepcopy(CREATE["document"])
    page = copy.deepcopy(d["pages"][0])
    page["id"] = "about"
    for s in page["sections"]:
        s["id"] = "about_" + s["id"]
        for i in s.get("items", ()):
            i["id"] = "about_" + i["id"]
    page["sections"][0]["link"]["target"] = "about_repairs"
    d["pages"].append(page)
    with pytest.raises(D.DocumentError) as err:
        D.validate_document(d)
    assert err.value.code == "page_limit" and "Nothing was dropped" in err.value.message


def test_edits_are_all_or_nothing_and_preserve_everything_else():
    before = doc()
    ops = EXAMPLES[1]["operations"]
    after = D.apply_operations(before, ops)
    assert after["theme"]["palette"] == "midnight"
    assert after["pages"][0]["sections"][0]["heading"] == "A better ride starts here."
    expected = copy.deepcopy(before)
    expected["theme"]["palette"] = "midnight"
    expected["pages"][0]["sections"][0]["heading"] = "A better ride starts here."
    assert after == expected
    with pytest.raises(D.DocumentError):
        D.apply_operations(before, ops + [{"op": "replaceText", "target": "ghost", "field": "heading", "value": "x"}])
    assert before == doc()  # the base was never touched


def test_insert_move_remove_and_positions():
    d = doc()
    insert = EXAMPLES[5]["operations"][0]
    after = D.apply_operations(d, [insert])
    assert [s["id"] for s in after["pages"][0]["sections"]] == ["intro", "repairs", "questions", "prepare"]
    moved = D.apply_operations(after, [{"op": "moveSection", "target": "prepare", "after": "intro"}])
    assert [s["id"] for s in moved["pages"][0]["sections"]] == ["intro", "prepare", "repairs", "questions"]
    with pytest.raises(D.DocumentError):  # an insert after null goes first, and would displace the hero
        D.apply_operations(d, [dict(insert, after=None)])
    with pytest.raises(D.DocumentError):
        D.apply_operations(d, [{"op": "removeSection", "target": "intro"}])
    with pytest.raises(D.DocumentError):
        D.apply_operations(d, [{"op": "moveSection", "target": "prepare", "after": "prepare"}])
    assert {c["path"] for c in D.diff(after, moved)} == {"sections"}


def test_only_scope_and_no_op():
    d = doc()
    both = D.apply_operations(d, EXAMPLES[1]["operations"])
    msg = "Make it midnight blue and change only the headline to A better ride starts here."
    assert D.scope_violations(msg, D.diff(d, both), both) == []
    extra = D.apply_operations(both, [{"op": "replaceText", "target": "intro", "field": "body", "value": "Something else."}])
    assert D.scope_violations(msg, D.diff(d, extra), extra) == ["intro.body"]
    assert D.scope_violations("Change only the headline to A better ride starts here.", D.diff(d, both), both) == ["theme.palette"]
    assert D.diff(d, D.apply_operations(d, [{"op": "renameSite", "name": d["name"]}])) == []


def test_constraint_ledger_carries_and_detects():
    ledger = D.merge_constraints([], "Build a site. No prices, phone numbers or invented credentials.", "m1")
    assert {c["rule"] for c in ledger} == {"no_prices", "no_phone", "no_credentials"}
    ledger = D.merge_constraints(ledger, "Keep those constraints and add a FAQ", "m2")
    assert len(ledger) == 3
    ledger2 = D.merge_constraints(ledger, "You can now add prices.", "m3")
    assert {c["rule"] for c in ledger2} == {"no_phone", "no_credentials"}
    assert D.merge_constraints(ledger, "Please don't add prices", "m4") == ledger  # a negation never lifts
    d = doc()
    d["pages"][0]["sections"][2]["body"] = "Call 555 0100 or pay $40. Fully certified."
    found = {v["rule"] for v in D.constraint_violations(d, ledger)}
    assert found == {"no_prices", "no_phone", "no_credentials"}


def test_grounding_flags_figures_contacts_and_claims_not_supplied():
    d = doc()
    d["pages"][0]["sections"][2]["body"] = "Rated five-star by 200 riders. Email hi@spoke.example."
    found = {c["kind"] for c in D.ungrounded_claims(D.text_fields(d), ["Build a site for Spoke & Spanner"])}
    assert found == {"figure", "contact", "claim"}
    assert D.ungrounded_claims(D.text_fields(d), ["Rated five-star by 200 riders. Email hi@spoke.example."]) == []
    rows = D.classify_sources(doc(), [("m1", "Build a site for Spoke & Spanner, a mobile bicycle repair service.")])
    assert {r["sourceType"] for r in rows if r["node"] == "site"} == {"user_message"}
    assert all(r["sourceType"] == "suggested" for r in rows if r["node"] == "tube")


EXACT = "<script>alert('x')</script> Tom & \"Jerry's\" 望遠鏡 🔭 </p><img src=x onerror=1>"


class Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tags, self.text = [], []

    def handle_starttag(self, tag, attrs):
        self.tags.append(tag)

    def handle_data(self, data):
        self.text.append(data)


def test_renderer_keeps_text_literal_and_runs_nothing():
    d = doc()
    d["pages"][0]["sections"][0]["heading"] = EXACT
    d["name"] = EXACT[:80]
    d = D.validate_document(d)
    data = render(d)
    report = check_artifact(data, d)
    assert report["ok"] and report["bytes"] == len(data)
    html = data.decode()
    assert "<script" not in html and "<img" not in html and "onerror=" not in html.replace("onerror=1&gt;", "")
    parsed = Text()
    parsed.feed(html)
    assert "script" not in parsed.tags and "img" not in parsed.tags
    assert EXACT in "".join(parsed.text)
    assert "http" not in html.split("<body", 1)[1]
    assert render(d) == data  # deterministic


@pytest.mark.parametrize("inject,code", [
    (lambda h: h.replace("</main>", "<script>x()</script></main>"), "forbidden_element"),
    (lambda h: h.replace('<a class="btn" href="#repairs">', '<a class="btn" href="https://evil.example">'), "forbidden_url"),
    (lambda h: h.replace("<main id=\"top\">", "<main id=\"top\" onclick=\"x()\">"), "forbidden_attribute"),
    (lambda h: h.replace("<style>", "<style>body{background:url(https://t.example/p)}"), "policy"),
    (lambda h: h.replace("</head>", '<meta http-equiv="refresh" content="0;url=https://x.example"></head>'), "forbidden_meta"),
    (lambda h: h.replace("</main>", "<form></form></main>"), "forbidden_element"),
    (lambda h: h.replace("Bike repairs at your door.", "Bike repairs at your door!"), "text_mismatch"),
    (lambda h: h.replace("</main>", "<iframe></iframe></main>"), "forbidden_element"),
])
def test_artifact_policy_rejects_tampering(inject, code):
    d = doc()
    tampered = inject(render(d).decode()).encode()
    with pytest.raises(ArtifactError) as err:
        check_artifact(tampered, d)
    assert err.value.code == code


def _luminance(hex_color):
    channels = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    channels = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


@pytest.mark.parametrize("name", sorted(PALETTES))
def test_palettes_meet_aa_contrast(name):
    bg, surface, text, muted, accent, on_accent, _ = PALETTES[name]
    for fg, back in ((text, bg), (text, surface), (muted, bg), (muted, surface), (accent, bg), (accent, surface), (on_accent, accent)):
        hi, lo = sorted((_luminance(fg), _luminance(back)), reverse=True)
        assert (hi + 0.05) / (lo + 0.05) >= 4.5, (name, fg, back)


# ───────── The look: every design choice the model can make is safe, readable and visibly different ─────────

from itertools import product  # noqa: E402

from sites.renderer import ART, CORNERS, DENSITY, FONTS, _short, tones  # noqa: E402


def _ratio(fg, back):
    hi, lo = sorted((_luminance(fg), _luminance(back)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


@pytest.mark.parametrize("name", sorted(PALETTES))
def test_text_stays_readable_on_the_alternate_band(name):
    _, _, text, muted, accent, _, _ = PALETTES[name]
    band, tint, fill = tones(name)
    for fg in (text, muted, accent):
        assert _ratio(fg, band) >= 4.5, (name, fg, band)
    assert _ratio(accent, tint) >= 3 and _ratio(accent, fill) >= 3, name   # line art on its panel and on its own fills


def test_the_contract_and_the_renderer_offer_the_same_choices():
    schema = json.loads((ROOT / "contracts" / "BuilderTurn.schema.json").read_text())
    theme = schema["$defs"]["Theme"]["properties"]
    assert set(theme["palette"]["enum"]) == set(PALETTES) and len(PALETTES) == 13
    assert set(theme["display"]["enum"]) == set(FONTS)
    assert set(theme["density"]["enum"]) == set(DENSITY) and set(theme["corners"]["enum"]) == set(CORNERS)
    arts = {tuple(node["enum"]) for node in _walk(schema) if isinstance(node, dict) and "enum" in node and "geometry" in node["enum"]}
    assert len(arts) == 1 and set(arts.pop()) == set(ART) | {"none"} and len(ART) == 12


def _walk(node):
    yield node
    for child in (node.values() if isinstance(node, dict) else node if isinstance(node, list) else ()):
        yield from _walk(child)


def test_every_theme_and_layout_renders_a_page_that_passes_the_check():
    base = doc()
    hero = base["pages"][0]["sections"][0]
    seen = set()
    arts = sorted(ART) + ["none"]
    for n, (palette, display, density, corners, layout) in enumerate(product(PALETTES, FONTS, DENSITY, CORNERS, ("split", "centered", "editorial"))):
        base["theme"] = {"palette": palette, "display": display, "density": density, "corners": corners}
        hero["layout"], hero["art"] = layout, arts[n % len(arts)]
        valid = D.validate_document(base)
        data = render(valid)
        assert check_artifact(data, valid)["ok"]
        seen.add(data)
    assert len(seen) == len(PALETTES) * 81   # no two choices collapse into the same page


def test_hero_layouts_are_different_compositions_not_one_with_a_class_changed():
    d = doc()
    hero = d["pages"][0]["sections"][0]
    hero["art"] = "leaf"
    order, headline_spans_page = {}, {}
    for layout in ("split", "centered", "editorial"):
        hero["layout"] = layout
        html = render(D.validate_document(d)).decode()
        section = html[html.index('class="s-hero'):html.index("</section>")]
        order[layout] = sorted(("panel", "h1", "lede"), key=lambda part: section.index({"panel": 'class="panel"', "h1": "<h1", "lede": 'class="lede"'}[part]))
        headline_spans_page[layout] = '<div class="wrap"><h1' in section
    assert order["split"] == ["h1", "lede", "panel"] and not headline_spans_page["split"]       # words beside the picture
    assert order["centered"] == ["panel", "h1", "lede"]                                         # emblem above the words
    assert order["editorial"] == ["h1", "lede", "panel"] and headline_spans_page["editorial"]   # headline across the page
    hero["art"] = "none"
    assert 'class="panel"' not in render(D.validate_document(d)).decode()


def test_questions_open_without_a_script():
    d = doc()
    d["pages"][0]["sections"].append({"id": "asked", "kind": "faq", "heading": "Asked often", "items": [
        {"id": "q_one", "title": "Do you come to me?", "body": "Yes. That is the point."}]})
    valid = D.validate_document(d)
    html = render(valid).decode()
    assert "<details><summary><h3>Do you come to me?</h3></summary>" in html and "<script" not in html
    assert check_artifact(html.encode(), valid)["ok"]


@pytest.mark.parametrize("heading, label", [
    ("Repairs", "Repairs"),
    ("Exactly twenty six letters", "Exactly twenty six letters"),
    ("Every plant leaves with a care card", "Every plant leaves with a…"),
    ("Starting, honestly, is a conversation", "Starting, honestly, is a…"),
])
def test_navigation_labels_are_cut_at_a_whole_word(heading, label):
    assert _short(heading) == label
