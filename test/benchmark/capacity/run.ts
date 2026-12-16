import { readFile, writeFile, appendFile, mkdir } from "node:fs/promises";
import { z } from "zod";

import { loadResultSchema, workloadSchema } from "./schemas";
const config = z
	.object({
		CAPACITY_ARTIFACT_DIR: z.string().default("artifacts/capacity-loglog"),
		CAPACITY_WORKLOADS: z.string().default("session,crud,login"),
		CAPACITY_RAMP_SECONDS: z.coerce.number().positive().default(15),
	})
	.parse(process.env);
const directory = config.CAPACITY_ARTIFACT_DIR;
const api = "loglog-capacity-api-1";
async function command(args: string[]) {
	const child = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code) throw new Error(`${args.join(" ")}: ${err}\n${out}`);
	return args[0] === "docker" && args[1] === "logs" ? out + err : out;
}
async function ready() {
	for (let i = 0; i < 120; i += 1) {
		try {
			if (
				(await fetch("http://127.0.0.1:3200/health", { signal: AbortSignal.timeout(1000) }))
					.ok
			)
				return;
		} catch {}
		await Bun.sleep(250);
	}
	throw new Error("API not ready");
}
async function load(
	workload: z.infer<typeof workloadSchema>,
	concurrency: number,
	seconds: number,
) {
	const output = await command([
		"docker",
		"exec",
		"-e",
		`WORKLOAD=${workload}`,
		"-e",
		`CONCURRENCY=${concurrency}`,
		"-e",
		`DURATION_SECONDS=${seconds}`,
		"loglog-capacity-load",
		"bun",
		"/lab/test/benchmark/capacity/load.ts",
	]);
	return loadResultSchema.parse(JSON.parse(output.trim().split("\n").at(-1) ?? "null"));
}
const stateSchema = z.object({
	Running: z.boolean(),
	OOMKilled: z.boolean(),
	ExitCode: z.number(),
	Pid: z.number(),
});
async function state() {
	return stateSchema.parse(
		JSON.parse(await command(["docker", "inspect", "--format", "{{json .State}}", api])),
	);
}
async function sampler() {
	const current = await state();
	const line = (await readFile(`/proc/${current.Pid}/cgroup`, "utf8"))
		.trim()
		.split("\n")
		.find((value) => value.startsWith("0::"));
	if (!line) throw new Error("Expected cgroup v2");
	const path = `/sys/fs/cgroup${line.slice(3)}`;
	return async () => {
		const cpu = Object.fromEntries(
			(await readFile(`${path}/cpu.stat`, "utf8"))
				.trim()
				.split("\n")
				.map((value) => {
					const [key, number] = value.split(" ");
					return [z.string().parse(key), z.coerce.number().parse(number)];
				}),
		);
		const status = await readFile(`/proc/${current.Pid}/status`, "utf8");
		return {
			at: new Date().toISOString(),
			cpuUs: z.number().parse(cpu["usage_usec"]),
			throttledUs: z.number().parse(cpu["throttled_usec"]),
			periods: z.number().parse(cpu["nr_periods"]),
			throttledPeriods: z.number().parse(cpu["nr_throttled"]),
			rssBytes: z.coerce.number().parse(/VmRSS:\s+(\d+)/u.exec(status)?.[1]) * 1024,
			memoryBytes: z.coerce.number().parse(await readFile(`${path}/memory.current`, "utf8")),
			memoryEvents: await readFile(`${path}/memory.events`, "utf8"),
		};
	};
}
export { command, ready, load, state, sampler };

