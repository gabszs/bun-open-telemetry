import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
const directory = "artifacts/wrappers/api";
const rows = z
	.array(
		z.object({
			phase: z.string(),
			cpus: z.number(),
			workload: z.string(),
			startedAt: z.string(),
			endedAt: z.string(),
			completed: z.number(),
			errors: z.number(),
			cycleErrors: z.number(),
			droppedSpans: z.number(),
		}),
	)
	.length(18)
	.parse(
		(await readFile(`${directory}/results.jsonl`, "utf8"))
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line)),
	);
const inspection = z
	.array(
		z.object({
			Config: z.object({ Cmd: z.array(z.string()), Env: z.array(z.string()) }),
			HostConfig: z.object({
				NanoCpus: z.number(),
				Memory: z.number(),
				MemorySwap: z.number(),
			}),
		}),
	)
	.length(1);
const dataPointSchema = z.object({
	timeUnixNano: z.string(),
	asDouble: z.number().optional(),
	asInt: z.string().optional(),
	attributes: z
		.array(
			z.object({ key: z.string(), value: z.object({ stringValue: z.string().optional() }) }),
		)
		.default([]),
});
const payload = z.object({
	resourceMetrics: z.array(
		z.object({
			scopeMetrics: z.array(
				z.object({
					scope: z.object({ name: z.string() }),
					metrics: z.array(
						z.object({
							name: z.string(),
							gauge: z.object({ dataPoints: z.array(dataPointSchema) }).optional(),
						}),
					),
				}),
			),
		}),
	),
});
const points = [];
for (const line of (await readFile(`${directory}/metrics.jsonl`, "utf8")).trim().split("\n"))
	for (const resource of payload.parse(JSON.parse(line)).resourceMetrics)
		for (const scope of resource.scopeMetrics) {
			if (!scope.scope.name.includes("bun-instrumentation-runtime")) continue;
			for (const metric of scope.metrics)
				for (const p of metric.gauge?.dataPoints ?? [])
					points.push({
						name: metric.name,
						timeMs: Number(BigInt(p.timeUnixNano) / 1000000n),
						timestamp: p.timeUnixNano,
						value: p.asDouble ?? Number(p.asInt),
						space: p.attributes.find((attribute) => attribute.key === "node.heap.space")
							?.value.stringValue,
					});
		}
const stats = z
	.array(z.object({ Name: z.string(), collectedAt: z.string(), CPUPerc: z.string() }))
	.parse(
		(await readFile("artifacts/wrappers/system-samples.jsonl", "utf8"))
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line)),
	);
