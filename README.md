# ImageHardener

**Autonomous, crash-safe container hardening.**

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=rithvik318_image-hardener&metric=alert_status)](https://sonarcloud.io/project/overview?id=rithvik318_image-hardener)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=rithvik318_image-hardener&metric=coverage)](https://sonarcloud.io/component_measures?id=rithvik318_image-hardener&metric=coverage)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node 22+](https://img.shields.io/badge/Node-22%2B-339933?logo=nodedotjs&logoColor=white)](agent/package.json)
[![WeMakeDevs Night Shift](https://img.shields.io/badge/WeMakeDevs-Night%20Shift%20Hackathon-7C9CFF)](https://www.wemakedevs.org/)

ImageHardener takes a set of bloated Docker services and hardens them while you sleep. An AI worker rewrites each Dockerfile, but nothing is trusted until it proves itself: the new image has to build, start, answer `GET /health` and go through a fresh CVE scan. Anything that fails is quarantined and the original stays untouched.

| 6h 03m | −88.5% | 4,368 | 0 | 97.3% |
|:---:|:---:|:---:|:---:|:---:|
| unattended, 10/10 cycles | image size on finalized services | critical and high CVEs removed | broken images let through | test coverage, 0 open Sonar issues |

## Demo

https://github.com/user-attachments/assets/89f11396-67d9-45ab-8109-33ce07efc5fa

[Watch the demo on YouTube](https://www.youtube.com/watch?v=ZudcAwnBlJI)

## Three tools, one pipeline

- **[Omega](https://www.npmjs.com/package/@future-agi/omega-sdk) (Future AGI) runs the team.** Four agents, built with `defineHarness` and `defineAgentProcess`, hand work to each other through `FileMemoryStore`. Omega memory also remembers which strategies failed, so a failed one isn't tried again on the same commit.
- **Tirion (Sonar) does the hands-on work.** It rewrites each Dockerfile with `gemini-3.5-flash-lite` inside an isolated Git worktree, so the main checkout is never touched.
- **SonarQube Cloud keeps us honest.** Every push to `main` is scanned. The agents read the quality gate and open issues back through the API, into Omega memory and the morning report.

## Results of the 6-hour shift

`2026-12-23 09:56 UTC → 15:59 UTC` · **6h 03m 24s** unattended · **10/10** cycles · commit `dff3f9a` · **430,606** Tirion tokens (`gemini-3.5-flash-lite`)

| Service | Status | Image size | Critical + high CVEs | Outcome |
|---|---|---|---|---|
| `svc-orders-node` | finalized | 379.15 → 43.77 MB (−88.5%) | 3,168 → 73 (−97.7%) | Built, healthy, rescanned |
| `svc-analytics-py` | finalized | 394.40 → 44.91 MB (−88.6%) | 1,349 → 76 (−94.4%) | Built, healthy, rescanned |
| **Finalized, combined** | **2 / 6** | **773.55 → 88.68 MB (−88.5%)** | **4,517 → 149 (−96.7%)** | **4,368 findings eliminated** |
| `svc-billing-node` | quarantined | 351.60 MB (unchanged) | 3,219 | Caught at start: `node` not in `$PATH` |
| `svc-gateway-node` | quarantined | 332.78 MB (unchanged) | 427 | Caught at start: `node` not in `$PATH` |
| `svc-auth-py` | quarantined | 389.72 → 43.40 MB (reverted) | 3,355 | Caught by the health check: timeout |
| `svc-media-trap` | quarantined | 393.64 MB (unchanged) | 3,157 | Caught at build: missing `node_modules` |

**The gate earns its keep.** `svc-auth-py` shrank from 389.72 MB to 43.40 MB and built without errors. A pipeline that only looked at size and build status would have shipped it. ImageHardener asked it for `GET /health`, got no answer, and put the original back.

Cycle 1 took all six services through the pipeline in about four and a half minutes. Cycles 2–10 were maintenance sweeps, 40 minutes apart, that checked the current commit, probed OSV and refreshed the report.

## Architecture

After the shift (`dff3f9a`) we rebuilt the pipeline on Omega, then proved the new version [live, `kill -9` included](#pull-the-plug-live). Each of the four agents is an Omega process, every handoff is an Omega memory record, and every step is a SQLite checkpoint.

```mermaid
flowchart TD
    CLI["Orchestrator<br/>src/shift.ts"]
    SCAN["ScannerAgent<br/>baseline size, Trivy, SonarQube Cloud status"]
    HARD["HardenerAgent<br/>Tirion in an isolated Git worktree"]
    VER["VerifierAgent<br/>docker build, GET /health, Trivy rescan<br/>Trivy vs Grype vs OSV"]
    REP["ReporterAgent<br/>morning report, follow-ups, quarantine log"]
    OMEGA[("Omega memory<br/>handoffs, failed strategies,<br/>Sonar status, sweeps")]
    DB[("SQLite<br/>checkpoint after every step")]
    SQ["SonarQube Cloud API"]
    OSV["OSV batch API"]
    GHA["GitHub Actions<br/>types, unit tests, coverage"]

    CLI --> SCAN -- baseline --> HARD -- patch --> VER -- verdict --> REP
    SCAN & HARD & VER <--> OMEGA
    OMEGA --> REP
    CLI <--> DB
    SQ -- quality gate, open issues --> SCAN
    OSV --> VER
    OSV -- maintenance sweeps --> SCAN
    GHA -- every push to main --> SQ
```

| Agent | Input | Output |
|---|---|---|
| `ScannerAgent` | Service, SonarQube Cloud API | Size, severity counts and package list of the baseline image |
| `HardenerAgent` | Baseline, strategies that already failed | A patch in a worktree, checked to touch only that service |
| `VerifierAgent` | Patch | Finalized or quarantined, with the reason and scanner agreement |
| `ReporterAgent` | All verdicts, Sonar status, sweeps | `report.md` and `report.html` with follow-up tasks |

Each healthy verdict rests on an Omega receipt: the final `GET /health` check runs through Omega's `verify`.

**What the rebuild added:**

- **Faster resume.** A restart reuses the finished baseline scan and Tirion patch, and picks up at the build.
- **Three scanners, one answer.** Trivy, Grype and OSV are compared, and each critical or high finding from Trivy or Grype is counted by how many of the three know it.
- **Full OSV sweeps.** Every sweep sends the real package list: 453 packages and 10,289 advisories in the live run.
- **Patches you can apply.** Each verified Dockerfile change is saved as `agent/runs/patches/<service>-run<N>.patch`.

## Pull the plug, live

We killed the process in the middle of a Docker build. It came back, reused what it had already paid for, rejected a bad image, and got the service over the line on the next strategy.

```mermaid
sequenceDiagram
    autonumber
    participant O as Orchestrator
    participant M as Omega memory + SQLite
    participant T as HardenerAgent (Tirion)
    participant V as VerifierAgent

    O->>M: Baseline saved (379.15 MB, 3,168 CVEs)
    O->>T: Strategy 1: distroless_nonroot
    T->>M: Patch saved, checkpoint "patched"
    O->>V: docker build

    rect rgba(248, 113, 113, 0.15)
        Note over O,V: kill -9 during the build
        O->>M: Restart, read the last checkpoint
        M-->>O: Baseline and patch reused, no new AI call
    end

    O->>V: docker build, docker run
    V-->>O: Can't start: quarantined
    O->>M: Remember that strategy 1 failed

    O->>M: Next run: which strategies failed?
    O->>T: Strategy 2: multi_stage_slim_nonroot
    T->>M: Patch saved, checkpoint "patched"
    O->>V: Build, GET /health, rescan
    V-->>O: Finalized: 43.78 MB, 73 CVEs
```

Every step is in the unedited log, [`runs/omega-sonar-verify.log`](runs/omega-sonar-verify.log): 2 min 18 s on `svc-orders-node`, commit `48582ea`.

| Lines | What happened |
|---|---|
| [4–6](runs/omega-sonar-verify.log#L4-L6) | `ScannerAgent` read SonarQube Cloud: quality gate `OK`, 0 open issues, saved to Omega memory |
| [7–22](runs/omega-sonar-verify.log#L7-L22) | `ScannerAgent` → `HardenerAgent` → `VerifierAgent`, with a SQLite checkpoint after each step |
| [22–23](runs/omega-sonar-verify.log#L22-L23) | Stopped with `kill -9` during `docker build`, then started again |
| [24–31](runs/omega-sonar-verify.log#L24-L31) | The restart read the baseline and the patch back from Omega memory |
| [35](runs/omega-sonar-verify.log#L35) | The first image could not start, so it was quarantined |
| [44](runs/omega-sonar-verify.log#L44) | OSV sweep `ok`: 453 packages, 10,289 advisories |
| [51–83](runs/omega-sonar-verify.log#L51-L83) | The next run skipped the failed strategy and finalized the service: 379.15 → 43.78 MB, 3,168 → 73 critical and high findings, scanner agreement 74 / 1 / 22 |

## Evidence

| What | Where |
|---|---|
| 6-hour run log, unedited | [`runs/night-shift.log`](runs/night-shift.log) (the shift is [lines 178–300](runs/night-shift.log#L178-L300), earlier lines are test runs) |
| Same events as JSON lines | [`runs/events.jsonl`](runs/events.jsonl) |
| Final state of each service | [`runs/state.json`](runs/state.json) |
| Live run of the Omega version, with `kill -9` | [`runs/omega-sonar-verify.log`](runs/omega-sonar-verify.log) |
| Morning report of the shift | [`runs/report.html`](runs/report.html) (download or serve it locally to use the audio player) |
| Voice briefing | [`runs/morning_briefing.mp3`](runs/morning_briefing.mp3) |
| Morning report video | [`runs/morning_report_final.mp4`](runs/morning_report_final.mp4) |
| Static analysis and coverage | [SonarQube Cloud dashboard](https://sonarcloud.io/project/overview?id=rithvik318_image-hardener) |

## Run it locally

**You need:** Linux or WSL2, Node 22.18+, Docker, [Trivy](https://trivy.dev/) and optionally [Grype](https://github.com/anchore/grype) for scanner agreement (both in `/usr/local/bin`, `/usr/bin` or `~/.local/bin`), Git, `curl`, and the Tirion CLI signed in with a Google provider profile.

```bash
git clone https://github.com/rithvik318/image-hardener.git
cd image-hardener
cp .env.example .env          # optional, SONAR_TOKEN is only needed for private projects
set -a; . ./.env; set +a      # the CLI does not load .env by itself

cd agent
npm ci
npm run build
```

Run these from `agent/`:

```bash
npm run shift                                         # full shift: 10 cycles, 40 minutes apart
node dist/cli.js --once                               # harden every service once, no sweeps
node dist/cli.js --service svc-orders-node --once     # one service only
node dist/cli.js --cycles 3 --interval-min 5          # shorter shift
node dist/cli.js --status                             # checkpoints of every service
node dist/cli.js --report-only                        # rebuild the report from Omega memory
npm run test:coverage                                 # unit tests, no Docker or network needed
```

Follow a run with `tail -f runs/night-shift.log`. Logs, reports and verified patches are written to `agent/runs/`; `--runs-dir` and `--log-file` change that, relative to the repository root.

**Pull-the-plug test:**

```bash
node dist/cli.js --service svc-orders-node --once & PID=$!
# wait for "Building candidate image" in runs/night-shift.log, then:
kill -9 $PID
node dist/cli.js --status                             # last checkpoint, e.g. "patched"
node dist/cli.js --service svc-orders-node --once
grep "Resumed" runs/night-shift.log                   # what was read back instead of repeated
```

**Open the recorded report**, from the root of a clone on `main`:

```bash
npx serve runs                                        # then open /report.html
```

### Environment variables

| Variable | Needed? | Purpose |
|---|---|---|
| `SONAR_TOKEN` | Optional | Sent to SonarQube Cloud. Public projects can be read without it |
| `SONAR_HOST_URL` | Optional | Defaults to `https://sonarcloud.io` |
| `SONAR_PROJECT_KEY` | Optional | Defaults to `rithvik318_image-hardener` |
| `TIRION_HOME` | Optional | Defaults to `~/.tirion` |

## Tools and attribution

- **Tirion by Sonar:** the primary coding agent, and the hardening worker on `google/gemini-3.5-flash-lite`. An earlier build session used GPT-4o.
- **Omega by Future AGI:** runs the four agents and stores their handoffs, failures and Sonar status (`agent/src/omega.ts`).
- **SonarQube Cloud:** static analysis and test coverage on every push to `main`. It took open issues from 35 to 0: seven fixed in `agent/src` (such as `execSync` → `execFileSync` and `Math.random()` → `crypto.randomInt()`), and the rest in the deliberately vulnerable `services/` fixtures, which are excluded from analysis.
- **Trivy, Grype, OSV and Docker:** CVE scans, scanner agreement, builds and live health checks.
- **Claude (Claude Code / Claude Desktop):** environment setup, scaffolding of the six test services, the demo video, this README, and the Omega rebuild of `agent/src` with its tests.
- **Remotion, edge-tts, Gemini:** video rendering, voice briefing, and copy and review.

## Repo structure

```text
image-hardener/
├── agent/
│   ├── src/
│   │   ├── cli.ts              # command line entry
│   │   ├── shift.ts            # orchestrator, resume and maintenance sweeps
│   │   ├── omega.ts            # Omega processes, handoffs and memory
│   │   ├── store.ts            # SQLite checkpoints
│   │   ├── sonarClient.ts      # SonarQube Cloud API
│   │   ├── osv.ts              # OSV batch queries
│   │   ├── vulnerabilities.ts  # Trivy and Grype parsing, scanner agreement
│   │   ├── summary.ts          # report totals and follow-up tasks
│   │   └── agents/             # scanner, hardener, verifier, reporter
│   ├── tests/                  # unit tests (node:test)
│   └── runs/                   # where the CLI writes its output
├── runs/                       # evidence: the 6-hour shift and the live kill -9 run
├── services/                   # six deliberately bloated test services
├── .github/workflows/sonar.yml
├── sonar-project.properties
├── .env.example
└── LICENSE
```

## License

[MIT](LICENSE) © 2026 Bheesetty Rithvik
