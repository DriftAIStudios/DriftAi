#!/usr/bin/env python3
"""One owner-run live test of the website builder against the real model. It spends real money.

    export SITE_PROVIDER_API_KEY=...        # in your own terminal; never in chat, a file or the command line
    python3 scripts/site_live_smoke.py --price-in-usd 4 --price-out-usd 20 "Make me a website that sells plants"
    python3 scripts/site_live_smoke.py --price-in-usd 4 --price-out-usd 20 --confirm-spend "Make me a website that sells plants"

Without --confirm-spend it only prints the plan and the most it could cost, and sends nothing.
With --fake it runs the whole path against a stand-in for the provider: no key, no network, no cost.

What it does: starts a throwaway PostgreSQL cluster in a temporary folder (Unix socket only, deleted afterwards),
applies the migration to that empty database, and sends each message through the real route, queue, worker and
Anthropic adapter, exactly as the service would. The daily spend limit is enforced by the service's own ledger.
Nothing is deployed or published, and no existing database is opened.

What it prints: for each provider request the HTTP status, request id, echoed model, stop reason and token counts,
and for a refused request the provider's error type and the start of its message (to your terminal only).
The key, the prompt and the response body are never printed or written. The built page and a small report
(no key, no message text) go to .site-dev/live/, which git ignores.
"""

import argparse
import asyncio
import hashlib
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
OUT = ROOT / ".site-dev" / "live"
ORIGIN = "http://127.0.0.1:8787"
HOSTED = ("FLY_APP_NAME", "FLY_MACHINE_ID", "FLY_REGION", "CF_PAGES", "KUBERNETES_SERVICE_HOST", "DYNO")
PG_DIRS = ("/opt/homebrew/bin", "/usr/local/bin", "/usr/lib/postgresql/17/bin", "/usr/lib/postgresql/16/bin", "/usr/bin")
API = "/api/sites/v1"


def usd(micros: int) -> str:
    return f"${micros / 1_000_000:.4f}"


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("messages", nargs="+", help="what to send, in order; each one is a separate paid request")
    p.add_argument("--model", default="claude-opus-5-5", help="exact model id; the response must echo the same id")
    p.add_argument("--price-in-usd", type=float, required=True, help="your price per million input tokens, from the provider's pricing page")
    p.add_argument("--price-out-usd", type=float, required=True, help="your price per million output tokens")
    p.add_argument("--spend-limit-usd", type=float, default=1.0, help="hard ceiling for this run, enforced before each request (default 1.00)")
    p.add_argument("--max-output-tokens", type=int, default=16000, help="output ceiling per request, thinking included (default 16000)")
    p.add_argument("--deadline-seconds", type=int, default=300, help="longest one message may take (default 300)")
    p.add_argument("--confirm-spend", action="store_true", help="really send; without this only the plan is printed")
    p.add_argument("--fake", action="store_true", help="use a stand-in provider: no key, no network, no cost")
    return p.parse_args()


def settings_env(args: argparse.Namespace, database_url: str, key: str) -> dict[str, str]:
    """Only these names reach the service. Nothing else from the surrounding environment is read."""
    return {
        "SITE_BUILDER_MODE": "provider",
        "SITE_PROVIDER": "anthropic",
        "SITE_MODEL": args.model,
        "SITE_ALLOWED_MODELS": args.model,
        "SITE_PROVIDER_API_KEY": key,
        "SITE_DATABASE_URL": database_url,
        "SITE_ALLOWED_ORIGINS": ORIGIN,
        "SITE_CSRF_SECRET": secrets.token_hex(32),
        "SITE_RETENTION_DAYS": "1",
        "SITE_USER_DAILY_LIMIT": str(len(args.messages)),
        "SITE_DAILY_SPEND_LIMIT": str(round(args.spend_limit_usd * 1_000_000)),
        "SITE_MAX_OUTPUT_TOKENS": str(args.max_output_tokens),
        "SITE_PRICE_INPUT_MICROS_PER_MTOK": str(round(args.price_in_usd * 1_000_000)),
        "SITE_PRICE_OUTPUT_MICROS_PER_MTOK": str(round(args.price_out_usd * 1_000_000)),
        "SITE_JOB_DEADLINE_SECONDS": str(args.deadline_seconds),
        "SITE_LEASE_SECONDS": "60",
        "SITE_HEARTBEAT_SECONDS": "10",
    }


