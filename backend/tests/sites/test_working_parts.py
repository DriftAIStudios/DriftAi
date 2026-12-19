"""Parts of a generated site that a visitor can use: a priced menu, a price estimator, tabs and a moving strip.

None of them may need a script, a form or anything fetched, and no price may appear that the user did not supply.
"""

import base64
import copy
import hashlib
import json
import re
from itertools import product
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from sites import document as D
from sites.checks import ArtifactError, check_artifact
from sites.contracts import parse_turn
from sites.providers.anthropic import provider_schema
from sites.renderer import CORNERS, FONTS, PALETTES, TAB_LIMIT, render, tones

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((ROOT / "contracts" / "BuilderTurn.schema.json").read_text())
ESTIMATOR_TURN = json.loads((ROOT / "backend" / "sites" / "fixtures" / "telescope-07-estimator.json").read_text())

PLAIN = "Design a website for a traveling telescope repair workshop."
CALCULATOR = ("Add a price calculator after the services. Optics cleaning is $40, collimation is $60 and mounts are $85. "
              "Add $15 for a visit outside town.")


def site():
    """A page that uses every working part once."""
    return {"schemaVersion": 1, "name": "Saltmarsh Bakehouse", "theme": {"palette": "sand", "display": "serif", "density": "regular", "corners": "soft"},
            "pages": [{"id": "home", "label": "Main", "title": "Saltmarsh Bakehouse", "description": "Bread in the morning and cakes to order.", "sections": [
                {"id": "intro", "kind": "hero", "layout": "split", "art": "sunrise", "heading": "Out of the oven early.", "body": "Bread first, cakes to order.",
                 "link": {"label": "Price a cake", "target": "cake"}},
                {"id": "today", "kind": "strip", "heading": "On the counter", "items": [
                    {"id": "w1", "title": "Country sourdough"}, {"id": "w2", "title": "Seeded rye"}, {"id": "w3", "title": "Cardamom buns"}]},
                {"id": "counter", "kind": "menu", "heading": "The counter", "items": [
                    {"id": "loaf", "title": "Country sourdough", "body": "Two days in the making.", "price": "$9"},
                    {"id": "buns", "title": "Cardamom buns", "body": "Knotted by hand.", "price": "$4"}]},
                {"id": "cake", "kind": "estimator", "heading": "Price a cake", "currency": "usd", "body": "Pick a size and a finish.",
                 "groups": [
                     {"id": "size", "title": "How many people?", "mode": "one", "options": [
                         {"id": "six", "title": "Serves six", "amount": 60}, {"id": "twelve", "title": "Serves twelve", "amount": 95}]},
                     {"id": "sponge", "title": "Which sponge?", "mode": "one", "options": [
                         {"id": "vanilla", "title": "Vanilla", "amount": 0}, {"id": "choc", "title": "Chocolate", "amount": 15}]},
                     {"id": "finish", "title": "Anything extra?", "mode": "any", "options": [
                         {"id": "flowers", "title": "Fresh flowers", "amount": 25}]}],
                 "total": "Your cake", "note": "Tell us the date when you ask.", "link": {"label": "Ask about this cake", "target": "find"}},
                {"id": "how", "kind": "group", "layout": "tabs", "heading": "How ordering works", "items": [
                    {"id": "bread", "title": "Bread", "body": "No orders for bread. Come early."},
                    {"id": "cakes", "title": "Cakes", "body": "Price it above, then tell us the date."}]},
                {"id": "close", "kind": "cta", "heading": "Come hungry.", "body": "The counter is the best place to decide.", "link": {"label": "See the counter", "target": "counter"}},
                {"id": "find", "kind": "contact", "heading": "Come by", "body": "On the harbour road, next to the chandlery."}]}]}


SAID = "Sourdough is $9 and buns are $4. Cakes: $60 for six, $95 for twelve, chocolate adds $15, flowers add $25."


def rehash(html: str) -> str:
    """Give tampered styles a matching policy, so the check under test is the one that has to catch them."""
    css = html[html.index("<style>") + 7:html.index("</style>")]
    digest = base64.b64encode(hashlib.sha256(css.encode()).digest()).decode()
    return re.sub(r"'sha256-[^']+'", f"'sha256-{digest}'", html)


