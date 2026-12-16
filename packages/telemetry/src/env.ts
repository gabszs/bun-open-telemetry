import { z } from "zod";

const emptyAsUnset = (value: unknown) =>
	typeof value === "string" && value.trim() === "" ? undefined : value;
const flag = (fallback: boolean) => z.preprocess(emptyAsUnset, z.stringbool().default(fallback));
const positive = (fallback: number) =>
	z.preprocess(emptyAsUnset, z.coerce.number().int().positive().default(fallback));
const optionalText = z.preprocess(emptyAsUnset, z.string().optional());
const list = (fallback = "") =>
	z
		.string()
		.default(fallback)
		.transform((value) =>
			value
				.split(",")
				.map((item) => item.trim())
				.filter(Boolean),
		);
const exporters = (fallback: string) =>
	z
		.preprocess(emptyAsUnset, z.string().default(fallback))
		.transform((value) => [...new Set(value.split(",").map((item) => item.trim()))].join(","))
		.pipe(
			z.string().refine((value) => {
				const names = value.split(",");
				return (
					names.every((name) => ["otlp", "console", "none"].includes(name)) &&
					(!names.includes("none") || names.length === 1)
				);
			}, "Use otlp, console, otlp,console or none"),
		);

// The SDK consumes standard OTEL_* variables directly. This schema supplies application
// defaults and validates our exporter selection and Bun instrumentation options.
export const telemetryEnvSchema = (serviceName: string) =>
	z.object({
		OTEL_SDK_DISABLED: flag(false),
		OTEL_SERVICE_NAME: z.preprocess(emptyAsUnset, z.string().default(serviceName)),
		OTEL_SERVICE_VERSION: z.preprocess(emptyAsUnset, z.string().default("1.0.0")),
		OTEL_SERVICE_NAMESPACE: optionalText,
		OTEL_TRACES_EXPORTER: exporters("otlp"),
		OTEL_METRICS_EXPORTER: exporters("otlp"),
		OTEL_LOGS_EXPORTER: exporters("otlp,console"),
		OTEL_LOG_LEVEL: z.preprocess(
			emptyAsUnset,
			z.enum(["none", "error", "warn", "info", "debug", "verbose", "all"]).default("warn"),
		),
		OTEL_INSTRUMENTATION_HTTP_CAPTURE_HEADERS_SERVER: list("user-agent,x-forwarded-for"),
		OTEL_TRACE_HEADER_NAME: z.string().default("otel-trace-id"),
		OTEL_INSTRUMENTATION_PG_ENABLED: flag(true),
		OTEL_INSTRUMENTATION_PG_REQUIRE_PARENT_SPAN: flag(false),
		OTEL_INSTRUMENTATION_PG_IGNORE_CONNECT_SPANS: flag(false),
		OTEL_INSTRUMENTATION_PG_MAX_QUERY_LENGTH: positive(4096),
		OTEL_INSTRUMENTATION_REDIS_ENABLED: flag(true),
		OTEL_INSTRUMENTATION_REDIS_REQUIRE_PARENT_SPAN: flag(false),
		OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT: flag(true),
		OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT: flag(true),
		OTEL_INSTRUMENTATION_REDIS_MAX_STATEMENT_LENGTH: positive(2048),
		OTEL_INSTRUMENTATION_FETCH_ENABLED: flag(true),
		OTEL_INSTRUMENTATION_FETCH_REQUIRE_PARENT_SPAN: flag(false),
		OTEL_INSTRUMENTATION_FETCH_IGNORE_URLS: list(),
		OTEL_INSTRUMENTATION_FETCH_SENSITIVE_QUERY_PARAMS: list(),
		OTEL_INSTRUMENTATION_S3_ENABLED: flag(true),
		OTEL_INSTRUMENTATION_S3_REQUIRE_PARENT_SPAN: flag(false),
		OTEL_INSTRUMENTATION_HTTP_ENABLED: flag(true),
		OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED: flag(true),
		OTEL_INSTRUMENTATION_RUNTIME_ENABLED: flag(true),
		OTEL_INSTRUMENTATION_RUNTIME_PREFIX: z.string().default("node.runtime"),
		OTEL_INSTRUMENTATION_RUNTIME_TOP_OBJECT_TYPES: positive(10),
		OTEL_INSTRUMENTATION_RUNTIME_EVENT_LOOP_RESOLUTION_MS: positive(20),
		OTEL_INSTRUMENTATION_RUNTIME_COLLECT_JSC_HEAP: flag(true),
		OTEL_INSTRUMENTATION_RUNTIME_COLLECT_HEAP_SPACES: flag(true),
		OTEL_INSTRUMENTATION_RUNTIME_COLLECT_PROCESS_MEMORY: flag(true),
		OTEL_INSTRUMENTATION_RUNTIME_COLLECT_EVENT_LOOP_DELAY: flag(true),
		OTEL_INSTRUMENTATION_RUNTIME_COLLECT_CPU_USAGE: flag(true),
		OTEL_INSTRUMENTATION_HOST_ENABLED: flag(true),
	});

export type TelemetrySettings = z.infer<ReturnType<typeof telemetryEnvSchema>>;

export function applyTelemetryDefaults(settings: TelemetrySettings): void {
	// Preserve every standard SDK option (including per-signal overrides). Only write
	// normalized selections and defaults that differ from SDK defaults.
	process.env.OTEL_TRACES_EXPORTER = settings.OTEL_TRACES_EXPORTER;
	process.env.OTEL_METRICS_EXPORTER = settings.OTEL_METRICS_EXPORTER;
	process.env.OTEL_LOGS_EXPORTER = settings.OTEL_LOGS_EXPORTER;
	process.env.OTEL_SDK_DISABLED = String(settings.OTEL_SDK_DISABLED);
	process.env.OTEL_LOG_LEVEL = settings.OTEL_LOG_LEVEL;
}
