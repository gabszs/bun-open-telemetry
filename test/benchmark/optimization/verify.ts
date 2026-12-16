import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
const dir = "artifacts/optimization";
const rows = z
	.array(
		z.object({
			variant: z.string(),
			workload: z.string(),
			startedAt: z.string(),
			endedAt: z.string(),
			errors: z.number(),
			cycleErrors: z.number(),
			droppedSpans: z.number(),
		}),
	)
	.parse(
		(await readFile(`${dir}/results.jsonl`, "utf8"))
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line)),
	);
const point = z.object({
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
							gauge: z.object({ dataPoints: z.array(point) }).optional(),
						}),
					),
				}),
			),
		}),
	),
});
const points = [];
for (const line of (await readFile(`${dir}/metrics.jsonl`, "utf8")).trim().split("\n")) {
	for (const resource of payload.parse(JSON.parse(line)).resourceMetrics)
		for (const scope of resource.scopeMetrics)
			for (const metric of scope.metrics) {
				if (!scope.scope.name.includes("bun-instrumentation-runtime")) continue;
				for (const p of metric.gauge?.dataPoints ?? [])
					points.push({
						name: metric.name,
						at: Number(BigInt(p.timeUnixNano) / 1000000n),
						timestamp: p.timeUnixNano,
						value: p.asDouble ?? Number(p.asInt),
						space: p.attributes.find((a) => a.key === "node.heap.space")?.value
							.stringValue,
					});
			}
}
const containers = [];
for (const variant of new Set(rows.map((row) => row.variant))) {
	const schema = z
		.array(
			z.object({
				Config: z.object({ Env: z.array(z.string()) }),
				HostConfig: z.object({ NanoCpus: z.number(), Memory: z.number() }),
			}),
		)
		.length(1);
	const [container] = schema.parse(
		JSON.parse(await readFile(`${dir}/${variant}-container.json`, "utf8")),
	);
	if (!container) throw new Error("Missing container");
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
		OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED: String(variant !== "optimized-auth-off"),
		OTEL_TRACES_EXPORTER: "otlp",
		OTEL_METRICS_EXPORTER: "otlp",
	};
	for (const [key, value] of Object.entries(expected))
		if (env[key] !== value) throw new Error(`Invalid ${variant} env ${key}`);
	if (container.HostConfig.NanoCpus !== 1e9 || container.HostConfig.Memory !== 1073741824)
		throw new Error("Incorrect API limits");
	containers.push({ variant, cpus: 1, memoryGiB: 1, settings: expected });
}
const checks = [];
for (const row of rows) {
	const window = points.filter(
		(p) => p.at >= Date.parse(row.startedAt) && p.at <= Date.parse(row.endedAt),
	);
	const heap = window.filter((p) => p.name === "node.runtime.heap.size");
	const spaces = window.filter((p) => p.name === "node.runtime.heap.space.used");
	const optimized = row.variant !== "before";
	const shared = heap.every((h) =>
		spaces.some(
			(s) => s.timestamp === h.timestamp && s.space === "old_space" && s.value === h.value,
		),
	);
	const check = {
		variant: row.variant,
		workload: row.workload,
		collections: heap.length,
		positiveHeap: heap.length > 0 && heap.every((h) => h.value > 0),
		spaces: [...new Set(spaces.map((s) => s.space))],
		sharedExactSnapshot: shared,
		errors: row.errors,
		cycleErrors: row.cycleErrors,
		droppedSpans: row.droppedSpans,
	};
	if (
		!check.positiveHeap ||
		row.errors ||
		row.cycleErrors ||
		row.droppedSpans ||
		(optimized && (!shared || check.spaces.length !== 1 || check.spaces[0] !== "old_space"))
	)
		throw new Error(JSON.stringify(check));
	checks.push(check);
}
if (rows.length !== 6) throw new Error(`Expected six cases, got ${rows.length}`);
await writeFile(
	`${dir}/verification.json`,
	JSON.stringify({ passed: true, containers, checks }, null, 2),
);
console.log(JSON.stringify(checks, null, 2));
