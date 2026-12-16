# OpenTelemetry runtime instrumentation for Bun

Instruments **Bun / JavaScriptCore heap, object, process, CPU and event-loop gauges** using `bun:jsc, process and node:perf_hooks`. This package is part of the
[OTel Bun workspace](https://github.com/gabszs/bun-open-telemetry/blob/main/README.md) and uses the OpenTelemetry instrumentation API.

## Supported versions

The reference lab pins Bun 1.4.5 on Linux x86_64 and OpenTelemetry instrumentation
0.301.2. See the root lockfile for the tested dependency graph. Other releases require
validation; Node's similarly named APIs do not imply native Bun compatibility.

## Installation and registration

Install with Bun (native TypeScript entry points; Bun 1.4.5+):

```sh
bun add @bun-open-telemetry/instrumentation-runtime-bun @opentelemetry/api @opentelemetry/sdk-node
```

```ts
import { BunRuntimeInstrumentation } from "@bun-open-telemetry/instrumentation-runtime-bun";
import { NodeSDK } from "@opentelemetry/sdk-node";
const sdk = new NodeSDK({
	instrumentations: [new BunRuntimeInstrumentation()],
});
sdk.start();
```

Preload this module **before** constructing clients:

```sh
bun --preload ./otel.ts ./server.ts
```

To register all five native Bun instrumentations, use
[`@bun-open-telemetry/auto-instrumentations`](https://github.com/gabszs/bun-open-telemetry/tree/main/packages/auto-instrumentations).
Configure exporters, sampling and shutdown on your OpenTelemetry SDK.

## Configuration

The exported `BunRuntimeInstrumentationConfig` extends `InstrumentationConfig`.
`prefix` (`node.runtime`), `topObjectTypes` (`10`), `eventLoopResolutionMs` (`20`); `collectJscHeap`, `collectHeapSpaces`, `collectProcessMemory`, `collectEventLoopDelay`, `collectCpuUsage` (all `true`).

Use one instance per process. `enabled: false` starts disabled;
`enable()` enables collection and `disable()` removes observable callbacks and stops event-loop monitoring. Already created client proxies/files and saved function references
are not retroactively replaced. Multiple simultaneous instances sharing globals are
not supported.

## Signals and semantic conventions

Creates observable gauges collected by the configured MetricReader; no fabricated heap values are exported.
Semantic keys are imported from the installed OpenTelemetry conventions package. See
`src/types.ts`, `src/utils.ts` and the public `src/index.ts` exports for the typed hooks
and attribute helpers. The runtime package defines its metric names in the instrumentation
and its units/attribute keys in `src/semconv.ts`.

## Limitations

Heap-space compatibility statistics describe JavaScriptCore, not V8 generations. The instrumentation exports only `old_space`, using the same real JSC snapshot as the heap gauges. Unsupported V8 generation series previously reported as zero are omitted. Each collection performs one census when either heap option is enabled, and none when both are disabled. The exported `safeHeapSpaceStatistics()` utility retains its native API behavior. Object census and high-frequency collection can add overhead: measure the actual collection interval and heap size. Object types are capped by topObjectTypes. Event-loop APIs inherit the capabilities and limitations of the installed Bun release.

## Tests and benchmarks

```sh
# From the workspace root:
bun run typecheck
bun test test/lifecycle.test.ts
docker compose run --rm test
```

The integration test exercises real PostgreSQL/Redis/S3/HTTP services and verifies
exported collector payloads and trace correlation. See [BENCHMARKS.md](https://github.com/gabszs/bun-open-telemetry/blob/main/docs/BENCHMARKS.md)
for measured overhead, reproducible micro/macro commands, profiles and limitations.
Performance numbers are specific to the measured workload and collection settings.

## License

Apache-2.0. See LICENSE.
