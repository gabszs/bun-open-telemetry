import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
const directory = "artifacts/cloud-better-auth";
const resultSchema = z.object({
	authEnabled: z.boolean(),
	traceId: z.string().regex(/^[a-f0-9]{32}$/u),
	startedAt: z.string(),
	endedAt: z.string(),
	steps: z
		.array(z.object({ path: z.string(), method: z.string(), status: z.number() }))
		.length(8),
});
const payload = z.object({
	trace: z.object({
		resourceSpans: z.array(
			z.object({
				scopeSpans: z.array(
					z.object({
						scope: z.object({ name: z.string() }),
						spans: z.array(
							z.object({
								traceId: z.string(),
								name: z.string(),
								status: z.object({ code: z.string().optional() }).optional(),
							}),
						),
					}),
				),
			}),
		),
	}),
});
const localPayload = z.looseObject({
	resourceSpans: z.array(
		z.looseObject({
			scopeSpans: z.array(
				z.looseObject({
					scope: z.looseObject({ name: z.string() }),
					spans: z.array(z.looseObject({ traceId: z.string() })),
				}),
			),
		}),
	),
});
const localBatches = (await readFile(`${directory}/traces.jsonl`, "utf8"))
	.trim()
	.split("\n")
	.map((line) => localPayload.parse(JSON.parse(line)));
const examples = [];
for (const variant of ["with", "without"]) {
	const result = resultSchema.parse(
		JSON.parse(await readFile(`${directory}/${variant}-better-auth.json`, "utf8")),
	);
	const cloud = payload.parse(
		JSON.parse(await readFile(`${directory}/${variant}-cloud-trace.json`, "utf8")),
	);
	const counts: Record<string, number> = {};
	for (const resource of cloud.trace.resourceSpans)
		for (const scope of resource.scopeSpans) {
			counts[scope.scope.name] = (counts[scope.scope.name] ?? 0) + scope.spans.length;
			for (const span of scope.spans) {
				const id = /^[a-f0-9]{32}$/u.test(span.traceId)
					? span.traceId
					: Buffer.from(span.traceId, "base64").toString("hex");
				if (id !== result.traceId || span.status?.code === "STATUS_CODE_ERROR")
					throw new Error(`Invalid span ${span.name}`);
			}
		}
	if (
		result.authEnabled !== (variant === "with") ||
		(variant === "with" ? (counts["better-auth"] ?? 0) < 1 : !!counts["better-auth"])
	)
		throw new Error("Better Auth instrumentation state differs from expected");
	const queryLog = await readFile(`${directory}/${variant}-cloud-query.log`, "utf8");
	const url = z
		.string()
		.url()
		.parse(queryLog.match(/https:\/\/delfia\.grafana\.net\/explore\?[^\s]+/u)?.[0]);
	const exported = {
		resourceSpans: localBatches.flatMap((batch) =>
			batch.resourceSpans.flatMap((resource) => {
				const scopeSpans = resource.scopeSpans
					.map((scope) => ({
						...scope,
						spans: scope.spans.filter((span) => span.traceId === result.traceId),
					}))
					.filter((scope) => scope.spans.length > 0);
				return scopeSpans.length ? [{ ...resource, scopeSpans }] : [];
			}),
		),
	};
	const localCount = exported.resourceSpans.reduce(
		(sum, resource) =>
			sum + resource.scopeSpans.reduce((total, scope) => total + scope.spans.length, 0),
		0,
	);
	if (localCount !== Object.values(counts).reduce((sum, count) => sum + count, 0))
		throw new Error("Local/cloud span counts differ");
	await writeFile(
		`${directory}/${variant}-better-auth.otlp.json`,
		JSON.stringify(exported, null, 2),
	);
	const shortFile = Bun.file(`${directory}/${variant}-short-url.json`);
	const shortUrl = (await shortFile.exists())
		? z.object({ url: z.string().url() }).parse(await shortFile.json()).url
		: undefined;
	examples.push({
		shortUrl,
		...result,
		counts,
		totalSpans: Object.values(counts).reduce((sum, count) => sum + count, 0),
		url,
	});
}
const [withAuth, withoutAuth] = examples;
if (!withAuth || !withoutAuth) throw new Error("Missing comparison");
for (const scope of [
	"@hono/otel",
	"@loglog/bun-instrumentation-pg",
	"@loglog/bun-instrumentation-redis",
	"@loglog/bun-instrumentation-fetch",
	"better-auth-comparison-driver",
]) {
	if (!withAuth.counts[scope] || withAuth.counts[scope] !== withoutAuth.counts[scope])
		throw new Error(`Different operation counts for ${scope}`);
}
await writeFile(
	`${directory}/cloud-evidence.json`,
	JSON.stringify(
		{
			context: "delfia",
			datasource: "grafanacloud-traces",
			collector: "https://collector.gabrielcarvalho.dev",
			verified: true,
			examples,
		},
		null,
		2,
	),
);
console.log(
	JSON.stringify(
		examples.map(({ authEnabled, traceId, totalSpans, counts }) => ({
			authEnabled,
			traceId,
			totalSpans,
			counts,
		})),
		null,
		2,
	),
);
