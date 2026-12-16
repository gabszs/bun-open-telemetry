import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";

import { fixtureSchema } from "../capacity/schemas";
const authEnabled = z.enum(["true", "false"]).parse(process.env.AUTH_SPANS) === "true";
const fixtures = z
	.array(fixtureSchema)
	.min(1)
	.parse(JSON.parse(await readFile("/artifacts/fixtures.json", "utf8")));
const fixture = fixtureSchema.parse(fixtures[0]);
const routes: {
	label: string;
	path: string;
	method: string;
	status: number;
	traceId: string;
	startedAt: string;
	endedAt: string;
}[] = [];
let capture = false;
async function request(
	label: string,
	path: string,
	method = "GET",
	body?: unknown,
	expected = 200,
): Promise<unknown> {
	const startedAt = new Date().toISOString();
	// No tracing SDK or traceparent in the driver: each HTTP request starts its own server trace.
	const response = await fetch(`http://api:5051${path}`, {
		method,
		headers: {
			origin: "http://capacity.local",
			cookie: fixture.cookie,
			"content-type": "application/json",
		},
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.timeout(30000),
	});
	const text = await response.text();
	if (response.status !== expected)
		throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 200)}`);
	const traceId = z
		.string()
		.regex(/^[a-f0-9]{32}$/u)
		.parse(response.headers.get("otel-trace-id"));
	if (capture)
		routes.push({
			label,
			path,
			method,
			status: response.status,
			traceId,
			startedAt,
			endedAt: new Date().toISOString(),
		});
	return text ? JSON.parse(text) : null;
}
await request("warmup.auth", "/v1/auth/get-session");
await request("warmup.profile", "/orpc-openapi/profile");
capture = true;
const startedAt = new Date().toISOString();
z.object({ user: z.object({ id: z.string() }), session: z.object({ id: z.string() }) }).parse(
	await request("auth.session", "/v1/auth/get-session"),
);
z.object({ id: z.string() }).parse(await request("profile.read", "/orpc-openapi/profile"));
const item = z.object({ id: z.string().uuid(), title: z.string() });
const created = item.parse(
	await request(
		"session.create",
		"/v1/sessions",
		"POST",
		{ feature: "assistant", title: "Independent route trace" },
		201,
	),
);
item.parse(await request("session.read", `/v1/sessions/${created.id}`));
const updated = item.parse(
	await request("session.update", `/v1/sessions/${created.id}`, "PATCH", {
		title: "Independent route trace updated",
	}),
);
const reloaded = item.parse(
	await request("session.read-after-update", `/v1/sessions/${created.id}`),
);
if (updated.title !== "Independent route trace updated" || updated.title !== reloaded.title)
	throw new Error("Read-after-write verification failed");
z.array(item).parse(
	await request("session.list", "/v1/sessions", "QUERY", {
		feature: "assistant",
		page: 1,
		page_size: 20,
		ordering: "-created_at",
	}),
);
await request("session.delete", `/v1/sessions/${created.id}`, "DELETE", undefined, 204);
if (routes.length !== 8 || new Set(routes.map((route) => route.traceId)).size !== 8)
	throw new Error("Requests did not generate independent traces");
const result = { authEnabled, startedAt, endedAt: new Date().toISOString(), routes };
await writeFile(
	`/artifacts/${authEnabled ? "with" : "without"}-routes.json`,
	JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
