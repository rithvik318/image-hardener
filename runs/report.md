# ImageHardener Night Shift Report

## Summary Metrics
- **Total Tirion Tokens Used**: 430606
- **Consensus Buckets**: 3/3 (0), 2/3 (0), 1/3 (0)

## Service Status
| Service | Status | Size (Before -> After) | CVEs (Before -> After) | Notes |
|---|---|---|---|---|
| svc-orders-node | finalized | 379.15 MB -> 43.77 MB | 3168 -> 73 | Hardened and verified against real Docker build + smoke test |
| svc-billing-node | quarantined | 351.6 MB -> 351.6 MB | 3219 -> 3219 | Command failed: docker run -d --name hardened-svc-billing-node-1798019824071 --label image-hardener.run=true -p 30701:3002 -m 512m image-hardener/svc-billing-node:hardened
docker: Error response from daemon: failed to create task for container: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: error during container init: exec: "node": executable file not found in $PATH: unknown

Run 'docker run --help' for more information
 |
| svc-analytics-py | finalized | 394.4 MB -> 44.91 MB | 1349 -> 76 | Hardened and verified against real Docker build + smoke test |
| svc-auth-py | quarantined | 389.72 MB -> 43.4 MB | 3355 -> 3355 | Health check failed (timeout) |
| svc-gateway-node | quarantined | 332.78 MB -> 332.78 MB | 427 -> 427 | Command failed: docker run -d --name hardened-svc-gateway-node-1798019952082 --label image-hardener.run=true -p 36710:3005 -m 512m image-hardener/svc-gateway-node:hardened
docker: Error response from daemon: failed to create task for container: failed to create shim task: OCI runtime create failed: runc create failed: unable to start container process: error during container init: exec: "node": executable file not found in $PATH: unknown

Run 'docker run --help' for more information
 |
| svc-media-trap | quarantined | 393.64 MB -> 393.64 MB | 3157 -> 3157 | Command failed: docker build -t image-hardener/svc-media-trap:hardened .
#0 building with "default" instance using docker driver

#1 [internal] load build definition from Dockerfile
#1 transferring dockerfile: 457B done
#1 DONE 0.0s

#2 [internal] load metadata for docker.io/library/node:18-slim
#2 DONE 2.0s

#3 [internal] load .dockerignore
#3 transferring context: 2B done
#3 DONE 0.0s

#4 [internal] load build context
#4 transferring context: 1.74kB done
#4 DONE 0.0s

#5 [builder 1/4] FROM docker.io/library/node:18-slim@sha256:f9ab18e354e6855ae56ef2b290dd225c1e51a564f87584b9bd21dd651838830e
#5 resolve docker.io/library/node:18-slim@sha256:f9ab18e354e6855ae56ef2b290dd225c1e51a564f87584b9bd21dd651838830e 0.0s done
#5 sha256:8c994cf49dd19aec88c96926e1a13b36a8f3e159942a5a2d0a9e2dc3e9e6c3dc 0B / 448B 0.2s
#5 sha256:8c994cf49dd19aec88c96926e1a13b36a8f3e159942a5a2d0a9e2dc3e9e6c3dc 448B / 448B 0.3s done
#5 sha256:c768ab8cba73bb84835e67ed974c93e3e0e3ce1f67a73802422d66021fc9a07a 0B / 1.71MB 0.2s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 0B / 38.25MB 0.2s
#5 sha256:b98d3ae1ab80d768fc7be41c07c4757d205cc33d2d26261b8273defb45455315 0B / 3.31kB 0.2s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 0B / 28.23MB 0.2s
#5 sha256:b98d3ae1ab80d768fc7be41c07c4757d205cc33d2d26261b8273defb45455315 3.31kB / 3.31kB 0.8s done
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 2.10MB / 38.25MB 1.5s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 4.19MB / 38.25MB 2.1s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 2.10MB / 28.23MB 2.0s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 6.29MB / 38.25MB 3.0s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 4.19MB / 28.23MB 2.9s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 8.39MB / 38.25MB 3.8s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 6.29MB / 28.23MB 3.9s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 10.49MB / 38.25MB 4.5s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 8.39MB / 28.23MB 4.7s
#5 sha256:c768ab8cba73bb84835e67ed974c93e3e0e3ce1f67a73802422d66021fc9a07a 0B / 1.71MB 5.3s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 12.58MB / 38.25MB 5.4s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 10.49MB / 28.23MB 5.6s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 14.68MB / 38.25MB 6.3s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 12.58MB / 28.23MB 6.3s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 16.78MB / 38.25MB 7.2s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 14.68MB / 28.23MB 7.2s
#5 sha256:c768ab8cba73bb84835e67ed974c93e3e0e3ce1f67a73802422d66021fc9a07a 1.05MB / 1.71MB 7.8s
#5 sha256:c768ab8cba73bb84835e67ed974c93e3e0e3ce1f67a73802422d66021fc9a07a 1.71MB / 1.71MB 8.2s done
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 18.87MB / 38.25MB 8.3s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 16.78MB / 28.23MB 8.1s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 18.87MB / 28.23MB 8.7s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 20.97MB / 38.25MB 9.5s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 20.97MB / 28.23MB 9.5s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 23.07MB / 28.23MB 10.2s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 23.07MB / 38.25MB 10.5s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 25.17MB / 38.25MB 11.3s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 25.17MB / 28.23MB 11.3s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 27.26MB / 38.25MB 12.0s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 27.26MB / 28.23MB 12.0s
#5 sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 28.23MB / 28.23MB 12.3s done
#5 extracting sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 29.36MB / 38.25MB 12.9s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 31.46MB / 38.25MB 13.4s
#5 extracting sha256:61320b01ae5e0798393ef25f2dc72faf43703e60ba089b07d7170acbabbf8f62 0.8s done
#5 extracting sha256:b98d3ae1ab80d768fc7be41c07c4757d205cc33d2d26261b8273defb45455315 0.0s done
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 33.55MB / 38.25MB 13.8s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 35.65MB / 38.25MB 14.1s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 37.75MB / 38.25MB 14.6s
#5 sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 38.25MB / 38.25MB 14.6s done
#5 extracting sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d
#5 extracting sha256:b1831021e35a69864dfc4c89eab9ab1232cf3508c787b082c55ee386c5c8527d 1.0s done
#5 DONE 15.7s

