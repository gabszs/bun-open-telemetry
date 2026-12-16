# Telemetry

Shared environment-driven OpenTelemetry setup for server and agents. Both preload
`src/otel.ts` before application imports (`bun --preload src/otel.ts src/index.ts`).

## Exporters and SDK

| Variable                 | Default                        |
| ------------------------ | ------------------------------ |
| `OTEL_TRACES_EXPORTER`   | `otlp`                         |
| `OTEL_METRICS_EXPORTER`  | `otlp`                         |
| `OTEL_LOGS_EXPORTER`     | `otlp,console`                 |
| `OTEL_SDK_DISABLED`      | `false`                        |
| `OTEL_LOG_LEVEL`         | `warn` (SDK diagnostics)       |
| `OTEL_SERVICE_NAME`      | `loglog-api` / `loglog-agents` |
| `OTEL_SERVICE_VERSION`   | `1.0.0`                        |
| `OTEL_SERVICE_NAMESPACE` | unset                          |

Exporter values: `otlp`, `console`, `otlp,console`, or `none`. Blank values use the
application defaults. Unknown exporters and combining `none` with an exporter fail
validation. Use `console` rather than the deprecated `logging` name.

The SDK reads standard environment variables directly, including:

- `OTEL_EXPORTER_OTLP_PROTOCOL` (`http/protobuf` by default), or per-signal
  `OTEL_EXPORTER_OTLP_{TRACES,METRICS,LOGS}_PROTOCOL`: `http/protobuf`, `http/json`, `grpc`.
- `OTEL_EXPORTER_OTLP_ENDPOINT` (HTTP default `http://localhost:4318`, gRPC default
  `http://localhost:4317`). Per-signal `OTEL_EXPORTER_OTLP_{TRACES,METRICS,LOGS}_ENDPOINT`
  overrides it. HTTP base URLs receive `/v1/traces`, `/v1/metrics`, `/v1/logs`;
  signal endpoints are complete URLs.
- `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_EXPORTER_OTLP_TIMEOUT`, compression and their
  signal-specific variants.
- `OTEL_METRIC_EXPORT_INTERVAL` (60000 ms), `OTEL_METRIC_EXPORT_TIMEOUT` (30000 ms),
  `OTEL_BSP_*` (trace batching), `OTEL_BLRP_*` (log batching).
- `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG`, `OTEL_PROPAGATORS`,
  `OTEL_RESOURCE_ATTRIBUTES`, `OTEL_NODE_RESOURCE_DETECTORS`, span/attribute limits.

