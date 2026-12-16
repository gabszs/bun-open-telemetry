import { context, trace } from "@opentelemetry/api";
import { startTelemetry } from "@otel-bun/telemetry";
import { telemetryEnvSchema } from "@otel-bun/telemetry/env";
import { z } from "zod";

const count = z.coerce
	.number()
	.int()
	.positive()
	.parse(process.env.MICRO_ITERATIONS ?? 2000);
const sdk = startTelemetry(telemetryEnvSchema("otel-bun-micro").parse(process.env));
const { initialize, sql, redis } = await import("../../apps/server/src/repository");
const { pgCycle, cacheCycle, s3Cycle, fetchCycle, cpuCycle } =
	await import("../../apps/server/src/workloads");
await initialize();
const results = [];
for (const [name, work] of Object.entries({
	pg: pgCycle,
	cache: cacheCycle,
	s3: s3Cycle,
	fetch: fetchCycle,
	cpu: cpuCycle,
})) {
	if (process.env.MICRO_WORKLOAD && process.env.MICRO_WORKLOAD !== name) continue;
	for (let i = 0; i < 100; i++) await work();
	const beforeCpu = process.cpuUsage();
	const beforeMem = process.memoryUsage();
	const start = performance.now();
	const span = trace.getTracer("micro").startSpan(`micro ${name}`);
	await context.with(trace.setSpan(context.active(), span), async () => {
		for (let i = 0; i < count; i++) await work();
	});
	span.end();
	const cpu = process.cpuUsage(beforeCpu);
	const afterMem = process.memoryUsage();
	results.push({
		name,
		count,
		elapsedMs: performance.now() - start,
		cpuUs: cpu.user + cpu.system,
		cpuUsPerCycle: (cpu.user + cpu.system) / count,
		rssBefore: beforeMem.rss,
		rssAfter: afterMem.rss,
		heapBefore: beforeMem.heapUsed,
		heapAfter: afterMem.heapUsed,
	});
}
await sdk.shutdown();
await sql.close();
redis.close();
console.log(JSON.stringify({ type: "micro", results }));
