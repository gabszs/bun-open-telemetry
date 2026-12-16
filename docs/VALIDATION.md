# Validation record

The Linux lab is the dedicated Proxmox VM `107`, `bun-profiling-lab`, reached through
SSH at `192.168.1.5`. It was initially stopped and was returned to the stopped state after artifact collection. Benchmarks target Bun 1.4.5 Linux x86_64 containers. The host orchestration
CLI uses the VM's Bun 1.4.4; it is not the measured application process.

## Template

The initial complete Linux integration run passed **23 tests** (77 assertions): real
CRUD/cache invalidation, S3 round trips, fetch, mixed workloads, CPU routes, SQL errors,
collector payloads and correlation, exporter selection, real heap metrics and wrapper
activation/deactivation. The final log is `artifacts/validation/template-final.log`.
The final release run passed **25 tests / 91 assertions**, including the added native SQL
connect/values/transaction/rollback contract test, runtime re-enable lifecycle and HTTP
trace response header. See `artifacts/validation/template-release.log`. Startup of an
already initialized S3 bucket was made idempotent using an authenticated HEAD before PUT.

`bun run typecheck` and `bun run lint:check` validate the standalone template.

## Loglog

The isolated Linux server suite passed **10 tests**, **103 assertions**, across four
files. See `artifacts/validation/loglog-server-isolated.log`. The agents and web tests,
type checks and lint output are retained in the full check logs. The first Linux check
found a PostgreSQL startup readiness race: the temporary initialization server's ready
log preceded the actual listening socket. Both repositories now wait for the ready log
and listening ports. A 20 ms metric-export timeout in the exporter tests was also too
short during concurrent cold compilation; that fixture now uses a 1 s export interval.

The shared Loglog workspace has other work in progress. Later full-check output may
include failures in concurrently edited application features; do not treat an earlier
passing snapshot as proof about subsequent edits. The final Linux telemetry run passed **13 tests / 55 assertions**
(`loglog-telemetry-final.log`). Relevant local package type checks and lint passed after
the changes; these are separate from the concurrently edited application features.

## Logbit

- All workspace type checks passed again in the final Linux run: **11 tasks**
  (`logbit-typecheck-final.log`).
- Final OTel environment/bootstrap/lifecycle and BunProfiler run: **31 tests / 126 assertions**,
  all passed (`logbit-telemetry-final.log`): 14 telemetry tests and 17 profiler tests.
- The initial complete isolated application suite ran **103 tests: 62 passed, 41 failed**.
  Full details: `artifacts/validation/logbit-isolated.log`.
- Major application failures are fixture assumptions about default organization
  membership (`Expected user to have an organization membership`) in connection/proxy
  tests. The SDK-disabled control attempt was interrupted by the calibration disk-full failure and provides no usable comparison. No auth behavior was changed to conceal those failures.
- The live preload bootstrap test verifies real OTLP traces, metrics and logs plus
  application-owned profiler shutdown. Wrapper lifecycle tests verify constructor and
  function restoration.

Testcontainers runs with host networking and explicit `HOSTNAME=http://localhost:5051`
(the Linux hostname is not an HTTP origin). The isolated Postgres 15 test container was
tuned with `fsync=off` and `synchronous_commit=off` after its per-test TRUNCATE/DDL syncing
caused long hooks and timeouts on the VM's storage. This is disposable test data, not
the benchmark database or a production database. The initial failures are retained.
The integration helper now explicitly provisions the organization it promises, rather
than assuming test-utils users trigger first-signup bootstrap. A subsequent run passed
102/103; its remaining strict config expectation omitted six current schema defaults.
That expectation was updated explicitly; application auth/config behavior was not changed.
The final complete rerun passed **103/103 tests, 274 assertions**, across 23 files:
`artifacts/validation/logbit-application-release.log`. The earlier 102/103 run is retained
in `logbit-application-final.log`. `final-status.txt` keeps both historical and release exit
codes; `logbit-application-release=0` is the final application result.

## Storage calibrations

Raw calibration failures are kept separate from `macro-*.jsonl` analysis. An old RustFS
alpha returned a concurrent delete error; RustFS 1.0.0 later hit the container memory
limit under sustained churn, including after cache/reclaim tuning. These are backend
lab failures, not attributed to Bun wrapper overhead. The final template uses a real
SeaweedFS S3 service with an isolated disk volume. Its calibration must complete without
request errors before timings are accepted.

