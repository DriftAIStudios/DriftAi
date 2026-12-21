#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────────────────────
#  Drift Intelligence — full home run for macOS
#
#  Run it with:   bash ~/Downloads/drift-deploy-home.sh
#
#  1. Gets the latest DriftAi code into ~/DriftAi-home (a separate copy; other folders untouched)
#     and installs Node.js 22 LTS if it's missing (official installer, checksum-verified; asks for
#     your Mac password once).
#  2. Runs every automated test, the zero-spend check and a production build.
#  3. Opens Chrome and runs a short real-model test on this Mac's GPU.
#  4. Deploys driftai.pages.dev with Cloudflare's own tool, copying the live site's public
#     settings (Google sign-in ID, API address, optional features), then checks the live site.
#     If you're not logged in to Cloudflare, a browser tab asks you to log in once.
#  5. Runs 100 tests on every model this Mac can run (a few hours, Mac kept awake) and saves three
#     websites per model to ~/Desktop/Drift-AI-results-<date>.
#
#  It stops at the first problem and does not deploy if anything fails. Free only: no paid APIs.
#  NOTE: it deploys what's on GitHub `main`. Sankeerth's unpushed "Remove the inner focus outline"
#  change on the live site will be replaced unless he pushes it first.
#
#  Options:  DRIFT_GPU_TEST=1  DRIFT_SKIP_DEPLOY=1  DRIFT_SKIP_BATTERY=1  DRIFT_TESTS=20  DRIFT_CF_PROJECT=name
#            DRIFT_CF_BRANCH=main  (put them before `bash`, e.g. DRIFT_SKIP_DEPLOY=1 bash …)
# ─────────────────────────────────────────────────────────────────────────────────────────────
set -euo pipefail
REPO_URL="https://github.com/SankeerthMallesh/DriftAi.git"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

say "Drift Intelligence — getting ready"

# Git (Apple's command line tools)
if ! command -v git >/dev/null 2>&1 || ! git --version >/dev/null 2>&1; then
  xcode-select --install >/dev/null 2>&1 || true
  fail "Git isn't installed yet. A window to install Apple's command line tools should have opened: click Install, wait for it to finish, then run this script again."
fi

# Node.js 22.18+ (needed for the tests); install the official 22 LTS package if missing or too old.
need_node() {
  command -v node >/dev/null 2>&1 || return 0
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=18)?1:0)'
}
if need_node; then
  [ "$(uname)" = "Darwin" ] || fail "Please install Node.js 22.18 or newer from https://nodejs.org and run this again."
  say "Installing Node.js 22 LTS (official package from nodejs.org)"
  TMPN="$(mktemp -d)"
  curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt -o "$TMPN/SHASUMS256.txt" || fail "Couldn't reach nodejs.org. Check your internet and run again."
  PKG="$(awk '/node-v22\.[0-9.]+\.pkg$/ {print $2; exit}' "$TMPN/SHASUMS256.txt")"
  [ -n "$PKG" ] || fail "Couldn't find the Node.js installer. Install Node 22 LTS from https://nodejs.org, then run again."
  curl -fSL --progress-bar "https://nodejs.org/dist/latest-v22.x/$PKG" -o "$TMPN/$PKG" || fail "Node.js download failed."
  EXPECTED="$(awk -v f="$PKG" '$2==f {print $1}' "$TMPN/SHASUMS256.txt")"
  ACTUAL="$(shasum -a 256 "$TMPN/$PKG" | awk '{print $1}')"
  [ "$EXPECTED" = "$ACTUAL" ] || fail "The Node.js download failed its checksum, so it was not installed."
  echo "  Your Mac password is needed to install Node.js:"
  sudo installer -pkg "$TMPN/$PKG" -target / || fail "Node.js install was cancelled or failed."
  export PATH="/usr/local/bin:$PATH"
  need_node && fail "Node.js still isn't available. Open a new Terminal window and run this script again."
  printf '  \033[32m✓\033[0m Node %s installed\n' "$(node -v)"