def test_the_estimator_adds_up_in_the_stylesheet_and_nowhere_else():
    doc = D.validate_document(site())
    data = render(doc)
    report = check_artifact(data, doc)
    html = data.decode()
    assert report["ok"] and {"estimate", "prices"} <= set(report["checks"]) and report["choices"] == 5 + 2   # five options and two tabs
    for node, amount in (("six", 60), ("twelve", 95), ("choc", 15), ("flowers", 25)):
        assert f"#{node}:checked{{counter-increment:est {amount}}}" in html
    assert "#vanilla:checked" not in html and ">Included<" in html          # an option that adds nothing has no rule and no "$0"
    assert ".est{counter-reset:est;" in html and ".fig .n::after{content:counter(est)}" in html
    assert '<input type="radio" name="size" id="six" checked>' in html and '<input type="radio" name="size" id="twelve">' in html
    assert '<input type="checkbox" id="flowers">' in html                   # extras start unticked
    assert html.count(" checked>") == 3                                     # one per pick-one question, and the first tab
    for banned in ("<script", "<form", "<button", "<select", "<textarea", " value=", " action=", "onchange", "http://", "https://"):
        assert banned not in html, banned
    assert render(doc) == data


@pytest.mark.parametrize("inject,code", [
    (lambda h: rehash(h.replace("counter-increment:est 60}", "counter-increment:est 6}")), "estimate_mismatch"),
    (lambda h: rehash(h.replace("</style>", "#flowers:checked{counter-increment:est 1}\n</style>")), "estimate_mismatch"),
    (lambda h: rehash(h.replace("#choc:checked{counter-increment:est 15}\n", "")), "estimate_mismatch"),
    (lambda h: h.replace("counter-increment:est 60}", "counter-increment:est 6}"), "policy"),
    (lambda h: h.replace('<input type="checkbox" id="flowers">', '<input type="text" id="flowers">'), "forbidden_input"),
    (lambda h: h.replace('<input type="checkbox" id="flowers">', '<input type="checkbox" id="flowers" value="x">'), "forbidden_attribute"),
    (lambda h: h.replace('<input type="checkbox" id="flowers">', '<input type="checkbox">'), "forbidden_input"),
    (lambda h: h.replace('<input type="checkbox" id="flowers">', '<input type="checkbox" id="flowers" checked="yes">'), "forbidden_input"),
    (lambda h: h.replace('<label for="cakes">', '<label for="nowhere">'), "dangling_link"),
    (lambda h: h.replace('<div class="est">', '<form><div class="est">').replace("</main>", "</form></main>"), "forbidden_element"),
    (lambda h: h.replace('<div class="est">', '<div class="est"><button>Pay</button>'), "forbidden_element"),
    (lambda h: h.replace('aria-hidden="true"', 'aria-hidden="false"', 1), "forbidden_attribute"),
    (lambda h: h.replace(">$9<", ">$8<"), "price_mismatch"),            # "$9" still appears inside "$95", so only an exact check sees this
    (lambda h: h.replace('<span class="amt">$95</span>', '<span class="amt">$59</span>'), "price_mismatch"),
    (lambda h: h.replace('<span class="amt">Included</span>', '<span class="amt">$5</span>'), "price_mismatch"),
    (lambda h: h.replace('<p class="price">$4</p>', '<p class="price">$4</p><p class="price">$1</p>'), "price_mismatch"),
    (lambda h: h.replace('<p class="about">Knotted by hand.</p>', '<p class="about">Knotted by hand!</p>'), "text_mismatch"),
])
def test_the_page_check_refuses_changed_sums_and_real_form_fields(inject, code):
    doc = D.validate_document(site())
    with pytest.raises(ArtifactError) as err:
        check_artifact(inject(render(doc).decode()).encode(), doc)
    assert err.value.code == code


