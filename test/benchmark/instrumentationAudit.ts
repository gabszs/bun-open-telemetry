import { readFile, writeFile } from "node:fs/promises";
import { getHeapSpaceStatistics } from "node:v8";
import { z } from "zod";
const cpuSchema = z.object({
	nodes: z.array(
		z.object({
			id: z.number(),
			callFrame: z.object({
				functionName: z.string(),
				url: z.string(),
				lineNumber: z.number(),
			}),
			children: z.array(z.number()).optional(),
		}),
	),
	samples: z.array(z.number()),
});
const spanSchema = z.object({
	spanId: z.string(),
	parentSpanId: z.string().optional(),
	traceId: z.string(),
	name: z.string(),
	kind: z.number(),
});
const traceSchema = z.object({
	resourceSpans: z.array(
		z.object({
			scopeSpans: z.array(
				z.object({ scope: z.object({ name: z.string() }), spans: z.array(spanSchema) }),
			),
		}),
	),
});
const spans = new Map<string, z.infer<typeof spanSchema> & { scope: string }>();
for (const line of (await readFile("artifacts/capacity-loglog/proof-traces.jsonl", "utf8"))
	.trim()
	.split("\n"))
	for (const resource of traceSchema.parse(JSON.parse(line)).resourceSpans)
		for (const scope of resource.scopeSpans)
			for (const span of scope.spans)
				spans.set(span.spanId, { ...span, scope: scope.scope.name });
const scopeCounts: Record<string, number> = {},
	nestedSameScopeName: Record<string, number> = {};
for (const span of spans.values()) {
	scopeCounts[span.scope] = (scopeCounts[span.scope] ?? 0) + 1;
	const parent = spans.get(span.parentSpanId ?? "");
	if (parent && parent.scope === span.scope && parent.name === span.name) {
		const key = `${span.scope}: ${span.name}`;
		nestedSameScopeName[key] = (nestedSameScopeName[key] ?? 0) + 1;
	}
}
const proof = z
	.object({ cycles: z.number().positive(), completed: z.number().positive(), errors: z.number() })
	.parse(JSON.parse(await readFile("artifacts/capacity-loglog/proof-load.json", "utf8")));
const profiles = [];
const metadata = new Set([
	"getClientAttributes",
	"getClientConnectionAttributes",
	"extractDatabaseName",
	"parseNormalizedOperationName",
	"sanitizeUrl",
	"parseTargetRequest",
	"formatSafeRedisArgs",
	"_wrapQuery",
]);
for (const name of ["baseline", "sdk", "pg", "redis", "s3", "fetch", "runtime", "all"]) {
	const profile = cpuSchema.parse(
		JSON.parse(await readFile(`artifacts/profiles/${name}.cpuprofile`, "utf8")),
	);
	const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
	const parents = new Map<number, number>();
	for (const node of profile.nodes)
		for (const child of node.children ?? []) parents.set(child, node.id);
	const counts: Record<string, number> = {};
	for (const sample of profile.samples) {
		const stack = [];
		let id: number | undefined = sample;
		const visited = new Set<number>();
		while (id !== undefined && !visited.has(id)) {
			visited.add(id);
			const node = nodes.get(id);
			if (!node) break;
			stack.push(node.callFrame);
			id = parents.get(id);
		}
		let category = "unclassified";
		if (stack.some((frame) => frame.functionName === "heapStats")) category = "heapStats";
		else if (
			stack.some((frame) =>
				/\/(@opentelemetry\/)?(otlp-transformer|otlp-exporter[^/]*|exporter-(trace|metrics|logs)-otlp[^/]*)\//u.test(
					frame.url,
				),
			)
		)
			category = "OTLP export/transform stack";
		else if (
			stack.some(
				(frame) =>
					frame.functionName === "startSpan" &&
					/\/sdk-trace(?:-base)?\//u.test(frame.url),
			)
		)
			category = "span creation stack";
		else if (
			stack.some(
				(frame) =>
					frame.functionName === "end" && /\/sdk-trace(?:-base)?\//u.test(frame.url),
			)
		)
			category = "span completion stack";
		else if (
			stack.some(
				(frame) =>
					frame.url.includes("bun-instrumentation-") && metadata.has(frame.functionName),
			)
		)
			category = "wrapper metadata/query-proxy stack";
		counts[category] = (counts[category] ?? 0) + 1;
	}
	profiles.push({
		name,
		samples: profile.samples.length,
		categories: Object.fromEntries(
			Object.entries(counts).map(([key, count]) => [
				key,
				{ samples: count, sharePercent: (100 * count) / profile.samples.length },
			]),
		),
	});
}
const result = {
	generatedAt: new Date().toISOString(),
	bunVersion: Bun.version,
	analysisHost: { platform: process.platform, arch: process.arch },
	heapSpaceImplementation: String(getHeapSpaceStatistics),
	traceProof: {
		flows: proof.cycles,
		externalRequests: proof.completed,
		spans: spans.size,
		spansPerFlow: spans.size / proof.cycles,
		spansPerExternalRequest: spans.size / proof.completed,
		scopeCounts,
		nestedSameScopeName,
	},
	profiles,
	interpretation:
		"Exclusive categories by priority: heapStats, export/transform, span creation, span completion, wrapper metadata/query-proxy, then unclassified. Shares describe captured JavaScript VM samples in earlier template diagnostic profiles (1-second metric interval); they are not shares of total process CPU, do not measure percentage saved by removing a component, and do not profile the real Loglog 60-second API workload. Async stacks/JIT inlining limit attribution. Context.with-inclusive stacks are deliberately not counted as pure overhead because they execute application work.",
};
await writeFile("artifacts/instrumentation-audit.json", JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
