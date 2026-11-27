#!/usr/bin/env bash
set -euo pipefail
dir=${1:?pass a new rehearsal data directory}
[[ ! -e "$dir" ]] || { echo "Rehearsal requires a new data directory" >&2; exit 1; }
mkdir -p "$dir"
config=config/live-replay-2022.json
node scripts/research/live.ts "$config" --duration 3600 --out "$dir" &
capture=$!
node scripts/research/live-monitor.ts "$config" --dir "$dir" --follow --workers 3 &
monitor=$!
trap 'kill "$capture" "$monitor" 2>/dev/null || true' EXIT

published=''
publish() {
  [[ -s "$dir/latest.json" ]] || return 0
  local revision
  revision=$(sha256sum "$dir/latest.json")
  if [[ "$revision" != "$published" ]] && ssh -T -o BatchMode=yes -o ConnectTimeout=5 sky-server \
    'mkdir -p /srv/tally-observe/state/retest-2022 && flock -w 5 /srv/tally-observe/state/retest-2022/publish.lock /home/sky/.local/bin/node /srv/tally-observe/current/scripts/deploy/receive-live.ts /srv/tally-observe/state/retest-2022 2022-11-26 replay' < "$dir/latest.json"; then
    published=$revision
  fi
}

while kill -0 "$monitor" 2>/dev/null && kill -0 "$capture" 2>/dev/null; do
  publish
  sleep 1
done
wait "$capture"
wait "$monitor"
publish
