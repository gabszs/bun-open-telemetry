import { context, trace } from "@opentelemetry/api";
import { createTelemetry } from "@otel-bun/telemetry";
import { telemetryEnvSchema } from "@otel-bun/telemetry/env";
import { z } from "zod";
for (const name of ["PG", "S3", "FETCH", "HTTP", "RUNTIME", "HOST"])
	process.env[`OTEL_INSTRUMENTATION_${name}_ENABLED`] = "false";
process.env.OTEL_INSTRUMENTATION_REDIS_ENABLED = "true";
process.env.OTEL_METRICS_EXPORTER = "none";
process.env.OTEL_LOGS_EXPORTER = "none";
const sdk = createTelemetry(telemetryEnvSchema("redis-lua-micro").parse(process.env));
sdk.start();
const client = new Bun.RedisClient("redis://redis:6379");
await client.connect();
const script = "-- " + "wrapper-lua-payload ".repeat(400) + "\nreturn ARGV[1]";
const sha = z.string().parse(await client.send("SCRIPT", ["LOAD", script]));
async function cycle() {
	const first: unknown = await client.eval(script, 0, "real-result");
	const second: unknown = await client.evalsha(sha, 0, "real-result");
	if (first !== "real-result" || second !== "real-result") throw new Error("Lua result mismatch");
}
for (let i = 0; i < 100; i++) await cycle();
const count = 2000;
const beforeCpu = process.cpuUsage();
const before = process.memoryUsage();
const start = performance.now();
const span = trace.getTracer("lua-micro").startSpan("lua commands");
await context.with(trace.setSpan(context.active(), span), async () => {
	for (let i = 0; i < count; i++) await cycle();
});
span.end();
const elapsedMs = performance.now() - start;
const cpu = process.cpuUsage(beforeCpu);
const after = process.memoryUsage();
await sdk.shutdown();
client.close();
console.log(
	JSON.stringify({
		type: "lua-micro",
		count,
		commands: count * 2,
		scriptBytes: script.length,
		elapsedMs,
		cpuUsPerCycle: (cpu.user + cpu.system) / count,
		rssBefore: before.rss,
		rssAfter: after.rss,
		heapBefore: before.heapUsed,
		heapAfter: after.heapUsed,
		captureStatement: process.env.OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT ?? "true",
		captureLuaScript: process.env.OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT ?? "true",
		note: "Before image did not patch direct EVAL/EVALSHA; compare the four after configurations to isolate detail capture cost.",
	}),
);
