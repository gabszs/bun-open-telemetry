import { mkdir, readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
const root = process.cwd();
const directory = "artifacts/wrappers/quality";
await mkdir(directory, { recursive: true });
const value = z.record(z.string(), z.unknown());
const payload = z.object({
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
							kind: z.number(),
							attributes: z.array(z.object({ key: z.string(), value })).default([]),
							status: z.object({ code: z.number().optional() }).optional(),
						}),
					),
				}),
			),
		}),
	),
});
const cases = [
	{ name: "before", image: "otel-bun-wrappers:before", statement: true, lua: true },
	{ name: "after-full", image: "otel-bun-wrappers:after", statement: true, lua: true },
	{ name: "after-lean", image: "otel-bun-wrappers:after", statement: false, lua: false },
];
const rows = [];
for (const phase of cases) {
	const path = `${root}/${directory}/${phase.name}`;
	await mkdir(path, { recursive: true });
	const env = {
		...process.env,
		COMPOSE_FILE: `${root}/compose.yaml:${root}/test/benchmark/wrappers/compose.yaml:${root}/test/benchmark/wrappers/quality.yaml`,
		WRAPPERS_IMAGE: phase.image,
		WRAPPERS_ARTIFACTS: path,
		REDIS_STATEMENT: String(phase.statement),
		REDIS_LUA: String(phase.lua),
		OTEL_TRACES_SAMPLER: "always_on",
	};
	async function command(args: string[]) {
		const child = Bun.spawn(["docker", "compose", ...args], {
			env,
			stdout: "pipe",
			stderr: "pipe",
		});
		const [out, err, code] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);
		if (code) throw new Error(out + err);
		return out + err;
	}
	await command(["up", "-d", "--no-build", "--force-recreate", "collector", "server"]);
	let healthy = false;
	for (let attempt = 0; attempt < 120; attempt++) {
		try {
			if ((await fetch("http://127.0.0.1:3100/health")).ok) {
				healthy = true;
				break;
			}
		} catch {}
		await Bun.sleep(250);
	}
	if (!healthy) throw new Error("Proof API unavailable");
	const response = await fetch("http://127.0.0.1:3100/bench/mixed", {
		method: "POST",
		headers: { "user-agent": "wrapper-quality-proof" },
		signal: AbortSignal.timeout(30000),
	});
	if (!response.ok || !z.object({ ok: z.boolean() }).parse(await response.json()).ok)
		throw new Error("Mixed operation failed");
	const traceId = z
		.string()
		.regex(/^[a-f0-9]{32}$/u)
		.parse(response.headers.get("otel-trace-id"));
	await command(["stop", "server", "collector"]);
	const scopes: Record<string, number> = {};
	const operations = [];
	for (const line of (await readFile(`${path}/traces.jsonl`, "utf8")).trim().split("\n"))
		for (const resource of payload.parse(JSON.parse(line)).resourceSpans)
			for (const scope of resource.scopeSpans)
				for (const span of scope.spans) {
					if (span.traceId !== traceId) continue;
					if (span.status?.code === 2)
						throw new Error("Unexpected error in quality trace");
					scopes[scope.scope.name] = (scopes[scope.scope.name] ?? 0) + 1;
					const attributes = Object.fromEntries(
						span.attributes.map((attribute) => [attribute.key, attribute.value]),
					);
					// UUID item/object identifiers change per real run. Normalize only those identifiers.
					const normalized = z
						.record(z.string(), value)
						.parse(
							JSON.parse(
								JSON.stringify(attributes).replace(
									/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gu,
									"<uuid>",
								),
							),
						);
					operations.push({
						scope: scope.scope.name,
						name: span.name,
						kind: span.kind,
						attributes: normalized,
					});
				}
	operations.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
	const row = { phase: phase.name, traceId, scopes, operations };
	rows.push(row);
	await writeFile(`${path}/proof.json`, JSON.stringify(row, null, 2));
}
const [before, full, lean] = rows;
if (!before || !full || !lean) throw new Error("Incomplete quality proof");
const stable = (data: Record<string, number>) => JSON.stringify(Object.entries(data).toSorted());
if (JSON.stringify(before.scopes) !== JSON.stringify(full.scopes)) {
	if (stable(before.scopes) !== stable(full.scopes))
		throw new Error("Default span counts changed");
}
if (JSON.stringify(before.operations) !== JSON.stringify(full.operations))
	throw new Error("Default operation attributes changed");
const withoutDetail = (operations: typeof before.operations) =>
	operations
		.map((operation) => {
			const attributes = z.record(z.string(), value).parse(operation.attributes);
			if (operation.scope.endsWith("bun-instrumentation-redis")) {
				delete attributes["db.query.text"];
				delete attributes["db.stored_procedure.name"];
			}
			return { ...operation, attributes };
		})
		.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
if (
	JSON.stringify(withoutDetail(full.operations)) !==
	JSON.stringify(withoutDetail(lean.operations))
)
	throw new Error("Lean mode altered core attributes/operations");
await writeFile(
	`${directory}/verified.json`,
	JSON.stringify(
		{ passed: true, defaultAttributesPreserved: true, leanOnlyRemovesRedisDetail: true, rows },
		null,
		2,
	),
);
console.log(
	"Default attributes and all core lean-mode attributes verified against real mixed traces",
);
