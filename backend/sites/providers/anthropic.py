"""Anthropic Messages API adapter with structured output, over an injected httpx transport.

Written against the documented HTTP contract (POST /v1/messages, output_config.format of type json_schema)
rather than an SDK helper: the SDK is not installed in this checkout, nothing may be installed, and the
tests must run against a fake transport. The adapter makes exactly one request per call. Retries, budgets
and deadlines belong to the worker, so nothing here retries, falls back to another model or to the fixture.

Status: implemented and tested only against mock HTTP. Unverified until an authorized live request succeeds.
"""

from __future__ import annotations

import asyncio
import copy
import json
import time
from pathlib import Path
from typing import Any

import httpx

from ..config import SiteSettings
from .base import Cancellation, ProviderError, ProviderResult, RunLimits, SiteContext, Usage

API_URL = "https://api.anthropic.com/v1/messages"
SCHEMA_PATH = Path(__file__).resolve().parent.parent / "BuilderTurn.schema.json"
# Keywords the structured-output grammar rejects. They are enforced locally after decoding instead.
# Annotations such as "title" and "description" are accepted and stay.
_STRIP = {"minLength", "maxLength", "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "$schema"}
# Under these keys the dictionary keys are names chosen by the contract (a property called "title"), not schema keywords.
_NAME_MAPS = {"properties", "$defs", "definitions"}


def provider_schema(schema: dict | None = None) -> dict:
    """Translate the internal contract into the supported subset: oneOf→anyOf, unsupported bounds removed."""
    source = copy.deepcopy(schema or json.loads(SCHEMA_PATH.read_text(encoding="utf-8")))

    def walk(node: Any, names: bool = False) -> Any:
        if isinstance(node, dict):
            if names:
                return {name: walk(value) for name, value in node.items()}
            out = {}
            for key, value in node.items():
                if key in _STRIP:
                    continue
                if key == "minItems" and value not in (0, 1):
                    out[key] = 1
                    continue
                out["anyOf" if key == "oneOf" else key] = walk(value, names=key in _NAME_MAPS)
            return out
        if isinstance(node, list):
            return [walk(v) for v in node]
        return node

    return walk(source)


class AnthropicProvider:
    name = "anthropic"

    def __init__(self, settings: SiteSettings, *, transport: httpx.AsyncBaseTransport | None = None, url: str = API_URL):
        if settings.mode != "provider" or settings.provider != "anthropic":
            raise RuntimeError("the Anthropic adapter needs SITE_BUILDER_MODE=provider and SITE_PROVIDER=anthropic")
        if not settings.model or settings.model not in settings.allowed_models:
            raise RuntimeError("SITE_MODEL must be set and listed in SITE_ALLOWED_MODELS")
        if not settings.api_key:
            raise RuntimeError("SITE_PROVIDER_API_KEY is not set")
        self._settings, self._transport, self._url = settings, transport, url
        self._schema = provider_schema()

    def request_body(self, context: SiteContext, limits: RunLimits) -> dict:
        return {
            "model": self._settings.model,
            "max_tokens": limits.max_output_tokens,
            "system": context.system,
            "messages": [{"role": "user", "content": context.user}],
            "output_config": {"format": {"type": "json_schema", "schema": self._schema}},
        }

    async def propose(self, *, context: SiteContext, limits: RunLimits, abort: Cancellation) -> ProviderResult:
        if abort.cancelled:
            raise ProviderError("cancelled", billing="none")
        started = time.monotonic()
        headers = {"x-api-key": self._settings.api_key, "anthropic-version": self._settings.api_version, "content-type": "application/json"}
        timeout = httpx.Timeout(limits.timeout_seconds, connect=min(10.0, limits.timeout_seconds))
        async with httpx.AsyncClient(transport=self._transport, timeout=timeout, follow_redirects=False, trust_env=False) as client:
            send = asyncio.ensure_future(client.post(self._url, headers=headers, json=self.request_body(context, limits)))
            stop = asyncio.ensure_future(abort.wait())
            try:
                done, _ = await asyncio.wait({send, stop}, timeout=limits.timeout_seconds + 1, return_when=asyncio.FIRST_COMPLETED)
            finally:
                stop.cancel()
            if send not in done:
                send.cancel()
                try:
                    await send
                except BaseException:
                    pass
                # The request may have reached the provider. Whether it was billed is unknown until reconciled.
                raise ProviderError("cancelled" if abort.cancelled else "timeout", billing="unknown")
            try:
                response = send.result()
            except httpx.ConnectError as exc:
                raise ProviderError("network", billing="none") from exc
            except httpx.TimeoutException as exc:
                raise ProviderError("timeout", billing="unknown") from exc
            except httpx.HTTPError as exc:
                raise ProviderError("network", billing="unknown") from exc
        return self._interpret(response, int((time.monotonic() - started) * 1000))

    def _interpret(self, response: httpx.Response, latency_ms: int) -> ProviderResult:
        request_id = (response.headers.get("request-id") or "")[:120] or None
        status = response.status_code
        if status != 200:
            retry_after = None
            raw = response.headers.get("retry-after")
            if raw:
                try:
                    retry_after = max(0.0, float(raw))
                except ValueError:
                    retry_after = None
            code = {400: "invalid_request", 401: "authentication", 403: "permission", 404: "model_unavailable", 413: "request_too_large",
                    429: "rate_limited", 500: "server_error", 502: "server_error", 503: "server_error", 504: "timeout", 529: "overloaded"}.get(status)
            if code is None:
                code = "server_error" if status >= 500 else "invalid_request"
            if status == 402:
                code = "billing"
            # An error answer is not a completed turn and carries no usage. Its body is never copied anywhere.
            raise ProviderError(code, billing="none", retry_after=retry_after, request_id=request_id, status=status)
        if "application/json" not in (response.headers.get("content-type") or ""):
            raise ProviderError("malformed_response", billing="unknown", request_id=request_id, status=status)
        try:
            body = response.json()
        except ValueError as exc:
            raise ProviderError("malformed_response", billing="unknown", request_id=request_id, status=status) from exc
        if not isinstance(body, dict) or body.get("type") != "message":
            raise ProviderError("malformed_response", billing="unknown", request_id=request_id, status=status)
        raw_usage = body.get("usage") if isinstance(body.get("usage"), dict) else {}
        usage = Usage(
            input_tokens=sum(int(raw_usage.get(k) or 0) for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")),
            output_tokens=int(raw_usage.get("output_tokens") or 0),
        )
        model = str(body.get("model") or "")
        stop = body.get("stop_reason")
        if model != self._settings.model:
            # Another model answered. This builder accepts only the pinned model.
            raise ProviderError("unexpected_model", billing="billed", request_id=request_id, usage=usage, status=status)
        if stop == "refusal":
            raise ProviderError("refusal", billing="billed", request_id=request_id, usage=usage, status=status)
        if stop == "max_tokens":
            raise ProviderError("output_limit", billing="billed", request_id=request_id, usage=usage, status=status)
        if stop != "end_turn":
            raise ProviderError("unexpected_stop", billing="billed", request_id=request_id, usage=usage, status=status)
        blocks = body.get("content") if isinstance(body.get("content"), list) else []
        if any(isinstance(b, dict) and b.get("type") in ("tool_use", "server_tool_use") for b in blocks):
            raise ProviderError("unexpected_stop", billing="billed", request_id=request_id, usage=usage, status=status)
        text = "".join(b.get("text", "") for b in blocks if isinstance(b, dict) and b.get("type") == "text")
        if not text.strip():
            raise ProviderError("empty_response", billing="billed", request_id=request_id, usage=usage, status=status)
        try:
            turn = json.loads(text)
        except ValueError as exc:
            raise ProviderError("malformed_response", billing="billed", request_id=request_id, usage=usage, status=status) from exc
        return ProviderResult(turn=turn, origin="provider", request_id=request_id, stop_reason=stop, model=model, usage=usage, latency_ms=latency_ms)
