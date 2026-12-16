import { expect, test } from "bun:test";
for (const [statement, lua, hook] of [
	[true, true, false],
	[true, false, false],
	[false, true, false],
	[false, false, false],
	[false, false, true],
]) {
	test(`real native wrapper contracts: Redis statement=${statement}, Lua=${lua}, hook=${hook}`, async () => {
		const child = Bun.spawn(
			[process.execPath, new URL("./fixtures/wrapperContracts.ts", import.meta.url).pathname],
			{
				cwd: new URL("..", import.meta.url).pathname,
				env: {
					...process.env,
					OTEL_TRACES_EXPORTER: "otlp",
					OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
					OTEL_BSP_SCHEDULE_DELAY: "200",
					OTEL_METRICS_EXPORTER: "none",
					OTEL_LOGS_EXPORTER: "none",
					OTEL_NODE_RESOURCE_DETECTORS: "env",
					OTEL_INSTRUMENTATION_PG_ENABLED: "true",
					OTEL_INSTRUMENTATION_REDIS_ENABLED: "true",
					OTEL_INSTRUMENTATION_S3_ENABLED: "true",
					OTEL_INSTRUMENTATION_FETCH_ENABLED: "false",
					OTEL_INSTRUMENTATION_HTTP_ENABLED: "false",
					OTEL_INSTRUMENTATION_HOST_ENABLED: "false",
					OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT: String(statement),
					WRAPPER_RESPONSE_HOOK: String(hook),
					OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT: String(lua),
				},
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const [stdout, stderr, code] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);
		expect(stderr).toBe("");
		expect(code).toBe(0);
		expect(stdout).toContain("REAL_WRAPPER_CONTRACTS_OK");
	}, 60000);
}
