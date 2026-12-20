#!/usr/bin/env bash
# Drift Intelligence — test on this Mac's real GPU, deploy, then run the 100-test battery.
#
#   bash scripts/drift-home.sh            (from the DriftAi folder; see docs/intelligence/HOME.md)
#
# What it does, in order. It stops at the first problem and tells you what to do.
#   1. Checks this Mac (Node, Git, Google Chrome, disk space) and installs the project's own packages.
#   2. Runs every automated test, the zero-spend check and a production build.
#   3. Opens Chrome on this Mac and runs a short real-model smoke test (the light model).
#   4. Deploys driftai.pages.dev with Cloudflare's own tool (`wrangler`). If you're not logged in,
#      a browser tab asks you to log in to Cloudflare once. It copies the live site's public
#      settings (Google sign-in ID, API address, optional features) so nothing that works today
#      breaks, then checks the live site afterwards.
#   5. Runs 100 tests on every model this Mac can run and saves 3 websites per model to
#      ~/Desktop/Drift-AI-results-<date>. This takes a few hours; the Mac is kept awake.
#
# Free only: no paid APIs, no billing, no accounts created. Model files (up to ~8.4 GB for all three
# tiers) download once from public Hugging Face pages and stay cached in a separate Chrome profile.
#
# Options (environment variables):
#   DRIFT_TESTS=100          tests per model in step 5
#   DRIFT_SKIP_DEPLOY=1      test only, don't deploy
#   DRIFT_SKIP_BATTERY=1     deploy, skip the long battery
#   DRIFT_LIVE_URL=https://driftai.pages.dev
#   DRIFT_CF_PROJECT=name    use this Cloudflare Pages project instead of finding it automatically
#   DRIFT_CF_BRANCH=main     deploy as this branch instead of the project's production branch
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FE="$ROOT/frontend"
TESTS="${DRIFT_TESTS:-100}"
LIVE="${DRIFT_LIVE_URL:-https://driftai.pages.dev}"
LIVE_HOST="${LIVE#https://}"; LIVE_HOST="${LIVE_HOST%%/*}"
PORT=5199
WRANGLER="wrangler@4.176.0"
PLAYWRIGHT_VERSION="1.66.1"
CACHE="$HOME/.cache/drift-ai"
STAMP="$(date +%Y-%m-%d-%H%M)"
OUT="$HOME/Desktop/Drift-AI-results-$STAMP"
LOG="$CACHE/run-$STAMP.log"
mkdir -p "$CACHE"

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
die() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; printf 'Full log: %s\n' "$LOG" >&2; exit 1; }
run() { # run quietly, keep output in the log, show the tail on failure
  local label="$1"; shift
  if "$@" >>"$LOG" 2>&1; then ok "$label"; else tail -n 25 "$LOG" >&2; die "$label failed."; fi
}

exec > >(tee -a "$LOG") 2>&1
bold "Drift Intelligence — home run ($STAMP)"
echo "  Project: $ROOT"
echo "  Log:     $LOG"

# Keep the Mac awake for the whole run (and only for it).
if command -v caffeinate >/dev/null 2>&1; then caffeinate -dimsu -w $$ & fi

DEV_PID=""
cleanup() { [ -n "$DEV_PID" ] && kill "$DEV_PID" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

# ── 1. This Mac ─────────────────────────────────────────────────────────────────────────────
bold "1/5  Checking this Mac"
command -v git >/dev/null || die "Git is missing. Run: xcode-select --install   then paste the command again."
command -v node >/dev/null || die "Node.js is missing. Install the LTS version from https://nodejs.org, then paste the command again."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
NODE_MINOR="$(node -p 'process.versions.node.split(".")[1]')"
{ [ "$NODE_MAJOR" -gt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -ge 18 ]; }; } || die "Node $(node -v) is too old (need 22.18 or newer, for the tests). Install the LTS from https://nodejs.org."
ok "Node $(node -v), Git $(git --version | awk '{print $3}')"
CHROME_APP="/Applications/Google Chrome.app"
[ -d "$CHROME_APP" ] || [ -n "${CHROME_PATH:-}" ] || die "Google Chrome is needed for the real-GPU tests. Install it from https://www.google.com/chrome, then paste again."
ok "Google Chrome found"
FREE_GB="$(df -Pk "$HOME" 2>/dev/null | awk 'NR==2{print int($4/1048576)}' || echo 0)"
[ "${FREE_GB:-0}" -ge 15 ] || die "Only ${FREE_GB} GB free. The models and build need about 15 GB. Free some space and paste again."
ok "${FREE_GB} GB free"
curl -fsS -o /dev/null --max-time 15 https://registry.npmjs.org/ || die "No internet connection (npm registry unreachable)."
ok "Online"
cd "$ROOT"
if [ -n "$(git status --porcelain)" ]; then die "This folder has uncommitted changes. Use a fresh copy (see docs/intelligence/HOME.md) or commit/stash them first."; fi
ok "On $(git rev-parse --abbrev-ref HEAD) at $(git rev-parse --short HEAD)"
cd "$FE"
run "Installed project packages (npm ci)" npm ci --ignore-scripts --no-audit --no-fund

