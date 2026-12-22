#!/bin/bash
# drift-photos-setup.sh: ONE run that switches on free AI pictures for Drift sites.
#   1. Asks you to confirm this Cloudflare account is on the Workers Free plan.
#   2. Creates (or reuses) a small free D1 database, drift-ai-usage, that counts pictures per day.
#   3. Connects Workers AI and that database to the Pages project, leaving everything else as it is.
#   4. Deploys driftai.pages.dev (bash ~/drift-all.sh) and checks that pictures are on.
# There is no key to paste: it uses your own Cloudflare sign-in, which is never printed or saved.
# It remembers your "Workers Free" answer for 90 days and the deploy remembers your
# "Deploy anyway" answer, so after the first run it needs nothing from you.
# Turn pictures off again:  bash ~/drift-photos-setup.sh off
# Usage:  bash ~/drift-photos-setup.sh
set -euo pipefail
export WRANGLER="wrangler@4.176.0"
export LIVE="${DRIFT_LIVE_URL:-https://driftai.pages.dev}"
RAW="https://raw.githubusercontent.com/SankeerthMallesh/DriftAi/main/scripts"
REVIEW_DAYS=90

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
die() { printf '  \033[31m✗\033[0m %s\n' "$*"; exit 1; }
# Accepts y/Y even if a stray key (like Esc) was pressed first.
ask_yes() { local a; printf '  %s [y/N] ' "$1"; read -r a <"${DRIFT_TTY:-/dev/tty}"; a="$(printf '%s' "$a" | tr -cd 'a-zA-Z')"; [ "$a" = "y" ] || [ "$a" = "Y" ]; }
put() { printf '%s' "$2" | CLOUDFLARE_ACCOUNT_ID="$ACCOUNT" npx --yes "$WRANGLER" pages secret put "$1" --project-name "$PROJECT" >/dev/null 2>&1 || die "Cloudflare didn't save $1. Paste this output to Claude."; }
deploy() {
  bold "Deploying so the change takes effect"
  cd ~
  for f in mac-cleanup drift-deploy-home drift-all; do curl -fsSL "$RAW/$f.sh" -o ~/$f.sh || die "Couldn't download $f.sh"; done
  bash ~/drift-all.sh
}

bold "Free AI pictures for Drift (Cloudflare Workers AI, free plan only)"
command -v node >/dev/null || die "Node.js is missing."
if ! npx --yes "$WRANGLER" whoami 2>/dev/null | grep -qi "associated with the email\|You are logged in"; then
  echo "  Cloudflare needs you to sign in once. A browser window opens; approve it, then come back here."
  npx --yes "$WRANGLER" login </dev/tty || die "Cloudflare sign-in didn't finish."
