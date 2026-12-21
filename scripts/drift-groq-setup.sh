#!/bin/bash
# drift-groq-setup.sh: switch on Drift Cloud AI (Groq's free plan) for driftai.pages.dev.
# Sets the settings from docs/intelligence/CLOUD_SETUP.md as Cloudflare Pages secrets. Your Groq key
# is typed into this terminal only (Cloudflare's tool hides it); it is never saved in a file.
# Usage: bash ~/drift-groq-setup.sh      Then redeploy: bash ~/drift-all.sh
set -euo pipefail
WRANGLER="wrangler@4.176.0"
PROJECT="${DRIFT_CF_PROJECT:-driftai}"
put() { npx --yes "$WRANGLER" pages secret put "$1" --project-name "$PROJECT" >/dev/null; }

printf '\n\033[1m%s\033[0m\n' "Drift Cloud AI: Groq free plan"
echo "  You need a free Groq key (starts with gsk_): https://console.groq.com → API Keys → Create API Key."
echo "  Groq's free plan has no card. Never add a card or billing to that account: that is the only way it could cost money."
echo
printf '  Does console.groq.com → Settings → Billing show the Free plan with NO payment method? [y/N] '
read -r nocard </dev/tty
if [ "$nocard" != "y" ] && [ "$nocard" != "Y" ]; then
  echo "  Stopped. Drift only uses Groq on an account with no payment method. Nothing was changed."
  exit 0
fi

echo
echo "  Paste your Groq key when Cloudflare asks for the secret value, then press Return."
npx --yes "$WRANGLER" pages secret put GROQ_FREE_KEY --project-name "$PROJECT"
printf 'true' | put DRIFT_FREE_CLOUD_ENABLED
printf 'groq' | put DRIFT_CLOUD_PROVIDER
printf 'true' | put DRIFT_GROQ_NO_CARD_CONFIRMED
printf '15' | put DRIFT_CLOUD_PER_VISITOR_DAILY
echo "  ✓ Cloud AI settings saved in Cloudflare (project $PROJECT). Each visitor gets 15 free websites a day."
echo
echo "  Next: deploy so the settings take effect:  bash ~/drift-all.sh"
echo "  Check afterwards: https://driftai.pages.dev/api/intelligence/capabilities should show \"ready\":true"
echo "  To switch it off later: printf false | npx $WRANGLER pages secret put DRIFT_FREE_CLOUD_ENABLED --project-name $PROJECT"
