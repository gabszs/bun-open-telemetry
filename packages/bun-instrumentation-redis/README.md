# OpenTelemetry redis instrumentation for Bun

Instruments **Redis command execution and errors** using `Bun.RedisClient`. This package is part of the
[OTel Bun workspace](../../README.md) and uses the OpenTelemetry instrumentation API.

## Supported versions

The reference lab pins Bun 1.4.5 on Linux x86_64 and OpenTelemetry instrumentation
0.301.2. See the root lockfile for the tested dependency graph. Other releases require
validation; Node's similarly named APIs do not imply native Bun compatibility.

## Installation and registration

This is a source workspace package. Copy its directory into a Bun workspace and install
its declared dependencies. No published npm package is assumed.

```ts
import { NodeSDK } from "@opentelemetry/sdk-node";
import { BunRedisInstrumentation } from "@otel-bun/bun-instrumentation-redis";
const sdk = new NodeSDK({
	instrumentations: [new BunRedisInstrumentation()],
});
sdk.start();
```

Preload this module **before** constructing clients:

```sh
bun --preload ./otel.ts ./server.ts
```

For an environment-driven setup and consistent shutdown, use
[`@otel-bun/telemetry`](../telemetry/README.md). All standard exporters, resources and
sampling are configured through the SDK rather than hardcoded in this package.

## Configuration

The exported `RedisInstrumentationConfig` extends `InstrumentationConfig`.
`requireParentSpan` (`false`), `maxStatementLength` (`2048`), `dbStatementSerializer` and `responseHook` (optional).

Use one instance per process. `enabled: false` leaves native functions untouched;
`enable()` applies wrappers and `disable()` restores the constructors/functions and
prototype methods. Already created client proxies/files and saved function references
are not retroactively replaced. Multiple simultaneous instances sharing globals are
not supported.

## Signals and semantic conventions

Creates CLIENT spans and records exceptions with ERROR status while preserving rejections.
Semantic keys are imported from the installed OpenTelemetry conventions package. See
`src/types.ts`, `src/utils.ts` and the public `src/index.ts` exports for the typed hooks
and attribute helpers. The runtime package defines its metric names in the instrumentation
and its units/attribute keys in `src/semconv.ts`.

## Limitations

Command arguments may contain application data. Supply a serializer for stricter redaction; length limits are not a replacement for data classification. New clients capture connection options for semantic attributes.

## Tests and benchmarks

```sh
# From the workspace root:
bun run typecheck
bun test test/lifecycle.test.ts
docker compose run --rm test
```

The integration test exercises real PostgreSQL/Redis/S3/HTTP services and verifies
exported collector payloads and trace correlation. See [BENCHMARKS.md](../../docs/BENCHMARKS.md)
for measured overhead, reproducible micro/macro commands, profiles and limitations.
Performance numbers are specific to the measured workload and collection settings.

## Detail capture and metadata reuse

`captureStatement` and `captureLuaScript` default to `true`. They independently control
`db.query.text` and `db.stored_procedure.name` (direct EVAL/EVALSHA source or identifier).
The shared telemetry setup exposes both as `OTEL_INSTRUMENTATION_REDIS_CAPTURE_*`
environment switches. Core operation/destination/error attributes are retained;
response hooks still receive sanitized arguments when statement capture is off.
Connection metadata is weakly cached and invalidated by relevant option changes.
Direct native `eval` and `evalsha` commands are patched alongside existing commands.
