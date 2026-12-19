"""FastAPI routes under /api/sites/v1. Mounted by main.py with app.include_router(build_router()).

Every response is private and uncached. Every write needs an exact trusted Origin, a valid session,
a CSRF token bound to that session, an Idempotency-Key and a small JSON body with no unknown fields.
"""

from __future__ import annotations

import json
import logging
import re
import secrets
import traceback
from typing import Any, Callable

from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ValidationError

from . import contracts, photos
from .config import SiteSettings
from .identity import (CSRF_HEADER, SESSION_COOKIE, GoogleSessionVerifier, IdentityUnavailable, InvalidSession, Principal,
                       SessionVerifier, check_csrf, issue_csrf, principal_from_cookie)
from .repository import SiteStore, StorageError
from .service import ApiError, SiteService

PREFIX = "/api/sites/v1"
MAX_BODY = 32 * 1024
IDEMPOTENCY = re.compile(r"^[A-Za-z0-9_-]{16,80}$")
OPAQUE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
PRIVATE = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Vary": "Cookie"}
log = logging.getLogger("drift.sites")


def _error(status: int, code: str, message: str, request_id: str, *, retryable: bool = False, headers: dict | None = None, detail: dict | None = None) -> JSONResponse:
    body: dict[str, Any] = {"error": {"code": code, "retryable": retryable, "requestId": request_id, "message": message}}
    if detail:
        body["error"]["detail"] = detail
    return JSONResponse(body, status_code=status, headers={**PRIVATE, **(headers or {}), "X-Request-Id": request_id})


def _clean(value: Any) -> bool:
    """False if any string holds a NUL or an unpaired surrogate. PostgreSQL text cannot store either, and neither is ever legitimate input."""
    if isinstance(value, str):
        return "\x00" not in value and not any(0xD800 <= ord(c) <= 0xDFFF for c in value)
    if isinstance(value, dict):
        return all(_clean(k) and _clean(v) for k, v in value.items())
    if isinstance(value, list):
        return all(_clean(v) for v in value)
    return True


def _where(exc: BaseException) -> str:
    """The failing line, without the exception message (which can quote user text or stored values)."""
    frames = traceback.extract_tb(exc.__traceback__)
    return f"{frames[-1].filename.rsplit('/', 1)[-1]}:{frames[-1].lineno}" if frames else "unknown"


def _json(status: int, body: dict, request_id: str) -> JSONResponse:
    return JSONResponse(body, status_code=status, headers={**PRIVATE, "X-Request-Id": request_id})


class _ServiceHolder:
    """Builds the service lazily so an 'off' builder needs no database and never fails startup."""

    def __init__(self, settings_factory: Callable[[], SiteSettings], service: SiteService | None):
        self._factory, self._service, self._settings = settings_factory, service, None

    @property
    def settings(self) -> SiteSettings:
        if self._service is not None:
            return self._service.settings
        if self._settings is None:
            self._settings = self._factory()
        return self._settings

    def get(self) -> SiteService | None:
        if self._service is None and self.settings.mode != "off" and self.settings.database_url:
            try:
                self._service = SiteService(SiteStore(self.settings.database_url), self.settings)
            except StorageError:
                return None
        return self._service


