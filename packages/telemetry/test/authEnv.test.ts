import { expect, test } from "bun:test";

import { telemetryEnvSchema } from "../src/env";

test("Better Auth instrumentation preserves its default and validates env overrides", () => {
	const schema = telemetryEnvSchema("auth");
	expect(schema.parse({}).OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED).toBe(true);
	expect(
		schema.parse({ OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED: "" })
			.OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED,
	).toBe(true);
	expect(
		schema.parse({ OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED: "false" })
			.OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED,
	).toBe(false);
	expect(() => schema.parse({ OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED: "invalid" })).toThrow();
});