## Profiling interpretation

The OTel eBPF receiver successfully loaded the tracer and attached perf/scheduler hooks.
After the S3 disk-full calibration, its file exporter stayed in an error state even after
space was reclaimed. The initial timing matrix therefore has incomplete eBPF output.
This was found during artifact verification; the receiver was restarted, file growth was
verified, and all diagnostic profile variants were repeated with healthy export.
The original incomplete stream and exporter errors remain as calibration evidence.
Raw OTLP profiles are real native/kernel samples. Bun's separate CPU and heap profile
passes provide the JavaScript view. The source documents the lack of a guaranteed JSC
unwinder in the eBPF profiler and does not fabricate trace-to-sample links or heap data.

## Final Linux commands

The template release image was rebuilt with the frozen lockfile, the file collector restored,
and `docker compose run --rm test` ran all package telemetry and root integration tests.
The Logbit validation snapshot runs in `oven/bun:1.4.5` with host networking, its source
mounted at `/work` and the Docker socket mounted for Testcontainers:

```sh
# From the Logbit workspace root in the Linux container:
bun test packages/telemetry/test packages/bun-instrumentation-profiler/test
bun run typecheck
# From apps/server, with HOSTNAME=http://localhost:5051,
# TESTCONTAINERS_RYUK_DISABLED=true and TESTCONTAINERS_HOST_OVERRIDE=127.0.0.1:
bun test --isolate --max-concurrency 1 --timeout 60000 ./test/src
```

The Loglog snapshot repeated `bun test packages/telemetry/test` in the same Bun image.
Local standalone typecheck, lint, Compose configuration validation and frozen install also passed.
The final eBPF stream was parsed and every one of the 12 profile PIDs had timestamped samples;
see `artifacts/ebpf-summary.json` and the retained validation script/log.

## Cleanup

The template Compose project, temporary load generator and isolated S3 volume were removed
after validation. Disposable test service containers were removed. VM 107 was shut down
after collecting results; final host status is retained in `artifacts/validation/vm-final-status.log`.

## Short heap × eBPF follow-up

The follow-up completed five fresh-process phases (SDK-off baseline plus four combinations),
with 16 concurrent mixed requests, 5 s warmup and 65 s measured per phase. All **177,061
measured requests** completed without HTTP errors. Sampling was always-on and metrics
exported every 60,000 ms. No Bun CPU/heap profiling was enabled.

`test/benchmark/verifyShortAblation.ts` verified one unique periodic metric timestamp inside each
instrumented measurement window, heap census/space points present only in heap-on phases,
no SDK diagnostic warnings/errors in the measured windows, and no running profiler in
monitored eBPF-off windows. Observer CPU is reported separately from server CPU. The source,
results, metrics, observer stats, profiler logs and cleanup evidence are retained under
`artifacts/short-ablation`; see `SHORT-ABLATION.md`. The short comparison has one pass only,
so small CPU differences and throughput changes cannot establish an isolated causal effect.

## Actual API capacity: 1 CPU/1 GiB and 2 CPUs/2 GiB

The real Loglog source snapshot was mounted read-only into Bun 1.4.5 containers. Real
signup/password login, organizations, authenticated sessions and chat CRUD were exercised,
including the actual agents deletion path. Password verification used Argon2id with
`m=65536,t=2,p=1`. No email provider or AI inference was called. The API's instrumentation
was enabled with 100% sampling, heap collection and a 60 s metric interval, without eBPF
or Bun CPU/heap profiling. Dependencies were outside the API's resource budget.

The original durable-Postgres run and recovery confirmations recorded **32 windows,
245,262 HTTP requests and 52 HTTP errors**. Errors occurred in CRUD writing paths under
stress, including timeouts and rare delete 404s; they are retained rather than reported
as a stable capacity result. Session-read and password-login confirmations passed without
HTTP/flow errors. No OOM occurred. SDK span drops were reported only in two overloaded
session-read ramps; no confirmation had reported drops.

A separate upper-bound CRUD control used a real PostgreSQL instance in tmpfs, without
durable disk persistence: **10 windows, 75,446 requests, zero HTTP/flow errors**. Both CPU
budgets passed sustained 65 s confirmations. Each sustained confirmation in both runs
contained actual positive heap metrics. Real trace scopes were verified for PG, Redis,
fetch, Hono and Better Auth. Typecheck, lint and Compose config validation passed for the
new harness. This does not claim an application fix or a production durability result.

