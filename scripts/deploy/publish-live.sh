#!/usr/bin/env bash
set -euo pipefail

snapshot=${1:?expected live snapshot path}
destination=${2:-sky-server}
[[ -s "$snapshot" ]] || exit 0

# The monitor atomically replaces the snapshot, so an open file stays consistent during upload.
exec 9< "$snapshot"
version=$(stat -Lc '%d:%i:%y' "/proc/$$/fd/9")
marker="${snapshot}.${destination}.published"
if [[ -r "$marker" && $(< "$marker") == "$version" ]]; then exit 0; fi

ssh -T -o BatchMode=yes -o ConnectTimeout=8 "$destination" \
  'flock -w 10 /srv/tally-observe/state/publish.lock /home/sky/.local/bin/node /srv/tally-observe/current/scripts/deploy/receive-live.ts /srv/tally-observe/state 2026-11-28' <&9
printf '%s\n' "$version" > "$marker"
