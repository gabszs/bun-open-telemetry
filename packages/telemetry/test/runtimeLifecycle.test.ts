import { expect, test } from "bun:test";
const values = (segment: string) =>
	segment
		.split("\n")
		.filter((line) => line.startsWith("METRIC:"))
		.map((line) => Number(line.slice(7)));

test("runtime metrics respect disabled state and resume after re-enable", async () => {
	const fixture = `
 import {metrics} from "@opentelemetry/api";
 import {z} from "zod";
 import {BunRuntimeInstrumentation} from "@bun-open-telemetry/instrumentation-runtime-bun";
 import {createTelemetry} from "./src/index.ts";
 import {telemetryEnvSchema} from "./src/env.ts";
 const collector=Bun.serve({port:0,fetch:async request=>{const body=z.object({resourceMetrics:z.array(z.object({scopeMetrics:z.array(z.object({metrics:z.array(z.object({name:z.string(),gauge:z.object({dataPoints:z.array(z.unknown())}).optional()}))}))}))}).parse(await request.json());
 for(const r of body.resourceMetrics)for(const scope of r.scopeMetrics)for(const m of scope.metrics)if(m.name==="node.runtime.heap.size")for(const point of m.gauge?.dataPoints??[]){const value=z.object({asDouble:z.number()}).parse(point);console.log("METRIC:"+value.asDouble);}
 return Response.json({});}});
 process.env.OTEL_EXPORTER_OTLP_ENDPOINT=collector.url.origin;
 const sdk=createTelemetry(telemetryEnvSchema("runtime-lifecycle").parse(process.env));sdk.start();
 const runtime=new BunRuntimeInstrumentation({enabled:false});runtime.setMeterProvider(metrics.getMeterProvider());
 console.log("PHASE_DISABLED");await Bun.sleep(250);
 console.log("PHASE_ENABLED");runtime.enable();await Bun.sleep(250);
 runtime.disable();await Bun.sleep(150);console.log("PHASE_STOPPED");await Bun.sleep(250);
 console.log("PHASE_RESUMED");runtime.enable();await Bun.sleep(250);
 await sdk.shutdown();runtime.disable();collector.stop(true);
 `;
	const child = Bun.spawn([process.execPath, "-e", fixture], {
		cwd: new URL("..", import.meta.url).pathname,
		env: {
			PATH: process.env.PATH,
			OTEL_TRACES_EXPORTER: "none",
			OTEL_METRICS_EXPORTER: "otlp",
			OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
			OTEL_LOGS_EXPORTER: "none",
			OTEL_LOG_LEVEL: "none",
			OTEL_NODE_RESOURCE_DETECTORS: "env",
			OTEL_METRIC_EXPORT_INTERVAL: "100",
			OTEL_INSTRUMENTATION_PG_ENABLED: "false",
			OTEL_INSTRUMENTATION_REDIS_ENABLED: "false",
			OTEL_INSTRUMENTATION_S3_ENABLED: "false",
			OTEL_INSTRUMENTATION_FETCH_ENABLED: "false",
			OTEL_INSTRUMENTATION_HTTP_ENABLED: "false",
			OTEL_INSTRUMENTATION_RUNTIME_ENABLED: "false",
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	expect(stderr).toBe("");
	expect(code).toBe(0);
	const disabled = stdout.split("PHASE_DISABLED")[1]?.split("PHASE_ENABLED")[0] ?? "";
	const enabled = stdout.split("PHASE_ENABLED")[1]?.split("PHASE_STOPPED")[0] ?? "";
	const stopped = stdout.split("PHASE_STOPPED")[1]?.split("PHASE_RESUMED")[0] ?? "";
	const resumed = stdout.split("PHASE_RESUMED")[1] ?? "";

	expect(values(disabled)).toHaveLength(0);
	expect(values(enabled).length).toBeGreaterThan(0);
	// OTel may re-export the cached last gauge value after callback removal.
	// No new observations occur: the cached value must stay constant.
	expect(new Set(values(stopped)).size).toBeLessThanOrEqual(1);
	expect(values(resumed).length).toBeGreaterThan(0);
	expect(
		!values(stopped).length || values(resumed).some((value) => value !== values(stopped)[0]),
	).toBe(true);
});
