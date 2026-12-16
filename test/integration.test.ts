import { expect, test } from "bun:test";
import { z } from "zod";

const base = process.env.BASE_URL ?? "http://localhost:3100";
const item = z.object({ id: z.string(), name: z.string(), version: z.number() });
const cached = z.object({ item, cache: z.enum(["hit", "miss"]) });
async function request(path: string, method = "GET", body?: unknown) {
	return fetch(base + path, {
		method,
		headers: body ? { "content-type": "application/json" } : {},
		body: body ? JSON.stringify(body) : undefined,
	});
}

async function completedCollectorLines(path: string): Promise<string[]> {
	const text = await Bun.file(path).text();
	// The collector appends while tests read. Only the trailing unfinished record is deferred.
	return text
		.slice(0, text.lastIndexOf("\n") + 1)
		.split("\n")
		.filter(Boolean);
}
test("CRUD, cache miss/hit and invalidation use real services", async () => {
	const created = await request("/items", "POST", { name: "integration" });
	expect(created.status).toBe(201);
	expect(created.headers.get("otel-trace-id")).toMatch(/^[0-9a-f]{32}$/u);
	const value = item.parse(await created.json());
	expect(cached.parse(await (await request(`/items/${value.id}`)).json()).cache).toBe("miss");
	expect(cached.parse(await (await request(`/items/${value.id}`)).json()).cache).toBe("hit");
	const updated = item.parse(
		await (await request(`/items/${value.id}`, "PATCH", { name: "updated" })).json(),
	);
	expect(updated.version).toBe(2);
	const reloaded = cached.parse(await (await request(`/items/${value.id}`)).json());
	expect(reloaded.cache).toBe("miss");
	expect(reloaded.item.name).toBe("updated");
	expect((await request(`/items/${value.id}`, "DELETE")).status).toBe(204);
	expect((await request(`/items/${value.id}`)).status).toBe(404);
});
test("input validation", async () => {
	expect((await request("/items", "POST", { name: "" })).status).toBe(400);
});
test("S3 upload/download/delete preserve bytes", async () => {
	const key = crypto.randomUUID();
	const bytes = new Uint8Array(65_536).fill(73);
	expect((await fetch(`${base}/objects/${key}`, { method: "PUT", body: bytes })).ok).toBe(true);
	expect(new Uint8Array(await (await fetch(`${base}/objects/${key}`)).arrayBuffer())).toEqual(
		bytes,
	);
	expect((await fetch(`${base}/objects/${key}`, { method: "DELETE" })).status).toBe(204);
});
for (const name of ["pg", "cache", "s3", "fetch", "mixed", "cpu"]) {
	test(`${name} workload completes`, async () => {
		expect((await request(`/bench/${name}`, "POST")).status).toBe(200);
	});
}
test("SQL errors remain errors and logger emits", async () => {
	expect((await request("/errors/pg", "POST")).status).toBe(500);
	expect((await request("/logs", "POST")).status).toBe(200);
});

test("collector receives every instrumentation, correlated child spans, metrics and logs", async () => {
	expect((await request("/bench/mixed", "POST")).ok).toBe(true);
	expect((await request("/logs", "POST")).ok).toBe(true);
	await Bun.sleep(3500);
	const spanSchema = z.object({
		name: z.string(),
		traceId: z.string(),
		spanId: z.string(),
		parentSpanId: z.string().optional(),
		status: z.object({ code: z.number().optional() }).optional(),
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
	const traceLines = await completedCollectorLines("/artifacts/traces.jsonl");
	const scopes = traceLines.flatMap((line) =>
		traceSchema
			.parse(JSON.parse(line))
			.resourceSpans.flatMap((resource) => resource.scopeSpans),
	);
	for (const name of ["pg", "redis", "fetch", "s3"])
		expect(
			scopes.some(
				(scope) =>
					scope.scope.name === `@bun-open-telemetry/instrumentation-${name}` &&
					scope.spans.length > 0,
			),
		).toBe(true);
	const spans = scopes.flatMap((scope) =>
		scope.spans.map((span) => ({ ...span, scope: scope.scope.name })),
	);
	const server = spans.filter((span) => span.name === "POST /bench/mixed");
	expect(
		server.some((parent) =>
			["pg", "redis", "fetch", "s3"].every((name) =>
				spans.some(
					(span) =>
						span.traceId === parent.traceId &&
						span.scope === `@bun-open-telemetry/instrumentation-${name}` &&
						span.parentSpanId,
				),
			),
		),
	).toBe(true);
	expect(spans.some((span) => span.status?.code === 2)).toBe(true);
	const metricSchema = z.object({
		resourceMetrics: z.array(
			z.object({
				scopeMetrics: z.array(
					z.object({
						metrics: z.array(
							z.object({
								name: z.string(),
								gauge: z
									.object({
										dataPoints: z.array(
											z.object({
												asDouble: z.number().optional(),
												asInt: z.union([z.string(), z.number()]).optional(),
											}),
										),
									})
									.optional(),
							}),
						),
					}),
				),
			}),
		),
	});
	const metricLines = await completedCollectorLines("/artifacts/metrics.jsonl");
	const exportedMetrics = metricLines.flatMap((line) =>
		metricSchema
			.parse(JSON.parse(line))
			.resourceMetrics.flatMap((resource) =>
				resource.scopeMetrics.flatMap((scope) => scope.metrics),
			),
	);
	expect(
		exportedMetrics.some(
			(metric) =>
				metric.name === "node.runtime.heap.size" &&
				metric.gauge?.dataPoints.some(
					(point) => (point.asDouble ?? Number(point.asInt ?? 0)) > 0,
				),
		),
	).toBe(true);
	const logText = (await completedCollectorLines("/artifacts/logs.jsonl")).join("\n");
	expect(logText).toContain("example-log");
}, 15000);
