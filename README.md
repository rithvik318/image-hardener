# ImageHardener

**Autonomous, crash-safe container hardening.**

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=rithvik318_image-hardener&metric=alert_status)](https://sonarcloud.io/project/overview?id=rithvik318_image-hardener)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node 22+](https://img.shields.io/badge/Node-22%2B-339933?logo=nodedotjs&logoColor=white)](agent/package.json)
[![WeMakeDevs Night Shift](https://img.shields.io/badge/WeMakeDevs-Night%20Shift%20Hackathon-7C9CFF)](https://www.wemakedevs.org/)

ImageHardener takes a set of bloated Docker services and works through them unattended. For each one, an AI worker rewrites the Dockerfile in an isolated Git worktree, and the result has to build, start and answer `GET /health`. Anything that fails is quarantined and the original is left alone.

## Demo and evidence

<!-- DEMO VIDEO: replace this comment with
[![Watch the demo](https://img.youtube.com/vi/YOUTUBE_VIDEO_ID/hqdefault.jpg)](https://www.youtube.com/watch?v=YOUTUBE_VIDEO_ID)
-->

| What | Where |
|---|---|
| 6-hour run log | [`runs/night-shift.log`](runs/night-shift.log) (the shift is [lines 178–300](runs/night-shift.log#L178-L300)) |
| Same events as JSON lines | [`runs/events.jsonl`](runs/events.jsonl) |
| Final state of each service | [`runs/state.json`](runs/state.json) |
| Morning report | [`runs/report.html`](runs/report.html) (download or serve it locally to use the audio player) |
| Voice briefing | [`runs/morning_briefing.mp3`](runs/morning_briefing.mp3) |
| Morning report video | [`runs/morning_report_final.mp4`](runs/morning_report_final.mp4) |
| Static analysis | [SonarQube Cloud dashboard](https://sonarcloud.io/project/overview?id=rithvik318_image-hardener) |

## Results of the 6-hour shift

`2026-12-23 09:56 UTC → 15:59 UTC` · **6h 03m 24s** unattended · **10/10** cycles · commit `dff3f9a` · **430,606** Tirion tokens (`gemini-3.5-flash-lite`)

| Service | Status | Image size | Critical + high CVEs | Outcome |
|---|---|---|---|---|
| `svc-orders-node` | finalized | 379.15 → 43.77 MB (−88.5%) | 3,168 → 73 (−97.7%) | Built, healthy, rescanned |
| `svc-analytics-py` | finalized | 394.40 → 44.91 MB (−88.6%) | 1,349 → 76 (−94.4%) | Built, healthy, rescanned |
| **Finalized, combined** | **2 / 6** | **773.55 → 88.68 MB (−88.5%)** | **4,517 → 149 (−96.7%)** | **4,368 findings eliminated** |
| `svc-billing-node` | quarantined | 351.60 MB (unchanged) | 3,219 | `node` missing in `$PATH` |
| `svc-gateway-node` | quarantined | 332.78 MB (unchanged) | 427 | `node` missing in `$PATH` |
| `svc-auth-py` | quarantined | 389.72 → 43.40 MB (reverted) | 3,355 | `GET /health` timeout |
| `svc-media-trap` | quarantined | 393.64 MB (unchanged) | 3,157 | `COPY --from=builder /app/node_modules` not found |

**How the six hours were spent:** cycle 1 hardened or quarantined all six services in about four and a half minutes. Cycles 2–10 were maintenance sweeps, 40 minutes apart, that recorded the current commit, probed OSV and regenerated the report. They did not harden anything again.

## Architecture

```mermaid
flowchart TD
    CLI["CLI / Orchestrator<br/>Node.js + TypeScript"]
    DB[("SQLite checkpoint store<br/>crash-safe state")]
    MEM["Failure memory<br/>omega-memory.json"]
    WT["Isolated Git worktree per service<br/>orders-node · analytics-py · billing-node<br/>gateway-node · auth-py · media-trap"]
    TIR["Tirion worker<br/>gemini-3.5-flash-lite"]
    SCOPE{"Diff only touches<br/>this service?"}
    BUILD{"docker build"}
    HEALTH{"Live GET /health probe"}
    TRIVY["Trivy rescan<br/>critical + high"]
    FIN["Finalized<br/>hardened image kept for human review"]
    QUA["Quarantined<br/>original untouched"]
    RUNS["runs/<br/>timestamped log · report.html · morning_briefing.mp3"]
    GHA["GitHub Actions<br/>sonar.yml"]
    SQ["SonarQube Cloud"]

    CLI <--> DB
    CLI <--> MEM
    CLI --> WT --> TIR --> SCOPE
    SCOPE -- yes --> BUILD
    SCOPE -- no --> QUA
    BUILD -- pass --> HEALTH
    BUILD -- fail --> QUA
    HEALTH -- 200 OK --> TRIVY --> FIN
    HEALTH -- timeout --> QUA
    FIN --> RUNS
    QUA --> RUNS
    GHA -- every push to main --> SQ
```

## One service, start to finish

```mermaid
sequenceDiagram
    autonumber
    participant O as Orchestrator
    participant DB as SQLite
    participant W as Git worktree
    participant T as Tirion
    participant V as Verifier

    O->>V: Measure baseline (size, Trivy)
    O->>DB: baseline_built, scanned, planned
    O->>W: Create worktree for the service
    O->>T: Rewrite the Dockerfile

    rect rgba(248, 113, 113, 0.15)
        Note over O,T: kill -9 while Tirion is working
        O-xT: Process dies
        O->>DB: Restart and read the last checkpoint (planned)
        O->>W: Re-measure, then recreate a clean worktree
        O->>T: Run the worker again
    end

    T-->>O: exitCode 0, token usage
    O->>DB: patched
    O->>V: docker build, docker run, GET /health

    alt svc-orders-node: healthy
        V-->>O: 200 OK, 43.77 MB
        O->>V: Trivy rescan (3,168 to 73)
        O->>DB: finalized
    else svc-auth-py: small but broken
        V-->>O: Built at 43.40 MB, /health timed out
        O->>DB: quarantined
        O->>W: Discard worktree, original stays at 389.72 MB
    end
```

`svc-auth-py` is why the health check exists. Its image shrank from 389.72 MB to 43.40 MB and built without errors, but the service never answered, so it was reverted.

## Run it locally

**You need:** Linux or WSL2, Node 22+, Docker, [Trivy](https://trivy.dev/) (in `/usr/local/bin`, `/usr/bin` or `~/.local/bin`), Git, `curl`, and the Tirion CLI signed in with a Google provider profile.

The recorded shift ran on commit `dff3f9a`. `main` adds the post-shift SonarQube fixes. Baseline measurement and `kill -9` recovery were re-tested on `main`, but a full shift has not been re-run there.

```bash
git clone https://github.com/rithvik318/image-hardener.git
cd image-hardener
cp .env.example .env          # optional, fill in SONAR_TOKEN to record the quality gate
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
```

The CLI prints very little. Follow it with `tail -f runs/night-shift.log`. New logs and reports are written to `agent/runs/`.

**Pull-the-plug test:**

```bash
node dist/cli.js --service svc-orders-node --once & PID=$!
# wait for "Running Tirion worker agent" in runs/night-shift.log, then:
kill -9 $PID
cat runs/state.json                                   # last checkpoint, e.g. "planned"
node dist/cli.js --service svc-orders-node --once
grep "Detected stale" runs/night-shift.log            # the restart found the checkpoint
```

**Open the recorded report**, from the root of a clone on `main`:

```bash
npx serve runs                                        # then open /report.html
```

### Environment variables

| Variable | Needed? | Purpose |
|---|---|---|
| `SONAR_TOKEN` | Optional | Reads the SonarQube Cloud quality gate during verification |
| `SONAR_HOST_URL` | Optional | Defaults to `https://sonarcloud.io` |
| `SONAR_PROJECT_KEY` | Optional | Defaults to `rithvik318_image-hardener` |
| `SONAR_ORG` | Optional | Loaded into the config, not used elsewhere yet |
| `TIRION_HOME` | Optional | Defaults to `~/.tirion` |

## Tools and attribution

- **Tirion by Sonar:** the primary coding agent. During the shift it ran as the hardening worker on `google/gemini-3.5-flash-lite`. The build session shown in the demo video used GPT-4o.
- **Omega by Future AGI:** the Omega packages are declared in `agent/package.json`. The shift's failure memory (`omega-memory.json`) is written by a small local module, `agent/src/memory.ts`, which does not call the Omega SDK yet.
- **SonarQube Cloud:** static analysis on every push to `main`. After the shift, open issues went from 35 to 0. Seven were in `agent/src` and were fixed in code (`execSync` → `execFileSync` / `execFileAsync`, `Math.random()` → `crypto.randomInt()`, `parseInt` → `Number.parseInt()`). The rest were in the deliberately vulnerable `services/` fixtures, which are now excluded from analysis.
- **Trivy and Docker:** CVE scans, builds and live health checks.
- **Claude (Claude Code / Claude Desktop):** environment setup, scaffolding of the six test services, the demo video and this README.
- **Remotion, edge-tts, Gemini:** video rendering, voice briefing, and copy and review.

## Honest disclosures

- **Finalized Dockerfiles were not committed.** The run removed each worktree after verification without committing, so the `hardening/*` branches hold no changes. The two hardened images exist in the local Docker store. Committing the patch before cleanup is the next fix.
- **OSV sweep returned `http_400`.** All 9 sweeps (cycles 2–10) logged `osvStatus: "http_400"` on an empty POST probe. The morning report says 10, but cycle 1 does no sweep.
- **Consensus buckets stayed at `0`.** The `3/3`, `2/3` and `1/3` multi-vote buckets were not populated in this shift.
- **Crash recovery restarts the interrupted service.** A `kill -9` at 09:32 UTC, before the shift, was detected from the SQLite checkpoint at `planned`. The CLI then measured the baseline again and re-ran the worker. The morning report's "without repeating completed steps" overstates this.
- **The log also holds earlier test runs.** Lines 1–177 of `runs/night-shift.log` are from before the shift, including failed ones. The file is an unedited copy.
- **No unit coverage.** `agent/src/**` is excluded from SonarQube coverage because verification uses real Docker builds, Trivy rescans and `GET /health` probes. Security, reliability and maintainability analysis still covers all of `agent/src`.

## Repo structure

```text
image-hardener/
├── agent/
│   ├── src/
│   │   ├── cli.ts              # orchestrator and maintenance sweeps
│   │   ├── store.ts            # SQLite checkpoints and crash detection
│   │   ├── memory.ts           # failure memory
│   │   └── agents/             # planner, worker, verifier, scanner, reporter
│   ├── tests/
│   └── runs/                   # where the CLI writes its output
├── runs/                       # evidence from the 6-hour shift
├── services/                   # six deliberately bloated test services
├── .github/workflows/sonar.yml
├── sonar-project.properties
├── .env.example
└── LICENSE
```

## License

[MIT](LICENSE) © 2026 Bheesetty Rithvik