class Cluster:
    """A PostgreSQL cluster that exists only for this run."""

    def __init__(self) -> None:
        self.bin = next((Path(d) for d in PG_DIRS if (Path(d) / "initdb").exists()), None)
        if self.bin is None:
            raise SystemExit("not starting: PostgreSQL binaries (initdb, pg_ctl) were not found; provider mode needs PostgreSQL")
        self.root = Path(tempfile.mkdtemp(prefix="drift-live-"))
        self.env = dict({k: v for k, v in os.environ.items() if not k.startswith("PG")}, LC_ALL="C", LANG="C")
        self.started = False

    def run(self, *argv: str) -> None:
        subprocess.run(argv, check=True, capture_output=True, env=self.env, timeout=120)

    def start(self) -> str:
        data, sock = self.root / "data", self.root / "s"
        sock.mkdir()
        port = str(54000 + secrets.randbelow(900))
        self.run(str(self.bin / "initdb"), "-D", str(data), "-U", "drift_live", "--auth=trust", "--no-instructions", "-E", "UTF8")
        self.run(str(self.bin / "pg_ctl"), "-D", str(data), "-w", "-l", str(self.root / "log"), "-o", f"-k {sock} -c listen_addresses='' -p {port}", "start")
        self.started = True
        self.run(str(self.bin / "createdb"), "-h", str(sock), "-p", port, "-U", "drift_live", "drift_sites")
        return f"postgresql://drift_live@/drift_sites?host={sock}&port={port}"

    def stop(self) -> None:
        if self.started:
            subprocess.run([str(self.bin / "pg_ctl"), "-D", str(self.root / "data"), "-m", "fast", "-w", "stop"], capture_output=True, env=self.env, timeout=60)
        shutil.rmtree(self.root, ignore_errors=True)


def recording(httpx, inner, calls: list[dict]):
    """Wraps the transport to note what came back. It keeps facts about the answer, never the answer itself."""

    class Recording(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request):
            started = time.monotonic()
            response = await inner.handle_async_request(request)
            raw = await response.aread()
            await response.aclose()
            note = {"status": response.status_code, "requestId": response.headers.get("request-id"), "seconds": round(time.monotonic() - started, 1)}
            try:
                body = json.loads(raw)
            except ValueError:
                body = None
            if isinstance(body, dict) and response.status_code == 200:
                usage = body.get("usage") if isinstance(body.get("usage"), dict) else {}
                blocks = body.get("content") if isinstance(body.get("content"), list) else []
                note.update(model=body.get("model"), stopReason=body.get("stop_reason"),
                            usage={k: v for k, v in usage.items() if isinstance(v, int) and not isinstance(v, bool)},
                            blocks=[b.get("type") for b in blocks if isinstance(b, dict)])
            elif isinstance(body, dict):
                err = body.get("error") if isinstance(body.get("error"), dict) else {}
                note.update(errorType=str(err.get("type"))[:60], errorMessage=str(err.get("message"))[:400])
            calls.append(note)
            keep = [(k, v) for k, v in response.headers.items() if k.lower() not in ("content-encoding", "content-length", "transfer-encoding")]
            return httpx.Response(response.status_code, headers=keep, content=raw)

    return Recording()


def stand_in(httpx, model: str):
    """Answers like the provider would, from a recorded turn. Used only with --fake."""
    from sites.providers.fixture import TELESCOPE, TELESCOPE_EDIT

    turns = [TELESCOPE, TELESCOPE_EDIT]

    def handler(request):
        sent = json.loads(request.content)
        assert request.headers["x-api-key"] and request.headers["anthropic-version"], "auth and version headers are sent"
        assert set(sent) == {"model", "max_tokens", "system", "messages", "output_config"}, sorted(sent)
        turn = turns.pop(0) if len(turns) > 1 else turns[0]
        return httpx.Response(200, headers={"request-id": "req_stand_in"}, json={
            "type": "message", "role": "assistant", "model": model, "stop_reason": "end_turn",
            "content": [{"type": "thinking", "thinking": ""}, {"type": "text", "text": json.dumps(turn)}],
            "usage": {"input_tokens": 3100, "output_tokens": 2400}})

    return httpx.MockTransport(handler)


