import { context, propagation, trace, SpanStatusCode } from "@opentelemetry/api";
import { createTelemetry } from "@otel-bun/telemetry";
import { telemetryEnvSchema } from "@otel-bun/telemetry/env";
import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";

import { fixtureSchema } from "../capacity/schemas";
const authEnabled = z.enum(["true", "false"]).parse(process.env.AUTH_SPANS);
const fixtures = z
	.array(fixtureSchema)
	.min(1)
	.parse(JSON.parse(await readFile("/artifacts/fixtures.json", "utf8")));
const fixture = fixtureSchema.parse(fixtures[0]);
for (const name of ["PG", "REDIS", "FETCH", "S3", "HTTP", "RUNTIME", "HOST"])
	process.env[`OTEL_INSTRUMENTATION_${name}_ENABLED`] = "false";
process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "http://collector:4318";
process.env.OTEL_EXPORTER_OTLP_PROTOCOL = "http/protobuf";
process.env.OTEL_TRACES_EXPORTER = "otlp";
process.env.OTEL_TRACES_SAMPLER = "always_on";
process.env.OTEL_METRICS_EXPORTER = "none";
process.env.OTEL_LOGS_EXPORTER = "none";
process.env.OTEL_NODE_RESOURCE_DETECTORS = "env";
process.env.OTEL_RESOURCE_ATTRIBUTES = `deployment.environment.name=lab,comparison.better_auth.enabled=${authEnabled}`;
const sdk = createTelemetry(
	telemetryEnvSchema("loglog-better-auth-example-driver").parse(process.env),
);
sdk.start();
const steps: { path: string; method: string; status: number }[] = [];
let expectedTraceId: string | undefined;
async function request(
	path: string,
	method = "GET",
	body?: unknown,
	expected = 200,
): Promise<unknown> {
	const carrier: Record<string, string> = {};
	propagation.inject(context.active(), carrier);
	const response = await fetch(`http://api:5051${path}`, {
		method,
		headers: {
			...carrier,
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
	if (expectedTraceId && response.headers.get("otel-trace-id") !== expectedTraceId)
		throw new Error("Server did not join the comparison trace");
	if (expectedTraceId) steps.push({ path, method, status: response.status });
	return text ? JSON.parse(text) : null;
}
// Exercise the real auth path before the comparison: Better Auth lazily loads its OTel API.
await request("/v1/auth/get-session");
await request("/orpc-openapi/profile");
const startedAt = new Date().toISOString();
const result = await trace
	.getTracer("better-auth-comparison-driver")
	.startActiveSpan(
		`auth and CRUD - Better Auth spans ${authEnabled === "true" ? "ON" : "OFF"}`,
		async (span) => {
			expectedTraceId = span.spanContext().traceId;
			span.setAttribute("comparison.better_auth.enabled", authEnabled === "true");
			span.setAttribute(
				"comparison.description",
				"Real authentication, protected oRPC, SQL, Redis, CRUD and agent deletion; only Better Auth internal spans differ",
			);
			try {
				z.object({
					user: z.object({ id: z.string() }),
					session: z.object({ id: z.string() }),
				}).parse(await request("/v1/auth/get-session"));
				z.object({ id: z.string() }).parse(await request("/orpc-openapi/profile"));
				const item = z.object({ id: z.string().uuid(), title: z.string() });
				const created = item.parse(
					await request(
						"/v1/sessions",
						"POST",
						{ feature: "assistant", title: "Grafana trace comparison" },
						201,
					),
				);
				item.parse(await request(`/v1/sessions/${created.id}`));
				const updated = item.parse(
					await request(`/v1/sessions/${created.id}`, "PATCH", {
						title: "Grafana trace comparison updated",
					}),
				);
				const reloaded = item.parse(await request(`/v1/sessions/${created.id}`));
				if (
					updated.title !== "Grafana trace comparison updated" ||
					reloaded.title !== updated.title
				)
					throw new Error("Read-after-write verification failed");
				z.array(item).parse(
					await request("/v1/sessions", "QUERY", {
						feature: "assistant",
						page: 1,
						page_size: 20,
						ordering: "-created_at",
					}),
				);
				await request(`/v1/sessions/${created.id}`, "DELETE", undefined, 204);
				span.setAttribute("comparison.http.requests", steps.length);
				span.setStatus({ code: SpanStatusCode.OK });
				return {
					authEnabled: authEnabled === "true",
					traceId: expectedTraceId,
					startedAt,
					endedAt: new Date().toISOString(),
					steps,
				};
			} catch (error) {
				span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
				throw error;
			} finally {
				span.end();
			}
		},
	);
await sdk.shutdown();
await writeFile(
	`/artifacts/${authEnabled === "true" ? "with" : "without"}-better-auth.json`,
	JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
