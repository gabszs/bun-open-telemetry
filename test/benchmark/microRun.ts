import { appendFile } from "node:fs/promises";
import { z } from "zod";

import { variantEnv } from "./run";
const modes = [
	"baseline",
	"sdk",
	"pg",
	"redis",
	"s3",
	"fetch",
	"runtime",
	"http",
	"host",
	"all",
] as const;
const workloads: Record<(typeof modes)[number], string[]> = {
	baseline: ["pg", "cache", "s3", "fetch", "cpu"],
	sdk: ["cpu"],
	pg: ["pg"],
	redis: ["cache"],
	s3: ["s3"],
	fetch: ["fetch"],
	runtime: ["cpu"],
	http: ["fetch"],
	host: ["cpu"],
	all: ["pg", "cache", "s3", "fetch", "cpu"],
};
const repetitions = z.coerce
	.number()
	.int()
	.positive()
	.parse(process.env.REPETITIONS ?? 3);
const output = `artifacts/micro-${new Date().toISOString().replaceAll(":", "-")}.jsonl`;
const selected = process.env.MICRO_VARIANTS
	? z.array(z.enum(modes)).parse(process.env.MICRO_VARIANTS.split(","))
	: modes;
for (let repetition = 0; repetition < repetitions; repetition += 1)
	for (const variant of selected)
		for (const workload of workloads[variant].filter(
			(name) =>
				!process.env.MICRO_WORKLOAD_FILTER ||
				process.env.MICRO_WORKLOAD_FILTER.split(",").includes(name),
		)) {
			const persistent = process.env.BENCH_LOADGEN_CONTAINER;
			const args = persistent
				? ["docker", "exec"]
				: ["docker", "compose", "run", "--rm", "--no-deps"];
			const env = {
				...variantEnv(variant),
				MICRO_WORKLOAD: workload,
				MICRO_ITERATIONS:
					process.env.MICRO_ITERATIONS ?? (workload === "cpu" ? "20000" : "2000"),
				OTEL_EXPORTER_OTLP_ENDPOINT: "http://collector:4318",
				OTEL_TRACES_SAMPLER: "always_on",
				OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
				OTEL_METRIC_EXPORT_INTERVAL: "1000",
				OTEL_BSP_SCHEDULE_DELAY: "200",
				OTEL_BSP_MAX_QUEUE_SIZE: "65536",
				OTEL_BSP_MAX_EXPORT_BATCH_SIZE: "4096",
				OTEL_NODE_RESOURCE_DETECTORS: "env,host,os",
			};
			for (const [key, value] of Object.entries(env)) args.push("-e", `${key}=${value}`);
			if (persistent) args.push(persistent, "bun", "/app/test/benchmark/micro.ts");
			else args.push("micro");
			const proc = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
			const [stdout, stderr, code] = await Promise.all([
				new Response(proc.stdout).text(),
				new Response(proc.stderr).text(),
				proc.exited,
			]);
			if (code) throw new Error(stderr + stdout);
			const line = stdout.trim().split("\n").at(-1);
			if (!line) throw new Error("Missing micro result");
			const result = z
				.object({
					type: z.literal("micro"),
					results: z.array(
						z.object({
							name: z.string(),
							count: z.number(),
							elapsedMs: z.number(),
							cpuUsPerCycle: z.number(),
							rssBefore: z.number(),
							rssAfter: z.number(),
							heapBefore: z.number(),
							heapAfter: z.number(),
						}),
					),
				})
				.parse(JSON.parse(line));
			await appendFile(output, JSON.stringify({ variant, repetition, ...result }) + "\n");
			console.log(JSON.stringify({ variant, repetition, ...result }));
		}
console.log(`Saved ${output}`);