def main() -> int:
    args = parse_args()
    if any(os.environ.get(k) for k in HOSTED):
        raise SystemExit("not starting: this looks like a hosted runtime; the live test is for the owner's own machine")
    if min(args.price_in_usd, args.price_out_usd, args.spend_limit_usd) <= 0 or args.max_output_tokens <= 0 or args.deadline_seconds < 30:
        raise SystemExit("not starting: prices, spend limit and output tokens must be above zero, and the deadline at least 30 seconds")
    key = "stand-in-not-a-credential" if args.fake else os.environ.get("SITE_PROVIDER_API_KEY", "")
    if not key:
        raise SystemExit("not starting: SITE_PROVIDER_API_KEY is not set. Export it in your own terminal, then run this again.")

    sys.path.insert(0, str(BACKEND))
    from sites.config import SiteSettings

    plan = SiteSettings.from_env(settings_env(args, "postgresql://drift_live@/drift_sites?host=/tmp&port=1", key))
    problems = plan.problems()
    if problems:
        raise SystemExit("not starting: " + ", ".join(problems))
    per_message = plan.reserve_micros()
    print(f"Model            {args.model}  (API version {plan.api_version})")
    print(f"Messages         {len(args.messages)}")
    print(f"Prices           {usd(plan.price_input_micros_per_mtok)} in / {usd(plan.price_output_micros_per_mtok)} out, per million tokens")
    print(f"Held per message {usd(per_message)}  (two attempts at up to {plan.max_context_tokens} input and {plan.max_output_tokens} output tokens)")
    print(f"Spend limit      {usd(plan.daily_spend_limit_micros)}  (a message is refused before sending if it could pass this)")
    print(f"Provider         {'stand-in, nothing is sent or charged' if args.fake else 'api.anthropic.com, real requests, real charges'}")
    if per_message > plan.daily_spend_limit_micros:
        raise SystemExit("not starting: one message could cost more than the spend limit. Raise --spend-limit-usd or lower --max-output-tokens.")
    if not args.fake and not args.confirm_spend:
        print("\nNothing was sent. Add --confirm-spend to run it.")
        return 0

    import httpx
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from sites.identity import SESSION_COOKIE, SignedTestSessionVerifier
    from sites.orchestrator import Orchestrator
    from sites.providers.anthropic import AnthropicProvider
    from sites.repository import SiteStore
    from sites.router import build_router
    from sites.service import SiteService
    from sites.worker import Worker

    cluster = Cluster()
    calls: list[dict] = []
    report: dict = {"model": args.model, "apiVersion": plan.api_version, "fake": args.fake, "turns": []}
    try:
        print("\nStarting a throwaway PostgreSQL cluster…", flush=True)
        settings = SiteSettings.from_env(settings_env(args, cluster.start(), key))
        assert settings.problems() == [], settings.problems()
        store = SiteStore(settings.database_url)
        store.apply_migrations_to_empty_database()
        service = SiteService(store, settings)
        inner = stand_in(httpx, args.model) if args.fake else httpx.AsyncHTTPTransport(retries=0)
        provider = AnthropicProvider(settings, transport=recording(httpx, inner, calls))
        worker = Worker(service, Orchestrator(service, provider), worker_id="live-smoke")
        service.worker_beat("live-smoke")
        verifier = SignedTestSessionVerifier(secrets.token_bytes(32))
        app = FastAPI()
        app.include_router(build_router(verifier=verifier, service=service))
        http = TestClient(app, base_url="http://127.0.0.1:8787")
        http.cookies.set(SESSION_COOKIE, verifier.mint("live-smoke-owner"))

        def write(path: str, body: dict):
            headers = {"Origin": ORIGIN, "Idempotency-Key": "live-" + secrets.token_hex(12), "X-Drift-CSRF": csrf}
            return http.post(API + path, json=body, headers=headers)

        csrf = ""
        csrf = http.get(API + "/session").json()["csrfToken"]
        caps = http.get(API + "/capabilities").json()
        print(f"Builder says     enabled={caps['enabled']}  provider={caps['readiness']['provider']}  reasons={caps['reasons']}")
        created = write("/projects", {"consentVersion": "2026-12", "displayName": "Live test"})
        if created.status_code != 201:
            raise SystemExit(f"could not create the test project: {created.status_code} {created.json().get('error', {}).get('code')}")
        project, head, revision = created.json()["projectId"], None, 0
        OUT.mkdir(parents=True, exist_ok=True)

        for number, message in enumerate(args.messages, 1):
            print(f"\n── Message {number} of {len(args.messages)} ──", flush=True)
            before = len(calls)
            sent = write(f"/projects/{project}/messages", {"clientMessageId": "live" + secrets.token_hex(6), "message": message, "baseVersion": head,
                                                           "expectedRevision": revision, "selectedNodeId": None, "replyTo": None})
            if sent.status_code != 202:
                err = sent.json().get("error", {})
                print(f"Not accepted     {sent.status_code} {err.get('code')}: {err.get('message')}")
                report["turns"].append({"accepted": False, "status": sent.status_code, "code": err.get("code")})
                break
            job = sent.json()["jobId"]
            give_up = time.monotonic() + args.deadline_seconds + 60
            status = {}
            while time.monotonic() < give_up:
                asyncio.run(worker.run_one())
                status = http.get(f"{API}/projects/{project}/jobs/{job}").json()
                if status.get("terminal"):
                    break
                time.sleep(0.5)
            for note in calls[before:]:
                line = f"Provider request HTTP {note['status']}  id={note.get('requestId')}  {note['seconds']}s"
                if note["status"] == 200:
                    line += f"  model={note.get('model')}  stop={note.get('stopReason')}  usage={note.get('usage')}  blocks={note.get('blocks')}"
                else:
                    line += f"  {note.get('errorType')}: {note.get('errorMessage')}"
                print(line)
            if not calls[before:]:
                print("Provider request none was sent")
            with store.tx(write=False) as tx:
                usage = [dict(r) for r in tx.q("SELECT attempt, state, reserved_micros, cost_micros, input_tokens, output_tokens FROM site_usage WHERE job_id=? ORDER BY attempt", (job,))]
            error = status.get("error") or {}
            print(f"Outcome          {status.get('state')}" + (f"  ({error.get('code')})" if error else ""))
            print(f"Reply            {status.get('reply')}")
            for row in usage:
                if row["attempt"]:
                    print(f"Ledger           attempt {row['attempt']}: {row['state']}, {row['input_tokens']} in / {row['output_tokens']} out, {usd(row['cost_micros'])}")
            turn = {"accepted": True, "state": status.get("state"), "errorCode": error.get("code"), "origin": status.get("origin"),
                    "providerRequests": calls[before:], "ledger": usage}
            if status.get("versionId"):
                head, revision = status["headVersion"], status["revision"]
                version = http.get(f"{API}/projects/{project}/versions/{head}").json()
                artifact = http.get(f"{API}/projects/{project}/versions/{head}/artifact")
                digest = hashlib.sha256(artifact.content).hexdigest()
                if artifact.status_code != 200 or digest != version["artifact"]["sha256"]:
                    raise SystemExit("the stored page did not match its recorded hash; nothing was written")
                page = OUT / f"site-v{version['number']}.html"
                page.write_bytes(artifact.content)
                print(f"Version          {version['number']}  {len(artifact.content)} bytes  sha256 {digest[:16]}…  published={version['published']}")
                print(f"Page             {page.relative_to(ROOT)}")
                turn.update(version=version["number"], bytes=len(artifact.content), sha256=digest, published=version["published"])
            elif status.get("terminal"):
                head, revision = status.get("headVersion"), status.get("revision", revision)
            report["turns"].append(turn)
            if not status.get("terminal"):
                print("Gave up waiting; the job did not finish in time.")
                break

        caps = http.get(API + "/capabilities").json()
        with store.tx(write=False) as tx:
            total = tx.one("SELECT COALESCE(SUM(cost_micros),0) AS spent, COUNT(*) AS n FROM site_usage WHERE state='reconcile'")
            spent = tx.one("SELECT COALESCE(SUM(cost_micros),0) AS spent FROM site_usage")["spent"]
        report.update(providerReadiness=caps["readiness"]["provider"], status=caps["status"], spentMicros=int(spent), unreconciledAttempts=int(total["n"]),
                      providerRequests=len(calls))
        print(f"\nProvider requests sent: {len(calls)}   Recorded cost: {usd(int(spent))}   Builder now reports: {caps['readiness']['provider']} · {caps['status']}")
        if total["n"]:
            print(f"Note: {total['n']} attempt(s) ended without a known cost (a timeout or a dropped connection). Check your provider usage page.")
        if not args.fake:
            print("The recorded cost is computed from the token counts and the prices you gave. Your provider's usage page is the authority.")
        (OUT / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(f"Report           {(OUT / 'report.json').relative_to(ROOT)}")
        done = [t for t in report["turns"] if t.get("accepted") and t.get("state") in ("ready", "answered", "needs_input")]
        return 0 if len(done) == len(args.messages) else 1
    finally:
        cluster.stop()


if __name__ == "__main__":
    raise SystemExit(main())
