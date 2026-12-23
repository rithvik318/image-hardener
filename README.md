# ImageHardener

**Autonomous, crash-safe container hardening built for the WeMakeDevs Night Shift Hackathon.**

ImageHardener runs an unattended multi-hour shift that hardens vulnerable Docker services in isolated Git worktrees, rebuilds real images, rescans them with Trivy, verifies `GET /health` smoke tests, and quarantines anything that fails—leaving an honest Morning Report for human review instead of auto-merging broken containers.

## Architecture
- **Worker Agent:** Tirion (`google/gemini-3.5-flash-lite`) generating hardened Dockerfiles inside isolated Git worktrees.
- **Orchestrator & Durable State:** Node.js/TypeScript CLI with SQLite checkpoints (verified `kill -9` resume without repeating completed steps).
- **Verification Pipeline:** `docker build` → Trivy rescan → live `GET /health` smoke test → SonarQube Cloud static analysis gate.
- **Safety Policy:** Services that fail build, scan, or runtime health checks are quarantined. Finalized branches wait for human review.

## 6-Hour Unattended Shift Results
- **Run Window:** `2026-12-23 09:56 UTC → 15:59 UTC` (`6h 03m 24s`, `10/10` cycles)
- **Commit:** `dff3f9a` · **Total Tokens:** `430,606` (`gemini-3.5-flash-lite`)
- **Finalized (2/6):** Combined size **`773.55 MB → 88.68 MB` (`-88.5%`)** | Combined CVEs **`4,517 → 149` (`-96.7%`, `4,368` eliminated)**
- **Safely Quarantined (4/6):** `0` broken containers shipped

| Service | Status | Image Size | CVEs | Notes |
|---|---|---|---|---|
| `svc-orders-node` | `finalized` | `379.15 → 43.77 MB` (-88.5%) | `3,168 → 73` (-97.7%) | Passed build, Trivy, `/health` |
| `svc-analytics-py` | `finalized` | `394.40 → 44.91 MB` (-88.6%) | `1,349 → 76` (-94.4%) | Passed build, Trivy, `/health` |
| `svc-billing-node` | `quarantined` | `351.60 MB` (unchanged) | `3,219` | `node` not found in `$PATH` \vert{} \vert{} `svc-gateway-node` \vert{} `quarantined` \vert{} `332.78 MB` (unchanged) \vert{} `427` \vert{} `node` not found in `$PATH` |
| `svc-auth-py` | `quarantined` | `389.72 → 43.40 MB` (reverted) | `3,355` | `GET /health` timed out |
| `svc-media-trap` | `quarantined` | `393.64 MB` (unchanged) | `3,157` | Missing `/app/node_modules` copy |

## SonarQube Cloud & Security Hardening
- Post-shift static analysis patches resolved all open issues in `agent/src` (`35` initial issues including fixture noise → **`0` open issues**).
- Hardened shell execution by migrating `execSync` to `execFileSync`/`execFileAsync` with fixed absolute binary paths (`/usr/bin/docker`, `/usr/bin/git`, `/usr/bin/curl`), replaced `Math.random()` with `crypto.randomInt()`, and switched to `Number.parseInt()`.
- **Note on coverage:** `agent/src/**` is excluded from Sonar unit coverage metrics because verification relies on live Docker builds, Trivy rescans, and runtime `/health` probes rather than mocked unit tests. Security, reliability, and maintainability static analysis remain enabled on 100% of `agent/src`.

## Honest Disclosures
- **OSV sweep returned `http_400`:** All 10 sweep cycles logged `osvStatus: "http_400"` on the empty POST probe.
- **Consensus buckets stayed at `0`:** Multi-vote buckets (`3/3`, `2/3`, `1/3`) were not populated in this shift's summary output.
- **Crash recovery tested:** Simulated `kill -9` resumed cleanly from the SQLite checkpoint.

## Morning Report
See `agent/runs/report.html` (with embedded `morning_briefing.mp3` voice handover) for the full 60-second executive verdict, per-service root causes, and morning action checklist.
