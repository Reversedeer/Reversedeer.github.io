#!/usr/bin/env bash
set -euo pipefail

# Use a separate Git index so the source checkout is never staged or switched.
source=$(git rev-parse HEAD)
parent=$(git rev-parse --verify --quiet refs/remotes/origin/website || true)
parents=()
if [[ -n "$parent" ]]; then
  git cat-file -e "$parent:.nojekyll"
  parents=(-p "$parent")
fi

for page in index.html about.html 404.html blog/index.html docs/index.html; do
  test -s "$page"
done
tmp=$(mktemp -d)
trap 'rm -f "$tmp/index" "$tmp/index.lock"; rmdir "$tmp"' EXIT
export GIT_INDEX_FILE="$tmp/index"
git read-tree --empty
git add -f -- index.html about.html 404.html assets blog docs \
  ':!blog/.generated' ':!docs/.generated'
git update-index --add --cacheinfo 100644 "$(git hash-object -w --stdin </dev/null)" .nojekyll
if git ls-files | grep -E '(^|/)(\.generated|_meta\.json|.*\.md)$' >&2; then
  echo 'Unexpected source or build metadata in website' >&2
  exit 1
fi
tree=$(git write-tree)
if [[ -n "$parent" && "$(git log -1 --format=%B "$parent")" == *"Source: $source" &&
      "$(git rev-parse "$parent^{tree}")" == "$tree" ]]; then
  echo "$parent"
else
  git commit-tree "$tree" "${parents[@]}" -m "🔖 publish website from ${source:0:12}" -m "Source: $source"
fi
