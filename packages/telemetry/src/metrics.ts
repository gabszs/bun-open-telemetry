import { OTLPMetricExporter as GrpcMetricExporter } from "@opentelemetry/exporter-metrics-otlp-grpc";
import { OTLPMetricExporter as JsonMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPMetricExporter as ProtoMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { ConsoleMetricExporter, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { z } from "zod";

import type { TelemetrySettings } from "./env";

// The SDK's automatic console reader ignores OTEL_METRIC_EXPORT_INTERVAL.
// Keep automatic setup for ordinary OTLP; configure both readers consistently
// when stdout is selected. Exporter constructors still read all OTLP env options.
const value = (key: string) => process.env[key]?.trim() || undefined;
function exporterFor(name: string, protocol: string) {
	if (name === "console") return new ConsoleMetricExporter();
	if (protocol === "grpc") return new GrpcMetricExporter();
	if (protocol === "http/json") return new JsonMetricExporter();
	return new ProtoMetricExporter();
}
export function consoleMetricReaders(settings: TelemetrySettings) {
	if (
		settings.OTEL_SDK_DISABLED ||
		!settings.OTEL_METRICS_EXPORTER.split(",").includes("console")
	)
		return undefined;
	const interval = z.coerce
		.number()
		.int()
		.positive()
		.default(60000)
		.parse(value("OTEL_METRIC_EXPORT_INTERVAL"));
	const timeout = z.coerce
		.number()
		.int()
		.positive()
		.default(30000)
		.parse(value("OTEL_METRIC_EXPORT_TIMEOUT"));
	const protocol = z
		.enum(["http/json", "http/protobuf", "grpc"])
		.default("http/protobuf")
		.parse(
			value("OTEL_EXPORTER_OTLP_METRICS_PROTOCOL") ?? value("OTEL_EXPORTER_OTLP_PROTOCOL"),
		);
	return settings.OTEL_METRICS_EXPORTER.split(",").map((name) => {
		const exporter = exporterFor(name, protocol);
		return new PeriodicExportingMetricReader({
			exporter,
			exportIntervalMillis: interval,
			exportTimeoutMillis: Math.min(timeout, interval),
		});
	});
}
