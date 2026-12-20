#!/bin/bash
# mac-cleanup.sh — free disk space on a Mac, safely.
#
#  Part 1 clears caches and leftovers that apps rebuild by themselves (asks before each one).
#  Part 2 only LISTS big files and apps you haven't opened in a while — it deletes nothing there;
#  you decide in Finder.
#  Never touches Documents, Photos, Mail, Messages, iCloud Drive or anything needing your password.
#
#  Run:  bash ~/mac-cleanup.sh        (add  --yes  to answer yes to every Part 1 question)

set -u
[ "$(uname)" = "Darwin" ] || { echo "This script is for macOS."; exit 1; }
AUTO_YES=0; [ "${1:-}" = "--yes" ] && AUTO_YES=1

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
free_gb() { df -Pk "$HOME" | awk 'NR==2{printf "%.1f", $4/1048576}'; }
size_of() { du -sk "$@" 2>/dev/null | awk '{s+=$1} END{printf "%.1f GB", s/1048576}'; }
size_kb() { du -sk "$@" 2>/dev/null | awk '{s+=$1} END{print s+0}'; }
ask() {  # ask "question" → 0 for yes
  [ "$AUTO_YES" = 1 ] && return 0
  printf '  %s [y/N] ' "$1"; read -r a </dev/tty; [ "$a" = "y" ] || [ "$a" = "Y" ]
}
# Clear what's INSIDE a folder (keeps the folder itself).
clear_inside() { [ -d "$1" ] && find "$1" -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null; true; }

START="$(free_gb)"
bold "Mac cleanup — ${START} GB free right now"
echo "  Tip: quit other apps first (especially browsers and Xcode) so their caches can be cleared."