See `CAPACITY-SUMMARY.md`, `CAPACITY-LOGLOG.md`, `CAPACITY-LOGLOG-FASTDB.md` and their raw
artifact directories. The source snapshot hashes, effective container limits, timestamped
samples, overload failures, SDK diagnostics, lab DB dump, schema-validated responses and
cleanup records are retained. The lab services/volumes were removed and VM 107 was shut
down again; final state is in `artifacts/capacity-loglog-fastdb/vm-final-status.log`.

## Session and heap optimization follow-up

This step changes request-scoped auth-session reuse, the shared real JSC census and
the Better Auth internal tracing flag. SQL/Redis/fetch/S3 wrappers are unchanged from
the prior capacity snapshot. Default Better Auth internal tracing remains enabled.
The explicit disabled variant is an additional measurement, not a default change.

Linux Bun 1.4.5 checks are retained under `artifacts/optimization/validation`:

- Loglog telemetry: **18 tests / 71 assertions**, all passed.
- Loglog auth/session selection (existing auth suite plus new session-reuse and tracing
  integration tests): **8 tests / 69 assertions**, all passed. The first tracing-test
  attempt exposed Better Auth's lazy OTel import; the final test warms the real API
  before asserting exported spans. Both attempts are preserved.
- Logbit full server suite: **103 tests / 274 assertions**, all passed.
- Logbit telemetry and existing profiler suite: **36 tests / 142 assertions**, all passed.
- Local template telemetry: **14 tests / 63 assertions**, all passed. Template typecheck
  and lint checks passed after the implementation and benchmark-verifier additions.

Heap tests count passthrough calls to the real `bun:jsc.heapStats()` and compare the
actual exported gauges with that real snapshot; they do not supply mock heap values.
The server test authenticates against actual PostgreSQL/Redis, verifies one session
read per protected oRPC request, performs logout and verifies rejection on a new request.

Local Loglog telemetry/runtime package typechecks passed. The full server typecheck
still reports four pre-existing missing `CLICKHOUSE_*` settings in
`apps/server/src/features/proxy/service.ts`. Local Logbit server/telemetry typechecks
passed. Scoped Loglog lint passed; scoped Logbit lint still reports the existing
factory-argument shadowing in middleware/orpc (`auth`, `db`, `settings`). These checks
are recorded separately from test results.

The disposable Logbit Testcontainers PostgreSQL fixture had fsync and synchronous
commit disabled to avoid VM disk latency dominating its test runtime. This did not
change application source or the separate benchmark database. Benchmark PostgreSQL
uses real SQL on tmpfs, with normal PostgreSQL settings. Neither represents durable
production storage performance.

See [OPTIMIZATION.md](OPTIMIZATION.md) for the short actual-API comparison and
`test/benchmark/optimization/verify.ts` for payload-level checks of collection timestamps and
shared heap values. Raw measurements are kept in `artifacts/optimization/results.jsonl`.

The subsequent full Loglog server run completed **12 passing / 3 failing tests**
(108 assertions, six files). All three failures are in the existing ClickHouse proxy
suite: `/v1/proxy/clickhouse` returns 404 while the suite expects the configured proxy
route. The full snapshot has no registered ClickHouse proxy route in its server entry
point. Session reuse, logout, auth tracing, health/OpenAPI and Redis recovery tests
passed. See `artifacts/optimization/validation/loglog-server-full.log`; this full run
must not be described as entirely green.

The rebuilt standalone Linux template then passed **30 tests / 107 assertions**
across seven files, including real CRUD/cache invalidation, S3 byte round trips,
PostgreSQL contracts, HTTP/fetch workloads, correlated exported traces, metrics and
logs, exporter/env behavior, lifecycle and the new shared real-heap census tests.
This run uses a fresh collector artifact directory at
`artifacts/optimization/template-services` rather than earlier collector output.
See `artifacts/optimization/validation/template-full.log` and `template-build.log`.

The follow-up lab was cleaned after tests and measurement: both Compose projects and
the four disposable Testcontainers services were removed. `containers-final.log` is
empty (no containers remaining). Proxmox VM 107 was returned to **stopped**, verified
in `artifacts/optimization/vm-final-status.log`. No production deployment was made.
