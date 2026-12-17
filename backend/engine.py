"""Drift's financial engine. Plain arithmetic only: no AI, no database, no network."""

from decimal import Decimal, ROUND_HALF_EVEN
from math import ceil, sqrt

from models import Inputs

PRICE_STEP_CENTS = 5
MAX_SWEEP_POINTS = 400
MAX_CURVE_POINTS = 400
MAX_CLIFFS = 60
AD_SATURATION_FACTOR = 3.0


def round_half_even(value: float, digits: int = 0) -> float | int:
    """Decimal-exact banker's rounding (ROUND_HALF_EVEN) matching frontend fallbackEngine.ts."""
    quant = Decimal("1") if digits == 0 else Decimal("1." + "0" * digits)
    rounded = Decimal(str(value)).quantize(quant, rounding=ROUND_HALF_EVEN)
    if digits == 0:
        return int(rounded)
    out = float(rounded)
    return 0.0 if out == 0 else out


class _Shop:
    """The parts of the inputs that do not change with price, worked out once per request."""

    def __init__(self, i: Inputs):
        self.i = i
        self.fixed = i.monthly_rent / 30
        self.shift = i.hourly_wage * i.shift_hours
        raw_ad_demand = i.ad_sensitivity * sqrt(i.daily_ad_spend)
        # Guard zero baseline demand & extreme ad spend saturation
        if i.baseline_daily_demand <= 0:
            self.ad_demand = 0.0
        else:
            self.ad_demand = min(raw_ad_demand, i.baseline_daily_demand * AD_SATURATION_FACTOR)
        self.combined_base = i.baseline_daily_demand + self.ad_demand

    def at(self, price: float) -> tuple[int, int, float, float, float]:
        """(demand, workers, revenue, total cost, net profit) for one day at this price."""
        i = self.i
        if self.combined_base <= 0:
            demand = 0
        else:
            price_factor = (price / i.baseline_price) ** -i.price_elasticity
            demand = max(0, int(round_half_even(self.combined_base * price_factor, 0)))
        workers = max(1, -(-demand // i.capacity_per_worker))
        cost = self.fixed + workers * self.shift + demand * i.unit_cost + i.daily_ad_spend
        revenue = float(round_half_even(price * demand, 2))
        return demand, workers, revenue, cost, float(round_half_even(revenue - cost, 2))


def _sweep_bounds(i: Inputs) -> tuple[int, int, int]:
    """Adaptive price sweep bounds relative to baseline_price, capped at ~400 points."""
    lo_price = max(0.5, min(i.avg_price, i.baseline_price * 0.5))
    hi_price = max(i.avg_price, i.baseline_price * 2.5)
    lo_c = max(PRICE_STEP_CENTS, int(round_half_even(lo_price * 100, 0)))
    hi_c = max(lo_c + PRICE_STEP_CENTS, int(round_half_even(hi_price * 100, 0)))
    span_c = hi_c - lo_c
    raw_step = ceil(span_c / MAX_SWEEP_POINTS)
    step_c = max(PRICE_STEP_CENTS, ceil(raw_step / PRICE_STEP_CENTS) * PRICE_STEP_CENTS)
    return lo_c, hi_c, step_c


def _grid(shop: _Shop, lo_c: int, hi_c: int, step_c: int) -> list[tuple[float, int, float]]:
    """(price, workers, profit before rounding to cents) over adaptive sweep range."""
    i = shop.i
    combined, start, power = shop.combined_base, i.baseline_price, -i.price_elasticity
    capacity, unit, shift, flat = i.capacity_per_worker, i.unit_cost, shop.shift, shop.fixed + i.daily_ad_spend
    rows = []
    for c in range(lo_c, hi_c + 1, step_c):
        price = c / 100
        if combined <= 0:
            demand = 0
        else:
            demand = max(0, int(round_half_even(combined * (price / start) ** power, 0)))
        workers = -(-demand // capacity) or 1
        rows.append((price, workers, (price - unit) * demand - workers * shift - flat))
    if not rows or rows[-1][0] < hi_c / 100:
        price = hi_c / 100
        demand = 0 if combined <= 0 else max(0, int(round_half_even(combined * (price / start) ** power, 0)))
        workers = -(-demand // capacity) or 1
        rows.append((price, workers, (price - unit) * demand - workers * shift - flat))
    return rows


def _best(shop: _Shop, cents: range, current: float) -> tuple[float, float]:
    """Best (price, profit) over a range of cents. The current price always competes, so the gap is never above zero."""
    best_price, best_profit = current, shop.at(current)[4]
    for c in cents:
        profit = shop.at(c / 100)[4]
        if profit > best_profit:
            best_price, best_profit = c / 100, profit
    return best_price, best_profit


def simulate(i: Inputs) -> dict:
    shop, price = _Shop(i), i.avg_price
    demand, workers, revenue, cost, net = shop.at(price)
    labor, margin = workers * shop.shift, price - i.unit_cost
    utilization = float(round_half_even(demand / (workers * i.capacity_per_worker), 2))
    # Return None when selling at or below unit cost
    break_even: int | None = None if margin <= 0 else ceil((shop.fixed + labor + i.daily_ad_spend) / margin)

    lo_c, hi_c, step_c = _sweep_bounds(i)
    grid = _grid(shop, lo_c, hi_c, step_c)
    optimal_price, optimal_profit = price, net
    close = max((row[2] for row in grid), default=net) - 0.03
    for row in grid:
        if row[2] >= close and (profit := shop.at(row[0])[4]) > optimal_profit:
            optimal_price, optimal_profit = row[0], profit
    at_limit = bool(grid) and optimal_price == grid[-1][0] and optimal_price != price

    # The best price within 10% of today's: a step an owner can actually try.
    lo_t = ceil(price * 90 / step_c) * step_c
    hi_t = int(price * 110 + 1e-9)
    test_price, test_profit = _best(shop, range(max(lo_t, PRICE_STEP_CENTS), hi_t + 1, step_c), price)

    warnings = []
    if margin <= 0:
        warnings.append("price_below_unit_cost")
    elif break_even is not None and break_even > workers * i.capacity_per_worker:
        warnings.append("break_even_above_team_capacity")
    if at_limit:
        warnings.append("optimal_price_at_search_limit")

    return {
        "daily_fixed_cost": float(round_half_even(shop.fixed, 2)),
        "demand": demand,
        "workers_needed": workers,
        "worker_utilization": utilization,
        "daily_labor_cost": float(round_half_even(labor, 2)),
        "daily_variable_cost": float(round_half_even(demand * i.unit_cost, 2)),
        "total_daily_cost": float(round_half_even(cost, 2)),
        "daily_revenue": revenue,
        "gross_margin_pct": float(round_half_even(margin / max(0.01, price) * 100, 1)),
        "net_daily_profit": net,
        "monthly_net_profit": float(round_half_even(net * 30, 2)),
        "break_even_units": break_even,
        "optimal_price": optimal_price,
        "optimal_daily_profit": optimal_profit,
        "drift_gap": float(round_half_even(net - optimal_profit, 2)),
        # Whole-number maths, so 5% more demand is never thrown off by float error.
        "hiring_cliff_warning": -(-demand * 105 // (100 * i.capacity_per_worker)) > workers,
        "strain_warning": utilization > 0.90,
        "next_test": {
            "price": test_price,
            "net_daily_profit": test_profit,
            "daily_gain": float(round_half_even(test_profit - net, 2)),
        },
        "warnings": warnings,
        "labor_cliffs": _cliffs(shop, grid),
        "curve_points": _curve(shop, grid, price, optimal_price),
    }


def _cliff_rows(grid: list[tuple]) -> list[int]:
    """Rows where the team size differs from the row before, evenly sampled across the full range."""
    rows = [n for n in range(1, len(grid)) if grid[n - 1][1] != grid[n][1]]
    if len(rows) <= MAX_CLIFFS:
        return rows
    return [rows[int(round_half_even(k * (len(rows) - 1) / (MAX_CLIFFS - 1), 0))] for k in range(MAX_CLIFFS)]


def _cliffs(shop: _Shop, grid: list[tuple]) -> list[dict]:
    """Where the team size changes between two neighbouring prices."""
    return [
        {
            "price": grid[n][0],
            "workers_below": grid[n - 1][1],
            "workers_above": grid[n][1],
            "profit_jump": float(round_half_even(shop.at(grid[n][0])[4] - shop.at(grid[n - 1][0])[4], 2)),
        }
        for n in _cliff_rows(grid)
    ]


def _curve(shop: _Shop, grid: list[tuple], current: float, optimal_price: float) -> list[dict]:
    """Points for the chart. Long curves are thinned, but the cliffs, the peak and today's price always stay."""
    stride = -(-len(grid) // MAX_CURVE_POINTS) or 1
    prices = {row[0] for row in grid[::stride]} | {row[0] for row in grid[-1:]} | {current, optimal_price}
    prices |= {grid[k][0] for n in _cliff_rows(grid) for k in (n - 1, n)}
    out = []
    for p in sorted(prices):
        demand, workers, revenue, cost, net = shop.at(p)
        out.append({
            "price": p,
            "demand": demand,
            "workers": workers,
            "revenue": revenue,
            "total_cost": float(round_half_even(cost, 2)),
            "net_profit": net,
        })
    return out


def summary(result: dict) -> dict:
    return {k: v for k, v in result.items() if k not in ("curve_points", "labor_cliffs")}


def compare(a: Inputs, b: Inputs) -> dict:
    """Plan B minus Plan A."""
    ra, rb = simulate(a), simulate(b)
    be_a, be_b = ra["break_even_units"], rb["break_even_units"]
    return {
        "plan_a": summary(ra),
        "plan_b": summary(rb),
        "delta": {
            "monthly_profit_delta": float(round_half_even(rb["monthly_net_profit"] - ra["monthly_net_profit"], 2)),
            "daily_volume_delta": rb["demand"] - ra["demand"],
            "workers_delta": rb["workers_needed"] - ra["workers_needed"],
            "break_even_delta": None if (be_a is None or be_b is None) else be_b - be_a,
            "gross_margin_delta": float(round_half_even(rb["gross_margin_pct"] - ra["gross_margin_pct"], 1)),
            "drift_gap_delta": float(round_half_even(rb["drift_gap"] - ra["drift_gap"], 2)),
        },
    }


def outcome(i: Inputs, demand: int | None = None) -> dict:
    """One day for these inputs, without the price search. Pass demand to ask "what if only this many buy?"."""
    shop = _Shop(i)
    if demand is None:
        demand, workers, _, _, net = shop.at(i.avg_price)
    else:
        workers = max(1, -(-demand // i.capacity_per_worker))
        revenue = float(round_half_even(i.avg_price * demand, 2))
        net = float(round_half_even(revenue - (shop.fixed + workers * shop.shift + demand * i.unit_cost + i.daily_ad_spend), 2))
    return {"demand": demand, "workers": workers, "net_daily_profit": net}


def best_ad_spend(i: Inputs) -> dict:
    """Best daily ad spend at today's price, in $5 steps up to twice today's budget (or $100)."""
    best = {"daily_ad_spend": i.daily_ad_spend, "net_daily_profit": _Shop(i).at(i.avg_price)[4]}
    for ad in range(0, int(min(5_000, max(100, i.daily_ad_spend * 2))) + 1, 5):
        profit = _Shop(i.model_copy(update={"daily_ad_spend": float(ad)})).at(i.avg_price)[4]
        if profit > best["net_daily_profit"]:
            best = {"daily_ad_spend": float(ad), "net_daily_profit": profit}
    return best
