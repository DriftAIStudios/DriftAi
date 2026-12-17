#!/usr/bin/env bash
set -euo pipefail

# DriftAi 1-shot remediation apply, push, and deploy script.
# Run locally on a machine with Node 20+, git, and flyctl authenticated.

REPO_DIR="${1:-.}"
echo "==> Verifying repository in: $REPO_DIR"
cd "$REPO_DIR"

echo "==> 1. Running frontend TypeScript check & production build..."
(
  cd frontend
  npm ci
  npx tsc --noEmit
  npm run build
)

echo "==> 2. Running backend Python syntax check..."
(
  cd backend
  python3 -m py_compile *.py
)

echo "==> 3. Git commit & push (review changes first if prompted)..."
git status -s
read -r -p "Commit and push all remediation changes to origin? [y/N] " REPLY
if [[ "${REPLY:-n}" =~ ^[Yy]$ ]]; then
  git add backend/ frontend/ deploy-and-push.sh REMEDIATION_NOTES.md
  git commit -m "Apply P0/P1/P2 remediation: Fly.io config, proxy timeout, combined elasticity, nullable break-even, calendar CRUD, mobile nav & a11y"
  git push origin HEAD
else
  echo "Skipped git commit/push."
fi

echo "==> 4. Deploying backend to Fly.io..."
read -r -p "Deploy backend/ to Fly.io now? [y/N] " FLY_REPLY
if [[ "${FLY_REPLY:-n}" =~ ^[Yy]$ ]]; then
  (
    cd backend
    flyctl deploy --ha=false
  )
  echo "==> Verifying live health endpoint..."
  curl -sf https://driftai-api.fly.dev/health && echo ""
else
  echo "Skipped Fly.io deploy. Run manually: (cd backend && flyctl deploy --ha=false)"
fi

echo "==> Done! Cloudflare Pages auto-deploys from your pushed GitHub branch."
echo "    Quick proxy check: curl -sf https://driftai.pages.dev/api/templates | head -c 200"
