#!/bin/sh
# Runtime helper: needs a POSIX shell, curl and jq.
set -eu
body=$(curl -fsS --max-time 3 "http://127.0.0.1:${1:-3006}/media")
printf '%s' "$body" | jq -e '.codecs | length > 0' >/dev/null