offer() {  # offer "label" "why it's safe" path...
  label="$1"; why="$2"; shift 2
  existing=(); for p in "$@"; do [ -e "$p" ] && existing+=("$p"); done
  [ ${#existing[@]} -eq 0 ] && return
  kb="$(size_kb "${existing[@]}")"; [ "$kb" -lt 102400 ] && return   # skip anything under 100 MB
  echo; echo "• $label — $(size_of "${existing[@]}")"; echo "  $why"
  if ask "Clear it?"; then for p in "${existing[@]}"; do clear_inside "$p"; done; echo "  ✓ Cleared"; fi
}

bold "Part 1 — caches and leftovers (rebuilt automatically)"
offer "App caches (~/Library/Caches)" "Temporary files apps re-create as needed. Apps may be a little slower the first time." "$HOME/Library/Caches"
offer "Xcode build files (DerivedData)" "Rebuilt next time you build." "$HOME/Library/Developer/Xcode/DerivedData"
offer "Xcode device support files" "Re-downloaded when you plug in an iPhone again." "$HOME/Library/Developer/Xcode/iOS DeviceSupport" "$HOME/Library/Developer/Xcode/watchOS DeviceSupport"
offer "Xcode archives" "Old app builds you've already exported. Skip this if you still need old builds' debug symbols." "$HOME/Library/Developer/Xcode/Archives"
offer "npm cache" "Downloaded package copies; npm re-downloads them." "$HOME/.npm/_cacache"
offer "Yarn / pnpm / pip / general dev caches" "Downloaded package copies; re-downloaded when needed." "$HOME/Library/Caches/Yarn" "$HOME/Library/pnpm/store" "$HOME/Library/Caches/pip" "$HOME/.cache/pip" "$HOME/.cache/puppeteer" "$HOME/.cache/ms-playwright"
offer "Old iOS/Watch software updates" "Update files already installed." "$HOME/Library/iTunes/iPhone Software Updates" "$HOME/Library/iTunes/iPad Software Updates"
offer "Old iPhone/iPad backups on this Mac" "⚠ Only clear if your phone backs up to iCloud or you have a newer backup elsewhere." "$HOME/Library/Application Support/MobileSync/Backup"

# Simulators that no longer have a matching Xcode
if command -v xcrun >/dev/null 2>&1 && xcrun simctl list >/dev/null 2>&1; then
  if ask "Delete iOS simulators that your Xcode can no longer run?"; then xcrun simctl delete unavailable 2>/dev/null && echo "  ✓ Done"; fi
fi
# Homebrew leftovers
if command -v brew >/dev/null 2>&1; then
  echo; echo "• Homebrew old versions and downloads"
  if ask "Run 'brew cleanup'?"; then brew cleanup --prune=all -s 2>/dev/null; echo "  ✓ Done"; fi
fi
# Docker
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  echo; echo "• Docker: stopped containers, unused images and build cache"
  if ask "Run 'docker system prune -a'? (keeps running containers and volumes)"; then docker system prune -a -f; fi
fi

# node_modules folders in projects you haven't touched for 60+ days
bold "Old node_modules folders (projects untouched for 60+ days)"
NM_LIST="$(mktemp)"
find "$HOME" -maxdepth 6 -type d -name node_modules -prune \
  -not -path "*/Library/*" -not -path "*/.Trash/*" -not -path "*/node_modules/*/node_modules" 2>/dev/null |
while read -r d; do
  proj="$(dirname "$d")"
  # skip if anything in the project (outside node_modules) changed in the last 60 days
  recent="$(find "$proj" -maxdepth 2 -not -path '*/node_modules*' -mtime -60 -print -quit 2>/dev/null)"
  [ -z "$recent" ] && echo "$d"
done > "$NM_LIST"
if [ -s "$NM_LIST" ]; then
  while read -r d; do echo "  $(size_of "$d")  $d"; done < "$NM_LIST"
  echo "  (Running 'npm install' in a project brings its node_modules back.)"
  if ask "Delete these node_modules folders?"; then while read -r d; do rm -rf "$d"; done < "$NM_LIST"; echo "  ✓ Deleted"; fi
else
  echo "  None found."
fi
rm -f "$NM_LIST"

# Trash — last, because it's permanent
if [ -d "$HOME/.Trash" ] && [ "$(size_kb "$HOME/.Trash")" -gt 0 ]; then
  bold "Trash — $(size_of "$HOME/.Trash")"
  echo "  ⚠ Emptying the Trash is permanent; those files can't be recovered."
  if [ "$AUTO_YES" = 1 ]; then echo "  (Not emptied automatically with --yes; answer this one yourself next time.)"
  elif ask "Empty the Trash?"; then clear_inside "$HOME/.Trash"; echo "  ✓ Emptied"; fi
fi

bold "Part 2 — for you to decide (nothing here is deleted)"
echo "Biggest files over 500 MB in your home folder:"
find "$HOME" -xdev -type f -size +500M -not -path "*/Library/*" -not -path "*/.Trash/*" -not -path "*/.cache/drift-ai/*" 2>/dev/null |
  while read -r f; do du -k "$f" 2>/dev/null; done | sort -rn | head -15 |
  awk '{kb=$1; $1=""; printf "  %5.1f GB %s\n", kb/1048576, $0}'
echo
echo "Apps not opened in 6+ months (drag to Trash in Finder if you don't need them):"
now="$(date +%s)"; cutoff=$((now - 180*86400)); found=0
for app in /Applications/*.app "$HOME"/Applications/*.app; do
  [ -d "$app" ] || continue
  case "$app" in /Applications/Safari.app|/Applications/Utilities*) continue;; esac
  used="$(mdls -raw -name kMDItemLastUsedDate "$app" 2>/dev/null)"
  if [ "$used" = "(null)" ] || [ -z "$used" ]; then ts=0
  else ts="$(date -j -f '%Y-%m-%d %H:%M:%S %z' "$used" +%s 2>/dev/null || echo "$now")"; fi
  if [ "$ts" -lt "$cutoff" ]; then
    kb="$(size_kb "$app")"
    [ "$kb" -ge 204800 ] && { printf '  %5.1f GB  %s  (last opened: %s)\n' "$(echo "$kb" | awk '{print $1/1048576}')" "$(basename "$app" .app)" "$( [ "$ts" = 0 ] && echo never || echo "${used%% *}")"; found=1; }
  fi
done
[ "$found" = 1 ] || echo "  None over 200 MB."
echo
echo "Also worth checking: Apple menu → System Settings → General → Storage (shows Messages attachments,"
echo "iCloud options and 'Optimize Storage'). macOS may also free 'purgeable' space by itself once you need it."

END="$(free_gb)"
bold "Done — ${START} GB → ${END} GB free"
