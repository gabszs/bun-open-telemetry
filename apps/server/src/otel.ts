import { HostMetrics } from "@opentelemetry/host-metrics";
import { createTelemetry } from "@otel-bun/telemetry";

import { settings } from "./env";

export const sdk = createTelemetry(settings);
sdk.start();
if (
	!settings.OTEL_SDK_DISABLED &&
	settings.OTEL_METRICS_EXPORTER !== "none" &&
	settings.OTEL_INSTRUMENTATION_HOST_ENABLED
) {
	new HostMetrics({ name: settings.OTEL_SERVICE_NAME }).start();
}
