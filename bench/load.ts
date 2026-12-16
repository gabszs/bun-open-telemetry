import { z } from "zod";

const config = z
	.object({
		BASE_URL: z.url().default("http://server:3000"),
		DURATION_SECONDS: z.coerce.number().positive().default(20),
		CONCURRENCY: z.coerce.number().int().positive().default(32),
		WORKLOAD: z.enum(["pg", "cache", "s3", "fetch", "mixed", "cpu", "logs"]).default("mixed"),
	})
	.parse(process.env);
const latencies: number[] = [];
let errors = 0;
const errorExamples: string[] = [];
let completed = 0;
const statsBefore = await (await fetch(`${config.BASE_URL}/control/stats`)).json();
const start = performance.now();
const deadline = start + config.DURATION_SECONDS * 1000;
await Promise.all(
	Array.from({ length: config.CONCURRENCY }, async () => {
		while (performance.now() < deadline) {
			const before = performance.now();
			try {
				const response = await fetch(
					`${config.BASE_URL}${config.WORKLOAD === "logs" ? "/logs" : `/bench/${config.WORKLOAD}`}`,
					{
						method: "POST",
						signal: AbortSignal.timeout(30_000),
					},
				);
				const body = await response.text();
				if (!response.ok) {
					errors++;
					if (errorExamples.length < 10)
						errorExamples.push(`${response.status}: ${body.slice(0, 500)}`);
				}
			} catch (error) {
				errors++;
				if (errorExamples.length < 10) errorExamples.push(String(error));
			}
			latencies.push(performance.now() - before);
			completed++;
		}
	}),
);
const elapsedSeconds = (performance.now() - start) / 1000;
const statsAfter = await (await fetch(`${config.BASE_URL}/control/stats`)).json();
latencies.sort((a, b) => a - b);
const percentile = (p: number) =>
	latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * p))] ?? 0;
console.log(
	JSON.stringify({
		statsBefore,
		statsAfter,
		workload: config.WORKLOAD,
		concurrency: config.CONCURRENCY,
		elapsedSeconds,
		completed,
		errors,
		errorExamples,
		throughput: completed / elapsedSeconds,
		latencyMs: {
			p50: percentile(0.5),
			p95: percentile(0.95),
			p99: percentile(0.99),
			max: latencies.at(-1) ?? 0,
		},
	}),
);
if (errors) process.exitCode = 1;