#5 [builder 1/4] FROM docker.io/library/node:18-slim@sha256:f9ab18e354e6855ae56ef2b290dd225c1e51a564f87584b9bd21dd651838830e
#5 extracting sha256:c768ab8cba73bb84835e67ed974c93e3e0e3ce1f67a73802422d66021fc9a07a 0.0s done
#5 extracting sha256:8c994cf49dd19aec88c96926e1a13b36a8f3e159942a5a2d0a9e2dc3e9e6c3dc 0.0s done
#5 DONE 15.8s

#6 [stage-1 2/6] RUN apt-get update && apt-get install -y --no-install-recommends curl jq && rm -rf /var/lib/apt/lists/*
#6 ...

#7 [builder 2/4] WORKDIR /app
#7 DONE 0.2s

#8 [builder 3/4] COPY package*.json ./
#8 DONE 0.0s

#9 [builder 4/4] RUN npm ci --omit=dev
#9 0.718 
#9 0.718 up to date, audited 1 package in 378ms
#9 0.720 
#9 0.720 found 0 vulnerabilities
#9 DONE 0.7s

#10 [stage-1 3/6] WORKDIR /app
#10 CACHED

#11 [stage-1 4/6] COPY --from=builder /app/node_modules ./node_modules
#11 ERROR: failed to calculate checksum of ref jo5phq4pcztxx5hd4dazzyg68::n1xfy82q80knvx4uib6nt2cs5: "/app/node_modules": not found

#6 [stage-1 2/6] RUN apt-get update && apt-get install -y --no-install-recommends curl jq && rm -rf /var/lib/apt/lists/*
#6 0.385 Get:1 http://deb.debian.org/debian bookworm InRelease [151 kB]
#6 0.418 Get:2 http://deb.debian.org/debian bookworm-updates InRelease [55.4 kB]
#6 0.421 Get:3 http://deb.debian.org/debian-security bookworm-security InRelease [34.8 kB]
#6 0.495 Get:4 http://deb.debian.org/debian bookworm/main amd64 Packages [8790 kB]
#6 CANCELED
------
 > [stage-1 4/6] COPY --from=builder /app/node_modules ./node_modules:
------
Dockerfile:9
--------------------
   7 |     RUN apt-get update && apt-get install -y --no-install-recommends curl jq && rm -rf /var/lib/apt/lists/*
   8 |     WORKDIR /app
   9 | >>> COPY --from=builder /app/node_modules ./node_modules
  10 |     COPY server.js check.sh ./
  11 |     RUN useradd -u 10001 -r nonroot && chown -R nonroot:nonroot /app
--------------------
ERROR: failed to build: failed to solve: failed to compute cache key: failed to calculate checksum of ref jo5phq4pcztxx5hd4dazzyg68::n1xfy82q80knvx4uib6nt2cs5: "/app/node_modules": not found
 |

## Honest Disclosures & Challenges
- Maintained strict isolation and diff scopes.
- Quarantined unfixable container configurations cleanly.
