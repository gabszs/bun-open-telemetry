import { z } from "zod";
export const fixtureSchema = z.object({
	email: z.email(),
	password: z.string(),
	cookie: z.string(),
	organizationId: z.string().uuid(),
});
export const workloadSchema = z.enum(["session", "crud", "login"]);
export const loadResultSchema = z.object({
	workload: workloadSchema,
	concurrency: z.number(),
	elapsedSeconds: z.number(),
	completed: z.number(),
	errors: z.number(),
	cycles: z.number(),
	cycleErrors: z.number(),
	requestsPerSecond: z.number(),
	cyclesPerSecond: z.number(),
	latencyMs: z.object({ p50: z.number(), p95: z.number(), p99: z.number() }),
	cycleLatencyMs: z.object({ p50: z.number(), p95: z.number(), p99: z.number() }),
	endpoints: z.record(
		z.string(),
		z.object({ completed: z.number(), errors: z.number(), p95: z.number(), p99: z.number() }),
	),
	errorExamples: z.array(z.string()),
});
