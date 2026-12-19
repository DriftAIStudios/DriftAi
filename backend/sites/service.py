"""Website service rules: access, idempotency, the job queue, immutable versions, limits and retention.

Every public method opens one short transaction. Nothing here calls a model, renders or touches the network.
"""

from __future__ import annotations

import hashlib
import json
import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from . import photos as P
from .config import SiteSettings
from .contracts import TERMINAL, LiteralEditTurn, MessageTurn, PlacePhotoTurn
from .document import DocumentError, check_text, diff as diff_documents, outline, photo_ids, photo_places
from .renderer import RENDERER_VERSION
from .repository import SCHEMA_PHOTOS, Json, SiteStore, StorageError, Tx, iso, utcnow

log = logging.getLogger("drift.sites.service")
MAX_CLAIMS = 3
IDEMPOTENCY_KEEP_DAYS = 2
SUBMIT_LOCK = 0x5174_E001  # one advisory lock for the limit checks in submit (PostgreSQL only)
MAX_PROVIDER_ATTEMPTS = 2
PURGE_GRACE_DAYS = 7
LABELS = {
    "queued": "Queued", "planning": "Planning the page", "rendering": "Building the page", "validating": "Checking the page",
    "ready": "Draft ready", "answered": "Answered", "needs_input": "Waiting for your answer", "unsupported": "Not available here",
    "failed": "Could not finish", "cancelled": "Stopped", "conflict": "The draft changed elsewhere",
    "retry_wait": "Waiting to try again", "cancel_requested": "Stopping",
}
RETENTION_NOTICE = "Private drafts are kept for {days} days after the last change, then deleted. You can delete a project at any time."


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, *, retryable: bool = False, headers: dict | None = None, detail: dict | None = None):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message
        self.retryable, self.headers, self.detail = retryable, headers or {}, detail


class JobStop(Exception):
    """The worker must end this job now with the given terminal state."""

    def __init__(self, state: str, code: str | None = None, message: str | None = None):
        super().__init__(code or state)
        self.state, self.code, self.message = state, code, message


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_urlsafe(16)}"


def _hash(payload: Any) -> str:
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def not_found() -> ApiError:
    """A new instance each time: re-raising one shared exception would grow its traceback and keep request frames alive."""
    return ApiError(404, "not_found", "That project is not available.")


