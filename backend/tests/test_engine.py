"""The engine against a second, literal copy of the specification."""

import random
import time
from math import ceil, sqrt

import pytest

from engine import _grid, _Shop, compare, simulate
from models import Inputs
from templates import TEMPLATES

EXAMPLE = dict(monthly_rent=3600, hourly_wage=18, shift_hours=8, capacity_per_worker=65, avg_price=5.5, unit_cost=1.15, baseline_daily_demand=140,
               baseline_price=4.5, price_elasticity=1.65, daily_ad_spend=60, ad_sensitivity=4.5)


def spec(x: dict, avg_price: float) -> dict:
    fixed = x["monthly_rent"] / 30
    demand = max(0, round(x["baseline_daily_demand"] * ((avg_price / x["baseline_price"]) ** (-x["price_elasticity"])) + x["ad_sensitivity"] * sqrt(x["daily_ad_spend"])))
    workers = max(1, ceil(demand / x["capacity_per_worker"]))
    labor = workers * x["hourly_wage"] * x["shift_hours"]
    total = fixed + labor + demand * x["unit_cost"] + x["daily_ad_spend"]
    net = round(round(avg_price * demand, 2) - total, 2)
    return {"demand": demand, "workers_needed": workers, "net_daily_profit": net, "monthly_net_profit": round(net * 30, 2),
            "break_even_units": ceil((fixed + labor + x["daily_ad_spend"]) / max(0.01, avg_price - x["unit_cost"]))}


def random_inputs(rng: random.Random) -> dict:
    base = round(rng.uniform(1, 90), 2)
    return dict(monthly_rent=rng.randint(0, 9000), hourly_wage=rng.randint(8, 45), shift_hours=rng.choice([4, 6, 7.5, 8]),
                capacity_per_worker=rng.randint(1, 120), avg_price=round(base * rng.uniform(0.4, 2.8), 2), unit_cost=round(base * rng.uniform(0, 0.9), 2),
                baseline_daily_demand=rng.randint(0, 600), baseline_price=base, price_elasticity=round(rng.uniform(0, 4), 2),
                daily_ad_spend=rng.randint(0, 300), ad_sensitivity=round(rng.uniform(0, 6), 2))


CASES = [EXAMPLE, *({**t["inputs"].model_dump()} for t in TEMPLATES.values()), *(random_inputs(random.Random(n)) for n in range(150))]


@pytest.mark.parametrize("x", CASES)
def test_matches_the_specification(x):
    r, want = simulate(Inputs(**x)), spec(x, x["avg_price"])
    assert {k: r[k] for k in want} == pytest.approx(want, abs=0.011)
    assert r["worker_utilization"] == round(want["demand"] / (want["workers_needed"] * x["capacity_per_worker"]), 2)
    assert r["strain_warning"] is (r["worker_utilization"] > 0.9)
    assert r["gross_margin_pct"] == pytest.approx((x["avg_price"] - x["unit_cost"]) / x["avg_price"] * 100, abs=0.051)
    shop = _Shop(Inputs(**x))
    for price, workers, raw in _grid(shop, round(x["baseline_price"] * 250)):
        assert workers == shop.at(price)[1] and abs(raw - shop.at(price)[4]) < 0.0101
    grid = [c / 100 for c in range(100, round(x["baseline_price"] * 250) + 1, 5)]
    best = max([spec(x, p)["net_daily_profit"] for p in grid] + [want["net_daily_profit"]])
    assert r["optimal_daily_profit"] == pytest.approx(best, abs=0.011)
    assert spec(x, r["optimal_price"])["net_daily_profit"] == pytest.approx(best, abs=0.011)
    assert r["drift_gap"] == pytest.approx(want["net_daily_profit"] - best, abs=0.021) and r["drift_gap"] <= 0
    assert r["next_test"]["daily_gain"] >= 0 and abs(r["next_test"]["price"] / x["avg_price"] - 1) < 0.101


def test_the_example_from_the_brief():
    r = simulate(Inputs(**EXAMPLE))
    assert (r["demand"], r["workers_needed"], r["net_daily_profit"], r["break_even_units"]) == (135, 3, -24.75, 141)
    assert r["optimal_price"] == 11.25 and "optimal_price_at_search_limit" in r["warnings"]


@pytest.mark.parametrize(("demand", "warns"), [(100, False), (101, True), (105, True), (106, False)])
def test_hiring_cliff_warning(demand, warns):
    """With 105 sales per worker, 100 + 5% is exactly full, and 101 + 5% needs someone else."""
    x = {**EXAMPLE, "avg_price": 4.5, "daily_ad_spend": 0, "capacity_per_worker": 105, "baseline_daily_demand": demand}
    assert simulate(Inputs(**x))["hiring_cliff_warning"] is warns


def test_presets_have_a_real_best_price():
    for t in TEMPLATES.values():
        r = simulate(t["inputs"])
        assert r["warnings"] == [] and r["net_daily_profit"] > 0


def test_curve_keeps_the_cliffs_the_peak_and_today():
    r = simulate(Inputs(**{**EXAMPLE, "baseline_price": 80, "avg_price": 77.77, "unit_cost": 20}))
    prices = [p["price"] for p in r["curve_points"]]
    assert prices == sorted(set(prices)) and len(prices) < 600
    assert {77.77, r["optimal_price"], *(c["price"] for c in r["labor_cliffs"])} <= set(prices)


def test_compare_is_b_minus_a():
    d = compare(Inputs(**EXAMPLE), Inputs(**{**EXAMPLE, "avg_price": 6.05}))["delta"]
    assert d == {"monthly_profit_delta": 4489.5, "daily_volume_delta": -14, "workers_delta": -1, "break_even_delta": -45, "gross_margin_delta": 1.9, "drift_gap_delta": 149.65}


def test_speed():
    """Under 50 ms, even at the highest baseline price allowed."""
    x = Inputs(**{**EXAMPLE, "baseline_price": 500, "avg_price": 500})
    best = min(_timed(x) for _ in range(5))
    assert best < 0.03


def _timed(x):
    start = time.perf_counter()
    simulate(x)
    return time.perf_counter() - start
