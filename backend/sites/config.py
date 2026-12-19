"""Website service settings. Every value is read explicitly; nothing is inferred from ambient keys."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Mapping
from urllib.parse import parse_qs, urlsplit

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "[::1]", "::1"}
# Signs that this process is not a developer's loopback run. Any of them disables the fixture.
HOSTED_MARKERS = ("FLY_APP_NAME", "FLY_MACHINE_ID", "FLY_REGION", "CF_PAGES", "KUBERNETES_SERVICE_HOST", "DYNO")
SUPPORTED_PROVIDERS = ("anthropic",)


def _int(env: Mapping[str, str], name: str, default: int) -> int:
    raw = (env.get(name) or "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return -1


def _seconds(env: Mapping[str, str], name: str, default: float) -> float:
    raw = (env.get(name) or "").strip()
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return -1.0


def _flag(env: Mapping[str, str], name: str) -> bool:
    return (env.get(name) or "").strip().lower() in ("1", "true", "yes")


def _is_loopback_origin(origin: str) -> bool:
    parts = urlsplit(origin)
    return parts.scheme in ("http", "https") and (parts.hostname or "") in {"127.0.0.1", "localhost", "::1"}


@dataclass(frozen=True)
class SiteSettings:
    mode: str = "off"                      # off | fixture | provider
    database_url: str = ""
    allowed_origins: tuple[str, ...] = ()
    provider: str = ""
    model: str = ""
    allowed_models: tuple[str, ...] = ()
    api_key: str = field(default="", repr=False)
    api_version: str = "2026-10-21"
    csrf_secret: str = field(default="", repr=False)
    daily_spend_limit_micros: int = 0      # whole service, per UTC day
    user_daily_limit: int = 0              # accepted jobs per owner, per UTC day
    max_output_tokens: int = 0
    price_input_micros_per_mtok: int = 0   # owner-supplied; never pinned in source
    price_output_micros_per_mtok: int = 0
    max_context_tokens: int = 12000
    job_deadline_seconds: int = 120
    lease_seconds: int = 30
    heartbeat_seconds: float = 10.0
    retention_days: int = 0
    max_queue_depth: int = 50
    max_versions: int = 200
    publish_enabled: bool = False
    reference_fetch_enabled: bool = False
    background_enabled: bool = False
    fixture_local_only: bool = False
    hosted: bool = False

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "SiteSettings":
        env = os.environ if env is None else env
        get = lambda k: (env.get(k) or "").strip()  # noqa: E731
        return cls(
            mode=get("SITE_BUILDER_MODE").lower() or "off",
            database_url=get("SITE_DATABASE_URL"),
            allowed_origins=tuple(o.strip().rstrip("/") for o in get("SITE_ALLOWED_ORIGINS").split(",") if o.strip()),
            provider=get("SITE_PROVIDER").lower(),
            model=get("SITE_MODEL"),
            allowed_models=tuple(m.strip() for m in get("SITE_ALLOWED_MODELS").split(",") if m.strip()),
            api_key=get("SITE_PROVIDER_API_KEY"),
            api_version=get("SITE_PROVIDER_API_VERSION") or "2026-10-21",
            csrf_secret=get("SITE_CSRF_SECRET"),
            daily_spend_limit_micros=_int(env, "SITE_DAILY_SPEND_LIMIT", 0),
            user_daily_limit=_int(env, "SITE_USER_DAILY_LIMIT", 0),
            max_output_tokens=_int(env, "SITE_MAX_OUTPUT_TOKENS", 0),
            price_input_micros_per_mtok=_int(env, "SITE_PRICE_INPUT_MICROS_PER_MTOK", 0),
            price_output_micros_per_mtok=_int(env, "SITE_PRICE_OUTPUT_MICROS_PER_MTOK", 0),
            max_context_tokens=_int(env, "SITE_MAX_CONTEXT_TOKENS", 12000),
            job_deadline_seconds=_int(env, "SITE_JOB_DEADLINE_SECONDS", 120),
            lease_seconds=_int(env, "SITE_LEASE_SECONDS", 30),
            heartbeat_seconds=_seconds(env, "SITE_HEARTBEAT_SECONDS", 10),
            retention_days=_int(env, "SITE_RETENTION_DAYS", 0),
            max_queue_depth=_int(env, "SITE_MAX_QUEUE_DEPTH", 50),
            max_versions=_int(env, "SITE_MAX_VERSIONS", 200),
            publish_enabled=_flag(env, "SITE_PUBLISH_ENABLED"),
            reference_fetch_enabled=_flag(env, "SITE_REFERENCE_FETCH_ENABLED"),
            background_enabled=_flag(env, "SITE_BACKGROUND_ENABLED"),
            fixture_local_only=_flag(env, "SITE_FIXTURE_LOCAL_ONLY"),
            hosted=any(env.get(k) for k in HOSTED_MARKERS),
        )

    # ---- readiness. Codes are safe to show; they never contain values. ----

    def problems(self) -> list[str]:
        """Why this configuration may not accept work. Empty means configured, not proven healthy."""
        if self.mode == "off":
            return ["builder_off"]
        if self.mode not in ("fixture", "provider"):
            return ["unknown_mode"]
        out: list[str] = []
        if not self.database_url:
            out.append("database_unset")
        if not self.allowed_origins or any("*" in o for o in self.allowed_origins):
            out.append("origins_unset")
        if len(self.csrf_secret) < 32:
            out.append("csrf_secret_unset")
        if self.retention_days <= 0:
            out.append("retention_unset")
        if self.user_daily_limit <= 0:
            out.append("user_limit_unset")
        if min(self.job_deadline_seconds, self.lease_seconds, self.max_queue_depth, self.max_versions) <= 0 or self.heartbeat_seconds <= 0:
            out.append("limits_invalid")
        elif self.lease_seconds < 2 * self.heartbeat_seconds:
            out.append("lease_shorter_than_two_heartbeats")  # one missed heartbeat would hand a running job to another worker
        if self.publish_enabled or self.reference_fetch_enabled or self.background_enabled:
            out.append("extension_not_implemented")
        if self.mode == "fixture":
            # Fail closed: the fixture exists for a developer's loopback run and nothing else.
            if not self.fixture_local_only:
                out.append("fixture_not_acknowledged")
            if self.hosted:
                out.append("fixture_on_hosted_runtime")
            if any(not _is_loopback_origin(o) for o in self.allowed_origins):
                out.append("fixture_origin_not_loopback")
            if self.database_url and not self.database_is_local():
                out.append("fixture_database_not_local")
            if self.api_key:
                out.append("fixture_with_provider_key")
        else:
            if self.provider not in SUPPORTED_PROVIDERS:
                out.append("provider_unset")
            if not self.model or self.model not in self.allowed_models:
                out.append("model_not_allowlisted")
            if not self.api_key:
                out.append("provider_key_unset")
            if self.daily_spend_limit_micros <= 0 or self.max_output_tokens <= 0:
                out.append("spend_limit_unset")
            if self.price_input_micros_per_mtok <= 0 or self.price_output_micros_per_mtok <= 0:
                out.append("cost_unknown")
            if self.database_url.startswith("sqlite"):
                out.append("provider_requires_postgres")
        return out

    def database_is_local(self) -> bool:
        if self.database_url.startswith("sqlite:"):
            return True
        parts = urlsplit(self.database_url)
        query = parse_qs(parts.query)
        host = parts.hostname or query.get("host", [""])[0]
        hostaddr = query.get("hostaddr", [""])[0]
        loopback = {"127.0.0.1", "localhost", "::1"}
        # The host must be stated. An empty one would let PGHOST or the client's defaults decide where this connects.
        return (host in loopback or host.startswith("/")) and hostaddr in loopback | {""}

    def accepting(self) -> bool:
        return not self.problems()

    def reserve_micros(self) -> int:
        """Held against the daily limit when a job is accepted: two provider attempts at the configured context and output sizes.

        An estimate, not a guarantee: the context size is itself estimated from character counts, so the settled cost is what counts.
        """
        if self.mode != "provider":
            return 0
        one = (self.max_context_tokens * self.price_input_micros_per_mtok + self.max_output_tokens * self.price_output_micros_per_mtok) // 1_000_000 + 1
        return 2 * one

    def cost_micros(self, input_tokens: int, output_tokens: int) -> int:
        if self.mode != "provider":
            return 0
        return (input_tokens * self.price_input_micros_per_mtok + output_tokens * self.price_output_micros_per_mtok + 999_999) // 1_000_000
