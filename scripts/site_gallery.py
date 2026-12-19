#!/usr/bin/env python3
"""Render a few hand-written sample sites, to see the range of looks the builder can produce.

    python3 scripts/site_gallery.py        # writes .site-dev/gallery/*.html and prints the paths

No model and no server are involved. Each sample is an ordinary site document, like the one the model returns, put
through the same validation, renderer and page check as a real draft. The copy is illustrative, not a real business.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from sites import document  # noqa: E402
from sites.checks import check_artifact  # noqa: E402
from sites.renderer import render  # noqa: E402


def site(name, theme, title, description, sections):
    palette, display, density, corners = theme.split()
    return {"schemaVersion": 1, "name": name, "theme": {"palette": palette, "display": display, "density": density, "corners": corners},
            "pages": [{"id": "home", "label": "Main", "title": title, "description": description, "sections": sections}]}


def item(i, title, body):
    return {"id": i, "title": title, "body": body}


SAMPLES = {
    "plants": site("Fernhouse", "forest serif airy round", "Fernhouse · House plants that suit your light",
                   "A plant shop that starts with the window you have, then finds the plant that will live there.", [
        {"id": "intro", "kind": "hero", "layout": "split", "art": "leaf", "heading": "Plants chosen for the light you actually have.",
         "body": "Tell us which way your window faces. We will show you what thrives there and what will sulk.",
         "link": {"label": "Find plants for your window", "target": "light"}},
        {"id": "light", "kind": "group", "layout": "cards", "heading": "Start with the window", "items": [
            item("north", "North and shaded rooms", "Ferns, pothos and cast iron plants. Slow growers that forgive a missed watering."),
            item("east", "Soft morning sun", "Calatheas, peace lilies and most of the plants people call fussy. They are not, here."),
            item("south", "Bright all day", "Succulents, citrus and fiddle leaf figs. Give them the sill and step back.")]},
        {"id": "care", "kind": "text", "layout": "wide", "heading": "A care card with every plant",
         "body": "One card, written for that plant in your kind of room. How much water, how often, and what a thirsty leaf looks like.\nNo app and no schedule to keep. Read it once and put it in the pot."},
        {"id": "repot", "kind": "group", "layout": "steps", "heading": "Repotting while you wait", "items": [
            item("bring", "Bring the plant", "Pot and all. We check the roots before anything else."),
            item("choose", "Choose a pot", "One size up is almost always right. We will say so if it is not."),
            item("take_home", "Take it home", "Fresh soil, watered in, and a note on when to water next.")]},
        {"id": "questions", "kind": "faq", "heading": "Asked at the counter", "items": [
            item("pets", "Which plants are safe around cats and dogs?", "Ask and we will walk you to that shelf. It is labelled, and it is bigger than people expect."),
            item("dying", "Can you save a plant that is struggling?", "Often, yes. Bring it in and we will tell you honestly whether it is worth the effort.")]},
        {"id": "visit", "kind": "cta", "heading": "Come and stand in the light.", "body": "The shop is arranged by window, so you can see what bright and shaded really look like.",
         "link": {"label": "See how the shop is laid out", "target": "light"}}]),

    "accounts": site("Ledger & Lane", "ink mono compact square", "Ledger & Lane · Bookkeeping for sole traders",
                     "Bookkeeping for people who work alone and would rather not think about bookkeeping.", [
        {"id": "intro", "kind": "hero", "layout": "editorial", "art": "book", "heading": "Your books, kept. Your evenings, back.",
         "body": "Bookkeeping for sole traders. You send receipts as they happen and the records stay current without you.",
         "link": {"label": "See what is included", "target": "included"}},
        {"id": "included", "kind": "group", "layout": "rows", "heading": "What is included", "items": [
            item("records", "Records kept current", "Receipts and invoices entered as they arrive, so the picture is never months old."),
            item("review", "A plain-words review", "A short written summary of where the money went and what looks unusual."),
            item("yearend", "Year-end handover", "A tidy file your accountant can use without ringing you for missing pieces.")]},
        {"id": "how", "kind": "group", "layout": "steps", "heading": "How it works", "items": [
            item("send", "Send as you go", "A photo of a receipt is enough. No forms and no categories to choose."),
            item("we_file", "We file and reconcile", "Each item is matched to your bank lines and anything odd is flagged."),
            item("you_read", "You read one page", "The review tells you what changed. Reply with questions in your own words.")]},
        {"id": "not", "kind": "text", "layout": "narrow", "heading": "What this is not",
         "body": "This is bookkeeping, not tax advice. You keep your accountant, and they get cleaner records to work from."},
        {"id": "start", "kind": "contact", "heading": "Starting is a conversation",
         "body": "Tell us what you do and roughly how many receipts a week you produce. You will hear back with what the service would look like for you."}]),

    "surf": site("Low Tide Surf School", "ocean sans regular round", "Low Tide Surf School · First lessons on small waves",
                 "Beginner surf lessons on small, forgiving waves, with one coach for every few learners.", [
        {"id": "intro", "kind": "hero", "layout": "centered", "art": "wave", "heading": "Stand up on your first morning.",
         "body": "Small waves, soft boards and a coach close enough to hear. You do not need to have surfed before.",
         "link": {"label": "See how a first lesson goes", "target": "lesson"}},
        {"id": "lesson", "kind": "group", "layout": "steps", "heading": "Your first lesson", "items": [
            item("sand", "On the sand", "The pop-up, practised dry until it stops feeling strange."),
            item("white", "In the white water", "Knee-deep, with a push from your coach when the wave is right."),
            item("ride", "Your own waves", "You pick them and paddle for them. We shout advice.")]},
        {"id": "kit", "kind": "gallery", "heading": "What we bring", "items": [
            {"id": "boards", "art": "wave", "caption": "Soft boards sized to you, so a fall is only a splash."},
            {"id": "sun", "art": "sunrise", "caption": "Early starts, when the water is calm and the beach is empty."},
            {"id": "cove", "art": "peak", "caption": "A sheltered cove that keeps the waves small."}]},
        {"id": "who", "kind": "text", "layout": "columns", "heading": "Who it suits",
         "body": "Adults and children who can swim and are comfortable in the sea. Nervous is fine. Most people are.\nIf you surfed years ago and want the feeling back, the same lesson works. You will simply skip ahead."},
        {"id": "ask", "kind": "faq", "heading": "Before you come", "items": [
            item("swim", "How well do I need to swim?", "Well enough to be relaxed in waist-deep water. You will never be out of your depth in a first lesson."),
            item("cold", "Will I be cold?", "Wetsuits are part of the lesson. Most people are surprised by how warm they stay.")]},
        {"id": "go", "kind": "cta", "heading": "Small waves are the fun ones.", "body": "See what the first morning involves, then decide.",
         "link": {"label": "Read through a first lesson", "target": "lesson"}}]),

    "ramen": site("Ember Ramen", "ember sans regular soft", "Ember Ramen · Late bowls, slow broth",
                  "A small late-night ramen counter with a short menu and a broth that takes all day.", [
        {"id": "intro", "kind": "hero", "layout": "split", "art": "cup", "heading": "One broth. All day. Served late.",
         "body": "A counter with a few seats and a short menu. The broth starts in the morning so it is ready when you are.",
         "link": {"label": "Read the menu", "target": "menu"}},
        {"id": "menu", "kind": "group", "layout": "rows", "heading": "The menu", "items": [
            item("classic", "The house bowl", "Pork broth, thin noodles, soft egg and spring onion. The reason the counter exists."),
            item("fire", "The hot one", "The same bowl with a chilli oil made in-house. It builds slowly."),
            item("green", "The green bowl", "A mushroom and kelp broth with greens. No meat, and not an afterthought.")]},
        {"id": "broth", "kind": "text", "layout": "columns", "heading": "Why only one broth",
         "body": "A good broth wants most of a day and all of your attention. Making three means making three worse ones.\nSo there is one, and everything on the menu is built on it or beside it."},
        {"id": "seat", "kind": "cta", "heading": "Pull up a stool.", "body": "No bookings. The counter seats a handful, and if it is full the wait is short.",
         "link": {"label": "See what is in the bowls", "target": "menu"}}]),

    "bakery": site("Saltmarsh Bakehouse", "sand serif regular soft", "Saltmarsh Bakehouse · Bread at seven, cakes to order",
                   "A small bakehouse that sells out of bread by lunch and makes celebration cakes to order.", [
        {"id": "intro", "kind": "hero", "layout": "split", "art": "sunrise", "heading": "Out of the oven at seven. Gone by one.",
         "body": "Three breads every morning and whatever the season hands us. Cakes are made to order, so you can price yours below before you ask.",
         "link": {"label": "Price a cake", "target": "cake"}},
        {"id": "today", "kind": "strip", "heading": "On the counter", "items": [
            {"id": "w1", "title": "Country sourdough"}, {"id": "w2", "title": "Seeded rye"}, {"id": "w3", "title": "Cardamom buns"},
            {"id": "w4", "title": "Morning rolls"}, {"id": "w5", "title": "Brown butter biscuits"}]},
        {"id": "counter", "kind": "menu", "heading": "The counter", "items": [
            {"id": "sourdough", "title": "Country sourdough", "body": "Two days in the making, with a crust that sings when it cools.", "price": "$9"},
            {"id": "rye", "title": "Seeded rye", "body": "Dense, dark and good for a week. Slices thin.", "price": "$8"},
            {"id": "buns", "title": "Cardamom buns", "body": "Knotted by hand and glazed while they are still warm.", "price": "$4"},
            {"id": "rolls", "title": "Morning rolls", "body": "Soft, floury and sold by the half dozen.", "price": "$6"},
            {"id": "biscuits", "title": "Brown butter biscuits", "body": "A tin of twelve. They rarely make it home.", "price": "$12"},
            {"id": "coffee", "title": "Filter coffee", "body": "One roast, changed monthly, poured while you wait for your loaf.", "price": "$3"}]},
        {"id": "cake", "kind": "estimator", "heading": "Price a celebration cake", "currency": "usd",
         "body": "Pick a size and a finish. The total updates as you choose, and it is the price you will be quoted.",
         "groups": [
            {"id": "size", "title": "How many people?", "mode": "one", "options": [
                {"id": "six", "title": "Serves 6 to 8", "amount": 60}, {"id": "twelve", "title": "Serves 12 to 16", "amount": 95},
                {"id": "thirty", "title": "Serves 30, two tiers", "amount": 180}]},
            {"id": "sponge", "title": "Which sponge?", "mode": "one", "options": [
                {"id": "vanilla", "title": "Vanilla and jam", "amount": 0}, {"id": "lemon", "title": "Lemon and elderflower", "amount": 10},
                {"id": "choc", "title": "Dark chocolate", "amount": 15}]},
            {"id": "finish", "title": "Anything extra?", "mode": "any", "options": [
                {"id": "flowers", "title": "Fresh flowers", "amount": 25}, {"id": "message", "title": "Piped message", "amount": 5},
                {"id": "delivery", "title": "Local delivery", "amount": 20}]}],
         "total": "Your cake", "note": "Cakes need four days of notice. Tell us the date when you ask.",
         "link": {"label": "Ask about this cake", "target": "find"}},
        {"id": "how", "kind": "group", "layout": "tabs", "heading": "How ordering works", "items": [
            item("bread", "Bread", "No orders for bread. Come early, especially on Saturdays, and bring your own bag if you can."),
            item("cakes", "Cakes", "Price it above, then tell us the date and the name for the message. We confirm by the next morning."),
            item("events", "Events", "For a table of pastries or a tower of buns, describe the event and the numbers and we will suggest what works.")]},
        {"id": "ask", "kind": "faq", "heading": "Asked at the till", "items": [
            item("left", "What happens to bread that is left?", "There is rarely any. What remains at closing goes out half price in the last hour."),
            item("allergy", "Can you bake without nuts?", "The kitchen uses nuts every day, so nothing here can be promised free of them.")]},
        {"id": "find", "kind": "contact", "heading": "Come by",
         "body": "The bakehouse is on the harbour road, next to the chandlery. Look for the queue.\nFor cakes, leave a note at the counter with your date and the total from the calculator."}]),
}


def main() -> int:
    out = ROOT / ".site-dev" / "gallery"
    out.mkdir(parents=True, exist_ok=True)
    for key, raw in SAMPLES.items():
        doc = document.validate_document(raw)
        data = render(doc)
        report = check_artifact(data, doc)
        (out / f"{key}.html").write_bytes(data)
        theme = doc["theme"]
        print(f"{out / (key + '.html')}  {report['bytes']:>6} bytes  {theme['palette']} · {theme['display']} · {theme['density']} · {theme['corners']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
