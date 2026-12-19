"""One call to whichever LLM is configured, with a typed answer. Raises LlmProblem or the SDK's own error."""

import asyncio
import os
import time
from collections import deque
from typing import TypeVar

from pydantic import BaseModel

ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
TIMEOUT = 40

T = TypeVar("T", bound=BaseModel)


class LlmProblem(Exception):
    def __init__(self, message, reason="unspecified"):
        super().__init__(message)
        self.reason = reason if reason in {"configuration", "incomplete", "validation", "budget"} else "unspecified"


def provider() -> str | None:
    """LLM_PROVIDER, or whichever key is set."""
    chosen = os.environ.get("LLM_PROVIDER", "").strip().lower()
    if chosen:
        return None if chosen == "none" else chosen
    return next((p for p in ("anthropic", "openai", "gemini") if os.environ.get(f"{p.upper()}_API_KEY")), None)


_calls: deque[float] = deque()


def reserve(n: int) -> bool:
    """Room for n more calls this minute? Calls cost money, so there is one cap for the whole server.

    Only called from the event loop, so it needs no lock.
    """
    limit, now = int(os.environ.get("LLM_CALLS_PER_MINUTE") or 60), time.monotonic()
    while _calls and now - _calls[0] > 60:
        _calls.popleft()
    if len(_calls) + n > limit:
        return False
    _calls.extend([now] * n)
    return True


async def ask(system: str, user: str, shape: type[T]) -> T:
    name = provider()
    if name not in ("anthropic", "openai", "gemini"):
        raise LlmProblem(f"unknown LLM_PROVIDER {name!r}", "configuration")
    async with asyncio.timeout(TIMEOUT):  # retries included
        answer = await (_anthropic(system, user, shape) if name == "anthropic" else _openai_style(system, user, shape, name))
    if answer is None:
        raise LlmProblem("the LLM did not finish its answer", "incomplete")
    return answer


async def _anthropic(system: str, user: str, shape: type[T]) -> T | None:
    import anthropic

    async with anthropic.AsyncAnthropic(timeout=TIMEOUT, max_retries=1) as client:
        response = await client.beta.messages.parse(
            model=os.environ.get("LLM_MODEL") or ANTHROPIC_DEFAULT_MODEL,
            max_tokens=6000,
            system=system,
            messages=[{"role": "user", "content": user}],
            output_config={"effort": "low"},
            output_format=shape,
            # If a safety check declines the request, another Claude model answers instead.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
    return response.parsed_output if response.stop_reason == "end_turn" else None


async def _openai_style(system: str, user: str, shape: type[T], name: str) -> T | None:
    """OpenAI, or Gemini through its OpenAI-compatible address. OPENAI_BASE_URL reaches other compatible services."""
    import openai

    model = os.environ.get("LLM_MODEL")
    if not model:
        raise LlmProblem(f"LLM_MODEL must be set for {name}", "configuration")
    extra = {"base_url": GEMINI_URL, "api_key": os.environ.get("GEMINI_API_KEY", "")} if name == "gemini" else {}
    async with openai.AsyncOpenAI(timeout=TIMEOUT, max_retries=1, **extra) as client:
        done = await client.chat.completions.parse(
            model=model, response_format=shape, messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        )
    return done.choices[0].message.parsed if done.choices and done.choices[0].finish_reason == "stop" else None
