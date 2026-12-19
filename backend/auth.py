"""Optional Google ID token verification helpers.

Server startup never fails if GOOGLE_CLIENT_ID or google-auth is missing.
"""

import os
from typing import Any

try:
    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token as google_id_token

    _GOOGLE_AUTH_AVAILABLE = True
except ImportError:  # pragma: no cover - handled gracefully at runtime
    google_requests = None
    google_id_token = None
    _GOOGLE_AUTH_AVAILABLE = False

_ALLOWED_ISSUERS = ("accounts.google.com", "https://accounts.google.com")


class AuthNotConfiguredError(RuntimeError):
    """Raised when GOOGLE_CLIENT_ID or the google-auth package is not available."""


class AuthInvalidTokenError(ValueError):
    """Raised when a supplied Google ID token fails signature or claim verification."""


def client_id() -> str:
    return os.environ.get("GOOGLE_CLIENT_ID", "").strip()


def is_configured() -> bool:
    return bool(client_id())


def verify_google_token(token: str) -> dict[str, Any]:
    """Verify a Google Identity Services ID token (JWT) and return normalized user info.

    Raises:
        AuthNotConfiguredError: GOOGLE_CLIENT_ID is unset or google-auth is unavailable.
        AuthInvalidTokenError: token is missing, malformed, expired, or has wrong audience/issuer.
    """
    cid = client_id()
    if not cid:
        raise AuthNotConfiguredError(
            "GOOGLE_CLIENT_ID is not configured. Set GOOGLE_CLIENT_ID in backend/.env "
            "and restart the server to enable Google ID token verification."
        )
    if not _GOOGLE_AUTH_AVAILABLE or google_id_token is None or google_requests is None:
        raise AuthNotConfiguredError(
            "google-auth library is not installed on this server. "
            "Install requirements.txt (pip install google-auth requests) to verify tokens."
        )

    cleaned = (token or "").strip()
    if not cleaned:
        raise AuthInvalidTokenError("Missing Google ID token credential.")

    try:
        info = google_id_token.verify_oauth2_token(
            cleaned,
            google_requests.Request(),
            cid,
        )
    except ValueError as exc:
        raise AuthInvalidTokenError("Invalid or expired Google ID token") from exc
    except Exception as exc:
        raise AuthNotConfiguredError("Google verification temporarily unavailable") from exc

    issuer = info.get("iss")
    if issuer not in _ALLOWED_ISSUERS:
        raise AuthInvalidTokenError("Unexpected token issuer.")

    sub = str(info.get("sub") or "").strip()
    if not sub:
        raise AuthInvalidTokenError("Token is missing subject identifier (sub).")

    return {
        "user": {
            "id": sub,
            "email": str(info.get("email") or ""),
            "name": str(info.get("name") or info.get("email") or "Google User"),
            "picture": str(info.get("picture") or ""),
        },
        "verified": True,
    }
