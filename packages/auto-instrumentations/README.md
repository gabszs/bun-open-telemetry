# Native Bun OpenTelemetry auto-instrumentations

Register PostgreSQL (`Bun.SQL`), Redis (`Bun.RedisClient`), S3 (`Bun.S3Client`),
`fetch` and JavaScriptCore/runtime instrumentation with an existing OpenTelemetry SDK.
Requires Bun 1.4.5+. Packages expose TypeScript sources that Bun loads natively.

## Install

```sh
bun add @bun-open-telemetry/auto-instrumentations @opentelemetry/api @opentelemetry/sdk-node
```

## Register before application imports

```ts
// otel.ts
import { getBunAutoInstrumentations } from "@bun-open-telemetry/auto-instrumentations";
import { NodeSDK } from "@opentelemetry/sdk-node";

const sdk = new NodeSDK({
	instrumentations: [getBunAutoInstrumentations()],
});
sdk.start();

for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.once(signal, async () => {
		await sdk.shutdown();
		process.exit(0);
	});
}
```

```sh
OTEL_SERVICE_NAME=my-service \
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 \
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf \
bun --preload ./otel.ts ./server.ts
```

If your application already manages shutdown, call `sdk.shutdown()` from its existing
handler. Use one SDK and one instrumentation bundle per process. Preload before
creating clients or saving native function references.

## Configure individual instrumentations

```ts
const instrumentations = getBunAutoInstrumentations({
	"@bun-open-telemetry/instrumentation-pg": { ignoreConnectSpans: true },
	"@bun-open-telemetry/instrumentation-redis": {
		captureStatement: false,
		captureLuaScript: false,
	},
	"@bun-open-telemetry/instrumentation-fetch": {
		sensitiveQueryParams: ["custom_secret"],
	},
	"@bun-open-telemetry/instrumentation-runtime-bun": { enabled: false },
});
```

All five instrumentations are included by default. `enabled: false` omits that
instrumentation. Options are typed by `BunAutoInstrumentationsConfig` and the
individual package config types. Invalid external configuration must be validated
by the application before calling this function. This function does not read custom
`OTEL_INSTRUMENTATION_*` environment variables; standard SDK variables still control
exporters, resources and sampling. No SDK or exporter is created by this package.

## Included packages

- `@bun-open-telemetry/instrumentation-pg`
- `@bun-open-telemetry/instrumentation-redis`
- `@bun-open-telemetry/instrumentation-s3`
- `@bun-open-telemetry/instrumentation-fetch`
- `@bun-open-telemetry/instrumentation-runtime-bun`

## Scope and limitations

Native `Bun.serve` requests need framework middleware to create SERVER spans and
extract incoming W3C context; this bundle does not add an HTTP server wrapper.
The fetch span ends at response headers, before body consumption. Runtime heap
metrics describe JavaScriptCore; unsupported V8 generation metrics are omitted.
The bundle does not include Node HTTP instrumentation, host metrics or the private
`@otel-bun/telemetry` laboratory bootstrap. Console output is not automatically
exported as OpenTelemetry logs. Query and command details can contain application
data: configure capture, redaction and sampling for your workload.

See the [project guide](https://github.com/gabszs/bun-open-telemetry#readme) for the
reference server, integration tests and benchmark evidence. Measured overhead is
specific to the recorded environment and collection settings.

## License

Apache-2.0. See LICENSE.
