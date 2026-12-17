"""The web app's offline engine and bots give the same answers as this backend, number for number and word for word."""

import asyncio
import json
import shutil
import subprocess
from pathlib import Path

import pytest

import bots
import templates
from engine import compare, simulate
from models import Inputs
from test_engine import CASES

SRC = Path(__file__).parents[2] / "frontend" / "src"
MESSAGES = [
    "Should I hire another barista?", "should i raise prices", "Is Instagram worth it?", "Can I survive a slow month?", "what should I do first?", "hello",
    "What if I raise my price to $6.25?", "raise prices by 10%", "cut ads by $20?", "My landlord wants rent of $4,000", "what if my supplier goes up 10%",
    "I have 3 workers, are my wages ok?", "pay $22 an hour?", "Will customers be angry about the new price?", "am I making enough profit",
]
SCRIPT = """
const { simulate, compare, TEMPLATES } = await import(process.argv[1] + '/fallbackEngine.ts')
const { BOTS, council, chat, route } = await import(process.argv[1] + '/fallbackBots.ts')
const { cases, messages } = JSON.parse(await new Response(process.stdin).text())
const ids = ['auto', ...BOTS.map(b => b.bot_id)]
console.log(JSON.stringify({
  templates: TEMPLATES, bots: BOTS, routes: messages.map(route),
  cases: cases.map((c, n) => ({
    simulate: simulate(c), compare: compare(cases[0], c), brief: council(c), briefB: council(cases[(n + 1) % cases.length], c),
    chats: messages.map((m, k) => chat(ids[(n + k) % ids.length], m, c)),
  })),
}))
"""


@pytest.mark.skipif(not shutil.which("node") or not SRC.exists(), reason="needs Node 22.18 or newer and the frontend folder")
def test_offline_engine_and_bots_match(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "none")
    run = subprocess.run(["node", "--input-type=module", "-e", SCRIPT, str(SRC)], input=json.dumps({"cases": CASES, "messages": MESSAGES}),
                         capture_output=True, text=True, timeout=120)
    assert run.returncode == 0, run.stderr
    js = json.loads(run.stdout)
    assert js["templates"] == templates.listing() and js["bots"] == bots.registry() and js["routes"] == [bots.route(m) for m in MESSAGES]
    ids, inputs = ["auto", *bots.BOTS], [Inputs(**c) for c in CASES]

    async def board(a, b=None):
        return (await bots.council(a, b))[0].model_dump()

    for n, (x, got) in enumerate(zip(inputs, js["cases"], strict=True)):
        assert got["simulate"] == simulate(x), CASES[n]
        assert got["compare"] == compare(inputs[0], x)
        assert got["brief"] == asyncio.run(board(x)), CASES[n]
        assert got["briefB"] == asyncio.run(board(inputs[(n + 1) % len(inputs)], x)), CASES[n]
        for k, message in enumerate(MESSAGES):
            want = asyncio.run(bots.chat(ids[(n + k) % len(ids)], message, x))[0].model_dump()
            assert got["chats"][k] == want, (message, CASES[n])
