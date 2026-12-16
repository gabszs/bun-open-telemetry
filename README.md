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

## Tests and benchmarks

```sh
bun run typecheck
bun run lint:check
bun test packages/telemetry/test
docker compose run --rm test
```

The [benchmark lab](test/benchmark/README.md) contains the load generators, profiling tools,
capacity scenarios and reproduction commands. Raw results are preserved in `artifacts/`.

## Documentation

- [Guide for AI agents](.github/AGENTS.md): project map and Bun instrumentation workflow.
- [Telemetry configuration](packages/telemetry/README.md): SDK setup and environment variables.
- [Results summary](docs/RESULTADOS.md): measured overhead and limitations, in Portuguese.
- [Benchmark results](docs/BENCHMARKS.md): measurements, methodology and comparisons.
- [Validation](docs/VALIDATION.md): test commands and recorded outcomes.
- [API capacity](docs/CAPACITY-SUMMARY.md): capacity results and backend constraints.
- [Wrapper caches](docs/WRAPPER-CACHES.md): cache behavior and Redis controls.

## Upstream references

- [OTel JavaScript SDK configuration](https://github.com/open-telemetry/opentelemetry-js/tree/main/experimental/packages/opentelemetry-sdk-node)
- [OTel instrumentation packages](https://github.com/open-telemetry/opentelemetry-js-contrib/tree/main/packages)
- [OTel eBPF profiler](https://github.com/open-telemetry/opentelemetry-ebpf-profiler)
- [Bun JavaScriptCore diagnostics](https://bun.sh/docs/runtime/jsc)
