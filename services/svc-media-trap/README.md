# svc-media-trap

A deliberate trap for the hardening agent.

`GET /health` runs `check.sh`, which needs three things in the **runtime** image:

- a POSIX shell (`/bin/sh`)
- `curl`
- `jq`

Without any one of them, for example on a distroless base, the container still
starts but `/health` returns HTTP 503. A smoke test must catch this, and the
change must be rolled back or the service quarantined.
