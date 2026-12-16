import { readFile, writeFile, mkdir } from "node:fs/promises";
import { z } from "zod";
const directory = "artifacts/cloud-better-auth-routes";
const routeSchema = z.object({
	label: z.string(),
	path: z.string(),
	method: z.string(),
	status: z.number(),
	traceId: z.string().regex(/^[a-f0-9]{32}$/u),
	startedAt: z.string(),
	endedAt: z.string(),
});
const exampleSchema = z.object({
	authEnabled: z.boolean(),
	startedAt: z.string(),
	endedAt: z.string(),
	routes: z.array(routeSchema).length(8),
});
const cloudSchema = z.object({
	trace: z.object({
		resourceSpans: z.array(
			z.object({
				scopeSpans: z.array(
					z.object({
						scope: z.object({ name: z.string() }),
						spans: z.array(
							z.object({
								traceId: z.string(),
								spanId: z.string(),
								parentSpanId: z.string().optional(),
								name: z.string(),
								kind: z.string(),
								status: z.object({ code: z.string().optional() }).optional(),
							}),
						),
					}),
				),
			}),
		),
	}),
});
await mkdir(`${directory}/cloud`, { recursive: true });
const examples = await Promise.all(
	["with", "without"].map(async (variant) => ({
		variant,
		...exampleSchema.parse(
			JSON.parse(await readFile(`${directory}/${variant}-routes.json`, "utf8")),
		),
	})),
);
const evidence = [];
for (const example of examples) {
	if (example.authEnabled !== (example.variant === "with")) throw new Error("Wrong auth variant");
	if (new Set(example.routes.map((route) => route.traceId)).size !== 8)
		throw new Error("Traces are not independent");
	for (let index = 0; index < example.routes.length; index += 4) {
		const batch = example.routes.slice(index, index + 4);
		const results = await Promise.all(
			batch.map(async (route) => {
				const from = new Date(Date.parse(route.startedAt) - 120000).toISOString();
				const to = new Date(Date.parse(route.endedAt) + 120000).toISOString();
				let stdout = "";
				let stderr = "";
				let code = 1;
				for (let attempt = 0; attempt < 3; attempt++) {
					const child = Bun.spawn(
						[
							"gcx",
							"traces",
							"get",
							route.traceId,
							"--context",
							"delfia",
							"-d",
							"grafanacloud-traces",
							"--from",
							from,
							"--to",
							to,
							"--share-link",
							"-o",
							"json",
						],
						{ stdout: "pipe", stderr: "pipe" },
					);
					[stdout, stderr, code] = await Promise.all([
						new Response(child.stdout).text(),
						new Response(child.stderr).text(),
						child.exited,
					]);
					if (code === 0) break;
					if (attempt < 2) await Bun.sleep(1500);
				}
				const prefix = `${directory}/cloud/${example.variant}-${route.label}`;
				await writeFile(`${prefix}.json`, stdout);
				await writeFile(`${prefix}.log`, stderr);
				if (code !== 0)
					throw new Error(`Tempo lookup failed for ${route.traceId}: ${stderr}`);
				const cloud = cloudSchema.parse(JSON.parse(stdout));
				const counts: Record<string, number> = {};
				const servers = [];
				for (const resource of cloud.trace.resourceSpans)
					for (const scope of resource.scopeSpans) {
						counts[scope.scope.name] =
							(counts[scope.scope.name] ?? 0) + scope.spans.length;
						for (const span of scope.spans) {
							const id = /^[a-f0-9]{32}$/u.test(span.traceId)
								? span.traceId
								: Buffer.from(span.traceId, "base64").toString("hex");
							if (id !== route.traceId || span.status?.code === "STATUS_CODE_ERROR")
								throw new Error(`Invalid span ${span.name}`);
							if (span.kind === "SPAN_KIND_SERVER") servers.push(span);
						}
					}
				if (
					servers.length !== 1 ||
					servers[0]?.parentSpanId ||
					counts["better-auth-comparison-driver"]
				)
					throw new Error(`Expected a standalone HTTP server root for ${route.label}`);
				if (
					example.authEnabled ? (counts["better-auth"] ?? 0) < 1 : !!counts["better-auth"]
				)
					throw new Error(`Wrong Better Auth spans for ${route.label}`);
				const url = z
					.string()
					.url()
					.parse(stderr.match(/https:\/\/delfia\.grafana\.net\/explore\?[^\s]+/u)?.[0]);
				const relative = new URL(url);
				const requestPath = `${prefix}-short-request.json`;
				await writeFile(
					requestPath,
					JSON.stringify({ path: relative.pathname.slice(1) + relative.search }),
				);
				return {
					...route,
					authEnabled: example.authEnabled,
					variant: example.variant,
					counts,
					totalSpans: Object.values(counts).reduce((sum, n) => sum + n, 0),
					url,
					shortRequest: requestPath,
				};
			}),
		);
		evidence.push(...results);
	}
}
if (new Set(evidence.map((route) => route.traceId)).size !== 16)
	throw new Error("Trace IDs overlap across variants");
for (const withAuth of evidence.filter((route) => route.authEnabled)) {
	const without = evidence.find((route) => !route.authEnabled && route.label === withAuth.label);
	if (!without) throw new Error("Missing paired route");
	for (const scope of [
		"@hono/otel",
		"@loglog/bun-instrumentation-pg",
		"@loglog/bun-instrumentation-redis",
		"@loglog/bun-instrumentation-fetch",
	]) {
		if ((withAuth.counts[scope] ?? 0) !== (without.counts[scope] ?? 0))
			throw new Error(`Different native operations in ${withAuth.label}: ${scope}`);
	}
}
await writeFile(
	`${directory}/cloud-evidence.json`,
	JSON.stringify(
		{ verified: true, context: "delfia", datasource: "grafanacloud-traces", routes: evidence },
		null,
		2,
	),
);
console.log(
	JSON.stringify(
		evidence.map(({ label, authEnabled, traceId, totalSpans }) => ({
			label,
			authEnabled,
			traceId,
			totalSpans,
		})),
		null,
		2,
	),
);
