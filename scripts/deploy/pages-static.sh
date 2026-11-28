#!/usr/bin/env bash
# Snapshot the production site (with every live data file dereferenced to its current contents) into a static
# directory and deploy it to Cloudflare Pages.
# Usage: scripts/deploy/pages-static.sh [out-dir] [project-name]
set -euo pipefail
OUT=${1:-/tmp/tally-static}
PROJECT=${2:-tally-observe}
rm -rf "$OUT" && mkdir -p "$OUT"
# -L copies what each symlink (live-monitor.json, cec-*.json, archive-2026/ …) points at right now.
rsync -aL --exclude '*.tmp' sky-server:/srv/tally-observe/current/dist/ "$OUT/"
cat > "$OUT/_redirects" <<'EOF'
/live / 301
/live.html / 301
/index.html / 301
EOF
cat > "$OUT/_headers" <<'EOF'
/*.json
  Cache-Control: public, max-age=600
/archive-2026/*
  Cache-Control: public, max-age=600
/map/*
  Cache-Control: public, max-age=86400
EOF
echo "files: $(find "$OUT" -type f | wc -l), size: $(du -sh "$OUT" | cut -f1)"
CLOUDFLARE_API_TOKEN=$(cat ~/.config/cloudflare/api.token) CLOUDFLARE_ACCOUNT_ID=08f074fca6db8519f744f2a2675a2693 \
  npx --yes wrangler@4 pages deploy "$OUT" --project-name "$PROJECT" --branch main --commit-dirty=true