def test_prices_count_as_text_for_constraints_and_grounding():
    doc = D.validate_document(site())
    fields = D.text_fields(doc)
    assert ("loaf", "price", "$9") in fields and ("twelve", "amount", "$95") in fields
    assert not any(node == "vanilla" and field == "amount" for node, field, _ in fields)
    broken = {v["path"] for v in D.constraint_violations(doc, [{"rule": "no_prices", "label": "no prices"}])}
    assert {"loaf.price", "buns.price", "six.amount", "twelve.amount", "choc.amount", "flowers.amount"} <= broken
    assert D.ungrounded_claims(fields, [SAID]) == []
    missing = {c["path"] for c in D.ungrounded_claims(fields, ["A bakehouse with bread and cakes to order."])}
    assert {"loaf.price", "six.amount", "flowers.amount"} <= missing
    assert {c["path"] for c in D.ungrounded_claims(fields, [SAID.replace("$95", "$90")])} == {"twelve.amount"}   # one wrong amount is enough
    sources = {(s["node"], s["field"]): s["sourceType"] for s in D.classify_sources(doc, [("m1", SAID)])}
    assert sources[("twelve", "amount")] == "user_message" and sources[("cake", "note")] == "suggested"


@pytest.mark.parametrize("mutate,code", [
    (lambda s: s[4].update(items=s[4]["items"][:1]), "thin_tabs"),
    (lambda s: s[3]["groups"][0].update(options=s[3]["groups"][0]["options"][:1]), "thin_choice"),
    (lambda s: s[3]["groups"][1]["options"][0].update(id="six"), "duplicate_id"),
    (lambda s: s[3]["groups"][0].update(id="cake"), "duplicate_id"),
    (lambda s: s[3]["link"].update(target="cake"), "dangling_link"),
    (lambda s: s[3]["groups"][0]["options"][0].update(amount=100_000), "invalid_document"),
    (lambda s: s[3]["groups"][0]["options"][0].update(amount=-5), "invalid_document"),
    (lambda s: s[3]["groups"][0]["options"][0].update(amount=59.5), "invalid_document"),
    (lambda s: s[3]["groups"][0]["options"][0].update(amount="60"), "invalid_document"),
    (lambda s: s[3].update(currency="btc"), "invalid_document"),
    (lambda s: s[3]["groups"].extend(copy.deepcopy(s[3]["groups"])), "invalid_document"),
    (lambda s: s[3]["groups"][0].update(mode="many"), "invalid_document"),
    (lambda s: s[1].update(items=s[1]["items"][:2]), "invalid_document"),
    (lambda s: s[2]["items"][0].update(price="<b>$9</b>" * 5), "invalid_document"),
    (lambda s: s[3]["groups"][0]["options"][0].update(style="x"), "invalid_document"),
])
def test_document_rules_for_working_parts(mutate, code):
    d = site()
    mutate(d["pages"][0]["sections"])
    with pytest.raises(D.DocumentError) as err:
        D.validate_document(d)
    assert err.value.code == code


def test_tabs_show_one_panel_and_switch_by_position():
    d = site()
    d["pages"][0]["sections"][4]["items"] = [{"id": f"tab_{n}", "title": f"Tab {n}", "body": f"Panel {n}."} for n in range(1, TAB_LIMIT + 1)]
    doc = D.validate_document(d)
    html = render(doc).decode()
    assert check_artifact(html.encode(), doc)["ok"]
    block = html[html.index('<div class="tabs">'):html.index("</section>", html.index('<div class="tabs">'))]
    assert block.count('<input type="radio" name="how"') == block.count("<label for=") == block.count('<div class="pane">') == TAB_LIMIT
    assert block.count(" checked>") == 1 and block.index(" checked>") < block.index('id="tab_2"')     # the first tab starts open
    assert block.index("<input") < block.index('class="tablist"') < block.index('class="panes"')    # the order the sibling rules rely on
    for n in range(1, TAB_LIMIT + 1):
        assert f".tabs>input:nth-of-type({n}):checked~.panes>.pane:nth-of-type({n})" in html
        assert f".tabs>input:nth-of-type({n}):focus-visible~.tablist>label:nth-of-type({n})" in html
    assert ".pane{display:none" in html and "@media print{.pane,.pane h3{display:block}" in html    # paper and no-style readers get every panel


