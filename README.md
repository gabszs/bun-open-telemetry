# OpenTelemetry instrumentation for Bun

A Bun-native instrumentation workspace and runnable reference server. Real PostgreSQL,
Redis, S3-compatible object storage and an HTTP upstream exercise every integration.
Configuration follows OpenTelemetry environment variables, with explicit application defaults.

## Quick start

Requires Bun 1.4.5+ and Docker Compose. For kernel profiles, use a Linux host or Linux VM
with kernel 5.10+, eBPF/perf permissions and host PID access.

```sh
bun install --frozen-lockfile
docker compose build server
docker compose up -d
curl http://localhost:3100/health
curl -i -X POST http://localhost:3100/bench/mixed
curl -X POST http://localhost:3100/logs
docker compose run --rm test
```

The lab publishes only the server on loopback. PostgreSQL, Redis, S3 and OTLP stay on the
Compose network. Credentials in the example are local lab fixtures. PostgreSQL uses tmpfs; S3 uses an isolated Docker volume. Stop the lab with `docker compose down`; use `docker compose down -v` to remove the isolated S3 volume too. The lab limits SeaweedFS volumes to 64 MiB each to fit small test VMs.

## Packages

| Directory                              | Purpose                                          | Native API                     |
| -------------------------------------- | ------------------------------------------------ | ------------------------------ |
| `packages/bun-instrumentation-pg`      | PostgreSQL query, transaction and error spans    | `Bun.SQL`                      |
| `packages/bun-instrumentation-redis`   | Redis command spans                              | `Bun.RedisClient`              |
| `packages/bun-instrumentation-s3`      | S3 client, file and streaming spans              | `Bun.S3Client`                 |
| `packages/bun-instrumentation-fetch`   | HTTP client spans, propagation and URL redaction | `fetch`                        |
| `packages/bun-instrumentation-runtime` | Heap, process, CPU and event-loop metrics        | `bun:jsc`, process, perf hooks |
| `packages/telemetry`                   | Env schema, SDK and instrumentation setup        | OpenTelemetry NodeSDK          |

These are source workspace packages, not a claim of published npm releases. To reuse them,
copy the desired package directories into a Bun workspace, keep the local workspace dependencies,
then `bun install`. Public package entry points export the instrumentation class, config types
and semantic-convention helpers. The generic SDK configuration is documented in
[packages/telemetry/README.md](packages/telemetry/README.md).

```ts
// otel.ts, preloaded before any clients are created
import { startTelemetry } from "@otel-bun/telemetry";
import { telemetryEnvSchema } from "@otel-bun/telemetry/env";
startTelemetry(telemetryEnvSchema("my-service").parse(process.env));
```

```sh
bun --preload ./otel.ts ./server.ts
```

For manual registration, construct a class such as `new BunPgInstrumentation(config)`
and supply it to `new NodeSDK({ instrumentations: [...] })`. Do this before constructing
SQL, Redis or S3 clients. Existing clients and previously saved references are not guaranteed
to be patched. Use one registration per process.

## Defaults and configuration

