"""Starting points for four kinds of business.

These are plausible examples, not measurements. Owners should replace them with their own numbers,
above all price_elasticity, which differs from shop to shop and moves the best price the most.
"""

from models import Inputs

TEMPLATES = {
    "cafe": {
        "name": "Café or bakery",
        "unit": "cup",
        "inputs": Inputs(
            monthly_rent=3600, hourly_wage=15, shift_hours=8, capacity_per_worker=65,
            avg_price=5.5, baseline_price=5.5, unit_cost=1.1, baseline_daily_demand=150,
            price_elasticity=2.2, daily_ad_spend=20, ad_sensitivity=1.5,
        ),
    },
    "retail_shop": {
        "name": "Retail shop",
        "unit": "sale",
        "inputs": Inputs(
            monthly_rent=5400, hourly_wage=16, shift_hours=8, capacity_per_worker=30,
            avg_price=38, baseline_price=38, unit_cost=19, baseline_daily_demand=48,
            price_elasticity=2.4, daily_ad_spend=40, ad_sensitivity=0.5,
        ),
    },
    "salon_service": {
        "name": "Salon or personal service",
        "unit": "appointment",
        "inputs": Inputs(
            monthly_rent=4200, hourly_wage=22, shift_hours=8, capacity_per_worker=8,
            avg_price=65, baseline_price=65, unit_cost=8, baseline_daily_demand=18,
            price_elasticity=2.0, daily_ad_spend=25, ad_sensitivity=0.25,
        ),
    },
    "fitness_studio": {
        "name": "Gym or fitness studio",
        "unit": "class visit",
        "inputs": Inputs(
            monthly_rent=7500, hourly_wage=28, shift_hours=6, capacity_per_worker=45,
            avg_price=20, baseline_price=20, unit_cost=2, baseline_daily_demand=75,
            price_elasticity=1.8, daily_ad_spend=35, ad_sensitivity=0.6,
        ),
    },
}


def listing() -> list[dict]:
    return [{"business_type": key, **t, "inputs": t["inputs"].model_dump()} for key, t in TEMPLATES.items()]