if (import.meta.main) {
	await mkdir(directory, { recursive: true });
	await writeFile(
		`${directory}/environment.json`,
		JSON.stringify(
			{
				startedAt: new Date().toISOString(),
				kernel: await command(["uname", "-a"]),
				cpu: await readFile("/proc/cpuinfo", "utf8"),
				images: await command([
					"docker",
					"ps",
					"--format",
					"{{.Names}} {{.Image}} {{.ID}}",
				]),
				containers: await command([
					"docker",
					"inspect",
					api,
					"loglog-capacity-agents-1",
					"loglog-capacity-postgres-1",
				]),
				method: {
					rampSeconds: config.CAPACITY_RAMP_SECONDS,
					confirmSeconds: 65,
					sampling: 1,
					metricIntervalMs: 60000,
					heap: true,
					ebpf: false,
					processes: 1,
					thresholds: {
						requestP95Ms: 250,
						requestP99Ms: 1000,
						loginP95Ms: 2000,
						loginP99Ms: 5000,
					},
					dbPool: 10,
					dbFsync: true,
				},
			},
			null,
			2,
		),
	);
	let rowCount = 0;
	let requestCount = 0;
	let errorCount = 0;
	for (const resources of [
		{ cpus: 1, memoryGiB: 1 },
		{ cpus: 2, memoryGiB: 2 },
	]) {
		await command(["docker", "stop", "--time", "15", api]);
		await command([
			"docker",
			"update",
			"--cpus",
			String(resources.cpus),
			"--memory",
			`${resources.memoryGiB}g`,
			"--memory-swap",
			`${resources.memoryGiB}g`,
			api,
		]);
		await command(["docker", "start", api]);
		await ready();
		await writeFile(
			`${directory}/limits-${resources.cpus}cpu.json`,
			await command(["docker", "inspect", api]),
		);
		for (const workload of z
			.array(workloadSchema)
			.parse(config.CAPACITY_WORKLOADS.split(","))) {
			await load(workload, 1, 4);
			async function measure(
				concurrency: number,
				seconds: number,
				phase: "ramp" | "confirmation",
			) {
				const snapshot = await sampler();
				const before = await snapshot();
				const samples = [before];
				let observing = true;
				const observer = (async () => {
					while (observing) {
						await Bun.sleep(500);
						if (observing) {
							try {
								samples.push(await snapshot());
							} catch {
								break;
							}
						}
					}
				})();
				const startedAt = new Date().toISOString();
				const start = performance.now();
				const result = await load(workload, concurrency, seconds);
				const elapsed = (performance.now() - start) / 1000;
				observing = false;
				await observer;
				try {
					samples.push(await snapshot());
				} catch {}
				const after = samples.at(-1) ?? before;
				const current = await state();
				const login = result.endpoints["auth.login"];
				const qualified =
					result.errors === 0 &&
					result.cycleErrors === 0 &&
					current.Running &&
					!current.OOMKilled &&
					(workload === "login"
						? (login?.p95 ?? Infinity) <= 2000 && (login?.p99 ?? Infinity) <= 5000
						: result.latencyMs.p95 <= 250 && result.latencyMs.p99 <= 1000);
				const row = {
					...resources,
					phase,
					startedAt,
					endedAt: new Date().toISOString(),
					...result,
					qualified,
					state: current,
					cpuCores: (after.cpuUs - before.cpuUs) / (elapsed * 1e6),
					cpuQuotaPercent:
						(100 * (after.cpuUs - before.cpuUs)) / (elapsed * 1e6 * resources.cpus),
					cpuUsPerRequest: (after.cpuUs - before.cpuUs) / Math.max(result.completed, 1),
					rssPeakMiB: Math.max(...samples.map((value) => value.rssBytes)) / 1048576,
					cgroupPeakMiB: Math.max(...samples.map((value) => value.memoryBytes)) / 1048576,
					throttledUs: after.throttledUs - before.throttledUs,
					throttledPeriods: after.throttledPeriods - before.throttledPeriods,
					periods: after.periods - before.periods,
					samples,
				};
				rowCount += 1;
				requestCount += row.completed;
				errorCount += row.errors;
				await appendFile(`${directory}/results.jsonl`, JSON.stringify(row) + "\n");
				console.log(
					JSON.stringify({
						cpus: row.cpus,
						workload,
						phase,
						concurrency,
						rps: Math.round(row.requestsPerSecond),
						cyclesPerSecond: row.cyclesPerSecond,
						p95: row.latencyMs.p95,
						loginP95: login?.p95,
						cpu: row.cpuQuotaPercent,
						rss: row.rssPeakMiB,
						qualified,
						errors: row.errors,
						cycleErrors: row.cycleErrors,
						oom: current.OOMKilled,
					}),
				);
				if (!current.Running) {
					await command(["docker", "start", api]);
					await ready();
				}
				return row;
			}
			const levels =
				workload === "session"
					? [4, 16, 64, 256]
					: workload === "crud"
						? [4, 16, 64, 128]
						: [1, 2, 4, 8];
			const discovery = [];
			for (const concurrency of levels) {
				const row = await measure(concurrency, config.CAPACITY_RAMP_SECONDS, "ramp");
				discovery.push(row);
				if (
					row.state.OOMKilled ||
					row.errors / Math.max(row.completed, 1) > 0.01 ||
					(workload === "login"
						? (row.endpoints["auth.login"]?.p95 ?? Infinity) > 5000
						: row.latencyMs.p95 > 2000)
				)
					break;
			}
			let candidates = discovery
				.filter((row) => row.qualified)
				.toSorted((a, b) => b.requestsPerSecond - a.requestsPerSecond);
			if (!candidates.length) {
				candidates = [await measure(1, config.CAPACITY_RAMP_SECONDS, "ramp")];
			}
			const best = candidates[0];
			if (!best) throw new Error("No candidate");
			await measure(best.concurrency, 65, "confirmation");
		}
	}
	await writeFile(
		`${directory}/completed.json`,
		JSON.stringify(
			{
				endedAt: new Date().toISOString(),
				rows: rowCount,
				requests: requestCount,
				errors: errorCount,
			},
			null,
			2,
		),
	);
	console.log("Capacity matrix complete");
}
