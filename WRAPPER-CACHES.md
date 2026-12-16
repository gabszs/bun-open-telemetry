# Wrapper caches

The template, Loglog and Logbit share the same PostgreSQL, Redis and S3 wrapper
optimizations. Exporter selection and per-instrumentation switches continue to use
the telemetry environment configuration.

## What is reused

| Component | Reused data | Invalidation / lifetime |
| --- | --- | --- |
| PostgreSQL | Parsed connection attributes and database name | Weak client identity; relevant option values are checked on every operation |
| PostgreSQL | Client proxies and method closures | Weak client identity; replacing a native method invalidates its closure |
| PostgreSQL | Query method closures | Per query; native function and reflective receiver identity are checked |
| PostgreSQL | Tagged-template SQL structure and normalized operation | Weak identity of a frozen string template; interpolated parameter values remain live |
| Redis | Parsed connection attributes and uppercase fixed command name | Weak client identity; URL, database and socket presence/host/port are checked |
| S3 | Resolved connection metadata and file/writer method closures | Region/endpoint options and environment fallbacks are checked; method source and receiver changes invalidate |

The common single-method query/file path stores its cached closure in scalar fields.
A map is allocated only when additional methods are read. Reading a method does not
execute a lazy SQL query. Mutable SQL template arrays and arbitrary SQL strings are
not retained in a global text cache. Query results, authentication decisions, Redis
values, object contents and interpolated SQL parameters are not cached.

Internal connection attributes are immutable; public attribute helpers still return
fresh mutable objects. Native operation results, exception status, query chaining,
transactions and response hooks remain observable by the existing instrumentation.

## Redis capture settings

Both settings default to `true`, preserving the existing detail level:

```dotenv
OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT=true
OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT=true
```

| Setting | Attribute controlled | When disabled |
| --- | --- | --- |
| `CAPTURE_STATEMENT` | `db.query.text` | Skip command serialization; sanitized arguments are still prepared if a response hook needs them |
| `CAPTURE_LUA_SCRIPT` | `db.stored_procedure.name` on direct `eval` / `evalsha` | Omit the script source or script identifier from that attribute |

Operation name, destination, timing, error status and spans remain enabled in all
four combinations. The switches are independent: disabling Lua capture alone can
leave script text in `db.query.text` when statement capture remains enabled. To omit
both detail fields, set both switches to `false`.

Direct native `eval` and `evalsha` methods are now instrumented as well. The frozen
before version lacked that direct-method coverage, so Lua timing against that version
is not a comparison of caches alone. Compare the four after configurations for the
cost of those fields.

## Validation and reproduction

Run `bun run typecheck`, `bun run lint:check` and `docker compose run --rm test`.
Contract tests use real PostgreSQL, Redis and S3 operations and assert lazy SQL
behavior, live parameter values, error spans, method identity, hooks and all Redis
detail combinations. Metadata unit tests cover in-place option mutation and changing
S3 environment fallbacks.

The controlled Linux lab uses frozen before/after images and actual API source
snapshots. The full measurement and verification commands are:

```sh
bun bench/wrappers/suite.ts
bun bench/wrappers/quality.ts
# Stop the template/eBPF stack before the actual API comparison.
bun bench/wrappers/api.ts
bun bench/wrappers/verify-api.ts
bun bench/wrappers/verify-profiles.ts
bun bench/wrappers/analyze.ts
```

These lab commands expect the source/image paths recorded in the harness. For a new
machine, provision the dependencies and adapt those paths first. Keep timing passes
separate from Bun CPU/heap diagnostic captures. The API comparison uses 100% sampling,
real heap collection, metrics every 60 seconds, and no eBPF or Bun profiling.

See [WRAPPER-OPTIMIZATION.md](WRAPPER-OPTIMIZATION.md) for measured results and limits,
and [WRAPPER-PROFILES.md](WRAPPER-PROFILES.md) for the diagnostic inventory. Raw data,
source/image hashes, trace quality proof and test logs are under `artifacts/wrappers`.
