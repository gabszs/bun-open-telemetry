import { describe, expect, test } from "bun:test";

const fixture = `
import { trace, metrics, logs } from "@opentelemetry/api";
import { createTelemetry } from "./src/index.ts";
import { telemetryEnvSchema } from "./src/env.ts";
const requests = [];
const collector = Bun.serve({ port: 0, fetch: async request => {
 const body = await request.text();
 requests.push({ path: new URL(request.url).pathname, auth: request.headers.get("authorization"), runtime: body.includes("node.runtime.heap.size"),  });
 return Response.json({});
}});
process.env.OTEL_EXPORTER_OTLP_ENDPOINT = collector.url.origin;
process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT = collector.url.origin + "/custom-logs";
const settings = telemetryEnvSchema("env-test").parse(process.env);
const sdk = createTelemetry(settings);
sdk.start();
const span = trace.getTracer("test").startSpan("test-span"); span.end();
logs.getLogger("test").emit({body:"test-log"});
metrics.getMeter("test").createCounter("test-counter").add(7);
await new Promise(resolve => setTimeout(resolve, 1100));
await sdk.shutdown();
collector.stop(true);
console.log("RESULT:" + JSON.stringify(requests));
`;

async function collect(selection?: string, disabled = false, runtime = false) {
	const proc = Bun.spawn([process.execPath, "-e", fixture], {
		cwd: new URL("..", import.meta.url).pathname,
		env: {
			PATH: process.env.PATH,
			OTEL_NODE_RESOURCE_DETECTORS: "env",
			OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
			OTEL_EXPORTER_OTLP_HEADERS: "authorization=Bearer%20test-token",
			OTEL_BSP_SCHEDULE_DELAY: "10",
			OTEL_BLRP_SCHEDULE_DELAY: "10",
			OTEL_METRIC_EXPORT_INTERVAL: "1000",
			OTEL_SDK_DISABLED: String(disabled),
			OTEL_INSTRUMENTATION_PG_ENABLED: "false",
			OTEL_INSTRUMENTATION_REDIS_ENABLED: "false",
			OTEL_INSTRUMENTATION_FETCH_ENABLED: "false",
			OTEL_INSTRUMENTATION_S3_ENABLED: "false",
			OTEL_INSTRUMENTATION_HTTP_ENABLED: "false",
			OTEL_INSTRUMENTATION_RUNTIME_ENABLED: String(runtime),
			...(selection
				? {
						OTEL_TRACES_EXPORTER: selection,
						OTEL_METRICS_EXPORTER: selection,
						OTEL_LOGS_EXPORTER: selection,
					}
				: {}),
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	expect(stderr).toBe(
		selection === "none" && !disabled
			? 'OTEL_TRACES_EXPORTER contains "none". SDK will not be initialized.\n'
			: "",
	);
	expect(code).toBe(0);
	return stdout;
}

describe("environment-driven telemetry", () => {
	test("defaults export all signals via OTLP, with only logs also on console", async () => {
		const output = await collect();
		expect(output).toContain('body: "test-log"');
		expect(output).not.toContain('name: "test-span"');
		expect(output).not.toContain('name: "test-counter"');
		expect(output).toContain('"path":"/v1/traces"');
		expect(output).toContain('"path":"/v1/metrics"');
		expect(output).toContain('"path":"/custom-logs"');
		expect(output).toContain('"auth":"Bearer test-token"');
	});
	test("otlp alone does not export to console", async () => {
		const output = await collect("otlp");
		expect(output.startsWith("RESULT:")).toBe(true);
		expect(output).toContain('"path":"/custom-logs"');
	});
	test("console alone does not send OTLP requests", async () => {
		const output = await collect("console");
		expect(output).toContain("test-log");
		expect(output).toContain("test-span");
		expect(output).toContain("test-counter");
		expect(output.split('name: "test-counter"').length - 1).toBeGreaterThanOrEqual(2);
		expect(output).toContain("RESULT:[]");
	});
	test("otlp,console exports each signal to both destinations", async () => {
		const output = await collect("otlp,console");
		expect(output).toContain('name: "test-span"');
		expect(output).toContain('body: "test-log"');
		expect(output).toContain('name: "test-counter"');
		expect(output).toContain('"path":"/v1/traces"');
		expect(output).toContain('"path":"/v1/metrics"');
		expect(output).toContain('"path":"/custom-logs"');
	});
	test("runtime instrumentation collects real heap metrics when enabled", async () => {
		const output = await collect("otlp", false, true);
		expect(output).toContain('"runtime":true');
	});
	test("runtime instrumentation can be disabled independently", async () => {
		const output = await collect("otlp");
		expect(output).not.toContain('"runtime":true');
	});
	test("none disables exports", async () => {
		expect(await collect("none")).toBe("RESULT:[]\n");
	});
	test("SDK disabled overrides exporters", async () => {
		expect(await collect("otlp,console", true)).toBe("RESULT:[]\n");
	});
});