```env
OTEL_TRACES_EXPORTER=otlp
OTEL_METRICS_EXPORTER=otlp
OTEL_LOGS_EXPORTER=otlp,console
OTEL_LOG_LEVEL=warn
OTEL_SDK_DISABLED=false
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

The optional root `.env` is forwarded into the server and microbenchmark containers. Its example uses the internal Docker collector and inspectable HTTP JSON. Package users running outside Docker can use the standard localhost/protobuf defaults shown above.

Use `otlp,console` for two destinations, `otlp` for OTLP alone, `console` for stdout, or
`none` to disable a signal. `logging` is deprecated and rejected. Standard SDK envs control
per-signal endpoints/protocols/headers/timeouts, resource attributes, sampling, propagation,
batching and metric export intervals. The lab selects HTTP JSON to make exported evidence
inspectable. Runtime and host collection are skipped when metrics are `none`.

Every integration has `OTEL_INSTRUMENTATION_<NAME>_ENABLED=true` by default:
`PG`, `REDIS`, `S3`, `FETCH`, `RUNTIME`, `HTTP`, `HOST`. See the telemetry README for
all additional knobs. Unsupported callback hooks stay in typed code configuration.

Logs are emitted with `logs.getLogger(...).emit(...)` from the installed OTel API.
Ordinary `console.log/error` calls are not automatically captured. SQL text, Redis arguments
and object keys can contain application data; the wrappers bound statement lengths and redact
common URL secrets. Configure additional sensitive query parameters for your application.

## Reference server

| Route                          | Behavior                                               |
| ------------------------------ | ------------------------------------------------------ |
| `POST /items`                  | Insert PostgreSQL record, JSON `{ "name": "example" }` |
| `GET /items/:id`               | Redis read-through cache: miss → SQL → cache; then hit |
| `PATCH /items/:id`             | SQL update and cache invalidation                      |
| `DELETE /items/:id`            | Delete record and cache entry                          |
| `PUT/GET/DELETE /objects/:key` | Binary S3 upload/download/delete                       |
| `POST /bench/pg`               | SQL insert/read/update/delete                          |
| `POST /bench/cache`            | Redis set/get/delete                                   |
| `POST /bench/s3`               | S3 write/read/verify/delete, 4 KiB                     |
| `POST /bench/fetch`            | HTTP POST and response consumption, 4 KiB              |
| `POST /bench/mixed`            | CRUD, cache miss/hit/invalidation, S3 and HTTP         |
| `POST /bench/cpu`              | SHA-256 CPU workload                                   |
| `POST /logs`                   | Correlated OTel log record                             |
| `POST /errors/pg`              | Intentional failing SQL for error-span validation      |
| `GET /control/stats`           | Out-of-band CPU, RSS, heap and cgroup measurement      |

The example wraps Hono requests in SERVER spans and extracts W3C context. The Node HTTP
instrumentation alone does not instrument `Bun.serve`. Native client spans become children
of the active request. Middleware uses route templates for span names after routing to avoid
per-item span-name cardinality. Control and health endpoints are excluded from HTTP spans.

## Tests and performance lab

```sh
bun run typecheck
bun run lint:check
bun test packages/telemetry/test
docker compose run --rm test
# Keep eBPF running throughout baseline AND instrumented runs:
docker compose --profile profiling up -d profiler
# Use the real collector, discarding payloads after decoding to avoid disk I/O bottlenecks:
docker compose -f compose.yaml -f compose.benchmark.yaml up -d collector
# Persistent Linux container, fresh Bun process per phase (avoids image/layer startup noise):
docker compose run -d --no-deps --name otel-bun-loadgen load sleep infinity
BENCH_SUPERVISED=true BENCH_LOADGEN_CONTAINER=otel-bun-loadgen \
  REPETITIONS=3 DURATION_SECONDS=15 CONCURRENCIES=16,64,256 bun bench/run.ts
BENCH_LOADGEN_CONTAINER=otel-bun-loadgen REPETITIONS=3 bun bench/microRun.ts
BENCH_LOADGEN_CONTAINER=otel-bun-loadgen PROFILE_SECONDS=20 bun bench/profiles.ts
# Isolate log-exporter cost: one actual log record per HTTP request.
BENCH_SUPERVISED=true BENCH_LOADGEN_CONTAINER=otel-bun-loadgen \
  BENCH_VARIANTS=baseline,logs-none,logs-otlp,logs-console,logs-both \
  BENCH_WORKLOADS=logs CONCURRENCIES=64 REPETITIONS=3 bun bench/run.ts
