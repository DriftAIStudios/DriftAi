"""The website build worker: a separate, supervised process. It never runs inside a web request.

    python -m sites.worker            # from backend/, with the SITE_* settings in the environment

Only this process needs provider credentials. It claims one job at a time with a lease and a fencing token,
heartbeats while it works, and leaves every outcome in the database.
"""

from __future__ import annotations

import asyncio
import logging
import os
import signal
import socket
import secrets

from .config import SiteSettings
from .orchestrator import Orchestrator
from .providers import build_provider
from .providers.base import Cancellation
from .repository import SiteStore, StorageError
from .service import SiteService

log = logging.getLogger("drift.sites.worker")


class Worker:
    def __init__(self, service: SiteService, orchestrator: Orchestrator, *, worker_id: str | None = None, idle_seconds: float = 0.5):
        self.service, self.orchestrator = service, orchestrator
        self.worker_id = worker_id or f"{socket.gethostname()[:20]}-{os.getpid()}-{secrets.token_hex(3)}"
        self.idle_seconds = idle_seconds
        self.stopping = asyncio.Event()

    async def run_one(self) -> str | None:
        """Claim and finish at most one job. Returns its final state, or None when the queue is empty."""
        job = self.service.claim(self.worker_id)
        if not job:
            return None
        abort = Cancellation()
        beat = asyncio.create_task(self._heartbeat(job, abort))
        try:
            state = await self.orchestrator.run(job, abort)
        finally:
            beat.cancel()
            try:
                await beat
            except asyncio.CancelledError:
                pass
        log.info("job finished job=%s state=%s", job["job_id"], state)
        if state in ("ready", "answered", "needs_input"):
            self.service.worker_beat(self.worker_id, success=True)
        return state

    async def _heartbeat(self, job: dict, abort: Cancellation) -> None:
        while True:
            await asyncio.sleep(self.service.settings.heartbeat_seconds)
            try:
                result = self.service.heartbeat(job)
                self.service.worker_beat(self.worker_id)  # a long job must not make the builder look as if no worker is running
            except StorageError:
                continue  # the lease will expire on its own if storage stays down
            if result == "cancel":
                abort.cancel("cancel")
            elif result == "lost":
                abort.cancel("lost")
                return
            elif result == "deadline":
                abort.cancel("deadline")

    async def serve(self) -> None:
        purge_every, last_purge = 300, 0.0
        loop = asyncio.get_running_loop()
        while not self.stopping.is_set():
            try:
                self.service.worker_beat(self.worker_id)
                if loop.time() - last_purge > purge_every:
                    self.service.purge_expired()
                    last_purge = loop.time()
                state = await self.run_one()
            except StorageError:
                log.warning("storage unavailable; retrying")
                state = None
            except Exception as exc:  # never let one defect stop the worker; the message may hold user text, so only the type is logged
                log.error("worker loop error=%s", type(exc).__name__)
                state = None
            if state is None:
                try:
                    await asyncio.wait_for(self.stopping.wait(), timeout=self.idle_seconds)
                except asyncio.TimeoutError:
                    pass


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    settings = SiteSettings.from_env()
    problems = settings.problems()
    if problems:
        raise SystemExit("website worker not started: " + ", ".join(problems))
    service = SiteService(SiteStore(settings.database_url), settings)
    if (service.store.schema_version() or 0) < 1:
        raise SystemExit("website worker not started: the site schema is missing. Review and apply backend/sites/migrations first.")
    worker = Worker(service, Orchestrator(service, build_provider(settings)))

    async def runner() -> None:
        loop = asyncio.get_running_loop()
        for sig in (signal.SIGINT, signal.SIGTERM):
            loop.add_signal_handler(sig, worker.stopping.set)
        log.info("website worker started mode=%s id=%s", settings.mode, worker.worker_id)
        await worker.serve()

    asyncio.run(runner())


if __name__ == "__main__":
    main()