Settings are read at startup; restart the process after changing them. See the
[SDK configuration reference](https://github.com/open-telemetry/opentelemetry-js/tree/main/experimental/packages/opentelemetry-sdk-node).
Logs here mean records emitted with the OpenTelemetry Logs API
(`logs.getLogger(...).emit(...)` from `@opentelemetry/api` in this SDK version).
Existing `console.log`/`console.error` calls remain ordinary console output.

## Instrumentation

These application-specific variables configure the Bun instrumentation packages.
Every `OTEL_INSTRUMENTATION_<NAME>_ENABLED` defaults to `true`, where `<NAME>` is
`PG`, `REDIS`, `FETCH`, `S3`, `HTTP`, `RUNTIME`, or `HOST`.
`HTTP` also controls the Hono HTTP middleware. `OTEL_SDK_DISABLED=true` bypasses
all instrumentation; metrics `none` skips runtime and host collection.

| Variable                                                | Default                                                           |
| ------------------------------------------------------- | ----------------------------------------------------------------- |
| `OTEL_INSTRUMENTATION_PG_REQUIRE_PARENT_SPAN`           | `false`                                                           |
| `OTEL_INSTRUMENTATION_PG_IGNORE_CONNECT_SPANS`          | `false`                                                           |
| `OTEL_INSTRUMENTATION_PG_MAX_QUERY_LENGTH`              | `4096`                                                            |
| `OTEL_INSTRUMENTATION_REDIS_REQUIRE_PARENT_SPAN`        | `false`                                                           |
| `OTEL_INSTRUMENTATION_REDIS_MAX_STATEMENT_LENGTH`       | `2048`                                                            |
| `OTEL_INSTRUMENTATION_FETCH_REQUIRE_PARENT_SPAN`        | `false`                                                           |
| `OTEL_INSTRUMENTATION_FETCH_IGNORE_URLS`                | built-in exclusions; comma-separated URL substrings override them |
| `OTEL_INSTRUMENTATION_FETCH_SENSITIVE_QUERY_PARAMS`     | empty, additional names to redact                                 |
| `OTEL_INSTRUMENTATION_S3_REQUIRE_PARENT_SPAN`           | `false`                                                           |
| `OTEL_INSTRUMENTATION_HTTP_CAPTURE_HEADERS_SERVER`      | `user-agent,x-forwarded-for`                                      |
| `OTEL_TRACE_HEADER_NAME`                                | `otel-trace-id`                                                   |
| `OTEL_INSTRUMENTATION_RUNTIME_PREFIX`                   | `node.runtime`                                                    |
| `OTEL_INSTRUMENTATION_RUNTIME_TOP_OBJECT_TYPES`         | `10`                                                              |
| `OTEL_INSTRUMENTATION_RUNTIME_EVENT_LOOP_RESOLUTION_MS` | `20`                                                              |
| `OTEL_INSTRUMENTATION_RUNTIME_COLLECT_JSC_HEAP`         | `true`                                                            |
| `OTEL_INSTRUMENTATION_RUNTIME_COLLECT_HEAP_SPACES`      | `true`                                                            |
| `OTEL_INSTRUMENTATION_RUNTIME_COLLECT_PROCESS_MEMORY`   | `true`                                                            |
| `OTEL_INSTRUMENTATION_RUNTIME_COLLECT_EVENT_LOOP_DELAY` | `true`                                                            |
| `OTEL_INSTRUMENTATION_RUNTIME_COLLECT_CPU_USAGE`        | `true`                                                            |

Heap metrics share one real `bun:jsc.heapStats()` census per collection, including
`node.runtime.heap.space.used{node.heap.space="old_space"}`. Unsupported V8 generation
series previously reported as zero are now omitted. Names of supported metrics are
unchanged; `safeHeapSpaceStatistics()` remains available to direct API consumers.
Disable both `OTEL_INSTRUMENTATION_RUNTIME_COLLECT_JSC_HEAP` and
`OTEL_INSTRUMENTATION_RUNTIME_COLLECT_HEAP_SPACES` to avoid the census entirely.
Callback hooks remain code options in the underlying packages.

When metrics include `console`, the shared setup explicitly applies
`OTEL_METRIC_EXPORT_INTERVAL` and `OTEL_METRIC_EXPORT_TIMEOUT` to every selected reader.
The timeout is bounded by the interval. OTLP exporter constructors still read the
standard signal-specific transport settings. Runtime disable removes its callback;
the SDK may continue exporting the cached last gauge value until the stream expires.
Re-enabling resumes observations.

## Better Auth and request session reuse

`OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED` defaults to `true`; restart after changes.
It controls Better Auth's internal tracing only when the application wires it to
`experimental.instrumentation.enabled`. `telemetry.enabled` is a separate Better Auth
usage-reporting setting. Disabling internal tracing preserves authentication and the
separately configured HTTP, database and Redis instrumentations.

The reference server uses its own authentication flow rather than Better Auth. This
flag is provided for applications integrating Better Auth versions supporting that
experimental option; it does not automatically patch third-party authentication.
The actual Loglog comparison and integration tests exercise that application wiring.

SQL, Redis, fetch and S3 wrapper optimizations are deferred to the next stage.

## Wrapper caches and Redis detail capture

Connection metadata is cached per client using weak references and scalar option
snapshots. Changes to host, port, database/user/URL or S3 region/endpoint invalidate
the relevant cache; S3 environment fallbacks remain dynamic. Public attribute helpers
still return independent mutable objects. No query results, authorization decisions,
session values or command arguments are cached by these wrappers.

SQL tagged-template caches retain only the immutable template structure and operation
name, keyed by template identity. Values are read on every execution. Mutable template
arrays and arbitrary SQL strings are not retained in an unbounded text cache. SQL
query methods, S3 file methods and writer methods reuse wrappers by property and
original-function identity; replacing a method invalidates its cached wrapper.

| Variable                                        | Default | Captured field                                           |
| ----------------------------------------------- | ------- | -------------------------------------------------------- |
| `OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT`  | `true`  | `db.query.text` (serialized command)                     |
| `OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT` | `true`  | `db.stored_procedure.name` for direct `eval` / `evalsha` |

These switches are independent. To omit both detailed fields, disable both switches.
A serialized command may contain a script snippet when statement capture stays on.
Operation, database/system, destination, timing, errors and trace correlation remain.
Response hooks continue receiving their sanitized command arguments with either
capture setting. The default preserves all previously captured attributes. Direct
native EVAL/EVALSHA methods are now included in the patch list; generic `send` retains
its existing span naming/formatting. Restart applications after changing envs.
