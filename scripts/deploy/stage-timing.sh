#!/usr/bin/env bash
# Prepare a new directory only. No network, upload, deletion or collector access.
set -euo pipefail
out=${1:?usage: scripts/deploy/stage-timing.sh NEW_DIRECTORY}
snapshot=8860b9778c56da533f8059504efc19643a44f485
mayors=c8ad69875c2c5283ef02aa767eca00132ee7d047cde83e251ae54c2a2ab4ceed
overlay=(archive.html timing.html timing.css timing-method.md assets/timing-page.js assets/timing.js)
for file in "${overlay[@]}"; do test -s "dist/$file"; done
mkdir -- "$out"
# Only the root README describes the Git branch and isn't served on Pages.
git archive "$snapshot" -- . ':(top,exclude)README.md' | tar -xf - -C "$out"
(
  cd -- "$out"
  printf '%s  archive-2026/mayors.json\n' "$mayors" | sha256sum -c -
  for file in _headers _redirects brand/README.md; do test -s "$file"; done
  test ! -e README.md
)
cmp dist/style.css "$out/style.css"
for file in "${overlay[@]}"; do cp -- "dist/$file" "$out/$file"; done
printf 'Staged %s files from %s in %s\n' "$(find "$out" -type f | wc -l)" "$snapshot" "$out"
