"""Local fixture run of the website builder: loopback API, a separate worker process, a throwaway SQLite file.

    python3 scripts/site_dev.py            # then open http://127.0.0.1:8787/
    python3 scripts/site_dev.py --reset    # delete only .site-dev/ first

Everything here is for one developer's machine. It binds to 127.0.0.1 only, refuses to start on a hosted
runtime, uses recorded fixture responses (no AI, no network, no credentials), and signs in with a signed test
session that exists only inside this process. It does not use the Pages proxy or the production backend.
"""

import argparse  # no postponed annotations here: FastAPI must resolve the locally imported Request type
import os
import secrets
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
STATE = ROOT / ".site-dev"
HOST, PORT = "127.0.0.1", 8787
ORIGIN = f"http://{HOST}:{PORT}"
HOSTED = ("FLY_APP_NAME", "FLY_MACHINE_ID", "FLY_REGION", "CF_PAGES", "KUBERNETES_SERVICE_HOST", "DYNO")


def fixture_env() -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("SITE_") and k not in ("ANTHROPIC_API_KEY", "DATABASE_URL")}
    env.update({
        "SITE_BUILDER_MODE": "fixture",
        "SITE_FIXTURE_LOCAL_ONLY": "true",
        "SITE_DATABASE_URL": f"sqlite:///{STATE / 'sites.db'}",
        "SITE_ALLOWED_ORIGINS": ORIGIN,
        "SITE_CSRF_SECRET": secrets.token_hex(32),
        "SITE_RETENTION_DAYS": "30",
        "SITE_USER_DAILY_LIMIT": "100",
        "SITE_HEARTBEAT_SECONDS": "2",
        "PYTHONDONTWRITEBYTECODE": "1",
    })
    return env


MODULES = ("client.ts", "conversation.ts", "photo.ts", "photoText.ts")


def strip_types() -> None:
    """The demo page runs the same client code as the app. Node removes the type annotations; nothing is bundled."""
    out = STATE / "js"
    out.mkdir(parents=True, exist_ok=True)
    script = ("const {stripTypeScriptTypes}=require('node:module');const fs=require('node:fs');"
              "for(const [src,dst] of JSON.parse(process.argv[1]))fs.writeFileSync(dst,stripTypeScriptTypes(fs.readFileSync(src,'utf8')))")
    pairs = [[str(FRONTEND / "src/sites" / n), str(out / n)] for n in MODULES]
    subprocess.run(["node", "-e", script, __import__("json").dumps(pairs)], check=True, capture_output=True)


def build_app(env: dict[str, str]):
    os.environ.update({k: v for k, v in env.items() if k.startswith("SITE_")})
    sys.path.insert(0, str(BACKEND))
    from fastapi import FastAPI, Request
    from fastapi.responses import FileResponse, RedirectResponse, Response
    from sites.config import SiteSettings
    from sites.identity import SESSION_COOKIE, SignedTestSessionVerifier
    from sites.repository import SiteStore
    from sites.router import build_router
    from sites.service import SiteService

    settings = SiteSettings.from_env(env)
    if settings.problems():
        raise SystemExit("not starting: " + ", ".join(settings.problems()))
    verifier = SignedTestSessionVerifier(secrets.token_bytes(32))  # per process: restarting signs everyone out
    service = SiteService(SiteStore(settings.database_url), settings)
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.include_router(build_router(verifier=verifier, service=service))

    @app.middleware("http")
    async def loopback_only(request: Request, call_next):
        if request.client is None or request.client.host not in ("127.0.0.1", "::1"):
            return Response(status_code=403)
        return await call_next(request)

    @app.post("/dev/sign-in")
    async def sign_in(request: Request):
        # A signed, expiring test session for a fixed local tester. Origin-checked like every write.
        if request.headers.get("origin") != ORIGIN:
            return Response(status_code=403)
        form = (await request.body()).decode()
        who = "tester-b" if "as=tester-b" in form else "tester-a"
        r = RedirectResponse("/", status_code=303)
        r.set_cookie(SESSION_COOKIE, verifier.mint(who, ttl=3600), httponly=True, secure=True, samesite="lax", path="/")
        return r

    @app.post("/dev/sign-out")
    async def sign_out(request: Request):
        if request.headers.get("origin") != ORIGIN:
            return Response(status_code=403)
        r = RedirectResponse("/", status_code=303)
        r.delete_cookie(SESSION_COOKIE, path="/", secure=True, httponly=True)
        return r

    headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin",
               "Content-Security-Policy": "default-src 'self'; frame-src blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'"}

    @app.get("/")
    async def page():
        return FileResponse(ROOT / "scripts/site_dev_demo.html", headers=headers, media_type="text/html")

    @app.get("/demo/{name}")
    async def module(name: str):
        if name == "app.js":
            return FileResponse(ROOT / "scripts/site_dev_demo.js", headers=headers, media_type="text/javascript")
        if name == "site-builder.css":   # the app's own stylesheet, so the photo controls here look as they do in the app
            return FileResponse(FRONTEND / "src/sites/site-builder.css", headers=headers, media_type="text/css")
        if name not in MODULES:
            return Response(status_code=404)
        return FileResponse(STATE / "js" / name, headers=headers, media_type="text/javascript")

    return app


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--reset", action="store_true", help="delete .site-dev/ (the throwaway database) before starting")
    args = parser.parse_args()
    if any(os.environ.get(k) for k in HOSTED):
        raise SystemExit("not starting: this looks like a hosted runtime; the fixture run is for a local machine only")
    if args.reset and STATE.exists():
        assert STATE.resolve().parent == ROOT and STATE.name == ".site-dev"
        shutil.rmtree(STATE)
    STATE.mkdir(exist_ok=True)
    env = fixture_env()
    sys.path.insert(0, str(BACKEND))
    from sites.repository import SiteStore
    store = SiteStore(env["SITE_DATABASE_URL"])
    if store.schema_version() is None:
        store.apply_migrations_to_empty_database()  # only ever this throwaway file
    strip_types()

    def stop(*_):
        raise SystemExit(0)

    # uvicorn shuts down on SIGTERM and then re-raises it; without this handler that would skip the cleanup below
    # and leave the worker running on its own.
    signal.signal(signal.SIGTERM, stop)
    worker = subprocess.Popen([sys.executable, "-m", "sites.worker"], cwd=BACKEND, env=env)
    try:
        import uvicorn
        app = build_app(env)
        time.sleep(0.5)
        print(f"Website builder (fixture, no AI) at {ORIGIN}/  ·  worker pid {worker.pid}", flush=True)
        uvicorn.run(app, host=HOST, port=PORT, log_level="warning", proxy_headers=False, server_header=False)
    finally:
        worker.send_signal(signal.SIGTERM)
        try:
            worker.wait(10)
        except subprocess.TimeoutExpired:
            worker.kill()


if __name__ == "__main__":
    main()
