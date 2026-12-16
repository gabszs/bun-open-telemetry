import { readFile } from "node:fs/promises";
import { z } from "zod";

import { fixtureSchema, workloadSchema } from "./schemas";
const config = z
	.object({
		WORKLOAD: workloadSchema.default("crud"),
		CONCURRENCY: z.coerce.number().int().positive().default(4),
		DURATION_SECONDS: z.coerce.number().positive().default(20),
	})
	.parse(process.env);
const fixtures = z
	.array(fixtureSchema)
	.min(1)
	.parse(JSON.parse(await readFile("/artifacts/fixtures.json", "utf8")));
const base = "http://api:5051",
	origin = "http://capacity.local";
const item = z.object({ id: z.string().uuid(), title: z.string() });
const authenticated = z.object({
	user: z.object({ id: z.string().uuid() }),
	session: z.object({ id: z.string() }),
});
const latencies: number[] = [],
	cycleLatencies: number[] = [],
	errorExamples: string[] = [];
const endpoints = new Map<string, { latencies: number[]; errors: number }>();
let errors = 0,
	completed = 0,
	cycles = 0,
	cycleErrors = 0;
function cookies(response: Response) {
	return response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.filter(Boolean)
		.join("; ");
}
async function request(
	label: string,
	path: string,
	method: string,
	cookie: string,
	body: unknown,
	expected: number,
): Promise<{ value: unknown; cookie: string }> {
	const start = performance.now();
	let failed = false;
	try {
		const response = await fetch(base + path, {
			method,
			headers: { origin, cookie, "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(10000),
		});
		const text = await response.text();
		if (response.status !== expected)
			throw new Error(`${label}: ${response.status} ${text.slice(0, 300)}`);
		return { value: text ? JSON.parse(text) : null, cookie: cookies(response) };
	} catch (error) {
		failed = true;
		errors += 1;
		if (errorExamples.length < 10)
			errorExamples.push(`${label} at ${new Date().toISOString()}: ${String(error)}`);
		throw error;
	} finally {
		const elapsed = performance.now() - start;
		latencies.push(elapsed);
		completed += 1;
		const entry = endpoints.get(label) ?? { latencies: [], errors: 0 };
		entry.latencies.push(elapsed);
		if (failed) entry.errors += 1;
		endpoints.set(label, entry);
	}
}
const started = performance.now(),
	deadline = started + config.DURATION_SECONDS * 1000;
await Promise.all(
	Array.from({ length: config.CONCURRENCY }, async (_, worker) => {
		const fixture = fixtures[worker % fixtures.length];
		if (!fixture) throw new Error("Missing user fixture");
		let iteration = 0;
		while (performance.now() < deadline) {
			const cycleStart = performance.now();
			try {
				if (config.WORKLOAD === "session") {
					if (iteration % 5 === 0)
						z.object({ id: z.string().uuid() }).parse(
							(
								await request(
									"profile.read",
									"/orpc-openapi/profile",
									"GET",
									fixture.cookie,
									undefined,
									200,
								)
							).value,
						);
					else
						authenticated.parse(
							(
								await request(
									"auth.session",
									"/v1/auth/get-session",
									"GET",
									fixture.cookie,
									undefined,
									200,
								)
							).value,
						);
				} else if (config.WORKLOAD === "crud") {
					authenticated.parse(
						(
							await request(
								"auth.session",
								"/v1/auth/get-session",
								"GET",
								fixture.cookie,
								undefined,
								200,
							)
						).value,
					);
					const created = item.parse(
						(
							await request(
								"session.create",
								"/v1/sessions",
								"POST",
								fixture.cookie,
								{ feature: "assistant", title: `Capacity ${crypto.randomUUID()}` },
								201,
							)
						).value,
					);
					item.parse(
						(
							await request(
								"session.read",
								`/v1/sessions/${created.id}`,
								"GET",
								fixture.cookie,
								undefined,
								200,
							)
						).value,
					);
					const renamed = item.parse(
						(
							await request(
								"session.update",
								`/v1/sessions/${created.id}`,
								"PATCH",
								fixture.cookie,
								{ title: "Capacity updated" },
								200,
							)
						).value,
					);
					if (renamed.title !== "Capacity updated")
						throw new Error("Update was not persisted");
					const reloaded = item.parse(
						(
							await request(
								"session.read",
								`/v1/sessions/${created.id}`,
								"GET",
								fixture.cookie,
								undefined,
								200,
							)
						).value,
					);
					if (reloaded.title !== renamed.title) throw new Error("Reload mismatch");
					z.array(item).parse(
						(
							await request(
								"session.list",
								"/v1/sessions",
								"QUERY",
								fixture.cookie,
								{
									feature: "assistant",
									page: 1,
									page_size: 20,
									ordering: "-created_at",
								},
								200,
							)
						).value,
					);
					await request(
						"session.delete",
						`/v1/sessions/${created.id}`,
						"DELETE",
						fixture.cookie,
						undefined,
						204,
					);
				} else {
					const signed = await request(
						"auth.login",
						"/v1/auth/sign-in/email",
						"POST",
						"",
						{ email: fixture.email, password: fixture.password },
						200,
					);
					if (!signed.cookie) throw new Error("Login returned no cookie");
					authenticated.parse(
						(
							await request(
								"auth.session",
								"/v1/auth/get-session",
								"GET",
								signed.cookie,
								undefined,
								200,
							)
						).value,
					);
					await request(
						"auth.logout",
						"/v1/auth/sign-out",
						"POST",
						signed.cookie,
						{},
						200,
					);
				}
				cycles += 1;
			} catch (error) {
				cycleErrors += 1;
				if (errorExamples.length < 10) errorExamples.push(`Cycle: ${String(error)}`);
			}
			cycleLatencies.push(performance.now() - cycleStart);
			iteration += 1;
		}
	}),
);
const elapsedSeconds = (performance.now() - started) / 1000;
function percentiles(values: number[]) {
	const sorted = values.toSorted((a, b) => a - b);
	const p = (fraction: number) =>
		sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
	return { p50: p(0.5), p95: p(0.95), p99: p(0.99) };
}
console.log(
	JSON.stringify({
		workload: config.WORKLOAD,
		concurrency: config.CONCURRENCY,
		elapsedSeconds,
		completed,
		errors,
		cycles,
		cycleErrors,
		requestsPerSecond: completed / elapsedSeconds,
		cyclesPerSecond: cycles / elapsedSeconds,
		latencyMs: percentiles(latencies),
		cycleLatencyMs: percentiles(cycleLatencies),
		endpoints: Object.fromEntries(
			[...endpoints].map(([name, entry]) => [
				name,
				{
					completed: entry.latencies.length,
					errors: entry.errors,
					...percentiles(entry.latencies),
				},
			]),
		),
		errorExamples,
	}),
);
