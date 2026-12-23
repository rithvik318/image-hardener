# ImageHardener

**Autonomous, crash-safe container hardening.**

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=rithvik318_image-hardener&metric=alert_status)](https://sonarcloud.io/project/overview?id=rithvik318_image-hardener)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=rithvik318_image-hardener&metric=coverage)](https://sonarcloud.io/component_measures?id=rithvik318_image-hardener&metric=coverage)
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
| Post-shift check of the Omega agents, Sonar API and crash resume | [`runs/omega-sonar-verify.log`](runs/omega-sonar-verify.log) |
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

Four named agents each run as an [Omega](https://www.npmjs.com/package/@future-agi/omega-sdk) agent process. What one agent hands to the next is an Omega memory record, and the position in the pipeline is a SQLite checkpoint.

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

The final `GET /health` check runs through Omega's `verify`, so each healthy verdict rests on an Omega receipt. A strategy that was quarantined is stored in Omega memory and not tried again for that commit.

## One service, start to finish

This is how the recorded shift worked, with its measured numbers. In the current code the restart also skips the baseline scan and the Tirion run if they had already finished.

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

## Post-shift verification run

[`runs/omega-sonar-verify.log`](runs/omega-sonar-verify.log) is an unedited log of the current code at commit `48582ea`, run on `svc-orders-node` for 2 min 18 s on 2026-12-23 from 19:00 UTC. It is separate from the six-hour shift.

| Lines | What happened |
|---|---|
| [4–6](runs/omega-sonar-verify.log#L4-L6) | `ScannerAgent` read SonarQube Cloud: quality gate `OK`, 0 open issues, saved to Omega memory |
| [7–22](runs/omega-sonar-verify.log#L7-L22) | `ScannerAgent` → `HardenerAgent` → `VerifierAgent`, with a SQLite checkpoint after each step |
| [22–23](runs/omega-sonar-verify.log#L22-L23) | The process was stopped with `kill -9` during `docker build`, then started again |
| [24–31](runs/omega-sonar-verify.log#L24-L31) | The restart found the checkpoint and read the baseline and the patch back from Omega memory |
| [35](runs/omega-sonar-verify.log#L35) | The distroless candidate could not start (`node` not in `$PATH`), so it was quarantined |
| [44](runs/omega-sonar-verify.log#L44) | OSV sweep `ok`: 453 packages, 10,289 advisories |
| [51–83](runs/omega-sonar-verify.log#L51-L83) | A second run skipped the failed strategy and finalized the service: 379.15 → 43.78 MB, 3,168 → 73 critical and high findings, scanner agreement 74 / 1 / 22 |

## Run it locally

**You need:** Linux or WSL2, Node 22.18+, Docker, [Trivy](https://trivy.dev/) and optionally [Grype](https://github.com/anchore/grype) for scanner agreement (both in `/usr/local/bin`, `/usr/bin` or `~/.local/bin`), Git, `curl`, and the Tirion CLI signed in with a Google provider profile.

The recorded shift ran on commit `dff3f9a`. The agents described above were written after it. They were tested with unit tests and the short live run in [`runs/omega-sonar-verify.log`](runs/omega-sonar-verify.log), not with another full shift.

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

- **Tirion by Sonar:** the primary coding agent. During the shift it ran as the hardening worker on `google/gemini-3.5-flash-lite`. The build session shown in the demo video used GPT-4o.
- **Omega by Future AGI:** runs the four agents as Omega processes and stores their handoffs, failures and Sonar status (`agent/src/omega.ts`). This was added after the shift: the recorded run used a small local memory module and did not call the Omega SDK.
- **SonarQube Cloud:** static analysis and test coverage on every push to `main`. `ScannerAgent` reads the quality gate and open issues back through the API, and open issues become follow-up tasks in the morning report. After the shift, open issues went from 35 to 0. Seven were in `agent/src` and were fixed in code (`execSync` → `execFileSync` / `execFileAsync`, `Math.random()` → `crypto.randomInt()`, `parseInt` → `Number.parseInt()`). The rest were in the deliberately vulnerable `services/` fixtures, which are now excluded from analysis.
- **Trivy and Docker:** CVE scans, builds and live health checks. **Grype and OSV** are compared with Trivy in the current code.
- **Claude (Claude Code / Claude Desktop):** environment setup, scaffolding of the six test services, the demo video, this README, and the post-shift rewrite of `agent/src` with its tests.
- **Remotion, edge-tts, Gemini:** video rendering, voice briefing, and copy and review.

## Honest disclosures

**About the recorded shift** (commit `dff3f9a`, files in `runs/`):

- **Finalized Dockerfiles were not committed.** The run removed each worktree after verification, so the `hardening/*` branches hold no changes. The two hardened images exist only in the local Docker store.
- **OSV sweep returned `http_400`.** All 9 sweeps (cycles 2–10) logged `osvStatus: "http_400"` on an empty POST probe. The morning report says 10, but cycle 1 does no sweep.
- **Consensus buckets stayed at `0`.** The `3/3`, `2/3` and `1/3` multi-vote buckets were not populated in this shift.
- **Crash recovery restarted the interrupted service.** A `kill -9` at 09:32 UTC, before the shift, was detected from the SQLite checkpoint at `planned`. The CLI then measured the baseline again and re-ran the worker. The morning report's "without repeating completed steps" overstates this.
- **The log also holds earlier test runs.** Lines 1–177 of `runs/night-shift.log` are from before the shift, including failed ones. The file is an unedited copy.

**Changed after the shift** (none of this ran during the six hours):

- The pipeline was rebuilt around the four Omega agents.
- Finalized changes are saved as `agent/runs/patches/<service>-run<N>.patch`.
- OSV gets a valid batch request with the real package list, and no request at all when the list is empty.
- The buckets count how many of Trivy, Grype and OSV know each critical or high finding that Trivy or Grype reports. OSV batch answers carry no severity, so findings only OSV knows are left out.
- A restart reuses the finished baseline scan and Tirion patch. Verification always runs again from the build.
- `agent/src/**` is no longer excluded from SonarQube coverage. The unit tests replace Docker, the scanners and Tirion with stand-ins.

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
├── runs/                       # evidence: the 6-hour shift, and the later verification log
├── services/                   # six deliberately bloated test services
├── .github/workflows/sonar.yml
├── sonar-project.properties
├── .env.example
└── LICENSE
```

## License

[MIT](LICENSE) © 2026 Bheesetty Rithvik