def test_the_strip_repeats_only_for_the_eye_and_stays_out_of_the_navigation():
    doc = D.validate_document(site())
    html = render(doc).decode()
    strip = html[html.index('<section id="today"'):html.index("</section>", html.index('<section id="today"'))]
    lists = strip.count("<ul")
    assert lists % 2 == 0 and lists * 3 >= 24                                  # two equal halves, wide enough to loop without a gap
    assert strip.count('<ul aria-hidden="true">') == lists - 1 and strip.count(' id="w1"') == 1
    assert '<h2 class="vh" id="today-h">On the counter</h2>' in strip
    nav = html[html.index("<nav"):html.index("</nav>")]
    assert 'href="#today"' not in nav and 'href="#close"' not in nav and nav.count("<li>") == 4   # no strip, no closing call to action
    assert "@media (prefers-reduced-motion:reduce){.run{width:auto}" in html and ".run ul[aria-hidden]{display:none}" in html
    moving = html[html.index("@media (prefers-reduced-motion:no-preference){"):]
    assert ".run{animation:slide" in moving and "animation:slide" not in html[:html.index("@media (prefers-reduced-motion:no-preference){")]


def test_motion_is_optional_and_never_hides_the_page():
    html = render(D.validate_document(site())).decode()
    css = html[html.index("<style>"):html.index("</style>")]
    first = css.index("@media (prefers-reduced-motion:no-preference)")
    outside = css[:first]
    assert "animation:" not in outside.replace("animation:none", "") and "opacity:0" not in outside.replace("{position:absolute;opacity:0", "")
    assert "@supports (animation-timeline:view())" in css and "@media print{*{animation:none!important}" in css
    assert "(hover:hover) and (pointer:fine)" in css
    hero = re.search(r"\.s-hero h1[^{]*\{animation:(\w+) ", css).group(1)      # the first screen may slide in but is never transparent
    assert "opacity" not in re.search(r"@keyframes %s\{(.*?)\}\}" % hero, css).group(1)
    for banned in ("transition:all", "ease-in;", "ease-in}", "scale(0)"):
        assert banned not in css


def test_amounts_and_prices_change_with_small_operations():
    doc = D.validate_document(site())
    after = D.apply_operations(doc, [{"op": "setAmount", "target": "twelve", "amount": 99},
                                     {"op": "replaceText", "target": "loaf", "field": "price", "value": "$10"},
                                     {"op": "replaceText", "target": "cake", "field": "total", "value": "Your total"},
                                     {"op": "replaceText", "target": "cake", "field": "note", "value": "Ask at the counter."},
                                     {"op": "replaceText", "target": "size", "field": "title", "value": "How big?"}])
    assert {c["path"] for c in D.diff(doc, after)} == {"twelve.amount", "loaf.price", "cake.total", "cake.note", "size.title"}
    assert all(c["group"] == "text" for c in D.diff(doc, after))
    assert "#twelve:checked{counter-increment:est 99}" in render(after).decode() and check_artifact(render(after), after)["ok"]
    for bad in ({"op": "setAmount", "target": "loaf", "amount": 5}, {"op": "setAmount", "target": "cake", "amount": 5},
                {"op": "setAmount", "target": "missing", "amount": 5}, {"op": "replaceText", "target": "six", "field": "price", "value": "$1"}):
        with pytest.raises(D.DocumentError):
            D.apply_operations(doc, [bad])
    with pytest.raises(D.DocumentError) as err:   # the hero links to the estimator, so removing it alone is refused
        D.apply_operations(doc, [{"op": "removeSection", "target": "cake"}])
    assert err.value.code == "dangling_link"


def _luminance(hex_color):
    channels = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    channels = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


def _ratio(a, b):
    hi, lo = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


@pytest.mark.parametrize("name", sorted(PALETTES))
def test_new_colour_pairings_stay_readable(name):
    bg, surface, text, muted, accent, on_accent, _ = PALETTES[name]
    _, tint, _ = tones(name)
    assert _ratio(text, tint) >= 4.5 and _ratio(muted, tint) >= 4.5     # a chosen option, and the hero wash behind the lede
    assert _ratio(bg, text) >= 7                                        # the total card and the strip are the page colours swapped
    assert _ratio(muted, surface) >= 4.5 and _ratio(on_accent, accent) >= 4.5   # tab labels at rest and when chosen
    assert _ratio(muted, surface) >= 3 and _ratio(accent, tint) >= 3    # the unticked marker and the ticked one


