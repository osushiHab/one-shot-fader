#!/usr/bin/env bash
# Publish ONE SHOT FADER to GitHub Pages.
# Usage: scripts/publish.sh [owner/repo]   (default owner/repo: osushiHab/one-shot-fader)
# Requires: gh already signed in to the user's GitHub connection.
set -uo pipefail

REPO="${1:-osushiHab/one-shot-fader}"
OWNER="${REPO%%/*}"
NAME="${REPO##*/}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "== 1. repo check: $REPO"
if ! gh api "repos/$REPO" --jq '.full_name + " private=" + (.private|tostring) + " default=" + .default_branch' 2>/tmp/repo_err; then
  echo "REPO_MISSING: $(cat /tmp/repo_err)"
  exit 2
fi

echo "== 2. push"
cd "$ROOT"
if git remote get-url origin >/dev/null 2>&1; then
  git remote set-url origin "https://github.com/$REPO.git"
else
  git remote add origin "https://github.com/$REPO.git"
fi
# If the remote already has commits (e.g. an auto README), merge them in rather than force-push.
if git fetch origin main 2>/dev/null && git rev-parse --verify origin/main >/dev/null 2>&1; then
  if ! git merge-base --is-ancestor origin/main HEAD 2>/dev/null; then
    git -c core.editor=true merge --no-edit --allow-unrelated-histories origin/main \
      || { echo "MERGE_CONFLICT: resolve manually in $ROOT"; exit 3; }
  fi
fi
git push -u origin main
echo "push exit: $?"
# Pages publishes from the gh-pages branch (Pages was auto-enabled by that branch),
# so mirror main into it on every deploy.
git push -f origin HEAD:refs/heads/gh-pages && echo "gh-pages synced"

echo "== 3. enable Pages"
if gh api "repos/$REPO/pages" >/dev/null 2>&1; then
  echo "pages already configured:"
  gh api "repos/$REPO/pages" --jq '{html_url, status, build_type, source}'
else
  out=$(gh api -X POST "repos/$REPO/pages" \
    -f "source[branch]=main" -f "source[path]=/" 2>&1)
  rc=$?
  echo "$out" | head -c 500
  echo
  if [ "$rc" -ne 0 ]; then
    echo "PAGES_API_FAILED: turn Pages on in the browser instead —"
    echo "  https://github.com/$REPO/settings/pages -> Source: Deploy from a branch -> main / (root) -> Save"
  fi
fi

echo "== 4. poll https://$(echo "$OWNER" | tr '[:upper:]' '[:lower:]').github.io/$NAME/"
URL="https://$(echo "$OWNER" | tr '[:upper:]' '[:lower:]').github.io/$NAME/"
for i in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' -L "$URL")
  echo "poll $i: HTTP $code"
  [ "$code" = "200" ] && break
  sleep 5
done
echo "FINAL: $URL -> HTTP $code"
