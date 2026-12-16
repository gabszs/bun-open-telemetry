import { BunFetchInstrumentation } from "@bun-open-telemetry/instrumentation-fetch";
import { BunPgInstrumentation } from "@bun-open-telemetry/instrumentation-pg";
import { BunRedisInstrumentation } from "@bun-open-telemetry/instrumentation-redis";
import { BunRuntimeInstrumentation } from "@bun-open-telemetry/instrumentation-runtime-bun";
import { BunS3Instrumentation } from "@bun-open-telemetry/instrumentation-s3";
import { HostMetrics } from "@opentelemetry/host-metrics";
import { HttpInstrumentation } from "@opentelemetry/instrumentation-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeSDK } from "@opentelemetry/sdk-node";

import type { TelemetrySettings } from "./env";

import { applyTelemetryDefaults } from "./env";
import { consoleMetricReaders } from "./metrics";

export function createTelemetry(settings: TelemetrySettings): NodeSDK {
	applyTelemetryDefaults(settings);
	const instrumentations = [];
	if (!settings.OTEL_SDK_DISABLED) {
		if (settings.OTEL_INSTRUMENTATION_PG_ENABLED) {
			instrumentations.push(
				new BunPgInstrumentation({
					requireParentSpan: settings.OTEL_INSTRUMENTATION_PG_REQUIRE_PARENT_SPAN,
					ignoreConnectSpans: settings.OTEL_INSTRUMENTATION_PG_IGNORE_CONNECT_SPANS,
					maxQueryLength: settings.OTEL_INSTRUMENTATION_PG_MAX_QUERY_LENGTH,
				}),
			);
		}
		if (settings.OTEL_INSTRUMENTATION_REDIS_ENABLED) {
			instrumentations.push(
				new BunRedisInstrumentation({
					requireParentSpan: settings.OTEL_INSTRUMENTATION_REDIS_REQUIRE_PARENT_SPAN,
					maxStatementLength: settings.OTEL_INSTRUMENTATION_REDIS_MAX_STATEMENT_LENGTH,
					captureStatement: settings.OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT,
					captureLuaScript: settings.OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT,
				}),
			);
		}
		if (settings.OTEL_INSTRUMENTATION_FETCH_ENABLED) {
			instrumentations.push(
				new BunFetchInstrumentation({
					requireParentSpan: settings.OTEL_INSTRUMENTATION_FETCH_REQUIRE_PARENT_SPAN,
					ignoreUrls: settings.OTEL_INSTRUMENTATION_FETCH_IGNORE_URLS.length
						? settings.OTEL_INSTRUMENTATION_FETCH_IGNORE_URLS
						: undefined,
					sensitiveQueryParams:
						settings.OTEL_INSTRUMENTATION_FETCH_SENSITIVE_QUERY_PARAMS,
				}),
			);
		}
		if (settings.OTEL_INSTRUMENTATION_S3_ENABLED) {
			instrumentations.push(
				new BunS3Instrumentation({
					requireParentSpan: settings.OTEL_INSTRUMENTATION_S3_REQUIRE_PARENT_SPAN,
				}),
			);
		}
		if (
			settings.OTEL_INSTRUMENTATION_RUNTIME_ENABLED &&
			settings.OTEL_METRICS_EXPORTER !== "none"
		) {
			instrumentations.push(
				new BunRuntimeInstrumentation({
					prefix: settings.OTEL_INSTRUMENTATION_RUNTIME_PREFIX,
					topObjectTypes: settings.OTEL_INSTRUMENTATION_RUNTIME_TOP_OBJECT_TYPES,
					eventLoopResolutionMs:
						settings.OTEL_INSTRUMENTATION_RUNTIME_EVENT_LOOP_RESOLUTION_MS,
					collectJscHeap: settings.OTEL_INSTRUMENTATION_RUNTIME_COLLECT_JSC_HEAP,
					collectHeapSpaces: settings.OTEL_INSTRUMENTATION_RUNTIME_COLLECT_HEAP_SPACES,
					collectProcessMemory:
						settings.OTEL_INSTRUMENTATION_RUNTIME_COLLECT_PROCESS_MEMORY,
					collectEventLoopDelay:
						settings.OTEL_INSTRUMENTATION_RUNTIME_COLLECT_EVENT_LOOP_DELAY,
					collectCpuUsage: settings.OTEL_INSTRUMENTATION_RUNTIME_COLLECT_CPU_USAGE,
				}),
			);
		}
		if (settings.OTEL_INSTRUMENTATION_HTTP_ENABLED) {
			instrumentations.push(new HttpInstrumentation());
		}
	}
	return new NodeSDK({
		resource: resourceFromAttributes({
			"service.name": settings.OTEL_SERVICE_NAME,
			"service.version": settings.OTEL_SERVICE_VERSION,
			...(settings.OTEL_SERVICE_NAMESPACE
				? { "service.namespace": settings.OTEL_SERVICE_NAMESPACE }
				: {}),
		}),
		metricReaders: consoleMetricReaders(settings),
		instrumentations,
	});
}

export function startTelemetry(settings: TelemetrySettings): NodeSDK {
	const sdk = createTelemetry(settings);
	sdk.start();
	if (
		!settings.OTEL_SDK_DISABLED &&
		settings.OTEL_METRICS_EXPORTER !== "none" &&
		settings.OTEL_INSTRUMENTATION_HOST_ENABLED
	) {
		new HostMetrics({ name: settings.OTEL_SERVICE_NAME }).start();
	}
	for (const signal of ["SIGTERM", "SIGINT", "SIGQUIT"] as const) {
		process.once(signal, async () => {
			try {
				await sdk.shutdown();
			} catch (error: unknown) {
				console.error("OpenTelemetry shutdown failed", error);
			} finally {
				process.exit(0);
			}
		});
	}
	process.once("uncaughtException", async (error: Error) => {
		console.error("Uncaught exception:", error);
		try {
			await sdk.shutdown();
		} finally {
			process.exit(1);
		}
	});
	return sdk;
}
