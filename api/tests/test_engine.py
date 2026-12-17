"""The Python and browser engines must agree, and the numbers must make sense."""

import itertools
import json
import random
import subprocess
from pathlib import Path

import pytest

from engine import ADS, PRICES, RANGES, S, SCENARIOS, _steps, evaluate, simulate

WEB = Path(__file__).parents[2] / "web"
WAGES = _steps(RANGES["wage"])


@pytest.fixture(scope="module")
def pairs(tmp_path_factory):
    rng = random.Random(7)
    cases = [(s, {"price": rng.choice(PRICES), "adSpend": rng.choice(ADS), "wage": rng.choice(WAGES)}) for s in SCENARIOS for _ in range(60)]
    corners = itertools.product(*[(r["min"], r["max"]) for r in (RANGES["price"], RANGES["adSpend"], RANGES["wage"])])
    cases += [(s, {"price": p, "adSpend": a, "wage": w}) for (p, a, w) in corners for s in SCENARIOS]
    bundle = tmp_path_factory.mktemp("parity") / "parity.mjs"
    subprocess.run(["npx", "rolldown", str(Path(__file__).with_name("parity.ts")), "-o", str(bundle)], cwd=WEB, check=True, capture_output=True)
    out = subprocess.run(["node", str(bundle), json.dumps(cases)], check=True, capture_output=True, text=True).stdout
    return list(zip(cases, json.loads(out), strict=True))


def close(a, b):
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(close(a[k], b[k]) for k in a)
    if isinstance(a, list):
        return len(a) == len(b) and all(map(close, a, b))
    return a == b if isinstance(a, str) or a is None or b is None else abs(a - b) < 0.011


def test_engines_agree(pairs):
    for (scenario, levers), web, in pairs:
        assert close(simulate(scenario, levers), web["sim"]), (scenario, levers)


def test_rule_coach_never_makes_things_worse(pairs):
    for (scenario, levers), web in pairs:
        coach = web["coach"]
        assert coach["nextMove"]["expectedProfit"] == pytest.approx(evaluate(scenario, coach["nextMove"]["levers"])["profit"], abs=0.011)
        if coach["category"] != "At the Peak":
            assert coach["nextMove"]["expectedProfit"] > web["sim"]["profit"], (scenario, levers, coach)


def test_cliff_is_one_whole_shift():
    lv = {"price": 5, "adSpend": 40, "wage": 18}
    for c in simulate("cafe", lv)["cliffs"]:
        below, above = evaluate("cafe", {**lv, "price": c["price"] - 0.005}), evaluate("cafe", {**lv, "price": c["price"] + 0.005})
        assert below["baristas"] == above["baristas"] + 1
        assert above["cups"] == above["baristas"] * S["cupsPerBarista"]
        assert 130 < c["drop"] < S["shiftHours"] * lv["wage"]


def test_gap_is_never_positive_and_peak_is_best():
    for s in SCENARIOS:
        r = simulate(s, SCENARIOS[s]["defaults"])
        assert r["driftGap"] < 0
        at_peak = simulate(s, {**r["levers"], "price": r["optimal"]["price"]})
        assert at_peak["driftGap"] == 0 and at_peak["optimal"] == r["optimal"]