fi
ok "Signed in to Cloudflare"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cat >"$WORK/cf.mjs" <<'NODE'
// find:    prints "<account id> <project name>" for the Pages project serving LIVE
// connect: makes the usage database and adds the two bindings, then checks nothing else changed
import { execFileSync } from 'node:child_process'
const API = 'https://api.cloudflare.com/client/v4'
const DB = 'drift-ai-usage'
const wrangler = (...a) => execFileSync('npx', ['--yes', process.env.WRANGLER, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const parse = t => JSON.parse(t.slice(t.indexOf('{')))
const fail = m => { console.error(`  ✗ ${m}`); process.exit(1) }
let auth
try { auth = parse(wrangler('auth', 'token', '--json')) } catch { fail('Couldn’t use your Cloudflare sign-in. Run: npx wrangler login') }
if (!auth.token) fail('Couldn’t use your Cloudflare sign-in. Run: npx wrangler login')
async function cf(path, method = 'GET', body) {
  const res = await fetch(API + path, { method, headers: { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.success) throw new Error(`Cloudflare said ${res.status}${data?.errors?.[0]?.message ? `: ${data.errors[0].message}` : ''}`)
  return data.result
}
const [mode, account, name] = process.argv.slice(2)
try {
  if (mode === 'find') {
    const host = new URL(process.env.LIVE).host
    for (const a of parse(wrangler('whoami', '--json')).accounts ?? []) {
      const list = await cf(`/accounts/${a.id}/pages/projects`).catch(() => [])
      const hit = list.find(p => p.subdomain === host || (p.domains ?? []).includes(host))
      if (hit) { console.log(`${a.id} ${hit.name}`); process.exit(0) }
    }
    fail(`This Cloudflare sign-in has no Pages project serving ${host}.`)
  }
  const project = `/accounts/${account}/pages/projects/${name}`
  const before = (await cf(project)).deployment_configs?.production ?? {}
  const ai = before.ai_bindings ?? {}
  const dbs = before.d1_databases ?? {}
  let id = dbs.DRIFT_USAGE_DB?.id
  if (!id) {
    id = (await cf(`/accounts/${account}/d1/database?name=${DB}`)).find(d => d.name === DB)?.uuid
    id ??= (await cf(`/accounts/${account}/d1/database`, 'POST', { name: DB })).uuid
  }
  if (!id) fail('Cloudflare didn’t return the new database.')
  console.log(`  ✓ Usage counter ready (free D1 database ${DB})`)
  if (!ai.AI || !dbs.DRIFT_USAGE_DB) {
    await cf(project, 'PATCH', { deployment_configs: { production: { ai_bindings: { ...ai, AI: ai.AI ?? {} }, d1_databases: { ...dbs, DRIFT_USAGE_DB: { id } } } } })
  }
  const after = (await cf(project)).deployment_configs?.production ?? {}
  if (!after.ai_bindings?.AI || after.d1_databases?.DRIFT_USAGE_DB?.id !== id) fail('Cloudflare didn’t keep the new connections.')
  const lost = []
  for (const [part, value] of Object.entries(before)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) for (const key of Object.keys(value)) if (!after[part] || !(key in after[part])) lost.push(key)
  }
  if (lost.length) fail(`These settings went missing: ${lost.join(', ')}. Don’t deploy. Paste this output to Claude.`)
  console.log('  ✓ Workers AI and the counter are connected; your other settings and keys are unchanged')
} catch (e) { fail(e.message) }
NODE
FOUND="$(node "$WORK/cf.mjs" find)" || exit 1
ACCOUNT="${FOUND%% *}"
PROJECT="${FOUND#* }"
ok "Cloudflare project: $PROJECT"

if [ "${1:-}" = "off" ]; then
  put DRIFT_FREE_IMAGES_ENABLED false
  ok "Pictures switched off"
  deploy
  exit 0
fi

bold "Check the plan (this is what keeps it free)"
PLAN_FILE="$HOME/.cache/drift-ai/free-plan-confirmed"
mkdir -p "$HOME/.cache/drift-ai"
# File holds "<account id> <YYYY-MM-DD you confirmed>". Re-asked after REVIEW_DAYS or for another account.
SAVED_ACCOUNT=""; SAVED_DATE=""
[ -f "$PLAN_FILE" ] && read -r SAVED_ACCOUNT SAVED_DATE <"$PLAN_FILE" || true
AGE_DAYS="$(node -p "const d=Date.parse(process.argv[1]); Number.isFinite(d) ? Math.floor((Date.now()-d)/864e5) : 9999" "${SAVED_DATE:-x}")"
if [ "$SAVED_ACCOUNT" = "$ACCOUNT" ] && [ "$AGE_DAYS" -ge 0 ] && [ "$AGE_DAYS" -lt "$REVIEW_DAYS" ]; then
  ok "You confirmed Workers Free on $SAVED_DATE (asked again after $REVIEW_DAYS days)"
else
  echo "  Open https://dash.cloudflare.com/$ACCOUNT/workers/plans"
  echo "  On Workers Free, going over the daily allowance just fails. You can't be billed."
  ask_yes "Does that page say your plan is Workers Free?" || die "Stopped: Drift only uses the free plan. Nothing was changed."
  SAVED_DATE="$(date +%Y-%m-%d)"
  printf '%s %s\n' "$ACCOUNT" "$SAVED_DATE" >"$PLAN_FILE"
fi

bold "Connecting the free picture AI"
node "$WORK/cf.mjs" connect "$ACCOUNT" "$PROJECT" || exit 1
# Counted from the day you confirmed the plan, not from today, so reruns can't extend it.
EXPIRES="$(node -p "new Date(Date.parse(process.argv[1] + 'T00:00:00Z') + $REVIEW_DAYS * 864e5).toISOString().slice(0, 10) + 'T00:00:00Z'" "$SAVED_DATE")"
put DRIFT_CLOUD_FREE_PLAN_VERIFIED true
put DRIFT_CLOUD_POLICY_EXPIRES_AT "$EXPIRES"
put DRIFT_FREE_IMAGES_ENABLED true
ok "Pictures switched on until ${EXPIRES%T*}. Run this script again after that to re-check the plan."

deploy

bold "Checking the live site"
CAPS=""
for _ in 1 2 3 4 5 6; do
  CAPS="$(curl -fsS "$LIVE/api/intelligence/capabilities" 2>/dev/null || true)"
  printf '%s' "$CAPS" | grep -q '"freeImages":{"ready":true' && break
  sleep 10
done
if printf '%s' "$CAPS" | grep -q '"freeImages":{"ready":true'; then
  ok "Free AI pictures are switched on"
  echo "  Open $LIVE → Website chat → Turn on Drift Cloud AI, then build a site."
  echo "  The site shows first; the pictures follow a few seconds later."
else
  warn "The live site doesn't report pictures as on yet. It says:"
  printf '%s\n' "$CAPS" | grep -o '"freeImages":.*' || echo "  (no answer)"
  echo "  Paste this output to Claude."
fi