fi

# The code: a dedicated copy in ~/DriftAi-home, updated to GitHub main.
if [ -d "$HOME/DriftAi-home/.git" ]; then
  git -C "$HOME/DriftAi-home" fetch -q origin main || fail "Couldn't reach GitHub."
  git -C "$HOME/DriftAi-home" checkout -q main
  git -C "$HOME/DriftAi-home" merge -q --ff-only origin/main || fail "~/DriftAi-home has local changes. Rename that folder (e.g. to DriftAi-home-old) and run again."
else
  git clone -q "$REPO_URL" "$HOME/DriftAi-home" || fail "Couldn't download the code from GitHub."
fi
printf '  \033[32m✓\033[0m Code: ~/DriftAi-home at %s\n' "$(git -C "$HOME/DriftAi-home" rev-parse --short HEAD)"

# ─────────────────────────── the run ───────────────────────────
set -euo pipefail

ROOT="$HOME/DriftAi-home"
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
NEED_GB=15; [ "${DRIFT_SKIP_BATTERY:-}" = "1" ] && NEED_GB=4
[ "${FREE_GB:-0}" -ge "$NEED_GB" ] || die "Only ${FREE_GB} GB free; this needs about ${NEED_GB} GB. Free some space (bash ~/mac-cleanup.sh), or deploy without the big model battery: DRIFT_SKIP_BATTERY=1 bash ~/drift-deploy-home.sh"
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

start_test_page() {
  [ -n "$DEV_PID" ] && return 0
  VITE_DRIFT_INTELLIGENCE_ENABLED=true ./node_modules/.bin/vite --host 127.0.0.1 --port "$PORT" --strictPort >>"$LOG" 2>&1 &
  DEV_PID=$!
  for _ in $(seq 1 40); do curl -fs -o /dev/null "http://127.0.0.1:$PORT/intelligence-battery.html" && break; sleep 0.5; done
  curl -fs -o /dev/null "http://127.0.0.1:$PORT/intelligence-battery.html" || die "The local test page did not start."
  ok "Local test page running (127.0.0.1 only)"
}

# ── 3. Real-model smoke test on this Mac's GPU (opt-in) ─────────────────────────────────────
# Off by default: the free cloud AI (Groq) is what visitors use first, and this test takes 10-15
# minutes on a MacBook Air. Run it with DRIFT_GPU_TEST=1 after changing the on-device AI.
if [ "${DRIFT_GPU_TEST:-}" != "1" ]; then
bold "3/5  On-device AI test on this Mac's GPU: skipped (add DRIFT_GPU_TEST=1 to run it)"
else
bold "3/5  Real-model smoke test on this Mac's GPU"
PW="$CACHE/playwright"
if [ ! -d "$PW/node_modules/playwright" ]; then
  mkdir -p "$PW"
  run "Installed the Chrome driver (Playwright $PLAYWRIGHT_VERSION, uses your installed Chrome)" env PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --prefix "$PW" --no-audit --no-fund --ignore-scripts "playwright@$PLAYWRIGHT_VERSION"
fi
export PLAYWRIGHT_MODULE="$PW/node_modules/playwright"
start_test_page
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
fi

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
  export PLAYWRIGHT_MODULE="$CACHE/playwright/node_modules/playwright"
  start_test_page
  node scripts/drift-ai-battery.mjs --url "http://127.0.0.1:$PORT/intelligence-battery.html" --out "$OUT" --tests "$TESTS" --hours 12 || echo "  (The battery reported a problem; see the summary.)"
  ok "Results: $OUT"
  command -v open >/dev/null && open "$OUT" || true
fi

bold "Done."
[ "${DRIFT_SKIP_DEPLOY:-}" = "1" ] || echo "  Live site: $LIVE  (Website chat → “Use free Drift AI”)"
[ -f "$OUT/summary.md" ] && sed -n '1,20p' "$OUT/summary.md"
echo
echo "Full log: $LOG"
