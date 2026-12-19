"""The one interface between the worker and whatever proposes an authoring turn."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

Billing = Literal["none", "billed", "unknown"]


@dataclass(frozen=True)
class SiteContext:
    """Built by the server from the authorized project. The provider sees nothing else."""
    system: str
    user: str
    message: str               # the new user message, also inside `user`
    has_document: bool
    allowed_kinds: tuple[str, ...]
    estimated_tokens: int


@dataclass(frozen=True)
class RunLimits:
    max_output_tokens: int
    timeout_seconds: float     # the whole attempt, including connection time


class Cancellation:
    """Set by the worker when the user stops the job or the lease is lost."""

    def __init__(self) -> None:
        self._event = asyncio.Event()
        self.reason = ""

    def cancel(self, reason: str) -> None:
        self.reason = self.reason or reason
        self._event.set()

    @property
    def cancelled(self) -> bool:
        return self._event.is_set()

    async def wait(self) -> None:
        await self._event.wait()


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0


@dataclass
class ProviderResult:
    """`turn` is untrusted JSON. The application validates it; the provider never certifies its own output."""
    turn: Any
    origin: Literal["fixture", "provider"]
    request_id: str | None
    stop_reason: str
    model: str
    usage: Usage = field(default_factory=Usage)
    latency_ms: int = 0


class ProviderError(Exception):
    """A failed attempt. `code` is a short safe category; raw upstream content is never kept here."""

    RETRYABLE = {"rate_limited", "overloaded", "server_error", "timeout", "network"}

    def __init__(self, code: str, *, billing: Billing = "none", retry_after: float | None = None, request_id: str | None = None,
                 usage: Usage | None = None, status: int | None = None, origin: str = "provider"):
        super().__init__(code)
        self.code, self.billing, self.retry_after = code, billing, retry_after
        self.request_id, self.usage, self.status, self.origin = request_id, usage or Usage(), status, origin

    @property
    def retryable(self) -> bool:
        return self.code in self.RETRYABLE


class WebsiteProvider(Protocol):
    name: str

    async def propose(self, *, context: SiteContext, limits: RunLimits, abort: Cancellation) -> ProviderResult: ...
