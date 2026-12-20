#!/usr/bin/env bash
# Drift Intelligence — local development start (macOS; also works on Linux).
#
#   bash scripts/drift-intelligence-local.sh
#
# Starts the existing FastAPI backend and the Vite frontend on 127.0.0.1 only, with:
#   - paid AI disabled for the backend (LLM_PROVIDER=none, every provider key forced empty),
#   - any production database ignored (DATABASE_URL forced empty; calendar uses a temp SQLite file),
#   - the frontend pointed at the local backend (overrides any .env.local), Drift Intelligence on,
#     the optional free-cloud display flag off.
# Ctrl-C stops both servers and deletes the temporary data. Nothing is deployed. No accounts,
# credentials, billing or production APIs are touched. No model is downloaded until you press
# "Download and start" inside the app.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FRONTEND="$ROOT/frontend"
BACKEND="$ROOT/backend"
VENV="${DRIFT_VENV:-$BACKEND/.venv-drift-local}"
API_PORT=8010
WEB_PORT=5173

say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf 'Error: %s\n' "$*" >&2; exit 1; }

# ── Preflight ───────────────────────────────────────────────────────────────────────────────
[ -f "$FRONTEND/package-lock.json" ] || die "frontend/package-lock.json not found. Run this from the DriftAI project copy."
[ -f "$BACKEND/requirements.txt" ] || die "backend/requirements.txt not found."
command -v node >/dev/null || die "Node.js is not installed. Install Node 22 LTS from nodejs.org, then rerun."
command -v npm >/dev/null || die "npm is not installed."
command -v python3 >/dev/null || die "Python 3 is not installed. Install Python 3.11+ from python.org, then rerun."

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || die "Node $(node -v) is too old; Vite 8 needs Node 20.19+ or 22.12+."
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' || die "Python 3.10+ is required."

port_busy() { python3 -c "import socket,sys; s=socket.socket(); s.settimeout(0.3); sys.exit(0 if s.connect_ex(('127.0.0.1', $1))==0 else 1)"; }
port_busy "$API_PORT" && die "Port $API_PORT is already in use. Stop whatever is using it and retry."
port_busy "$WEB_PORT" && die "Port $WEB_PORT is already in use. Stop whatever is using it and retry."

# ── Dependencies (asks first; nothing is installed silently) ────────────────────────────────
NEED=()
[ -d "$FRONTEND/node_modules" ] || NEED+=("frontend: npm ci --ignore-scripts   (from package-lock.json; ~95 packages incl. @mlc-ai/web-llm 0.2.89 ≈ 14 MB unpacked)")
[ -x "$VENV/bin/uvicorn" ] || NEED+=("backend:  python3 -m venv \"$VENV\" && \"$VENV/bin/pip\" install -r requirements.txt   (FastAPI etc.; the anthropic/openai SDK packages are installed by the existing requirements but are never called here)")
if [ "${#NEED[@]}" -gt 0 ]; then
  say "These local installs are needed:"
  for n in "${NEED[@]}"; do echo "  - $n"; done
  printf 'Install them now? [y/N] '
  read -r ANSWER
  case "$ANSWER" in y|Y|yes|YES) ;; *) die "Nothing installed. Run the commands above yourself, then rerun." ;; esac
  if [ ! -d "$FRONTEND/node_modules" ]; then (cd "$FRONTEND" && npm ci --ignore-scripts --no-audit --no-fund); fi
  if [ ! -x "$VENV/bin/uvicorn" ]; then python3 -m venv "$VENV" && "$VENV/bin/pip" install -q -r "$BACKEND/requirements.txt"; fi
fi

# ── Temporary data and clean shutdown ───────────────────────────────────────────────────────
RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/drift-intel.XXXXXX")"
PIDS=()
cleanup() {
  trap - INT TERM EXIT
  echo
  say "Stopping Drift (local)…"
  for pid in "${PIDS[@]:-}"; do [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; done
  sleep 0.5
  for pid in "${PIDS[@]:-}"; do [ -n "$pid" ] && kill -9 "$pid" 2>/dev/null || true; done
  rm -rf "$RUN_DIR"
  echo "Stopped. Temporary data removed. Production was not touched."
}
trap cleanup INT TERM EXIT

# ── Backend: loopback only, rules-only bots, temp SQLite, no production DB ──────────────────
say "Starting backend on http://127.0.0.1:$API_PORT (paid AI off, temporary storage)…"
(
  cd "$BACKEND"
  exec env -i \
    PATH="$VENV/bin:/usr/bin:/bin:/usr/sbin:/sbin" HOME="$RUN_DIR" LANG="${LANG:-en_US.UTF-8}" \
    LLM_PROVIDER=none ANTHROPIC_API_KEY= OPENAI_API_KEY= GEMINI_API_KEY= LLM_MODEL= \
    DATABASE_URL= SESSION_SALT=local-dev-only GOOGLE_CLIENT_ID= \
    CALENDAR_DB_PATH="$RUN_DIR/calendar.db" \
    CORS_ORIGINS="http://127.0.0.1:$WEB_PORT,http://localhost:$WEB_PORT" \
    "$VENV/bin/uvicorn" main:app --host 127.0.0.1 --port "$API_PORT" --log-level warning
) > "$RUN_DIR/backend.log" 2>&1 &
PIDS+=("$!")

# ── Frontend: Vite dev server, loopback only ────────────────────────────────────────────────
say "Starting frontend on http://127.0.0.1:$WEB_PORT…"
(
  cd "$FRONTEND"
  exec env \
    VITE_API_URL="http://127.0.0.1:$API_PORT" VITE_OFFLINE_MODE=false VITE_GOOGLE_CLIENT_ID= \
    VITE_DRIFT_INTELLIGENCE_ENABLED=true VITE_DRIFT_LOCAL_AI=true VITE_DRIFT_FREE_CLOUD_ENABLED=false \
    ./node_modules/.bin/vite --host 127.0.0.1 --port "$WEB_PORT" --strictPort
) > "$RUN_DIR/frontend.log" 2>&1 &
PIDS+=("$!")

for _ in $(seq 1 60); do
  if port_busy "$API_PORT" && port_busy "$WEB_PORT"; then break; fi
  sleep 0.5
done
port_busy "$API_PORT" || { tail -n 30 "$RUN_DIR/backend.log"; die "Backend did not start."; }
port_busy "$WEB_PORT" || { tail -n 30 "$RUN_DIR/frontend.log"; die "Frontend did not start."; }

cat <<EOF

  Drift (local) is running. Nothing here is deployed or public.

  App ............ http://127.0.0.1:$WEB_PORT   → Start Now / Simulator → sidebar → "Drift Intelligence"
  Quality battery  http://127.0.0.1:$WEB_PORT/intelligence-battery.html   (real-model tests, dev only)
  Backend API .... http://127.0.0.1:$API_PORT/docs   (bots answer from plain rules; no paid AI)

  Local AI needs a WebGPU browser: recent desktop Chrome or Edge works best. In the app, press
  "Check this device", then "Download and start" — that is the only step that downloads the model
  (about 0.9 GB, once, from public pinned model files). Your prompts never leave this computer.

  Logs: $RUN_DIR/{backend,frontend}.log      Press Ctrl-C to stop everything.

EOF
wait