# ── 2. Automated checks ─────────────────────────────────────────────────────────────────────
bold "2/5  Automated checks"
run "Typecheck" npx tsc --noEmit
run "Drift Intelligence tests" node --test tests/intelligence/*.test.ts
run "Existing frontend tests" node --test qa/*.test.mjs
run "Zero-spend check (no paid AI anywhere in the feature)" node scripts/check-zero-spend.mjs
run "Production build" npm run build

# ── 3. Real-model smoke test on this Mac's GPU ──────────────────────────────────────────────
bold "3/5  Real-model smoke test on this Mac's GPU"
PW="$CACHE/playwright"
if [ ! -d "$PW/node_modules/playwright" ]; then
  mkdir -p "$PW"
  run "Installed the Chrome driver (Playwright $PLAYWRIGHT_VERSION, uses your installed Chrome)" env PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --prefix "$PW" --no-audit --no-fund --ignore-scripts "playwright@$PLAYWRIGHT_VERSION"
fi
export PLAYWRIGHT_MODULE="$PW/node_modules/playwright"
VITE_DRIFT_INTELLIGENCE_ENABLED=true ./node_modules/.bin/vite --host 127.0.0.1 --port "$PORT" --strictPort >>"$LOG" 2>&1 &
DEV_PID=$!
for _ in $(seq 1 40); do curl -fs -o /dev/null "http://127.0.0.1:$PORT/intelligence-battery.html" && break; sleep 0.5; done
curl -fs -o /dev/null "http://127.0.0.1:$PORT/intelligence-battery.html" || die "The local test page did not start."
ok "Local test page running (127.0.0.1 only)"
echo "  A Chrome window will open and download the light model (~0.9 GB) the first time. Leave it open."
if node scripts/drift-ai-battery.mjs --url "http://127.0.0.1:$PORT/intelligence-battery.html" --out "$CACHE/smoke-$STAMP" --tests 6 --models qwen25-1_5b-f16 --hours 1; then
  ok "Real model loaded on this GPU and ran"
else
  echo "  Smoke summary: $CACHE/smoke-$STAMP/summary.md"
  die "The real-model smoke test failed (see the summary above). Not deploying."
fi
grep -q '| done |' "$CACHE/smoke-$STAMP/summary.md" || die "The light model did not complete its smoke test. Not deploying."
SMOKE_SITES="$( { find "$CACHE/smoke-$STAMP/websites" -name "*.html" 2>/dev/null || true; } | wc -l | tr -d ' ')"
[ "${SMOKE_SITES:-0}" -ge 1 ] || die "The model ran but produced no valid website in the smoke test. Not deploying. See $CACHE/smoke-$STAMP/summary.md"
ok "Smoke test made $SMOKE_SITES valid website(s)"

# ── 4. Deploy ───────────────────────────────────────────────────────────────────────────────
if [ "${DRIFT_SKIP_DEPLOY:-}" = "1" ]; then
  bold "4/5  Deploy skipped (DRIFT_SKIP_DEPLOY=1)"
else
  bold "4/5  Deploying $LIVE"
  # Copy the live site's PUBLIC build settings so a fresh build behaves like today's site.
  node scripts/live-settings.mjs "$LIVE" > "$CACHE/live-settings.json" 2>>"$LOG" || die "Could not read $LIVE's scripts, so I can't copy its settings safely. Not deploying."
  setting() { node -p "JSON.parse(require('fs').readFileSync('$CACHE/live-settings.json','utf8'))['$1']"; }
  [ "$(setting scripts)" -gt 0 ] || die "Could not read any of $LIVE's scripts. Not deploying."
  GCID="$(setting googleClientId)"; API_URL="$(setting apiUrl)"; SITE_BUILDER="$(setting siteBuilder)"; DICTATION="$(setting dictation)"
  if [ "$(setting usesGoogleSignIn)" = "true" ] && [ -z "$GCID" ]; then die "The live site uses Google sign-in but I couldn't find its client ID. Not deploying (sign-in would break)."; fi
  ok "Live settings copied: Google sign-in ${GCID:+on}${GCID:-off} · API ${API_URL:-same-site /api} · server site builder $SITE_BUILDER · dictation $DICTATION"
  rm -rf dist
  run "Production build with the live settings + Drift Intelligence on" env VITE_GOOGLE_CLIENT_ID="$GCID" VITE_API_URL="$API_URL" VITE_SITE_BUILDER_ENABLED="$SITE_BUILDER" VITE_ENABLE_NOTE_DICTATION="$DICTATION" VITE_OFFLINE_MODE=false npm run build
  if [ -n "$GCID" ]; then grep -rq "$GCID" dist/assets || die "The new build is missing the Google sign-in ID. Not deploying."; fi
  grep -rq 'Use free Drift AI' dist/assets || die "The new build doesn't include Drift Intelligence. Not deploying."
  ok "New build checked (sign-in ID present, on-device AI present)"

  export WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true
  if ! npx -y "$WRANGLER" whoami >>"$LOG" 2>&1 || npx -y "$WRANGLER" whoami 2>&1 | grep -qi 'not authenticated'; then
    echo "  A browser tab will open: log in to Cloudflare (the account that owns $LIVE_HOST) and press Allow."
    npx -y "$WRANGLER" login || die "Cloudflare login did not complete."
  fi
  ok "Logged in to Cloudflare"
  PROJECT="${DRIFT_CF_PROJECT:-}"
  if [ -z "$PROJECT" ]; then
    npx -y "$WRANGLER" pages project list --json > "$CACHE/projects.json" 2>>"$LOG" || die "Could not list Cloudflare Pages projects."
    PROJECT="$(node -e '
      const host = process.argv[1]; const list = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"))
      const rows = Array.isArray(list) ? list : (list.result || [])
      const hit = rows.find(r => JSON.stringify(r).includes(host))
      if (hit) { const key = Object.keys(hit).find(k => /name/i.test(k) && !/domain/i.test(k)); console.log(hit[key] || hit.name || "") }
    ' "$LIVE_HOST" "$CACHE/projects.json")"
  fi
  [ -n "$PROJECT" ] || die "This Cloudflare account has no Pages project serving $LIVE_HOST. Log in with the account that owns it (npx $WRANGLER logout, then paste again), or ask Sankeerth to run this."
  ok "Cloudflare project: $PROJECT"
  BRANCH="${DRIFT_CF_BRANCH:-}"
  if [ -z "$BRANCH" ]; then
    npx -y "$WRANGLER" pages deployment list --project-name "$PROJECT" --environment production --json > "$CACHE/deployments.json" 2>>"$LOG" || true
    BRANCH="$(node -e '
      try { const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const rows = Array.isArray(d) ? d : (d.result || [])
        const r = rows.find(x => /prod/i.test(JSON.stringify(x))) || rows[0]
        if (r) { const k = Object.keys(r).find(k => /branch/i.test(k)); const v = k ? r[k] : (r.deployment_trigger?.metadata?.branch || ""); console.log(String(v).replace(/[^A-Za-z0-9._\/-]/g, "")) }
      } catch {}' "$CACHE/deployments.json")"
    BRANCH="${BRANCH:-main}"
  fi
  ok "Deploying as production branch: $BRANCH"
  npx -y "$WRANGLER" pages deploy dist --project-name "$PROJECT" --branch "$BRANCH" --commit-hash "$(git rev-parse HEAD)" --commit-message "Drift Intelligence: free on-device AI" --commit-dirty=true || die "Cloudflare deploy failed (output above). The live site is unchanged."
  ok "Uploaded to Cloudflare"
  echo "  Checking the live site…"
  LIVE_OK=""
  for _ in $(seq 1 24); do
    if curl -fsS --max-time 15 "$LIVE/api/intelligence/capabilities" 2>/dev/null | grep -q '"localInference"'; then LIVE_OK=1; break; fi
    sleep 5
  done
  [ -n "$LIVE_OK" ] || die "Uploaded, but $LIVE doesn't serve the new version yet. If the deploy output above shows a *preview* URL, rerun with DRIFT_CF_BRANCH=<production branch>."
  # The build splits the code into several files (the sign-in ID sits in a shared chunk, not
  # index-*.js), so join every script the page loads before looking for it.
  : > "$CACHE/live-new.js"
  for js in $(curl -fsSL --max-time 30 "$LIVE/" | grep -oE '/assets/[A-Za-z0-9_.-]+\.js' | sort -u); do curl -fsSL --max-time 30 "$LIVE$js" >> "$CACHE/live-new.js" || true; done
  if [ -n "$GCID" ]; then grep -q "$GCID" "$CACHE/live-new.js" && ok "Live: Google sign-in ID unchanged" || echo "  ! Couldn't confirm the sign-in ID in the live bundle; check that Google sign-in still works."; fi
  curl -fsS --max-time 15 "$LIVE/api/intelligence/free-chat" -X POST -H 'content-type: application/json' -d '{}' -o /dev/null -w '%{http_code}' 2>/dev/null | grep -q '^503$' && ok "Live: optional cloud AI is off (503), as intended"
  ok "Deployed: $LIVE now has the free on-device AI (Website chat → “Use free Drift AI”)"
fi

# ── 5. The 100-test battery ─────────────────────────────────────────────────────────────────
if [ "${DRIFT_SKIP_BATTERY:-}" = "1" ]; then
  bold "5/5  Battery skipped (DRIFT_SKIP_BATTERY=1)"
else
  bold "5/5  Real-model battery: $TESTS tests per model, all models this Mac can run"
  echo "  This downloads up to ~8.4 GB once and takes a few hours. Leave the Chrome window open; the Mac stays awake."
  node scripts/drift-ai-battery.mjs --url "http://127.0.0.1:$PORT/intelligence-battery.html" --out "$OUT" --tests "$TESTS" --hours 12 || echo "  (The battery reported a problem; see the summary.)"
  ok "Results: $OUT"
  command -v open >/dev/null && open "$OUT" || true
fi

bold "Done."
[ -f "$OUT/summary.md" ] && sed -n '1,20p' "$OUT/summary.md"
echo
echo "Full log: $LOG"
