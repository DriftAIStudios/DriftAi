"""The AI coach: Claude explains a move using numbers the engine computed."""

import json
import math
from pathlib import Path
from typing import Literal

import anthropic
from pydantic import BaseModel

from engine import PRICES, RANGES, S, SCENARIOS, best_ad, cents, evaluate, simulate

PROMPT = (Path(__file__).parent.parent / "coach.md").read_text()
MODEL_ID = "claude-opus-5-5"

Category = Literal[
    "At the Peak", "Labor Step Cliff", "Overpriced", "Underpriced",
    "Ad Overspend", "Ad Underspend", "Cost Not Passed On", "Growth Squeeze",
]


class NextLevers(BaseModel):
    price: float
    adSpend: float
    wage: float


class NextMove(BaseModel):
    text: str
    levers: NextLevers


class CoachReply(BaseModel):
    category: Category
    headline: str
    explanation: str
    nextMove: NextMove


class CoachUnavailable(Exception):
    """Claude could not give a usable answer. The message is safe to show."""


def facts(scenario: str, lv: dict, history: list[dict]) -> dict:
    sim = simulate(scenario, lv)
    ad = best_ad(scenario, lv)
    moves = [
        ("best price for this ad spend and wage", {**lv, "price": sim["optimal"]["price"]}),
        ("best ad spend for this price and wage", {**lv, "adSpend": ad["adSpend"]}),
    ]
    cliff = next((c for c in sim["cliffs"] if c["price"] >= lv["price"]), None)
    if cliff:
        over = next((p for p in PRICES if p > cliff["price"]), None)
        if over is not None:
            moves.append(("lowest price that needs one barista fewer", {**lv, "price": over}))
    if lv["wage"] + 1 <= RANGES["wage"]["max"]:
        moves.append(("wage up by $1", {**lv, "wage": lv["wage"] + 1}))
    sc = SCENARIOS[scenario]
    return {
        "scenario": scenario, "levers": lv,
        "unitCost": sc["unitCost"], "unitCostBefore": sc.get("unitCostBefore"),
        "cupsPerBarista": S["cupsPerBarista"], "shiftCostPerBarista": S["shiftHours"] * lv["wage"],
        "days": sc.get("days"), "fairPrice": sc.get("fairPrice"), "runway": sim["runway"],
        "profit": sim["profit"], "cups": sim["cups"], "baristas": sim["baristas"],
        "optimal": sim["optimal"], "driftGap": sim["driftGap"],
        "testedMoves": [{"what": w, "levers": m, "profit": evaluate(scenario, m)["profit"]} for w, m in moves],
        "history": history,
    }


def snap(levers: dict) -> dict:
    """Put Claude's suggestion on the slider steps. Reject it if it is off the slider altogether."""
    out = {}
    for key, value in levers.items():
        r = RANGES[key]
        if not r["min"] <= value <= r["max"]:
            raise CoachUnavailable("The coach suggested a move outside the sliders.")
        out[key] = cents(r["min"] + math.floor((value - r["min"]) / r["step"] + 0.5) * r["step"])
    return out


def ask(scenario: str, lv: dict, history: list[dict]) -> dict:
    try:
        # Zero-argument client: reads ANTHROPIC_API_KEY or an `ant auth login` sign-in.
        with anthropic.Anthropic(timeout=45, max_retries=1) as client:
            response = client.beta.messages.parse(
                model=MODEL_ID,
                max_tokens=4000,
                system=PROMPT,
                messages=[{"role": "user", "content": json.dumps(facts(scenario, lv, history))}],
                output_config={"effort": "low"},
                output_format=CoachReply,
                # If a safety check declines the request, another Claude model answers instead.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            )
    except anthropic.AuthenticationError as e:
        raise CoachUnavailable("The API's Claude sign-in was rejected.") from e
    except anthropic.RateLimitError as e:
        raise CoachUnavailable("Claude is busy. Try again in a minute.") from e
    except anthropic.APIStatusError as e:
        raise CoachUnavailable(f"Claude returned an error ({e.status_code}).") from e
    except anthropic.APIConnectionError as e:
        raise CoachUnavailable("Could not reach Claude.") from e
    except (anthropic.AnthropicError, TypeError) as e:  # no credentials configured
        raise CoachUnavailable("The API has no Claude sign-in set up.") from e
    except ValueError as e:  # reply did not match the schema, for example cut off
        raise CoachUnavailable("The coach's answer could not be read.") from e

    reply = response.parsed_output
    if response.stop_reason != "end_turn" or reply is None:
        raise CoachUnavailable("The coach did not finish its answer.")
    levers = snap(reply.nextMove.levers.model_dump())
    return {
        "category": reply.category, "headline": reply.headline, "explanation": reply.explanation,
        "nextMove": {"text": reply.nextMove.text, "levers": levers, "expectedProfit": evaluate(scenario, levers)["profit"]},
        "source": "claude",
    }
