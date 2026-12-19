"""Who is asking, and may they write. Identity comes only from a server-verified session cookie.

The production verifier reuses the backend's Google check of the same-origin __Host-drift-session cookie.
Tests and the local fixture run inject a different verifier into a separate application; nothing in this
module accepts a header, query value, user ID or unsigned token as identity.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import time
from dataclasses import dataclass
from typing import Protocol

SESSION_COOKIE = "__Host-drift-session"
CSRF_HEADER = "x-drift-csrf"
CSRF_TTL_SECONDS = 2 * 3600


@dataclass(frozen=True)
class Principal:
    issuer: str
    subject: str
    session_hash: str  # binds a CSRF token to this exact session, never stored

    def __repr__(self) -> str:  # keep subjects out of logs
        return f"Principal(issuer={self.issuer!r})"


class IdentityUnavailable(RuntimeError):
    """Verification could not run (configuration or upstream). Not the same as a bad session."""


class InvalidSession(ValueError):
    pass


class SessionVerifier(Protocol):
    def verify(self, token: str) -> tuple[str, str]:
        """Return (issuer, subject) for a valid session token or raise InvalidSession / IdentityUnavailable."""


class GoogleSessionVerifier:
    """The deployed path: the cookie holds a Google ID token that Pages set after verifying it."""

    issuer = "https://accounts.google.com"

    def verify(self, token: str) -> tuple[str, str]:
        import auth  # the existing backend module

        try:
            verified = auth.verify_google_token(token)
        except auth.AuthNotConfiguredError as exc:
            raise IdentityUnavailable("account verification unavailable") from exc
        except auth.AuthInvalidTokenError as exc:
            raise InvalidSession("session expired or invalid") from exc
        subject = str(verified.get("user", {}).get("id") or "")
        if not subject or verified.get("verified") is not True:
            raise InvalidSession("session has no subject")
        return self.issuer, subject


class SignedTestSessionVerifier:
    """For tests and the loopback fixture app only. Tokens are HMAC-signed with a per-process secret and expire."""

    issuer = "urn:drift:local-test"

    def __init__(self, secret: bytes):
        if len(secret) < 32:
            raise ValueError("test session secret too short")
        self._secret = secret

    def mint(self, subject: str, ttl: int = 3600) -> str:
        if not subject.isascii() or not subject.replace("-", "").isalnum() or len(subject) > 40:
            raise ValueError("test subjects are short ASCII names")
        body = f"{subject}.{int(time.time()) + ttl}"
        sig = hmac.new(self._secret, body.encode(), hashlib.sha256).hexdigest()
        return f"{body}.{sig}"

    def verify(self, token: str) -> tuple[str, str]:
        try:
            subject, expires, sig = token.split(".")
        except ValueError as exc:
            raise InvalidSession("malformed test session") from exc
        good = hmac.new(self._secret, f"{subject}.{expires}".encode(), hashlib.sha256).hexdigest()
        if not sig.isascii() or not hmac.compare_digest(good, sig) or not expires.isdigit() or int(expires) < time.time():
            raise InvalidSession("invalid test session")
        return self.issuer, subject


def principal_from_cookie(token: str | None, verifier: SessionVerifier) -> Principal | None:
    if not token:
        return None
    if len(token) > 4096:
        raise InvalidSession("session too long")
    issuer, subject = verifier.verify(token)
    return Principal(issuer, subject, hashlib.sha256(token.encode()).hexdigest())


# ───────── CSRF, bound to the verified session ─────────

def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def issue_csrf(principal: Principal, secret: str, now: float | None = None) -> tuple[str, int]:
    expires = int((now or time.time()) + CSRF_TTL_SECONDS)
    msg = f"{principal.issuer}|{principal.subject}|{principal.session_hash}|{expires}".encode()
    sig = hmac.new(secret.encode(), msg, hashlib.sha256).digest()
    return f"{expires}.{_b64(sig)}", expires


def check_csrf(token: str | None, principal: Principal, secret: str, now: float | None = None) -> bool:
    if not token or "." not in token or len(token) > 200 or not token.isascii():
        return False
    expires, _, sig = token.partition(".")
    if not expires.isdigit() or int(expires) < (now or time.time()):
        return False
    msg = f"{principal.issuer}|{principal.subject}|{principal.session_hash}|{expires}".encode()
    good = _b64(hmac.new(secret.encode(), msg, hashlib.sha256).digest())
    return hmac.compare_digest(good, sig)