const checks = [];
for (const row of rows) {
	if (row.errors || row.cycleErrors || row.droppedSpans || row.completed < 1)
		throw new Error("Unqualified API load result");
	const logs = await readFile(
		`${directory}/${row.phase}-${row.cpus}-${row.workload}.log`,
		"utf8",
	);
	if (/Dropped|queue.*full|failed to export|export.*failed|ECONNREFUSED|ETIMEDOUT/iu.test(logs))
		throw new Error(`API SDK/export diagnostics: ${row.phase}/${row.cpus}/${row.workload}`);
	const [container] = inspection.parse(
		JSON.parse(await readFile(`${directory}/${row.phase}-${row.cpus}-container.json`, "utf8")),
	);
	if (!container) throw new Error("Missing inspection");
	if (
		container.HostConfig.NanoCpus !== row.cpus * 1e9 ||
		container.HostConfig.Memory !== row.cpus * 1073741824 ||
		container.HostConfig.MemorySwap !== container.HostConfig.Memory
	)
		throw new Error("Incorrect resource budget");
	if (
		container.Config.Cmd.some(
			(arg) => arg.includes("--cpu-prof") || arg.includes("--heap-prof"),
		)
	)
		throw new Error("Unexpected Bun profiling");
	const env = Object.fromEntries(
		container.Config.Env.map((entry) => {
			const at = entry.indexOf("=");
			return [entry.slice(0, at), entry.slice(at + 1)];
		}),
	);
	const expected: Record<string, string> = {
		OTEL_TRACES_SAMPLER: "always_on",
		OTEL_METRIC_EXPORT_INTERVAL: "60000",
		OTEL_INSTRUMENTATION_RUNTIME_COLLECT_JSC_HEAP: "true",
		OTEL_INSTRUMENTATION_RUNTIME_COLLECT_HEAP_SPACES: "true",
		OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED: "true",
		OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT: String(row.phase !== "after-lean"),
		OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT: String(row.phase !== "after-lean"),
	};
	for (const [key, value] of Object.entries(expected))
		if (env[key] !== value) throw new Error(`Wrong env ${row.phase}/${key}`);
	const start = Date.parse(row.startedAt);
	const end = Date.parse(row.endedAt);
	const window = points.filter((p) => p.timeMs >= start && p.timeMs <= end);
	const heap = window.filter((p) => p.name === "node.runtime.heap.size");
	const spaces = window.filter((p) => p.name === "node.runtime.heap.space.used");
	if (
		!heap.length ||
		heap.some((p) => p.value <= 0) ||
		heap.some(
			(h) =>
				!spaces.some(
					(p) =>
						p.timestamp === h.timestamp &&
						p.space === "old_space" &&
						p.value === h.value,
				),
		)
	)
		throw new Error(
			`No matching real JSC heap collection for ${row.phase}/${row.cpus}/${row.workload}`,
		);
	const observer = stats.filter(
		(stat) =>
			stat.Name === "otel-bun-lab-profiler-1" &&
			Date.parse(stat.collectedAt) >= start &&
			Date.parse(stat.collectedAt) <= end,
	);
	if (observer.length) throw new Error("eBPF observer remained active during actual API test");
	const observerSamples = stats.filter(
		(stat) =>
			stat.Name === "loglog-capacity-api-1" &&
			Date.parse(stat.collectedAt) >= start &&
			Date.parse(stat.collectedAt) <= end,
	).length;
	if (!observerSamples) throw new Error("No system-monitor coverage for actual API window");
	checks.push({
		phase: row.phase,
		cpus: row.cpus,
		workload: row.workload,
		requests: row.completed,
		heapCollections: heap.length,
		observerSamples,
		matchingJscHeapCompatibilitySpace: true,
		ebpfOff: true,
		profilingOff: true,
		envVerified: true,
	});
}
if (new Set(rows.map((row) => `${row.phase}/${row.cpus}/${row.workload}`)).size !== 18)
	throw new Error("Missing distinct API cases");
const cadenceChecks = [];
for (const key of new Set(rows.map((row) => `${row.phase}/${row.cpus}`))) {
	const group = rows.filter((row) => `${row.phase}/${row.cpus}` === key);
	const first = group[0];
	const last = group.at(-1);
	if (!first || !last) throw new Error("Missing API process group");
	const start = Date.parse(first.startedAt);
	const end = Date.parse(last.endedAt);
	const timestamps = [
		...new Set(
			points
				.filter(
					(point) =>
						point.name === "node.runtime.heap.size" &&
						point.timeMs >= start &&
						point.timeMs <= end,
				)
				.map((sample) => sample.timeMs),
		),
	].toSorted((a, b) => a - b);
	const intervalsMs = timestamps
		.slice(1)
		.map((time, index) => time - (timestamps[index] ?? time));
	if (timestamps.length < 3 || intervalsMs.some((interval) => Math.abs(interval - 60000) > 5000))
		throw new Error(`Heap cadence differs from 60 seconds: ${key}/${intervalsMs.join(",")}`);
	cadenceChecks.push({ key, timestamps, intervalsMs });
}
await writeFile(
	`${directory}/verification.json`,
	JSON.stringify({ passed: true, checks, cadenceChecks }, null, 2),
);
console.log(
	`Verified ${checks.length} API cases, actual resource/env settings, heap cadence and no profiler`,
);
