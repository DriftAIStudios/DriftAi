#!/usr/bin/env python3
"""Ask each of the eight advisors one question through the real model, and say which ones answered with it.

Run by the owner, on their own computer, with their own key. Nothing here stores or prints the key.

    export ANTHROPIC_API_KEY=...            # typed in your own terminal, never pasted into a chat
    python3 scripts/advisors_live_check.py                  # shows the plan and the most it can cost; sends nothing
    python3 scripts/advisors_live_check.py --confirm-spend  # sends eight requests

It needs the packages in backend/requirements.txt (the `anthropic` package in particular).
"""

from __future__ import annotations

import argparse
import asyncio
import importlib.util
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

QUESTION = "What would you watch most closely this month, and why?"
HISTORY = [{"speaker": "owner", "text": "We are busiest before 9 and quiet after 2."}]
MAX_OUTPUT_TOKENS = 6000      # the ceiling backend/llm.py sets for one answer
INPUT_TOKENS_GUESS = 3000     # the instructions plus the engine facts, rounded up


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--price-in-usd", type=float, default=4.0, help="price per million input tokens (default: Claude Opus 5.5)")
    parser.add_argument("--price-out-usd", type=float, default=20.0, help="price per million output tokens")
    parser.add_argument("--confirm-spend", action="store_true", help="really send the eight requests")
    args = parser.parse_args()

    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("not starting: ANTHROPIC_API_KEY is not set in this terminal")
        return 2
    if importlib.util.find_spec("anthropic") is None:
        print("not starting: the `anthropic` package is not installed (see backend/requirements.txt)")
        return 2
    os.environ["LLM_PROVIDER"] = "anthropic"

    import bots
    import llm
    from models import Inputs
    from templates import TEMPLATES

    worst = len(bots.BOTS) * (INPUT_TOKENS_GUESS * args.price_in_usd + MAX_OUTPUT_TOKENS * args.price_out_usd) / 1_000_000
    print(f"Plan: {len(bots.BOTS)} requests, one per advisor, to {os.environ.get('LLM_MODEL') or llm.ANTHROPIC_DEFAULT_MODEL}.")
    print(f"Most this can cost at the prices given: about ${worst:.2f}. A normal run costs far less, because the answers are short.")
    if not args.confirm_spend:
        print("Nothing was sent. Add --confirm-spend to run it.")
        return 0

    raw = TEMPLATES["cafe"]["inputs"]
    inputs = raw if isinstance(raw, Inputs) else Inputs(**raw)
    failed = 0
    for bot_id, bot in bots.BOTS.items():
        trace: dict = {}
        reply, source = asyncio.run(bots.chat(bot_id, QUESTION, inputs, history=HISTORY, trace=trace))
        live = source == "anthropic"
        failed += not live
        print(f"\n{'OK  ' if live else 'FAIL'} {bot.role}: answered by {'the model' if live else 'the plain rules (' + trace.get('wording', '?') + ')'}")
        print("     " + reply.reply.replace("\n", " ")[:300])
    print(f"\n{len(bots.BOTS) - failed} of {len(bots.BOTS)} advisors answered through the model.")
    if failed:
        print("The server log line for each failure names the reason (for example a refused key or a number the engine never produced).")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