class SiteService:
    def __init__(self, store: SiteStore, settings: SiteSettings, clock: Callable[[], datetime] = utcnow):
        self.store, self.settings, self.clock = store, settings, clock
        self._photos_ready = False

    # ───────── small helpers ─────────

    def _day(self, now: datetime) -> str:
        return now.astimezone(timezone.utc).strftime("%Y-%m-%d")

    def _project(self, tx: Tx, principal, project_id: str, *, lock: bool = False) -> dict:
        now = self.clock()
        if lock and self.store.for_update:
            tx.q("SELECT project_id FROM site_projects WHERE project_id=?" + self.store.for_update, (project_id,))
        row = tx.one(
            "SELECT p.* FROM site_projects p JOIN site_members m ON m.workspace_id=p.workspace_id "
            "JOIN site_workspaces w ON w.workspace_id=p.workspace_id "
            "WHERE p.project_id=? AND m.issuer=? AND m.subject=? AND m.status='active' AND w.status='active' "
            "AND p.status='active' AND p.retention_until>?", (project_id, principal.issuer, principal.subject, now))
        if not row:
            raise not_found()  # the same answer whether it is missing, deleted or someone else's
        return row

    def _replay(self, tx: Tx, principal, route: str, scope: str, key: str, payload: Any) -> tuple[tuple[int, dict] | None, str]:
        digest = _hash(payload)
        row = tx.one("SELECT payload_hash, status_code, response FROM site_idempotency WHERE issuer=? AND subject=? AND route=? AND scope=? AND idem_key=?",
                     (principal.issuer, principal.subject, route, scope, key))
        if not row:
            return None, digest
        if row["payload_hash"] != digest:
            raise ApiError(409, "idempotency_mismatch", "This request key was already used for a different request.")
        return (row["status_code"], Tx.js(row["response"])), digest

    def _remember(self, tx: Tx, principal, route: str, scope: str, key: str, digest: str, status: int, response: dict) -> None:
        tx.x("INSERT INTO site_idempotency (issuer, subject, route, scope, idem_key, payload_hash, status_code, response, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
             (principal.issuer, principal.subject, route, scope, key, digest, status, Json(response), self.clock()))

    def _event(self, tx: Tx, job_id: str, stage: str, label: str | None = None) -> int:
        row = tx.one("SELECT last_seq, claims FROM site_jobs WHERE job_id=?", (job_id,))
        seq = row["last_seq"] + 1
        tx.x("INSERT INTO site_events (job_id, seq, stage, label, attempt, created_at) VALUES (?,?,?,?,?,?)",
             (job_id, seq, stage, label or LABELS[stage], row["claims"], self.clock()))
        tx.x("UPDATE site_jobs SET last_seq=?, updated_at=? WHERE job_id=?", (seq, self.clock(), job_id))
        return seq

    def _message(self, tx: Tx, project_id: str, actor: str, kind: str, body: str, **extra: Any) -> str:
        message_id = new_id("m")
        seq = tx.one("SELECT coalesce(max(seq),0)+1 AS n FROM site_messages WHERE project_id=?", (project_id,))["n"]
        detail = extra.get("detail")
        tx.x("INSERT INTO site_messages (message_id, project_id, seq, client_message_id, actor, kind, body, reply_to, selected_node, origin, "
             "base_version, result_version, job_id, detail, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
             (message_id, project_id, seq, extra.get("client_message_id"), actor, kind, body[:4000], extra.get("reply_to"), extra.get("selected_node"),
              extra.get("origin"), extra.get("base_version"), extra.get("result_version"), extra.get("job_id"),
              Json(detail) if detail is not None else None, self.clock()))
        return message_id

    def _finish(self, tx: Tx, job: dict, state: str, *, reply: str | None = None, kind: str = "reply", origin: str | None = None,
                error: dict | None = None, version: str | None = None, detail: dict | None = None, label: str | None = None) -> None:
        """Record a terminal state, its event, the assistant line and the usage settlement together."""
        now, job_id = self.clock(), job["job_id"]
        reply_id = None
        if reply:
            reply_id = self._message(tx, job["project_id"], "assistant", kind, reply, origin=origin, job_id=job_id,
                                     base_version=job["base_version"], result_version=version, detail=detail)
        outcome = {"reply": reply, "replyMessageId": reply_id, "error": error, "verified": True if version else None}
        tx.x("UPDATE site_jobs SET state=?, active=?, origin=?, result_version=?, outcome=?, error_code=?, lease_owner=NULL, lease_expires=NULL, updated_at=? WHERE job_id=?",
             (state, False, origin, version, Json(outcome), (error or {}).get("code"), now, job_id))
        self._event(tx, job_id, state, label)
        tx.x("UPDATE site_usage SET state='released', updated_at=? WHERE job_id=? AND attempt=0 AND state='reserved'", (now, job_id))
        # A provider attempt without a recorded receipt may still have been billed. Keep it for reconciliation.
        tx.x("UPDATE site_usage SET state='reconcile', updated_at=? WHERE job_id=? AND state='dispatched'", (now, job_id))

    # ───────── capabilities and readiness ─────────

    def capabilities(self) -> dict:
        s = self.settings
        reasons = s.problems()
        schema = worker = photos = False
        last_success = None
        if s.mode != "off" and s.database_url:
            try:
                with self.store.tx(write=False) as tx:
                    schema = bool(tx.one("SELECT version FROM site_schema_version WHERE version=1"))
                    photos = schema and self._has_photos(tx)
                    beat = tx.one("SELECT max(last_seen) AS seen, max(last_success) AS ok FROM site_worker_heartbeat")
                    seen = Tx.ts(beat["seen"]) if beat else None
                    worker = bool(seen and self.clock() - seen < timedelta(seconds=max(15, 3 * s.heartbeat_seconds)))
                    if s.mode == "provider":
                        done = tx.one("SELECT max(updated_at) AS t FROM site_jobs WHERE origin='provider' AND state IN ('ready','answered','needs_input')")
                        last_success = Tx.ts(done["t"]) if done else None
            except StorageError:
                reasons = reasons + ["storage_unreachable"]
        if s.mode != "off":
            if not schema and "storage_unreachable" not in reasons:
                reasons = reasons + ["schema_missing"]
            if not worker:
                reasons = reasons + ["worker_not_seen"]
        enabled = not reasons
        ai_mode = {"fixture": "fixture", "provider": "ai"}.get(s.mode)
        return {
            "enabled": enabled,
            "modes": ["local"] + ([ai_mode] if enabled and ai_mode else []),
            "status": {"fixture": "Test response · No live AI", "provider": "AI draft · Private"}.get(s.mode, "Local template · This tab only") if enabled else "Local template · This tab only",
            "reasons": reasons,
            "readiness": {
                "schema": schema, "queue": schema, "worker": worker, "renderer": RENDERER_VERSION,
                # Configured is not the same as proven. Only a completed provider turn sets lastSuccessAt.
                "provider": "not_applicable" if s.mode != "provider" else ("turn_completed" if last_success else "configured_unverified"),
                "lastSuccessAt": iso(last_success) if last_success else None,
            },
            "limits": {"messageChars": 650, "requestBytes": 32768, "pagesPerSite": 1, "versionsPerProject": s.max_versions,
                       "dailyRequests": s.user_daily_limit if enabled else 0},
            # Photos need the second schema file. Without it everything else still works.
            "photos": {"available": bool(enabled and photos), "perProject": P.MAX_PHOTOS, "maxBytes": P.MAX_PHOTO_BYTES, "minSide": P.MIN_SIDE,
                       "maxSide": P.MAX_SIDE, "descriptionChars": P.MAX_DESCRIPTION, "format": "image/jpeg"},
            "publish": False, "referenceFetch": False, "background": False,
            "retention": RETENTION_NOTICE.format(days=s.retention_days) if enabled else None,
        }

    def _require_accepting(self) -> None:
        if not self.settings.accepting():
            raise ApiError(503, "builder_unavailable", "The website builder is not available right now. Local examples still work.", retryable=True)

    # ───────── projects ─────────

    def create_project(self, principal, body, key: str) -> tuple[int, dict]:
        self._require_accepting()
        now = self.clock()
        payload = body.model_dump()
        with self.store.tx() as tx:
            replay, digest = self._replay(tx, principal, "create_project", "", key, payload)
            if replay:
                return replay
            ws = tx.one("SELECT workspace_id, status FROM site_workspaces WHERE issuer=? AND subject=?", (principal.issuer, principal.subject))
            if ws and ws["status"] != "active":
                raise ApiError(403, "access_revoked", "This account can no longer use the website builder.")
            if not ws:
                ws = {"workspace_id": new_id("w")}
                tx.x("INSERT INTO site_workspaces (workspace_id, issuer, subject, status, created_at) VALUES (?,?,?,'active',?)",
                     (ws["workspace_id"], principal.issuer, principal.subject, now))
                tx.x("INSERT INTO site_members (workspace_id, issuer, subject, role, status, created_at) VALUES (?,?,?,'owner','active',?)",
                     (ws["workspace_id"], principal.issuer, principal.subject, now))
            count = tx.one("SELECT count(*) AS n FROM site_projects WHERE workspace_id=? AND status='active'", (ws["workspace_id"],))["n"]
            if count >= 25:
                raise ApiError(409, "project_limit", "You have reached the number of projects you can keep. Delete one to start another.")
            project_id = new_id("p")
            until = now + timedelta(days=self.settings.retention_days)
            tx.x("INSERT INTO site_projects (project_id, workspace_id, display_name, head_version, revision, consent_version, status, retention_until, created_at, updated_at) "
                 "VALUES (?,?,?,NULL,0,?,'active',?,?,?)",
                 (project_id, ws["workspace_id"], body.displayName or "Untitled site", body.consentVersion, until, now, now))
            response = {"projectId": project_id, "displayName": body.displayName or "Untitled site", "headVersion": None, "revision": 0,
                        "retention": {"until": iso(until), "notice": RETENTION_NOTICE.format(days=self.settings.retention_days)}}
            self._remember(tx, principal, "create_project", "", key, digest, 201, response)
            return 201, response

    def _project_view(self, tx: Tx, p: dict) -> dict:
        active = tx.one("SELECT job_id, state FROM site_jobs WHERE project_id=? AND active", (p["project_id"],))
        head = tx.one("SELECT number FROM site_versions WHERE version_id=?", (p["head_version"],)) if p["head_version"] else None
        return {"projectId": p["project_id"], "displayName": p["display_name"], "headVersion": p["head_version"],
                "headNumber": head["number"] if head else None, "revision": p["revision"],
                "activeJob": {"jobId": active["job_id"], "state": active["state"]} if active else None,
                "updatedAt": iso(Tx.ts(p["updated_at"])),
                "retention": {"until": iso(Tx.ts(p["retention_until"])), "notice": RETENTION_NOTICE.format(days=self.settings.retention_days)}}

    def list_projects(self, principal, limit: int = 20, before: str | None = None) -> dict:
        limit = max(1, min(limit, 50))
        with self.store.tx(write=False) as tx:
            rows = tx.q(
                "SELECT p.* FROM site_projects p JOIN site_members m ON m.workspace_id=p.workspace_id JOIN site_workspaces w ON w.workspace_id=p.workspace_id "
                "WHERE m.issuer=? AND m.subject=? AND m.status='active' AND w.status='active' AND p.status='active' AND p.retention_until>? "
                "AND (CAST(? AS TEXT) IS NULL OR p.project_id < ?) ORDER BY p.project_id DESC LIMIT ?",
                (principal.issuer, principal.subject, self.clock(), before, before, limit + 1))
            items = [self._project_view(tx, r) for r in rows[:limit]]
            items.sort(key=lambda i: i["updatedAt"], reverse=True)
            return {"projects": items, "next": rows[limit - 1]["project_id"] if len(rows) > limit else None}

    def get_project(self, principal, project_id: str) -> dict:
        with self.store.tx(write=False) as tx:
            p = self._project(tx, principal, project_id)
            view = self._project_view(tx, p)
            rows = tx.q("SELECT * FROM site_messages WHERE project_id=? ORDER BY seq DESC LIMIT 20", (project_id,))
            view["messages"] = [self._message_view(r) for r in reversed(rows)]
            view["pendingClarification"] = self._pending_clarification(tx, project_id)
            return view

    def _pending_clarification(self, tx: Tx, project_id: str) -> dict | None:
        last = tx.one("SELECT * FROM site_messages WHERE project_id=? AND actor<>'system' ORDER BY seq DESC LIMIT 1", (project_id,))
        if last and last["kind"] == "clarify":
            return {"messageId": last["message_id"], "question": last["body"], "baseVersion": last["base_version"]}
        return None

    @staticmethod
    def _message_view(r: dict) -> dict:
        return {"id": r["message_id"], "seq": r["seq"], "actor": r["actor"], "kind": r["kind"], "text": r["body"], "origin": r["origin"],
                "versionId": r["result_version"], "baseVersion": r["base_version"], "replyTo": r["reply_to"], "jobId": r["job_id"],
                "clientMessageId": r["client_message_id"], "at": iso(Tx.ts(r["created_at"]))}

    def list_messages(self, principal, project_id: str, after: int = 0, limit: int = 50) -> dict:
        limit = max(1, min(limit, 100))
        with self.store.tx(write=False) as tx:
            self._project(tx, principal, project_id)
            rows = tx.q("SELECT * FROM site_messages WHERE project_id=? AND seq>? ORDER BY seq LIMIT ?", (project_id, max(0, after), limit))
            return {"messages": [self._message_view(r) for r in rows], "cursor": rows[-1]["seq"] if rows else after,
                    "pendingClarification": self._pending_clarification(tx, project_id)}

    # ───────── accepting one turn ─────────

    def submit(self, principal, project_id: str, body: MessageTurn | LiteralEditTurn | PlacePhotoTurn, key: str) -> tuple[int, dict]:
        now = self.clock()
        payload = body.model_dump()
        placing = isinstance(body, PlacePhotoTurn)
        literal = placing or isinstance(body, LiteralEditTurn)      # either way: applied as written, no model, nothing reserved
        with self.store.tx() as tx:
            p = self._project(tx, principal, project_id, lock=True)
            # Idempotency first, so a retry of an accepted request is answered even though the head has moved on.
            replay, digest = self._replay(tx, principal, "submit", project_id, key, payload)
            if replay:
                return replay
            self._require_accepting()
            active = tx.one("SELECT job_id FROM site_jobs WHERE project_id=? AND active", (project_id,))
            if active:
                raise ApiError(409, "active_job", "Drift is still working on the last request. Wait for it or stop it first.", detail={"jobId": active["job_id"]})
            if p["head_version"] != body.baseVersion or p["revision"] != body.expectedRevision:
                raise ApiError(409, "stale_base", "This draft changed in another tab. Review the latest version first.",
                               detail={"headVersion": p["head_version"], "revision": p["revision"]})
            if literal and not p["head_version"]:
                raise ApiError(422, "nothing_to_edit", "There is no draft to edit yet.")
            reply_to = None if literal else body.replyTo
            if reply_to:
                pending = self._pending_clarification(tx, project_id)
                if not pending or pending["messageId"] != reply_to:
                    raise ApiError(422, "invalid_reply", "That question is no longer waiting for an answer.")
            if tx.one("SELECT 1 AS x FROM site_messages WHERE project_id=? AND client_message_id=?", (project_id, body.clientMessageId)):
                raise ApiError(409, "duplicate_message", "This message was already sent.")
            ws = p["workspace_id"]
            day = self._day(now)
            if self.store.engine == "postgres":
                # The counts below span projects, so the project row lock does not serialize them. SQLite writes are already serial.
                tx.q("SELECT pg_advisory_xact_lock(?)", (SUBMIT_LOCK,))
            used = tx.one("SELECT count(*) AS n FROM site_usage WHERE workspace_id=? AND usage_day=? AND attempt=0", (ws, day))["n"]
            if used >= self.settings.user_daily_limit:
                reset = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
                raise ApiError(429, "quota_exceeded", "You have used today's website requests. They reset at midnight UTC.",
                               headers={"Retry-After": str(max(1, int((reset - now).total_seconds())))}, detail={"resetAt": iso(reset)})
            if tx.one("SELECT count(*) AS n FROM site_jobs WHERE active")["n"] >= self.settings.max_queue_depth:
                raise ApiError(429, "busy", "The builder is busy. Try again in a moment.", retryable=True, headers={"Retry-After": "15"})
            if p["revision"] >= self.settings.max_versions:
                raise ApiError(409, "version_limit", "This project has reached its version limit. Export it and start a new project.")
            reserve = 0 if literal else self.settings.reserve_micros()
            if self.settings.mode == "provider" and not literal:
                spent = tx.one("SELECT coalesce(sum(cost_micros),0) AS c, coalesce(sum(CASE WHEN state IN ('reserved','dispatched','reconcile') THEN reserved_micros ELSE 0 END),0) AS r "
                               "FROM site_usage WHERE usage_day=?", (day,))
                if spent["c"] + spent["r"] + reserve > self.settings.daily_spend_limit_micros:
                    raise ApiError(429, "quota_exceeded", "The builder has reached today's limit. Try again tomorrow.", headers={"Retry-After": "3600"})
            job_id = new_id("j")
            if placing:
                kind, job_payload = "literal_edit", {"place": body.place.model_dump()}
                if body.place.photo == "none":
                    text = "Photo: taken off the page"
                else:
                    self._need_photos(tx)
                    photo = tx.one("SELECT alt FROM site_photos WHERE project_id=? AND photo_id=? AND removed_at IS NULL", (project_id, body.place.photo))
                    if not photo:
                        raise ApiError(404, "not_found", "That photo is not in this draft.")
                    text = f"Photo: {photo['alt']}"
            elif literal:
                text, kind = f"{body.edit.field.capitalize()}: {body.edit.text}", "literal_edit"
                job_payload = {"edit": body.edit.model_dump()}
            else:
                text, kind = body.message, "message"
                job_payload = {"message": body.message, "selectedNodeId": body.selectedNodeId, "replyTo": reply_to}
            message_id = self._message(tx, project_id, "user", kind, text, client_message_id=body.clientMessageId, reply_to=reply_to,
                                       selected_node=None if literal else body.selectedNodeId, base_version=body.baseVersion, job_id=job_id,
                                       origin="direct_edit" if literal else None)
            tx.x("INSERT INTO site_jobs (job_id, workspace_id, project_id, issuer, subject, message_id, kind, payload, base_version, expected_revision, state, active, "
                 "next_run_at, deadline, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,'queued',?,?,?,?,?)",
                 (job_id, ws, project_id, principal.issuer, principal.subject, message_id, kind, Json(job_payload), body.baseVersion, body.expectedRevision,
                  True, now, now + timedelta(seconds=self.settings.job_deadline_seconds), now, now))
            tx.x("INSERT INTO site_usage (job_id, attempt, workspace_id, usage_day, state, reserved_micros, created_at, updated_at) VALUES (?,0,?,?,'reserved',?,?,?)",
                 (job_id, ws, day, reserve, now, now))
            self._event(tx, job_id, "queued")
            response = {"jobId": job_id, "messageId": message_id, "state": "queued", "cursor": 0, "baseVersion": body.baseVersion}
            self._remember(tx, principal, "submit", project_id, key, digest, 202, response)
            self.store.point("accept")
            return 202, response

    # ───────── reading and stopping a job ─────────

    def _job(self, tx: Tx, principal, project_id: str, job_id: str, lock: bool = False) -> tuple[dict, dict]:
        p = self._project(tx, principal, project_id, lock=lock)
        job = tx.one("SELECT * FROM site_jobs WHERE job_id=? AND project_id=?", (job_id, project_id))
        if not job:
            raise not_found()
        return p, job

    def get_job(self, principal, project_id: str, job_id: str, after: int = 0) -> dict:
        with self.store.tx(write=False) as tx:
            p, job = self._job(tx, principal, project_id, job_id)
            snapshot = after < 0 or after > job["last_seq"]
            if snapshot:  # a cursor this job never issued: send the whole current picture instead of guessing
                after = 0
            rows = tx.q("SELECT * FROM site_events WHERE job_id=? AND seq>? ORDER BY seq LIMIT 100", (job_id, after))
            outcome = Tx.js(job["outcome"]) or {}
            terminal = job["state"] in TERMINAL
            return {
                "jobId": job_id, "state": job["state"], "terminal": terminal, "origin": job["origin"],
                "events": [{"seq": r["seq"], "stage": r["stage"], "label": r["label"], "attempt": r["attempt"], "at": iso(Tx.ts(r["created_at"]))} for r in rows],
                "cursor": rows[-1]["seq"] if rows else after, "snapshot": snapshot,
                "retryAfterMs": None if terminal else 750,
                "reply": outcome.get("reply"), "replyMessageId": outcome.get("replyMessageId"),
                "versionId": job["result_version"], "verified": outcome.get("verified"),
                "headVersion": p["head_version"], "revision": p["revision"], "published": False,
                "error": outcome.get("error"),
            }

    def cancel(self, principal, project_id: str, job_id: str, key: str) -> tuple[int, dict]:
        with self.store.tx() as tx:
            p, job = self._job(tx, principal, project_id, job_id, lock=True)
            replay, digest = self._replay(tx, principal, "cancel", job_id, key, {})
            if replay:
                return replay
            if self.store.for_update:
                job = tx.one("SELECT * FROM site_jobs WHERE job_id=?" + self.store.for_update, (job_id,))
            if job["state"] == "ready":
                result = "already_committed"
            elif not job["active"]:
                result = "already_terminal"
            elif job["state"] in ("queued", "retry_wait"):
                self._finish(tx, job, "cancelled", reply="Stopped. No changes applied.", kind="notice", origin="system")
                result = "accepted"
            else:
                if job["state"] != "cancel_requested":
                    tx.x("UPDATE site_jobs SET state='cancel_requested', updated_at=? WHERE job_id=?", (self.clock(), job_id))
                    self._event(tx, job_id, "cancel_requested")
                result = "accepted"
            state = tx.one("SELECT state, result_version FROM site_jobs WHERE job_id=?", (job_id,))
            response = {"jobId": job_id, "result": result, "state": state["state"], "versionId": state["result_version"],
                        "headVersion": p["head_version"], "revision": p["revision"]}
            self._remember(tx, principal, "cancel", job_id, key, digest, 200, response)
            return 200, response

    # ───────── versions and artifacts ─────────

    def _version_view(self, tx: Tx, v: dict, full: bool = False) -> dict:
        art = tx.one("SELECT sha256, byte_count, mime FROM site_artifacts WHERE artifact_id=?", (v["artifact_id"],))
        view = {"versionId": v["version_id"], "number": v["number"], "parent": v["parent_version"], "restoredFrom": v["restored_from"],
                "origin": v["origin"], "jobId": v["job_id"], "schemaVersion": v["schema_version"], "rendererVersion": v["renderer_version"],
                "createdAt": iso(Tx.ts(v["created_at"])), "published": False,
                "artifact": {"sha256": art["sha256"], "bytes": art["byte_count"], "mime": art["mime"], "filename": f"drift-site-v{v['number']}.html"}}
        if full:
            document = Tx.js(v["document"])
            sources = tx.q("SELECT node_id, field, source_type FROM site_sources WHERE version_id=? ORDER BY node_id, field", (v["version_id"],))
            view.update({"document": document, "outline": outline(document), "photoPlaces": photo_places(document), "diff": Tx.js(v["diff"]),
                         "constraints": [{"rule": c["rule"], "label": c["label"]} for c in Tx.js(v["constraints"])],
                         "assumptions": Tx.js(v["assumptions"]),
                         "sources": [{"node": s["node_id"], "field": s["field"], "sourceType": s["source_type"]} for s in sources]})
        return view

    def list_versions(self, principal, project_id: str, before: int | None = None, limit: int = 20) -> dict:
        limit = max(1, min(limit, 50))
        with self.store.tx(write=False) as tx:
            p = self._project(tx, principal, project_id)
            rows = tx.q("SELECT * FROM site_versions WHERE project_id=? AND (CAST(? AS INTEGER) IS NULL OR number<?) ORDER BY number DESC LIMIT ?",
                        (project_id, before, before, limit + 1))
            return {"versions": [self._version_view(tx, r) for r in rows[:limit]], "next": rows[limit - 1]["number"] if len(rows) > limit else None,
                    "headVersion": p["head_version"], "revision": p["revision"]}

    def _version(self, tx: Tx, project_id: str, version_id: str) -> dict:
        v = tx.one("SELECT * FROM site_versions WHERE version_id=? AND project_id=?", (version_id, project_id))
        if not v:
            raise not_found()
        return v

    def get_version(self, principal, project_id: str, version_id: str) -> dict:
        with self.store.tx(write=False) as tx:
            self._project(tx, principal, project_id)
            return self._version_view(tx, self._version(tx, project_id, version_id), full=True)

    def get_artifact(self, principal, project_id: str, version_id: str) -> dict:
        """The immutable bytes for one version. Verified against the manifest on every read."""
        with self.store.tx(write=False) as tx:
            p = self._project(tx, principal, project_id)
            v = self._version(tx, project_id, version_id)
            art = tx.one("SELECT * FROM site_artifacts WHERE artifact_id=? AND workspace_id=?", (v["artifact_id"], p["workspace_id"]))
            if not art:
                raise ApiError(500, "artifact_missing", "This version exists, but its page could not be loaded.", retryable=True)
            data = self._whole(tx, project_id, Tx.blob(art["body"]))
            self.store.point("read_artifact")
            if len(data) != art["byte_count"] or hashlib.sha256(data).hexdigest() != art["sha256"]:
                raise ApiError(500, "artifact_corrupt", "This version exists, but its saved page failed a safety check.")
            return {"bytes": data, "sha256": art["sha256"], "filename": f"drift-site-v{v['number']}.html"}

    def restore(self, principal, project_id: str, body, key: str) -> tuple[int, dict]:
        now = self.clock()
        with self.store.tx() as tx:
            p = self._project(tx, principal, project_id, lock=True)
            replay, digest = self._replay(tx, principal, "restore", project_id, key, body.model_dump())
            if replay:
                return replay
            self._require_accepting()
            if tx.one("SELECT 1 AS x FROM site_jobs WHERE project_id=? AND active", (project_id,)):
                raise ApiError(409, "active_job", "Drift is still working on the last request. Wait for it or stop it first.")
            if p["head_version"] != body.expectedHead or p["revision"] != body.expectedRevision:
                raise ApiError(409, "stale_base", "This draft changed in another tab. Review the latest version first.",
                               detail={"headVersion": p["head_version"], "revision": p["revision"]})
            target = self._version(tx, project_id, body.targetVersion)
            if target["version_id"] == p["head_version"]:
                raise ApiError(409, "already_current", "That version is already the current draft.")
            if p["revision"] >= self.settings.max_versions:
                raise ApiError(409, "version_limit", "This project has reached its version limit. Export it and start a new project.")
            head = self._version(tx, project_id, p["head_version"])
            version_id, number = new_id("v"), p["revision"] + 1
            document = Tx.js(target["document"])
            tx.x("INSERT INTO site_versions (version_id, project_id, number, parent_version, restored_from, job_id, origin, schema_version, renderer_version, document, diff, "
                 "constraints, assumptions, artifact_id, created_at) VALUES (?,?,?,?,?,NULL,'restore',?,?,?,?,?,?,?,?)",
                 (version_id, project_id, number, p["head_version"], target["version_id"], target["schema_version"], target["renderer_version"],
                  Json(document), Json(diff_documents(Tx.js(head["document"]), document)), Json(Tx.js(target["constraints"])), Json(Tx.js(target["assumptions"])),
                  target["artifact_id"], now))
            tx.x("INSERT INTO site_sources (project_id, version_id, node_id, field, source_type, reference, scope, confidence) "
                 "SELECT project_id, ?, node_id, field, source_type, reference, scope, confidence FROM site_sources WHERE version_id=?", (version_id, target["version_id"]))
            tx.x("UPDATE site_projects SET head_version=?, revision=?, display_name=?, updated_at=?, retention_until=? WHERE project_id=?",
                 (version_id, number, document["name"][:80], now, now + timedelta(days=self.settings.retention_days), project_id))
            self._message(tx, project_id, "system", "notice", f"Restored version {target['number']} as version {number}. No model was used.",
                          origin="restore", base_version=p["head_version"], result_version=version_id)
            response = {"versionId": version_id, "number": number, "headVersion": version_id, "revision": number, "restoredFrom": target["version_id"],
                        "origin": "restore", "published": False}
            self._remember(tx, principal, "restore", project_id, key, digest, 201, response)
            return 201, response

    def delete_project(self, principal, project_id: str, body, key: str) -> tuple[int, dict]:
        now = self.clock()
        with self.store.tx() as tx:
            replay, digest = self._replay(tx, principal, "delete", project_id, key, body.model_dump())
            if replay:
                return replay
            p = self._project(tx, principal, project_id, lock=True)
            if p["revision"] != body.expectedRevision:
                raise ApiError(409, "stale_base", "This draft changed in another tab. Review the latest version first.",
                               detail={"headVersion": p["head_version"], "revision": p["revision"]})
            purge = now + timedelta(days=PURGE_GRACE_DAYS)
            for job in tx.q("SELECT * FROM site_jobs WHERE project_id=? AND active", (project_id,)):
                self._finish(tx, job, "cancelled", origin="system", label="Stopped because the project was deleted")
            tx.x("UPDATE site_projects SET status='deleted', deleted_at=?, purge_after=?, updated_at=? WHERE project_id=?", (now, purge, now, project_id))
            response = {"projectId": project_id, "status": "pending_purge", "purgeAfter": iso(purge)}
            self._remember(tx, principal, "delete", project_id, key, digest, 202, response)
            return 202, response

    def purge_expired(self) -> int:
        """Remove projects past their purge date or retention date. Returns how many were removed."""
        now, removed = self.clock(), 0
        with self.store.tx() as tx:
            # Retry keys are useless after a short while, and some hold a project's display name.
            tx.x("DELETE FROM site_idempotency WHERE created_at<?", (now - timedelta(days=IDEMPOTENCY_KEEP_DAYS),))
            rows = tx.q("SELECT project_id FROM site_projects p WHERE ((status='deleted' AND purge_after<=?) OR retention_until<=?) "
                        "AND NOT EXISTS (SELECT 1 FROM site_jobs j WHERE j.project_id=p.project_id AND j.active) LIMIT 20", (now, now))
            for row in rows:
                pid = row["project_id"]
                tx.x("UPDATE site_projects SET head_version=NULL WHERE project_id=?", (pid,))
                tx.x("DELETE FROM site_sources WHERE project_id=?", (pid,))
                open_spend = tx.one("SELECT count(*) AS n FROM site_usage WHERE state='reconcile' AND job_id IN (SELECT job_id FROM site_jobs WHERE project_id=?)", (pid,))["n"]
                if open_spend:  # usage rows belong to their jobs and go with them; say so instead of losing the trail silently
                    log.warning("purging project with unreconciled provider attempts project=%s count=%s", pid, open_spend)
                tx.x("DELETE FROM site_events WHERE job_id IN (SELECT job_id FROM site_jobs WHERE project_id=?)", (pid,))
                tx.x("DELETE FROM site_usage WHERE job_id IN (SELECT job_id FROM site_jobs WHERE project_id=?)", (pid,))
                tx.x("DELETE FROM site_versions WHERE project_id=?", (pid,))
                tx.x("DELETE FROM site_jobs WHERE project_id=?", (pid,))
                tx.x("DELETE FROM site_messages WHERE project_id=?", (pid,))
                tx.x("DELETE FROM site_artifacts WHERE project_id=?", (pid,))
                if self._has_photos(tx):
                    tx.x("DELETE FROM site_photos WHERE project_id=?", (pid,))
                tx.x("DELETE FROM site_idempotency WHERE scope=?", (pid,))
                tx.x("DELETE FROM site_projects WHERE project_id=?", (pid,))
                removed += 1
        return removed

    # ───────── photos ─────────

    def _has_photos(self, tx: Tx) -> bool:
        """Has the photos table been created? A yes is remembered; a no is asked again next time."""
        if not self._photos_ready:
            self._photos_ready = bool(tx.one("SELECT version FROM site_schema_version WHERE version=?", (SCHEMA_PHOTOS,)))
        return self._photos_ready

    def _need_photos(self, tx: Tx) -> None:
        if not self._has_photos(tx):
            raise ApiError(503, "photos_unavailable", "Photo uploads are not set up on this server yet. Everything else works.")

    def _whole(self, tx: Tx, project_id: str, body: bytes) -> bytes:
        """A stored page with its photos put back. The caller checks the result against the version's SHA-256."""
        wanted = P.marked(body)
        if not wanted or not self._has_photos(tx):
            return body
        found = {}
        for photo_id in wanted:
            row = tx.one("SELECT body FROM site_photos WHERE project_id=? AND photo_id=?", (project_id, photo_id))
            if row:
                found[photo_id] = Tx.blob(row["body"])
        return P.unpack(body, found)

    def _on_page(self, tx: Tx, p: dict) -> set[str]:
        head = tx.one("SELECT document FROM site_versions WHERE version_id=?", (p["head_version"],)) if p["head_version"] else None
        return set(photo_ids(Tx.js(head["document"]))) if head else set()

    @staticmethod
    def _photo_view(r: dict, on_page: set[str]) -> dict:
        return {"photoId": r["photo_id"], "description": r["alt"], "width": r["width"], "height": r["height"], "bytes": r["byte_count"],
                "shape": P.shape(r["width"], r["height"]), "onPage": r["photo_id"] in on_page, "sha256": r["sha256"],
                "createdAt": iso(Tx.ts(r["created_at"]))}

    def list_photos(self, principal, project_id: str) -> dict:
        with self.store.tx(write=False) as tx:
            p = self._project(tx, principal, project_id)
            self._need_photos(tx)
            rows = tx.q("SELECT photo_id, alt, width, height, byte_count, sha256, created_at FROM site_photos WHERE project_id=? AND removed_at IS NULL "
                        "ORDER BY created_at, photo_id", (project_id,))
            on_page = self._on_page(tx, p)
            return {"photos": [self._photo_view(r, on_page) for r in rows], "limit": P.MAX_PHOTOS}

    def add_photo(self, principal, project_id: str, body, key: str) -> tuple[int, dict]:
        """Store one photo. The bytes are checked and rewritten without metadata before anything is saved."""
        self._require_accepting()
        now = self.clock()
        try:
            check_text("photo", "description", body.description)
            picture, width, height = P.clean_jpeg(P.decode_upload(body.data))
        except P.PhotoError as e:
            raise ApiError(422, e.code, e.message) from None
        except DocumentError:
            raise ApiError(422, "invalid_request", "The description contains a character that cannot be saved.", detail={"field": "description"}) from None
        description = " ".join(body.description.split())
        with self.store.tx() as tx:
            replay, digest = self._replay(tx, principal, "photo_add", project_id, key, {"description": body.description, "sha256": hashlib.sha256(picture).hexdigest()})
            if replay:
                return replay
            p = self._project(tx, principal, project_id, lock=True)
            self._need_photos(tx)
            rows = tx.q("SELECT photo_id, removed_at, sha256 FROM site_photos WHERE project_id=?", (project_id,))
            if sum(1 for r in rows if r["removed_at"] is None) >= P.MAX_PHOTOS:
                raise ApiError(409, "photo_limit", f"A draft can hold {P.MAX_PHOTOS} photos. Remove one to add another.")
            if len(rows) >= P.MAX_STORED:
                raise ApiError(409, "photo_limit", "This draft has held as many photos as it can. Start a new draft to add more.")
            sha = hashlib.sha256(picture).hexdigest()
            if any(r["sha256"] == sha and r["removed_at"] is None for r in rows):
                raise ApiError(409, "photo_duplicate", "That photo is already in this draft.")
            taken = {r["photo_id"] for r in rows}
            photo_id = next(f"photo_{n}" for n in range(1, P.MAX_STORED + 2) if f"photo_{n}" not in taken)
            tx.x("INSERT INTO site_photos (project_id, photo_id, workspace_id, alt, body, sha256, byte_count, width, height, created_at, removed_at, used_at) "
                 "VALUES (?,?,?,?,?,?,?,?,?,?,NULL,NULL)", (project_id, photo_id, p["workspace_id"], description, picture, sha, len(picture), width, height, now))
            tx.x("UPDATE site_projects SET updated_at=?, retention_until=? WHERE project_id=?",
                 (now, now + timedelta(days=self.settings.retention_days), project_id))
            view = self._photo_view({"photo_id": photo_id, "alt": description, "width": width, "height": height, "byte_count": len(picture), "sha256": sha,
                                     "created_at": now}, set())
            response = {"photo": view}
            self._remember(tx, principal, "photo_add", project_id, key, digest, 201, response)
            return 201, response

    def get_photo(self, principal, project_id: str, photo_id: str) -> dict:
        """One stored photo, for the builder's own thumbnail. Checked against its recorded hash on every read."""
        with self.store.tx(write=False) as tx:
            self._project(tx, principal, project_id)
            self._need_photos(tx)
            row = tx.one("SELECT body, sha256, byte_count FROM site_photos WHERE project_id=? AND photo_id=? AND removed_at IS NULL", (project_id, photo_id))
            if not row:
                raise not_found()
            data = Tx.blob(row["body"])
            if len(data) != row["byte_count"] or hashlib.sha256(data).hexdigest() != row["sha256"]:
                raise ApiError(500, "photo_corrupt", "This photo could not be loaded.")
            return {"bytes": data, "sha256": row["sha256"]}

    def remove_photo(self, principal, project_id: str, photo_id: str, key: str) -> tuple[int, dict]:
        """Stop offering a photo. One that no saved version shows is erased; one that a version shows stays with that version."""
        now = self.clock()
        with self.store.tx() as tx:
            replay, digest = self._replay(tx, principal, "photo_remove", project_id, key, {"photo": photo_id})
            if replay:
                return replay
            p = self._project(tx, principal, project_id, lock=True)
            self._need_photos(tx)
            row = tx.one("SELECT used_at FROM site_photos WHERE project_id=? AND photo_id=? AND removed_at IS NULL", (project_id, photo_id))
            if not row:
                raise not_found()
            if photo_id in self._on_page(tx, p):
                raise ApiError(409, "photo_in_use", "This photo is on your page. Ask Drift to take it off the page first, then remove it here.")
            kept = row["used_at"] is not None
            if kept:
                tx.x("UPDATE site_photos SET removed_at=? WHERE project_id=? AND photo_id=?", (now, project_id, photo_id))
            else:
                tx.x("DELETE FROM site_photos WHERE project_id=? AND photo_id=?", (project_id, photo_id))
            response = {"photoId": photo_id, "removed": True, "keptInEarlierVersions": kept}
            self._remember(tx, principal, "photo_remove", project_id, key, digest, 200, response)
            return 200, response

    def photo_bodies(self, job: dict, wanted: list[str]) -> dict[str, dict]:
        """The pictures a page is about to show, for the renderer. Removed photos that earlier versions use are included."""
        if not wanted:
            return {}
        with self.store.tx(write=False) as tx:
            if not self._has_photos(tx):
                return {}
            out = {}
            for photo_id in wanted:
                r = tx.one("SELECT alt, body, width, height FROM site_photos WHERE project_id=? AND photo_id=?", (job["project_id"], photo_id))
                if r:
                    out[photo_id] = {"body": Tx.blob(r["body"]), "alt": r["alt"], "width": r["width"], "height": r["height"]}
            return out

    # ───────── worker side ─────────

    def worker_beat(self, worker_id: str, success: bool = False) -> None:
        now = self.clock()
        with self.store.tx() as tx:
            if not tx.x("UPDATE site_worker_heartbeat SET last_seen=? WHERE worker_id=?", (now, worker_id)):
                tx.x("INSERT INTO site_worker_heartbeat (worker_id, last_seen) VALUES (?,?)", (worker_id, now))
            if success:
                tx.x("UPDATE site_worker_heartbeat SET last_success=? WHERE worker_id=?", (now, worker_id))

    def claim(self, worker_id: str) -> dict | None:
        """Lease the next due job. Jobs that cannot run are finished here and the next one is tried."""
        for _ in range(10):
            now = self.clock()
            with self.store.tx() as tx:
                job = tx.one(
                    "SELECT * FROM site_jobs WHERE active AND ((state='queued' AND next_run_at<=?) OR "
                    "(state IN ('retry_wait','planning','rendering','validating','cancel_requested') AND (lease_expires IS NULL OR lease_expires<?))) "
                    "ORDER BY created_at LIMIT 1" + self.store.skip_locked, (now, now))
                if not job:
                    return None
                reclaimed = job["claims"] > 0 and job["state"] != "queued"
                ending = job["state"] == "cancel_requested" or Tx.ts(job["deadline"]) <= now or job["claims"] >= MAX_CLAIMS
                if ending and self.store.for_update:
                    # Ending a job writes a message, which needs the project row. Every other path locks the project before
                    # the job; this one already holds the job, so it takes the project only if it is free and otherwise waits a pass.
                    if not tx.q("SELECT project_id FROM site_projects WHERE project_id=?" + self.store.skip_locked, (job["project_id"],)):
                        return None
                if job["state"] == "cancel_requested":
                    self._finish(tx, job, "cancelled", reply="Stopped. No changes applied.", kind="notice", origin="system")
                    continue
                if Tx.ts(job["deadline"]) <= now:
                    self._finish(tx, job, "failed", reply="That took too long, so I stopped. Your last version is unchanged.", kind="failure", origin="system",
                                 error={"code": "deadline_exceeded", "retryable": True, "message": "The request ran out of time."})
                    continue
                if job["claims"] >= MAX_CLAIMS:
                    self._finish(tx, job, "failed", reply="I could not finish that after several tries. Your last version is unchanged.", kind="failure", origin="system",
                                 error={"code": "worker_retries_exhausted", "retryable": True, "message": "The request could not be completed."})
                    continue
                if reclaimed:  # the previous worker vanished; anything it sent to a provider has an unknown receipt
                    tx.x("UPDATE site_usage SET state='reconcile', updated_at=? WHERE job_id=? AND state='dispatched'", (now, job["job_id"]))
                tx.x("UPDATE site_jobs SET state='planning', fence=fence+1, claims=claims+1, lease_owner=?, lease_expires=?, updated_at=? WHERE job_id=?",
                     (worker_id, now + timedelta(seconds=self.settings.lease_seconds), now, job["job_id"]))
                self._event(tx, job["job_id"], "planning", "Picking the request back up" if reclaimed else None)
                fresh = tx.one("SELECT * FROM site_jobs WHERE job_id=?", (job["job_id"],))
                fresh["payload"] = Tx.js(fresh["payload"])
                fresh["deadline"] = Tx.ts(fresh["deadline"])
                return fresh
        return None

    def heartbeat(self, job: dict) -> str:
        """Extend the lease. Returns ok, cancel, deadline or lost."""
        now = self.clock()
        with self.store.tx() as tx:
            n = tx.x("UPDATE site_jobs SET lease_expires=?, updated_at=? WHERE job_id=? AND fence=? AND active",
                     (now + timedelta(seconds=self.settings.lease_seconds), now, job["job_id"], job["fence"]))
            if not n:
                return "lost"
            row = tx.one("SELECT state, deadline FROM site_jobs WHERE job_id=?", (job["job_id"],))
            if row["state"] == "cancel_requested":
                return "cancel"
            return "deadline" if Tx.ts(row["deadline"]) <= now else "ok"

    def peek(self, job: dict) -> str:
        """Cheap cancellation check between stages, without touching the lease."""
        with self.store.tx(write=False) as tx:
            row = tx.one("SELECT state, fence, active, deadline FROM site_jobs WHERE job_id=?", (job["job_id"],))
        if not row or not row["active"] or row["fence"] != job["fence"]:
            return "lost"
        if row["state"] == "cancel_requested":
            return "cancel"
        return "deadline" if Tx.ts(row["deadline"]) <= self.clock() else "ok"

    def advance(self, job: dict, stage: str, label: str | None = None) -> str:
        with self.store.tx() as tx:
            n = tx.x("UPDATE site_jobs SET state=?, updated_at=? WHERE job_id=? AND fence=? AND active AND state<>'cancel_requested'",
                     (stage, self.clock(), job["job_id"], job["fence"]))
            if not n:
                row = tx.one("SELECT state, fence, active FROM site_jobs WHERE job_id=?", (job["job_id"],))
                return "cancel" if row and row["active"] and row["fence"] == job["fence"] else "lost"
            self._event(tx, job["job_id"], stage, label)
            return "ok"

    def load(self, job: dict) -> dict:
        """Everything the planner may see, re-authorized at the moment of use."""
        now = self.clock()
        with self.store.tx(write=False) as tx:
            p = tx.one("SELECT p.* FROM site_projects p JOIN site_members m ON m.workspace_id=p.workspace_id JOIN site_workspaces w ON w.workspace_id=p.workspace_id "
                       "WHERE p.project_id=? AND m.issuer=? AND m.subject=? AND m.status='active' AND w.status='active'",
                       (job["project_id"], job["issuer"], job["subject"]))
            if not p or p["status"] != "active" or Tx.ts(p["retention_until"]) <= now:
                raise JobStop("cancelled", "access_ended")
            if p["head_version"] != job["base_version"] or p["revision"] != job["expected_revision"]:
                raise JobStop("conflict")
            head = tx.one("SELECT * FROM site_versions WHERE version_id=?", (p["head_version"],)) if p["head_version"] else None
            messages = tx.q("SELECT * FROM site_messages WHERE project_id=? ORDER BY seq", (job["project_id"],))
            sources = tx.q("SELECT node_id, field, source_type FROM site_sources WHERE version_id=?", (p["head_version"],)) if head else []
            mine = next(m for m in messages if m["message_id"] == job["message_id"])
            photos = tx.q("SELECT photo_id, alt, width, height, removed_at FROM site_photos WHERE project_id=? ORDER BY created_at, photo_id",
                          (job["project_id"],)) if self._has_photos(tx) else []
            pending = None
            reply_to = job["payload"].get("replyTo")
            if reply_to:
                question = next((m for m in messages if m["message_id"] == reply_to), None)
                asked = Tx.js(question["detail"]) if question and question["detail"] else {}
                original = next((m for m in messages if m["message_id"] == asked.get("pendingRequest")), None)
                if question:
                    pending = {"question": question["body"], "request": original["body"] if original else None}
            return {
                "project": {"id": p["project_id"], "name": p["display_name"], "revision": p["revision"], "workspace": p["workspace_id"]},
                "head": head["version_id"] if head else None,
                "document": Tx.js(head["document"]) if head else None,
                "constraints": Tx.js(head["constraints"]) if head else self._draft_constraints(messages, mine),
                "sources": [{"node": s["node_id"], "field": s["field"], "sourceType": s["source_type"]} for s in sources],
                "user_messages": [(m["message_id"], m["body"]) for m in messages if m["actor"] == "user" and m["kind"] == "message"],
                "recent": [{"actor": m["actor"], "kind": m["kind"], "text": m["body"]} for m in messages if m["seq"] < mine["seq"] and m["actor"] != "system"][-8:],
                "message": {"id": mine["message_id"], "text": mine["body"], "selected": mine["selected_node"]},
                "pending": pending,
                # Descriptions and sizes only. The pictures themselves are read at render time and never go to a model.
                "photos": [{"id": r["photo_id"], "alt": r["alt"], "width": r["width"], "height": r["height"], "active": r["removed_at"] is None}
                           for r in photos],
            }

    @staticmethod
    def _draft_constraints(messages: list[dict], mine: dict) -> list[dict]:
        """Before a first version exists, restrictions stated in earlier turns still count."""
        from .document import merge_constraints
        ledger: list[dict] = []
        for m in messages:
            if m["actor"] == "user" and m["kind"] == "message" and m["seq"] < mine["seq"]:
                ledger = merge_constraints(ledger, m["body"], m["message_id"])
        return ledger

    def begin_attempt(self, job: dict) -> int:
        """Record a provider attempt before dispatch, so an unknown outcome is never forgotten."""
        now = self.clock()
        with self.store.tx() as tx:
            row = tx.one("SELECT provider_attempts, fence, active, workspace_id FROM site_jobs WHERE job_id=?" + self.store.for_update, (job["job_id"],))
            if not row or not row["active"] or row["fence"] != job["fence"]:
                raise JobStop("lost")
            if row["provider_attempts"] >= MAX_PROVIDER_ATTEMPTS:
                raise JobStop("failed", "attempts_exhausted")
            n = row["provider_attempts"] + 1
            tx.x("UPDATE site_jobs SET provider_attempts=?, updated_at=? WHERE job_id=?", (n, now, job["job_id"]))
            tx.x("INSERT INTO site_usage (job_id, attempt, workspace_id, usage_day, state, reserved_micros, created_at, updated_at) VALUES (?,?,?,?,'dispatched',?,?,?)",
                 (job["job_id"], n, row["workspace_id"], self._day(now), self.settings.reserve_micros() // 2, now, now))
            return n

    def settle_attempt(self, job: dict, attempt: int, *, state: str, input_tokens: int = 0, output_tokens: int = 0, request_id: str | None = None) -> None:
        """state: settled (a receipt we can trust), released (never sent) or reconcile (unknown)."""
        with self.store.tx() as tx:
            tx.x("UPDATE site_usage SET state=?, input_tokens=?, output_tokens=?, cost_micros=?, provider_request_id=?, updated_at=? WHERE job_id=? AND attempt=?",
                 (state, input_tokens, output_tokens, self.settings.cost_micros(input_tokens, output_tokens) if state == "settled" else 0,
                  (request_id or "")[:120] or None, self.clock(), job["job_id"], attempt))

    def finish(self, job: dict, state: str, *, reply: str | None = None, kind: str = "reply", origin: str | None = None,
               error: dict | None = None, detail: dict | None = None) -> str:
        """End a job without a new version. Returns the state actually recorded, or 'lost'."""
        with self.store.tx() as tx:
            if self.store.for_update:
                tx.q("SELECT project_id FROM site_projects WHERE project_id=?" + self.store.for_update, (job["project_id"],))
            row = tx.one("SELECT * FROM site_jobs WHERE job_id=?" + self.store.for_update, (job["job_id"],))
            if not row or not row["active"]:
                return row["state"] if row else "lost"
            if row["fence"] != job["fence"]:
                return "lost"
            if row["state"] == "cancel_requested" and state != "cancelled":
                self._finish(tx, row, "cancelled", reply="Stopped. No changes applied.", kind="notice", origin="system")
                return "cancelled"
            if state == "cancelled" and not reply:
                reply, kind, origin = "Stopped. No changes applied.", "notice", "system"
            self._finish(tx, row, state, reply=reply, kind=kind, origin=origin, error=error, detail=detail)
            return state

    def commit_version(self, job: dict, *, document: dict, changes: list[dict], constraints: list[dict], assumptions: list[str],
                       artifact: bytes, report: dict, reply: str, origin: str, sources: list[dict], photos: dict[str, bytes] | None = None) -> str:
        """Store the artifact, the immutable version, the reply and the new head in one transaction, or nothing."""
        now = self.clock()
        with self.store.tx() as tx:
            # Lock order is always project, then job.
            if self.store.for_update:
                tx.q("SELECT project_id FROM site_projects WHERE project_id=?" + self.store.for_update, (job["project_id"],))
            row = tx.one("SELECT * FROM site_jobs WHERE job_id=?" + self.store.for_update, (job["job_id"],))
            if not row or not row["active"]:
                return row["state"] if row else "lost"  # a duplicate completion changes nothing
            if row["fence"] != job["fence"] or row["lease_owner"] != job["lease_owner"]:
                return "lost"
            if row["state"] == "cancel_requested":
                self._finish(tx, row, "cancelled", reply="Stopped. No changes applied.", kind="notice", origin="system")
                return "cancelled"
            if Tx.ts(row["deadline"]) <= now:
                self._finish(tx, row, "failed", reply="That took too long, so I stopped. Your last version is unchanged.", kind="failure", origin="system",
                             error={"code": "deadline_exceeded", "retryable": True, "message": "The request ran out of time."})
                return "failed"
            p = tx.one("SELECT p.* FROM site_projects p JOIN site_members m ON m.workspace_id=p.workspace_id WHERE p.project_id=? AND m.issuer=? AND m.subject=? "
                       "AND m.status='active' AND p.status='active'", (job["project_id"], job["issuer"], job["subject"]))
            if not p:
                self._finish(tx, row, "cancelled", origin="system", label="Stopped because access ended")
                return "cancelled"
            if p["head_version"] != row["base_version"] or p["revision"] != row["expected_revision"]:
                self._finish(tx, row, "conflict", reply="This draft changed somewhere else while I was working, so I did not apply this change.",
                             kind="failure", origin="system", error={"code": "stale_base", "retryable": False, "message": "This draft changed in another tab. Review the latest version first."})
                return "conflict"
            self.store.point("commit_version")
            artifact_id, version_id, number = new_id("a"), new_id("v"), p["revision"] + 1
            digest = hashlib.sha256(artifact).hexdigest()
            stored = artifact
            if photos:
                # Each photo on the page must still be this project's, byte for byte, at the moment the version is saved.
                for photo_id, body in photos.items():
                    kept = tx.one("SELECT sha256 FROM site_photos WHERE project_id=? AND photo_id=?", (p["project_id"], photo_id))
                    if not kept or kept["sha256"] != hashlib.sha256(body).hexdigest():
                        self._finish(tx, row, "failed", reply="A photo on this page was removed while I was working, so nothing changed.", kind="failure",
                                     origin="system", error={"code": "photo_missing", "retryable": False, "message": "A photo on this page is no longer available."})
                        return "failed"
                    tx.x("UPDATE site_photos SET used_at=COALESCE(used_at, ?) WHERE project_id=? AND photo_id=?", (now, p["project_id"], photo_id))
                # The page is saved with a short marker where each photo goes, so a photo is stored once and not once per version.
                packed = P.pack(artifact, photos)
                if P.unpack(packed, photos) == artifact:
                    stored = packed
            tx.x("INSERT INTO site_artifacts (artifact_id, workspace_id, project_id, body, sha256, byte_count, mime, report, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
                 (artifact_id, p["workspace_id"], p["project_id"], stored, digest, len(artifact), "text/html; charset=utf-8", Json(report), now))
            tx.x("INSERT INTO site_versions (version_id, project_id, number, parent_version, restored_from, job_id, origin, schema_version, renderer_version, document, diff, "
                 "constraints, assumptions, artifact_id, created_at) VALUES (?,?,?,?,NULL,?,?,?,?,?,?,?,?,?,?)",
                 (version_id, p["project_id"], number, p["head_version"], job["job_id"], origin, document["schemaVersion"], RENDERER_VERSION,
                  Json(document), Json(changes), Json(constraints), Json(assumptions), artifact_id, now))
            for s in sources:
                tx.x("INSERT INTO site_sources (project_id, version_id, node_id, field, source_type, reference, scope, confidence) VALUES (?,?,?,?,?,?,?,?)",
                     (p["project_id"], version_id, s["node"], s["field"], s["sourceType"], s["reference"], "version", s["confidence"]))
            tx.x("UPDATE site_projects SET head_version=?, revision=?, display_name=?, updated_at=?, retention_until=? WHERE project_id=?",
                 (version_id, number, document["name"][:80], now, now + timedelta(days=self.settings.retention_days), p["project_id"]))
            tx.x("UPDATE site_messages SET result_version=? WHERE message_id=?", (version_id, job["message_id"]))
            # Read the stored bytes back inside the transaction before anything reports them as available.
            back = tx.one("SELECT body, sha256, byte_count FROM site_artifacts WHERE artifact_id=?", (artifact_id,))
            if not back or back["byte_count"] != len(artifact) or hashlib.sha256(self._whole(tx, p["project_id"], Tx.blob(back["body"]))).hexdigest() != digest:
                raise StorageError("artifact readback failed")
            self._finish(tx, row, "ready", reply=reply, origin=origin, version=version_id)
            return "ready"

    def verify_committed(self, job_id: str) -> bool:
        """After commit: is the version really there with matching bytes? Records the answer on the job."""
        try:
            with self.store.tx() as tx:
                row = tx.one("SELECT j.outcome, j.project_id, a.body, a.sha256, a.byte_count FROM site_jobs j JOIN site_versions v ON v.job_id=j.job_id "
                             "JOIN site_artifacts a ON a.artifact_id=v.artifact_id WHERE j.job_id=? AND j.state='ready'", (job_id,))
                page = self._whole(tx, row["project_id"], Tx.blob(row["body"])) if row else b""
                ok = bool(row) and len(page) == row["byte_count"] and hashlib.sha256(page).hexdigest() == row["sha256"]
                if row and not ok:
                    outcome = Tx.js(row["outcome"]) or {}
                    outcome["verified"] = False
                    tx.x("UPDATE site_jobs SET outcome=? WHERE job_id=?", (Json(outcome), job_id))
                return ok
        except StorageError:
            return False

    def schedule_retry(self, job: dict, delay_seconds: float) -> str:
        """Mark the job as waiting. It keeps its lease, so the same worker resumes it; another worker takes it only if that lease expires."""
        now = self.clock()
        with self.store.tx() as tx:
            n = tx.x("UPDATE site_jobs SET state='retry_wait', next_run_at=?, updated_at=? WHERE job_id=? AND fence=? AND active AND state<>'cancel_requested'",
                     (now + timedelta(seconds=max(0.0, delay_seconds)), now, job["job_id"], job["fence"]))
            if not n:
                row = tx.one("SELECT fence, active FROM site_jobs WHERE job_id=?", (job["job_id"],))
                return "cancel" if row and row["active"] and row["fence"] == job["fence"] else "lost"
            self._event(tx, job["job_id"], "retry_wait")
            return "ok"