def build_router(*, settings_factory: Callable[[], SiteSettings] = SiteSettings.from_env, verifier: SessionVerifier | None = None,
                 service: SiteService | None = None) -> APIRouter:
    holder = _ServiceHolder(settings_factory, service)
    verifier = verifier or GoogleSessionVerifier()
    router = APIRouter(prefix=PREFIX)

    async def run(request: Request, handler: Callable[[SiteService, Principal, str], Any], *, write: bool, model: type[BaseModel] | None = None,
                  parse: Callable[[Any], Any] | None = None, max_body: int = MAX_BODY) -> Response:
        request_id = "req_" + secrets.token_urlsafe(9)
        settings = holder.settings
        unavailable = lambda: _error(503, "builder_unavailable", "The website builder is not available right now. Local examples still work.",  # noqa: E731
                                     request_id, retryable=True)
        try:
            if settings.mode == "off":
                return unavailable()
            if write:
                origin = request.headers.get("origin")
                if not origin or origin.rstrip("/") not in settings.allowed_origins:
                    return _error(403, "origin_denied", "This request did not come from Drift.", request_id)
            # Session checks and the database are blocking calls. They run on the thread pool so one slow call cannot stall the whole API.
            svc = await run_in_threadpool(holder.get)
            if svc is None:
                return unavailable()
            try:
                principal = await run_in_threadpool(principal_from_cookie, request.cookies.get(SESSION_COOKIE), verifier)
            except InvalidSession:
                return _error(401, "session_expired", "Your session has ended. Sign in again to continue.", request_id)
            except IdentityUnavailable:
                return _error(503, "identity_unavailable", "Sign-in checks are unavailable right now. Your drafts are safe.", request_id, retryable=True)
            if principal is None:
                return _error(401, "sign_in_required", "Sign in to use the AI website builder.", request_id)
            body = None
            if write:
                if not check_csrf(request.headers.get(CSRF_HEADER), principal, settings.csrf_secret):
                    return _error(403, "csrf_invalid", "This page is out of date. Refresh and try again.", request_id)
                key = request.headers.get("idempotency-key") or ""
                if not IDEMPOTENCY.match(key):
                    return _error(400, "idempotency_key_required", "This request is missing its retry key.", request_id)
                if model is not None or parse is not None:
                    ctype = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
                    if ctype != "application/json":
                        return _error(415, "unsupported_media_type", "Send this request as JSON.", request_id)
                    declared = request.headers.get("content-length")
                    if declared and (not declared.isdigit() or int(declared) > max_body):
                        return _error(413, "too_large", "That request is too large.", request_id)
                    raw = b""
                    async for chunk in request.stream():
                        raw += chunk
                        if len(raw) > max_body:
                            return _error(413, "too_large", "That request is too large.", request_id)
                    try:
                        data = json.loads(raw.decode("utf-8"))
                        if not _clean(data):
                            return _error(422, "invalid_request", "That request contains characters that cannot be saved.", request_id)
                        body = parse(data) if parse else model.model_validate(data)
                    except (UnicodeDecodeError, json.JSONDecodeError):
                        return _error(422, "invalid_json", "That request could not be read.", request_id)
                    except ValidationError as exc:
                        first = exc.errors()[0]
                        field = ".".join(str(p) for p in first["loc"]) or "request"
                        message = "Messages can be up to 650 characters." if field == "message" and "650" in str(first.get("msg")) else \
                                  "Write a message first." if field == "message" else f"The field “{field}” is not valid."
                        return _error(422, "invalid_request", message, request_id, detail={"field": field})
                request.state.idempotency_key = key
            request.state.body = body
            result = await run_in_threadpool(handler, svc, principal, request_id)
            if isinstance(result, Response):
                result.headers["X-Request-Id"] = request_id
                for k, v in PRIVATE.items():
                    result.headers.setdefault(k, v)
                return result
            status, payload = result if isinstance(result, tuple) else (200, result)
            return _json(status, payload, request_id)
        except ApiError as exc:
            return _error(exc.status, exc.code, exc.message, request_id, retryable=exc.retryable, headers=exc.headers, detail=exc.detail)
        except StorageError:
            log.warning("site storage error request=%s", request_id)
            return _error(503, "storage_unavailable", "Saving is unavailable right now. Your current version is unchanged.", request_id, retryable=True)
        except Exception as exc:
            log.error("site route failed request=%s error=%s at=%s", request_id, type(exc).__name__, _where(exc))
            return _error(500, "internal_error", "Something went wrong. Your current version is unchanged.", request_id, retryable=True)

    def opaque(*values: str) -> None:
        if not all(OPAQUE.match(v) for v in values):
            raise ApiError(404, "not_found", "That project is not available.")

    def cursor(value: str | None, default: int = 0) -> int:
        if value is None:
            return default
        if not re.fullmatch(r"-?\d{1,9}", value):
            raise ApiError(422, "invalid_cursor", "That cursor is not valid.")
        return int(value)

    @router.get("/capabilities")
    def capabilities() -> Response:  # a plain function: FastAPI runs it on the thread pool, since it reads the database
        request_id = "req_" + secrets.token_urlsafe(9)
        svc = holder.get()
        if svc is None:
            body = {"enabled": False, "modes": ["local"], "status": "Local template · This tab only",
                    "reasons": holder.settings.problems() or ["storage_unreachable"], "readiness": {"provider": "not_applicable", "lastSuccessAt": None},
                    "limits": {"messageChars": 650, "requestBytes": MAX_BODY, "pagesPerSite": 1}, "publish": False, "referenceFetch": False,
                    "background": False, "retention": None}
            return _json(200, body, request_id)
        try:
            return _json(200, svc.capabilities(), request_id)
        except StorageError:
            return _error(503, "storage_unavailable", "The website builder is not available right now.", request_id, retryable=True)

    @router.get("/session")
    async def session(request: Request) -> Response:
        def handler(svc: SiteService, principal: Principal, _rid: str):
            token, expires = issue_csrf(principal, svc.settings.csrf_secret)
            return {"authenticated": True, "csrfToken": token, "expiresAt": expires, "issuer": "google" if "google" in principal.issuer else "test"}
        return await run(request, handler, write=False)

    @router.post("/projects")
    async def create_project(request: Request) -> Response:
        return await run(request, lambda s, p, _: s.create_project(p, request.state.body, request.state.idempotency_key), write=True, model=contracts.CreateProject)

    @router.get("/projects")
    async def list_projects(request: Request, before: str | None = None, limit: int = 20) -> Response:
        if before is not None and not OPAQUE.match(before):
            before = None
        return await run(request, lambda s, p, _: s.list_projects(p, limit, before), write=False)

    @router.get("/projects/{project_id}")
    async def get_project(request: Request, project_id: str) -> Response:
        def handler(s, p, _):
            opaque(project_id)
            return s.get_project(p, project_id)
        return await run(request, handler, write=False)

    @router.get("/projects/{project_id}/messages")
    async def messages(request: Request, project_id: str, after: str | None = None, limit: int = 50) -> Response:
        def handler(s, p, _):
            opaque(project_id)
            return s.list_messages(p, project_id, cursor(after), limit)
        return await run(request, handler, write=False)

    @router.post("/projects/{project_id}/messages")
    async def submit(request: Request, project_id: str) -> Response:
        def handler(s, p, _):
            opaque(project_id)
            return s.submit(p, project_id, request.state.body, request.state.idempotency_key)
        return await run(request, handler, write=True, parse=contracts.parse_submit)

    @router.get("/projects/{project_id}/jobs/{job_id}")
    async def job(request: Request, project_id: str, job_id: str, after: str | None = None) -> Response:
        def handler(s, p, _):
            opaque(project_id, job_id)
            return s.get_job(p, project_id, job_id, cursor(after))
        return await run(request, handler, write=False)

    @router.post("/projects/{project_id}/jobs/{job_id}/cancel")
    async def cancel(request: Request, project_id: str, job_id: str) -> Response:
        def handler(s, p, _):
            opaque(project_id, job_id)
            return s.cancel(p, project_id, job_id, request.state.idempotency_key)
        return await run(request, handler, write=True)

    @router.get("/projects/{project_id}/versions")
    async def versions(request: Request, project_id: str, before: str | None = None, limit: int = 20) -> Response:
        def handler(s, p, _):
            opaque(project_id)
            return s.list_versions(p, project_id, cursor(before) if before else None, limit)
        return await run(request, handler, write=False)

    @router.get("/projects/{project_id}/versions/{version_id}")
    async def version(request: Request, project_id: str, version_id: str) -> Response:
        def handler(s, p, _):
            opaque(project_id, version_id)
            return s.get_version(p, project_id, version_id)
        return await run(request, handler, write=False)

    def _bytes(s: SiteService, p: Principal, project_id: str, version_id: str) -> Response:
        opaque(project_id, version_id)
        art = s.get_artifact(p, project_id, version_id)
        # Octet-stream and attachment: the app origin never serves the page as active HTML.
        return Response(art["bytes"], media_type="application/octet-stream", headers={
            **PRIVATE, "Content-Disposition": f'attachment; filename="{art["filename"]}"', "X-Artifact-Sha256": art["sha256"],
            "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-origin"})

    @router.get("/projects/{project_id}/versions/{version_id}/artifact")
    async def artifact(request: Request, project_id: str, version_id: str) -> Response:
        return await run(request, lambda s, p, _: _bytes(s, p, project_id, version_id), write=False)

    @router.get("/projects/{project_id}/versions/{version_id}/export")
    async def export(request: Request, project_id: str, version_id: str) -> Response:
        return await run(request, lambda s, p, _: _bytes(s, p, project_id, version_id), write=False)

    def photo_ref(project_id: str, photo_id: str) -> None:
        opaque(project_id)
        if not photos.PHOTO_ID.match(photo_id):
            raise ApiError(404, "not_found", "That project is not available.")

    @router.get("/projects/{project_id}/photos")
    async def list_photos(request: Request, project_id: str) -> Response:
        def handler(s, p, _):
            opaque(project_id)
            return s.list_photos(p, project_id)
        return await run(request, handler, write=False)

    @router.post("/projects/{project_id}/photos")
    async def add_photo(request: Request, project_id: str) -> Response:
        def handler(s, p, _):
            opaque(project_id)
            return s.add_photo(p, project_id, request.state.body, request.state.idempotency_key)
        # The only route that takes more than a few kilobytes: one resized photo, as base64 inside JSON.
        return await run(request, handler, write=True, model=contracts.AddPhoto, max_body=photos.MAX_UPLOAD_BODY)

    @router.get("/projects/{project_id}/photos/{photo_id}")
    async def photo(request: Request, project_id: str, photo_id: str) -> Response:
        def handler(s, p, _):
            photo_ref(project_id, photo_id)
            found = s.get_photo(p, project_id, photo_id)
            # Sent as a download, like a page: the app origin never serves someone's upload as something a browser will open.
            return Response(found["bytes"], media_type="application/octet-stream", headers={
                **PRIVATE, "Content-Disposition": f'attachment; filename="{photo_id}.jpg"', "X-Photo-Sha256": found["sha256"],
                "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-origin"})
        return await run(request, handler, write=False)

    @router.post("/projects/{project_id}/photos/{photo_id}/remove")
    async def remove_photo(request: Request, project_id: str, photo_id: str) -> Response:
        def handler(s, p, _):
            photo_ref(project_id, photo_id)
            return s.remove_photo(p, project_id, photo_id, request.state.idempotency_key)
        return await run(request, handler, write=True)

    @router.post("/projects/{project_id}/restore")
    async def restore(request: Request, project_id: str) -> Response:
        def handler(s, p, _):
            opaque(project_id)
            return s.restore(p, project_id, request.state.body, request.state.idempotency_key)
        return await run(request, handler, write=True, model=contracts.Restore)

    @router.delete("/projects/{project_id}")
    async def delete(request: Request, project_id: str) -> Response:
        def handler(s, p, _):
            opaque(project_id)
            return s.delete_project(p, project_id, request.state.body, request.state.idempotency_key)
        return await run(request, handler, write=True, model=contracts.DeleteProject)

    return router