```

Run tests before switching to the benchmark collector: tests verify payloads from the file
exporter in `artifacts`. The nop benchmark exporter still receives and decodes real OTLP;
it measures application instrumentation and network export, not backend storage ingestion.

The mixed CRUD workload does not emit a log per request. The separate `logs` workload compares `none`, OTLP, console and OTLP+console, including the real container stdout sink. Docker log retention is bounded; payload delivery/retention counts are not inferred from successful HTTP requests.

The macro matrix compares SDK-disabled baseline, SDK-only control, each individual wrapper,
runtime, HTTP, host metrics and the complete stack. Each sample restarts the server process, warms
up and runs at fixed concurrency. Three rotated repetitions reduce order bias. The default
load is closed-loop; percentile values are observed latencies, without coordinated-omission
correction. Saturation and load-generator CPU can limit throughput: inspect raw results
and dependency utilization before interpreting percentage changes.

Micro measurements perform real sequential operations directly, without HTTP routing. Each
measurement uses a fresh process, warmup and CPU/RSS/heap snapshots. CPU is process CPU time;
RSS/heap before/after are not allocation counts. SDK-only control separates provider/context
cost from wrappers. HTTP middleware cannot add overhead in the direct-call micro path;
its per-route cost is measured by the macro tests.

The unprofiled load passes are kept separate from diagnostic CPU/heap profiling passes.
The benchmark supervisor adds a constant small process to the target cgroup; process CPU/RSS snapshots measure the server child. Cgroup memory also includes the supervisor. Docker container startup is outside the timing window.

Bun produces `.cpuprofile` and `.heapprofile` files. When the heap output is a V8-style object graph, the harness also saves `.heapsnapshot` for Chrome DevTools Memory. These are shutdown heap states after draining, not peak-memory or allocation-rate measurements; eBPF
produces native/kernel OTLP profiles continuously. The OTel eBPF profiler's upstream runtime
support does not promise a JavaScriptCore unwinder. Do not interpret native Bun stacks as
fully symbolized JavaScript. Bun CPU/heap profiles supply the complementary JS view.
CPU samples and retained heap state are different signals; no eBPF allocation measurement
is inferred from CPU samples.

`artifacts/` holds raw JSONL, environment and image metadata, test logs, eBPF profiles and
CPU/heap profiles. `BENCHMARKS.md` records measured results and limitations for this run.
Commands fail on request errors; failed runs are retained and excluded from comparisons.
No CI performance threshold is claimed from a single shared-hypervisor lab.

## Upstream references

- [OTel JavaScript SDK configuration](https://github.com/open-telemetry/opentelemetry-js/tree/main/experimental/packages/opentelemetry-sdk-node)
- [OTel instrumentation packages](https://github.com/open-telemetry/opentelemetry-js-contrib/tree/main/packages)
- [OTel eBPF profiler](https://github.com/open-telemetry/opentelemetry-ebpf-profiler)
- [Bun JavaScriptCore diagnostics](https://bun.sh/docs/runtime/jsc)

## Reading results

Veja o resumo em português em [RESULTADOS.md](RESULTADOS.md).
See [BENCHMARKS.md](BENCHMARKS.md) for tables, [PROFILES.md](PROFILES.md) for the CPU/heap
inventory and [VALIDATION.md](VALIDATION.md) for test commands and outcomes. The chart is
regenerated by `bench/plot.py` (tested with Python 3.9 and the plotting requirements file).
Raw measurements stay in `artifacts`; reports never replace the source data.

## Short heap × eBPF comparison

`SHORT-ABLATION.md` records a smaller follow-up: one SDK-disabled baseline plus the four
heap/eBPF combinations, 16 concurrent mixed requests, 100% sampling, metrics every 60 s,
5 s warmup and 65 s measured per fresh process. The window includes a real periodic metric
collection; a shorter fresh-process trial would barely exercise heap collection.

On the dedicated Linux lab, with the main stack stopped before changing collector configs:

```sh
mkdir -p artifacts/short-ablation
docker compose -f compose.yaml -f compose.short.yaml up -d server
docker compose -f compose.yaml -f compose.short.yaml run -d --no-deps \
  --name otel-bun-loadgen load sleep infinity
# Run a timestamped observer monitor in a separate terminal:
python3 -u bench/systemMonitor.py > artifacts/short-ablation/docker-stats.jsonl
# Then run the measurement and evidence verification:
bun bench/shortAblation.ts
bun bench/verifyShortAblation.ts
```

Use an empty `artifacts/short-ablation` for each new run (archive earlier results first).
The verification requires the monitor, checks metric timestamps and heap presence/absence,
and reports the observer's sampled CPU separately. There is only one pass; small changes
are inconclusive and differences from the original aggressive matrix have multiple causes.

## Capacity of the actual Loglog API

`bench/capacity` targets a separate snapshot of the real Loglog monorepo, rather than the
reference CRUD server. It starts the real API, Better Auth, PostgreSQL, Redis, agents
conversation-deletion service and a collector. No AI inference is requested. The API
alone is limited to 1 CPU/1 GiB or 2 CPUs/2 GiB; dependencies are separate containers.

On the dedicated Linux VM, install the source snapshot's dependencies with Bun 1.4.5,
set `CAPACITY_SOURCE` if it is not `/root/loglog-capacity`, and run from this template:

```sh
mkdir -p artifacts/capacity-loglog
docker compose -f bench/capacity/compose.yaml up -d api agents
docker compose -f bench/capacity/compose.yaml --profile tools run -d --no-deps \
  --name loglog-capacity-load load
