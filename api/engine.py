"""Drift's simulation engine. Mirrors web/src/fallbackEngine.ts; both read model.json."""

import json
import math
import os
from pathlib import Path

MODEL = json.loads(Path(os.environ.get("DRIFT_MODEL", Path(__file__).parent.parent / "model.json")).read_text())
S, RANGES, SCENARIOS = MODEL["shared"], MODEL["ranges"], MODEL["scenarios"]


def cents(x: float) -> float:
    return math.floor(x * 100 + 0.5) / 100


def _steps(r: dict) -> list[float]:
    return [cents(r["min"] + i * r["step"]) for i in range(round((r["max"] - r["min"]) / r["step"]) + 1)]


PRICES, ADS = _steps(RANGES["price"]), _steps(RANGES["adSpend"])


def ad_multiplier(ad: float) -> float:
    return 1 + S["adLiftMax"] * (1 - math.exp(-ad / S["adLiftScale"]))


def demand(price: float, ad: float) -> float:
    return max(0.0, S["baseDemand"] - S["demandSlope"] * price) * ad_multiplier(ad)


def staff_for(cups: int) -> int:
    return max(1, math.ceil(cups / S["cupsPerBarista"]))


def day_profit(cups: int, staff: int, lv: dict, unit_cost: float) -> float:
    return cups * (lv["price"] - unit_cost) - staff * S["shiftHours"] * lv["wage"] - lv["adSpend"] - S["fixedCost"]


def evaluate(scenario: str, lv: dict, unit_cost: float | None = None) -> dict:
    unit_cost = SCENARIOS[scenario]["unitCost"] if unit_cost is None else unit_cost
    q = demand(lv["price"], lv["adSpend"])
    cups = math.floor(q + 1e-9)
    staff = staff_for(cups)
    if scenario != "runway":
        return {"profit": cents(day_profit(cups, staff, lv, unit_cost)), "cups": cups, "baristas": staff, "runway": None}

    # Prices under the fair price win regulars every day; prices over it lose them.
    r = SCENARIOS["runway"]
    growth = min(r["growthCap"], max(-r["growthCap"], r["growthPerDollar"] * (r["fairPrice"] - lv["price"])))
    cash, broke, scale = float(r["startCash"]), None, 1.0
    for day in range(1, r["days"] + 1):
        c = math.floor(q * scale + 1e-9)
        cash += day_profit(c, staff_for(c), lv, unit_cost)
        if cash < 0 and broke is None:
            broke = day
        scale = min(r["demandCap"], scale * (1 + growth))
    return {
        "profit": cents((cash - r["startCash"]) / r["days"]), "cups": cups, "baristas": staff,
        "runway": {"endCash": cents(cash), "brokeOnDay": broke, "dailyGrowth": growth},
    }


def find_cliffs(lv: dict, unit_cost: float) -> list[dict]:
    """Exact prices where demand reaches one cup more than a crew can serve."""
    m, out = ad_multiplier(lv["adSpend"]), []
    for staff in range(1, 20):
        cups = staff * S["cupsPerBarista"] + 1
        price = (S["baseDemand"] - cups / m) / S["demandSlope"]
        if price <= RANGES["price"]["min"]:
            break
        if price >= RANGES["price"]["max"]:
            continue
        at = {**lv, "price": price}
        drop = day_profit(cups - 1, staff, at, unit_cost) - day_profit(cups, staff + 1, at, unit_cost)
        out.append({"price": price, "staffBelow": staff + 1, "staffAbove": staff, "drop": cents(drop)})
    return out[::-1]


def build_curve(scenario: str, lv: dict, unit_cost: float, cliffs: list[dict]) -> list[dict]:
    pts = [{"price": p, "profit": evaluate(scenario, {**lv, "price": p}, unit_cost)["profit"]} for p in PRICES]
    # Two points at one price draw a true vertical step.
    for c in cliffs:
        at, cups = {**lv, "price": c["price"]}, c["staffAbove"] * S["cupsPerBarista"]
        pts.append({"price": c["price"], "profit": cents(day_profit(cups + 1, c["staffBelow"], at, unit_cost))})
        pts.append({"price": c["price"], "profit": cents(day_profit(cups, c["staffAbove"], at, unit_cost))})
    return sorted(pts, key=lambda p: p["price"])  # stable, so each pair stays in order


def simulate(scenario: str, lv: dict) -> dict:
    unit_cost = SCENARIOS[scenario]["unitCost"]
    now = evaluate(scenario, lv)
    optimal = None
    for price in PRICES:
        o = evaluate(scenario, {**lv, "price": price})
        if optimal is None or o["profit"] > optimal["profit"]:
            optimal = {"price": price, "profit": o["profit"], "cups": o["cups"], "baristas": o["baristas"]}
    cliffs = [] if scenario == "runway" else find_cliffs(lv, unit_cost)
    before = SCENARIOS[scenario].get("unitCostBefore")
    return {
        "scenario": scenario, "levers": lv, "profit": now["profit"], "cups": now["cups"], "baristas": now["baristas"],
        "optimal": optimal, "driftGap": cents(min(0.0, now["profit"] - optimal["profit"])),
        "curve": build_curve(scenario, lv, unit_cost, cliffs), "cliffs": cliffs,
        "curveBefore": None if before is None else build_curve(scenario, lv, before, find_cliffs(lv, before)),
        "runway": now["runway"],
    }


def best_ad(scenario: str, lv: dict) -> dict:
    """Best ad spend at the current price and wage."""
    best = {"adSpend": lv["adSpend"], "profit": evaluate(scenario, lv)["profit"]}
    for ad in ADS:
        p = evaluate(scenario, {**lv, "adSpend": ad})["profit"]
        if p > best["profit"]:
            best = {"adSpend": ad, "profit": p}
    return best