def test_every_theme_renders_the_working_parts():
    d = site()
    seen = set()
    for palette, display, density, corners in product(PALETTES, FONTS, ("compact", "regular", "airy"), CORNERS):
        d["theme"] = {"palette": palette, "display": display, "density": density, "corners": corners}
        doc = D.validate_document(d)
        data = render(doc)
        assert check_artifact(data, doc)["ok"]
        seen.add(data)
    assert len(seen) == len(PALETTES) * 27
    assert len(max(seen, key=len)) < 64 * 1024


def test_the_contract_copies_agree_on_the_new_parts():
    validator = Draft202012Validator(SCHEMA)
    create = {"kind": "create", "document": site(), "assumptions": []}
    for turn in (create, ESTIMATOR_TURN, {"kind": "edit", "assumptions": [], "operations": [{"op": "setAmount", "target": "six", "amount": 0}]}):
        assert validator.is_valid(turn), list(validator.iter_errors(turn))[:1]
        parse_turn(turn)
    bad = copy.deepcopy(create)
    bad["document"]["pages"][0]["sections"][3]["groups"][0]["options"][0]["amount"] = 60.5
    worse = {"kind": "edit", "assumptions": [], "operations": [{"op": "setAmount", "target": "six", "amount": 100000}]}
    script = copy.deepcopy(create)
    script["document"]["pages"][0]["sections"][3]["formula"] = "a+b"
    for turn in (bad, worse, script):
        assert not validator.is_valid(turn)
        with pytest.raises(Exception):
            parse_turn(turn)
    kinds = {o["properties"]["kind"]["const"] for o in provider_schema()["$defs"]["Section"]["anyOf"]}
    assert {"menu", "strip", "estimator"} <= kinds and "Option" in provider_schema()["$defs"]


# ───────── through the whole service ─────────

def started(h):
    c = h.client()
    c.new_project()
    return c


def test_a_price_calculator_is_built_from_the_users_own_amounts(h):
    c = started(h)
    assert c.turn(PLAIN)["state"] == "ready"
    s = c.turn(CALCULATOR)
    assert s["state"] == "ready" and s["revision"] == 2 and "added “Estimate a repair”" in s["reply"]
    version = c.version()
    assert [x["kind"] for x in version["outline"]].count("estimator") == 1
    html = c.artifact().content.decode()
    for node, amount in (("job_optics", 40), ("job_collimation", 60), ("job_mounts", 85), ("out_of_town", 15)):
        assert f"#{node}:checked{{counter-increment:est {amount}}}" in html
    assert "<script" not in html and "<form" not in html
    supplied = {(x["node"], x["field"]) for x in version["sources"] if x["sourceType"] == "user_message"}
    assert {("job_optics", "amount"), ("job_collimation", "amount"), ("job_mounts", "amount"), ("out_of_town", "amount")} <= supplied
    s = c.turn("Change collimation to $70.")
    assert s["state"] == "ready" and s["revision"] == 3
    assert s["reply"] == "I changed the price of “Collimation”. Everything else is unchanged."
    assert {x["path"] for x in c.version()["diff"]} == {"job_collimation.amount"}
    assert "#job_collimation:checked{counter-increment:est 70}" in c.artifact().content.decode()


def test_an_amount_the_user_never_gave_is_refused(h):
    c = started(h)
    c.turn(PLAIN)
    s = c.turn(CALCULATOR + " [fixture:price]")
    assert s["state"] == "failed" and s["error"]["code"] == "ungrounded" and s["revision"] == 1
    assert "estimator" not in [x["kind"] for x in c.version()["outline"]]


def test_no_prices_still_means_no_prices(h):
    c = started(h)
    c.turn(PLAIN + " No prices.")
    s = c.turn("Put the repair cost calculator in. Optics cleaning is $40, collimation is $60 and mounts are $85. Add $15 for a visit outside town. "
               "This is my price calculator text.")
    assert s["state"] == "failed" and s["error"]["code"] == "constraint" and s["revision"] == 1
    s = c.turn(CALCULATOR)    # "Add a price calculator" lifts the rule in the user's own words
    assert s["state"] == "ready" and s["revision"] == 2
