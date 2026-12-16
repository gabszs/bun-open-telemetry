import {
	context,
	trace,
	SpanKind,
	SpanStatusCode,
	propagation,
	metrics,
	logs,
} from "@opentelemetry/api";
import { Hono } from "hono";
import { readFile } from "node:fs/promises";
import { z } from "zod";

import { settings } from "./env";
import { sdk } from "./otel";
import {
	initialize,
	createItem,
	readItem,
	updateItem,
	deleteItem,
	inputSchema,
	sql,
	redis,
	s3,
} from "./repository";
import { pgCycle, cacheCycle, s3Cycle, fetchCycle, mixedCycle, cpuCycle } from "./workloads";

await initialize();
const app = new Hono();
const tracer = trace.getTracer("@otel-bun/example-http");
const logger = logs.getLogger("@otel-bun/example-server");
const completed = metrics.getMeter("@otel-bun/example-server").createCounter("example.requests");
if (!settings.OTEL_SDK_DISABLED && settings.OTEL_INSTRUMENTATION_HTTP_ENABLED) {
	app.use("*", async (c, next) => {
		if (c.req.path.startsWith("/control") || c.req.path === "/health") return next();
		const parent = propagation.extract(context.active(), Object.fromEntries(c.req.raw.headers));
		return context.with(parent, () =>
			tracer.startActiveSpan(
				`${c.req.method} ${c.req.path}`,
				{ kind: SpanKind.SERVER },
				async (span) => {
					try {
						c.header(settings.OTEL_TRACE_HEADER_NAME, span.spanContext().traceId);
						for (const name of settings.OTEL_INSTRUMENTATION_HTTP_CAPTURE_HEADERS_SERVER) {
							const value = c.req.header(name);
							if (value)
								span.setAttribute(
									`http.request.header.${name.toLowerCase().replaceAll("-", "_")}`,
									[value],
								);
						}
						await next();
						span.updateName(`${c.req.method} ${c.req.routePath}`);
						span.setAttribute("http.route", c.req.routePath);
						span.setAttribute("http.response.status_code", c.res.status);
						if (c.res.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
						completed.add(1, { route: c.req.routePath });
					} catch (error) {
						span.setStatus({ code: SpanStatusCode.ERROR });
						throw error;
					} finally {
						span.end();
					}
				},
			),
		);
	});
}
app.get("/health", (c) => c.json({ ok: true }));
app.get("/control/stats", async (c) =>
	c.json({
		cpu: process.cpuUsage(),
		memory: process.memoryUsage(),
		resource: process.resourceUsage(),
		cgroup: await readFile("/sys/fs/cgroup/memory.current", "utf-8").catch(() => null),
		pid: process.pid,
	}),
);
app.post("/items", async (c) =>
	c.json(await createItem(inputSchema.parse(await c.req.json()).name), 201),
);
app.get("/items/:id", async (c) => {
	const result = await readItem(c.req.param("id"));
	return result ? c.json(result) : c.json({ error: "not found" }, 404);
});
app.patch("/items/:id", async (c) => {
	const result = await updateItem(c.req.param("id"), inputSchema.parse(await c.req.json()).name);
	return result ? c.json(result) : c.json({ error: "not found" }, 404);
});
app.delete("/items/:id", async (c) => {
	await deleteItem(c.req.param("id"));
	return c.body(null, 204);
});
app.put("/objects/:key", async (c) => {
	await s3.write(c.req.param("key"), await c.req.arrayBuffer());
	return c.json({ ok: true });
});
app.get("/objects/:key", async (c) => c.body(await s3.file(c.req.param("key")).bytes()));
app.delete("/objects/:key", async (c) => {
	await s3.delete(c.req.param("key"));
	return c.body(null, 204);
});
for (const [name, work] of Object.entries({
	pg: pgCycle,
	cache: cacheCycle,
	s3: s3Cycle,
	fetch: fetchCycle,
	mixed: mixedCycle,
	cpu: cpuCycle,
})) {
	app.post(`/bench/${name}`, async (c) => {
		await work();
		return c.json({ ok: true });
	});
}
app.post("/logs", (c) => {
	logger.emit({
		severityText: "INFO",
		body: "example-log",
		attributes: { "example.route": "/logs" },
	});
	return c.json({ ok: true });
});
app.post("/errors/pg", async (c) => {
	await sql.unsafe("SELECT * FROM intentionally_missing_table");
	return c.json({ ok: true });
});
app.onError((error, c) =>
	c.json(
		{ error: error instanceof z.ZodError ? "validation" : error.message },
		error instanceof z.ZodError ? 400 : 500,
	),
);
const server = Bun.serve({ port: settings.PORT, fetch: app.fetch, idleTimeout: 120 });
for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.once(signal, async () => {
		await server.stop();
		await sdk.shutdown();
		await sql.close();
		redis.close();
		process.exit(0);
	});
}
console.log(`Example listening on ${server.url}`);
