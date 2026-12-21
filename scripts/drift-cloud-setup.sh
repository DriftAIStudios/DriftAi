#!/bin/bash
# drift-cloud-setup.sh: ONE run that switches on Drift Cloud AI and deploys it.
#   1. Asks for your free Groq key and your free Google AI Studio (Gemini) key. Typing is hidden;
#      each key goes straight from this terminal into Cloudflare as a secret and is never saved in
#      a file, printed or logged. Press Return to skip one (or to keep a key you saved before).
#   2. Deploys driftai.pages.dev (bash ~/drift-all.sh) so the keys take effect.
#   3. Checks the live site says the cloud AI is on.
# Groq answers first; Google's free tier is the backup when Groq's free allowance is used up.
# Usage:  bash ~/drift-cloud-setup.sh
set -euo pipefail
WRANGLER="wrangler@4.176.0"
PROJECT="${DRIFT_CF_PROJECT:-}"
LIVE="${DRIFT_LIVE_URL:-https://driftai.pages.dev}"
RAW="https://raw.githubusercontent.com/SankeerthMallesh/DriftAi/main/scripts"

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
die() { printf '  \033[31m✗\033[0m %s\n' "$*"; exit 1; }
ask_yes() { local a; printf '  %s [y/N] ' "$1"; read -r a </dev/tty; [ "$a" = "y" ] || [ "$a" = "Y" ]; }
read_key() { local k; printf '  %s: ' "$1" >/dev/tty; IFS= read -rs k </dev/tty; printf '\n' >/dev/tty; printf '%s' "$k" | tr -d '[:space:]'; }
put() { printf '%s' "$2" | npx --yes "$WRANGLER" pages secret put "$1" --project-name "$PROJECT" >/dev/null 2>&1 || die "Cloudflare didn't save $1. Nothing else was changed after it."; }

bold "Drift Cloud AI setup (free plans only)"
command -v node >/dev/null || die "Node.js is missing."
if ! npx --yes "$WRANGLER" whoami 2>/dev/null | grep -qi "associated with the email\|You are logged in"; then
  echo "  Cloudflare needs you to sign in once. A browser window opens; approve it, then come back here."
  npx --yes "$WRANGLER" login </dev/tty || die "Cloudflare sign-in didn't finish."
fi
ok "Signed in to Cloudflare"
if [ -z "$PROJECT" ]; then
  LIST="$(mktemp)"
  npx --yes "$WRANGLER" pages project list --json >"$LIST" 2>/dev/null || die "Couldn't list your Cloudflare Pages projects."
  PROJECT="$(node -e '
    const host = new URL(process.argv[1]).host; const list = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"))
    const rows = Array.isArray(list) ? list : (list.result || [])
    const hit = rows.find(r => JSON.stringify(r).includes(host))
    if (hit) { const key = Object.keys(hit).find(k => /name/i.test(k) && !/domain/i.test(k)); console.log(hit[key] || hit.name || "") }
  ' "$LIVE" "$LIST")"
  rm -f "$LIST"
fi
[ -n "$PROJECT" ] || die "This Cloudflare account has no Pages project serving $LIVE. Sign in with the account that owns it."
ok "Cloudflare project: $PROJECT"

# ── Groq ────────────────────────────────────────────────────────────────────────────────────
bold "1/2  Groq (answers first; model gpt-oss-120b)"
echo "  Your key is at https://console.groq.com/keys and starts with gsk_."
echo "  Groq's free plan can't bill you as long as the account has no card. Never add one."
GROQ_KEY="$(read_key 'Paste your Groq key (hidden; Return to skip)')"
if [ -n "$GROQ_KEY" ]; then
  case "$GROQ_KEY" in gsk_*) ;; *) die "That doesn't look like a Groq key (it should start with gsk_). Nothing was saved." ;; esac
  ask_yes "Does console.groq.com → Settings → Billing show the Free plan with NO payment method?" || die "Stopped: Drift only uses a Groq account with no card. Nothing was saved."
  put GROQ_FREE_KEY "$GROQ_KEY"
  put DRIFT_GROQ_NO_CARD_CONFIRMED true
  put DRIFT_CLOUD_PROVIDER groq
  ok "Groq key saved in Cloudflare"
else
  warn "Groq skipped"
fi
GROQ_KEY=""

# ── Google (Gemini) ─────────────────────────────────────────────────────────────────────────
bold "2/2  Google AI Studio / Gemini (the backup; model gemini-3.5-flash-lite)"
echo "  Your key is at https://aistudio.google.com/apikey (it usually starts with AIza)."
echo "  The free tier can't bill you as long as that Google Cloud project has NO billing account linked."
echo "  Note: on the free tier Google may use what visitors type to improve its products. The chat tells visitors this."
G_KEY="$(read_key 'Paste your Gemini key (hidden; Return to skip)')"
if [ -n "$G_KEY" ]; then
  [ "${#G_KEY}" -ge 20 ] || die "That key is too short. Nothing was saved."
  ask_yes "Does aistudio.google.com show this key's project on the Free tier, with no billing set up?" || die "Stopped: Drift only uses a Google project with no billing. Nothing was saved for Google."
  put GEMINI_FREE_KEY "$G_KEY"
  put DRIFT_GEMINI_NO_BILLING_CONFIRMED true
  ok "Gemini key saved in Cloudflare"
else
  warn "Gemini skipped"
fi
G_KEY=""

put DRIFT_FREE_CLOUD_ENABLED true
put DRIFT_CLOUD_PER_VISITOR_DAILY 15
ok "Cloud AI switched on: each visitor gets 15 free cloud requests a day"

# ── Deploy ──────────────────────────────────────────────────────────────────────────────────
bold "Deploying so the keys take effect"
cd ~
for f in mac-cleanup drift-deploy-home drift-all; do curl -fsSL "$RAW/$f.sh" -o ~/$f.sh || die "Couldn't download $f.sh"; done
bash ~/drift-all.sh

# ── Check ───────────────────────────────────────────────────────────────────────────────────
bold "Checking the live site"
CAPS=""
for _ in 1 2 3 4 5 6; do
  CAPS="$(curl -fsS "$LIVE/api/intelligence/capabilities" 2>/dev/null || true)"
  printf '%s' "$CAPS" | grep -q '"ready":true' && break
  sleep 10
done
if printf '%s' "$CAPS" | grep -q '"ready":true'; then
  ok "Drift Cloud AI is live: $(printf '%s' "$CAPS" | grep -o '"provider":"[a-z]*"' | head -1)$(printf '%s' "$CAPS" | grep -o ',"fallback":"[a-z]*"' | head -1)"
  echo "  Open $LIVE → Website chat. It uses the cloud AI by default."
else
  warn "The live site doesn't report the cloud AI as on yet. It says:"
  printf '%s\n' "$CAPS" | grep -o '"reasons":\[[^]]*\]' || echo "  (no answer)"
  echo "  Paste this output to Claude."
fi
