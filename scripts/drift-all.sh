#!/bin/bash
# drift-all.sh — one run: free space → check for unpushed DriftAI work → deploy Drift Intelligence
# (+ the 100-test model battery with DRIFT_BATTERY=1). Needs mac-cleanup.sh and drift-deploy-home.sh in ~.
set -u
bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
free_gb() { df -Pk "$HOME" | awk 'NR==2{print int($4/1048576)}'; }

[ "${1:-}" = "--remember" ] || {
bold "Step A — free up space"
echo "  $(free_gb) GB free. The deploy needs ~4 GB."
if [ "$(free_gb)" -lt 4 ]; then
  bash ~/mac-cleanup.sh
else
  echo "  Enough space already — skipping cleanup."
fi
}

bold "Step B — check for DriftAI changes that aren't on GitHub"
# Your "Deploy anyway" answer is remembered for exactly this list of unsaved work, so you
# are only asked again when something new shows up. `bash ~/drift-all.sh --remember` records
# the current list as OK without deploying.
OK_FILE="$HOME/.cache/drift-ai/deploy-anyway-ok"
mkdir -p "$HOME/.cache/drift-ai"
STOP=0
REPORT=""
while IFS= read -r gitdir; do
  repo="$(dirname "$gitdir")"
  [ "$repo" = "$HOME/DriftAi-home" ] && continue
  git -C "$repo" remote -v 2>/dev/null | grep -qi 'DriftAi' || continue
  git -C "$repo" fetch -q origin 2>/dev/null
  ahead="$(git -C "$repo" log --oneline origin/main..HEAD 2>/dev/null)"
  dirty="$(git -C "$repo" status --porcelain 2>/dev/null | grep -v '^??' | head -5)"
  if [ -n "$ahead" ] || [ -n "$dirty" ]; then
    echo "  ! $repo has work that isn't on GitHub:"
    [ -n "$ahead" ] && echo "$ahead" | sed 's/^/      commit: /'
    [ -n "$dirty" ] && echo "$dirty" | sed 's/^/      unsaved: /'
    REPORT="$REPORT|$repo|$ahead|$dirty"
    STOP=1
  else
    echo "  ✓ $repo matches GitHub"
  fi
done < <(find "$HOME" -maxdepth 4 \( -name Library -o -name node_modules -o -name .Trash \) -prune -o -type d -name .git -print 2>/dev/null)

PRINT="$(printf '%s' "$REPORT" | shasum -a 256 | cut -c1-16)"
if [ "${1:-}" = "--remember" ]; then
  printf '%s %s\n' "$PRINT" "$(date +%Y-%m-%d)" >"$OK_FILE"
  echo "  ✓ Remembered: deploy without asking while this list stays the same."
  exit 0
fi

if [ "$STOP" = 1 ]; then
  SAVED_PRINT=""; SAVED_DATE=""
  [ -f "$OK_FILE" ] && read -r SAVED_PRINT SAVED_DATE <"$OK_FILE" || true
  if [ "$SAVED_PRINT" = "$PRINT" ]; then
    echo
    echo "  ✓ Same unsaved work you already said to deploy anyway on $SAVED_DATE. Deploying."
  else
    echo
    echo "  Deploying now would REMOVE those changes from the live site (it deploys GitHub's version)."
    echo "  Safer: in that folder run  git pull --rebase origin main && git push , then paste this again."
    printf '  Deploy anyway? [y/N] '; read -r a </dev/tty
    a="$(printf '%s' "$a" | tr -cd 'a-zA-Z')"
    [ "$a" = "y" ] || [ "$a" = "Y" ] || { echo "  Stopped. Nothing was deployed."; exit 0; }
    printf '%s %s\n' "$PRINT" "$(date +%Y-%m-%d)" >"$OK_FILE"
  fi
fi

bold "Step C — deploy"
# The 100-test on-device battery (hours, ~15 GB) only runs when asked: DRIFT_BATTERY=1.
if [ "${DRIFT_BATTERY:-}" = "1" ] && [ "$(free_gb)" -ge 15 ]; then
  echo "  $(free_gb) GB free: deploying and then running the full model battery."
  bash ~/drift-deploy-home.sh
elif [ "$(free_gb)" -ge 4 ]; then
  echo "  $(free_gb) GB free: deploying now."
  DRIFT_SKIP_BATTERY=1 bash ~/drift-deploy-home.sh
else
  echo "  ✗ Only $(free_gb) GB free; the deploy needs about 4 GB."
  echo "    Delete some of the big files listed above (or empty the Trash), then paste again."
  exit 1
fi
