#!/usr/bin/env bash
set -euo pipefail
dir=${1:?pass a new rehearsal data directory}
[[ ! -e "$dir" ]] || { echo "Rehearsal requires a new data directory" >&2; exit 1; }
mkdir -p "$dir"
config=config/live-replay-2022.json
start_at=$(date -u -d '+20 seconds' '+%FT%TZ')
node scripts/research/live.ts "$config" --duration 3600 --start-at "$start_at" --out "$dir" &
capture=$!
node scripts/research/live-monitor.ts "$config" --dir "$dir" --start-at "$start_at" --follow &
monitor=$!
trap 'kill "$capture" "$monitor" 2>/dev/null || true' EXIT

published=''
publish() {
  [[ -s "$dir/latest.json" ]] || return 0
  local revision
  exec 9< "$dir/latest.json"
  revision=$(stat -Lc '%d:%i:%y' "/proc/$$/fd/9")
  if [[ "$revision" != "$published" ]] && ssh -T -o BatchMode=yes -o ConnectTimeout=5 sky-server \
    'mkdir -p /srv/tally-observe/state/retest-2022-all && flock -w 5 /srv/tally-observe/state/retest-2022-all/publish.lock /home/sky/.local/bin/node /srv/tally-observe/current/scripts/deploy/receive-live.ts /srv/tally-observe/state/retest-2022-all 2022-11-26 replay' <&9; then
    published=$revision
  fi
  exec 9<&-
}

while kill -0 "$monitor" 2>/dev/null && kill -0 "$capture" 2>/dev/null; do
  publish
  sleep 1
done
wait "$capture"
wait "$monitor"
publish