# Fixture preparation uses real signup/login and creates only lab data:
docker exec loglog-capacity-load bun /lab/bench/capacity/fixtures.ts
# In a separate terminal, keep timestamped dependency monitoring active:
python3 -u bench/systemMonitor.py > artifacts/capacity-loglog/docker-stats.jsonl
# Ramp and sustained confirmation; repeat failed CRUD at lower concurrency:
bun bench/capacity/run.ts
bun bench/capacity/recheck.ts
bun bench/capacity/report.ts
bun bench/capacity/evidence.ts
```

Use empty result directories/databases for a new independent run, preserving previous
results first. The fixture password and secret are local lab examples. The report
[CAPACITY-LOGLOG.md](CAPACITY-LOGLOG.md) distinguishes HTTP req/s from complete CRUD or
password-login flows/s, records failed overload levels, and checks that each sustained
confirmation includes a real heap collection at the 60-second cadence.

Read [CAPACITY-SUMMARY.md](CAPACITY-SUMMARY.md) for the measured API capacity. The original
Postgres-on-disk CRUD failed the sustained zero-error criterion; a separately labelled
Postgres-in-tmpfs control estimates the application limit with a fast backend. The optional
`bench/capacity/fastdb.yaml` override replaces the database volume with tmpfs. Run it only
as a separate lab instance after preserving the durable-run results and re-preparing
fixtures. Select the smaller follow-up with `CAPACITY_WORKLOADS=crud`,
`CAPACITY_RAMP_SECONDS=10`, and `CAPACITY_ARTIFACT_DIR=artifacts/capacity-loglog-fastdb`;
set `CAPACITY_REPORT=CAPACITY-LOGLOG-FASTDB.md CAPACITY_FASTDB=true` for its report. Data in
that database is lost when its container stops.

## Inspecting instrumentation overhead

`bun bench/instrumentationAudit.ts` inspects the retained CPU profiles and actual Loglog
trace proof, writes `artifacts/instrumentation-audit.json`, and records the installed
Bun heap-space implementation. The sampled-stack categories are partial attribution of
JavaScript VM samples from the earlier diagnostic runs, including startup/drain. They
are not shares of process CPU or measured savings from changing a component. The real
API trace proof is a separate three-CRUD-flow sample; span counts are not CPU percentages.

## Session and heap optimizations

[OPTIMIZATION.md](OPTIMIZATION.md) compares the actual Loglog API before and after
request-scoped session reuse and a shared real JSC heap census. It also measures the
separate opt-out for internal Better Auth tracing. The default remains enabled.
The subsequent wrapper optimizations and their before/after measurements are documented
in [WRAPPER-CACHES.md](WRAPPER-CACHES.md) and [WRAPPER-OPTIMIZATION.md](WRAPPER-OPTIMIZATION.md).

```sh
# Linux lab, with both frozen application snapshots and the capacity fixture stack:
bun bench/optimization/run.ts
```

The harness uses real authentication, PostgreSQL, Redis and agents, with 100% sampling,
metrics every 60 seconds and heap enabled. It does not enable eBPF or profiling.

## Cloud trace examples per request

[ROUTE-TRACES.md](ROUTE-TRACES.md) contains verified Delfia Grafana Cloud links for
individual HTTP requests with and without Better Auth internal spans. The default
cloud-example driver creates separate traces; previous grouped-flow results remain
archived in CLOUD-EXAMPLES.md.

## Wrapper caches and Redis detail controls

[WRAPPER-CACHES.md](WRAPPER-CACHES.md) describes the metadata, proxy-method and SQL
tagged-template caches, their invalidation rules, and the independent Redis detail
switches. [WRAPPER-OPTIMIZATION.md](WRAPPER-OPTIMIZATION.md) contains the complete
before/after matrix; [WRAPPER-PROFILES.md](WRAPPER-PROFILES.md) inventories the separate
CPU, retained-heap and eBPF diagnostic captures.
