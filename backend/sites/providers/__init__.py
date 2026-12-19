"""Provider selection. Explicit only: the mode chooses one adapter and nothing falls back to another."""

from __future__ import annotations

from ..config import SiteSettings
from .base import WebsiteProvider


def build_provider(settings: SiteSettings, **kwargs) -> WebsiteProvider:
    if settings.mode == "fixture":
        from .fixture import FixtureProvider
        return FixtureProvider(settings)
    if settings.mode == "provider" and settings.provider == "anthropic":
        from .anthropic import AnthropicProvider  # never imports the fixture
        return AnthropicProvider(settings, **kwargs)
    raise RuntimeError("no website provider is configured")
