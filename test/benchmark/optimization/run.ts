import { readFile, writeFile, appendFile } from "node:fs/promises";

import { command, ready, load, state, sampler } from "../capacity/run";
const directory = "artifacts/optimization";
const compose = [
	"docker",
	"compose",
	"-f",
	"test/benchmark/capacity/compose.yaml",
	"-f",
	"test/benchmark/optimization/compose.yaml",
];
async function configure(source: string, authEnabled: boolean) {
	const child = Bun.spawn([...compose, "up", "-d", "--no-deps", "--force-recreate", "api"], {
		env: { ...process.env, CAPACITY_SOURCE: source, AUTH_SPANS: String(authEnabled) },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code) throw new Error(out + err);
	await ready();
}
const variants = [
	{ name: "before", source: "/root/loglog-capacity", authEnabled: true },
	{ name: "optimized-auth-on", source: "/root/loglog-optimized", authEnabled: true },
	{ name: "optimized-auth-off", source: "/root/loglog-optimized", authEnabled: false },
];
await writeFile(
	`${directory}/environment.json`,
	JSON.stringify(
		{
			startedAt: new Date().toISOString(),
			kernel: await command(["uname", "-a"]),
			cpu: await readFile("/proc/cpuinfo", "utf8"),
			variants,
			cpus: 1,
			memoryGiB: 1,
			concurrency: 16,
			metricIntervalMs: 60000,
			sampling: 1,
			heap: true,
			ebpf: false,
			workloads: ["session", "crud"],
			warmupSeconds: 5,
			measurementSeconds: 65,
			postgres: "real PostgreSQL on tmpfs; no durable disk storage",
			note: "One pass. Before/after wrappers are unchanged. Default auth tracing remains enabled. API snapshot and libraries differ only in the intended optimizations plus unrelated source files not exercised by this test.",
		},
		null,
		2,
	),
);
const rows = [];
for (const variant of variants) {
	await configure(variant.source, variant.authEnabled);
	await writeFile(
		`${directory}/${variant.name}-container.json`,
		await command(["docker", "inspect", "loglog-capacity-api-1"]),
	);
	for (const workload of ["session", "crud"] as const) {
		await load(workload, 16, 5);
		const snapshot = await sampler(),
			before = await snapshot(),
			samples = [before];
		let observing = true;
		const observer = (async () => {
			while (observing) {
				await Bun.sleep(500);
				if (observing) samples.push(await snapshot());
			}
		})();
		const startedAt = new Date().toISOString(),
			start = performance.now();
		const result = await load(workload, 16, 65);
		const elapsed = (performance.now() - start) / 1000;
		observing = false;
		await observer;
		samples.push(await snapshot());
		const after = samples.at(-1) ?? before;
		const current = await state();
		const logs = await command([
			"docker",
			"logs",
			"--timestamps",
			"--since",
			startedAt,
			"loglog-capacity-api-1",
		]);
		await writeFile(`${directory}/${variant.name}-${workload}.log`, logs);
		const row = {
			variant: variant.name,
			authEnabled: variant.authEnabled,
			startedAt,
			endedAt: new Date().toISOString(),
			...result,
			cpuCores: (after.cpuUs - before.cpuUs) / (elapsed * 1e6),
			cpuUsPerRequest: (after.cpuUs - before.cpuUs) / Math.max(result.completed, 1),
			rssPeakMiB: Math.max(...samples.map((s) => s.rssBytes)) / 1048576,
			cgroupPeakMiB: Math.max(...samples.map((s) => s.memoryBytes)) / 1048576,
			samples,
			state: current,
			droppedSpans: [
				...logs.matchAll(/Dropped (\d+) spans because maxQueueSize reached/gu),
			].reduce((sum, match) => sum + Number(match[1]), 0),
		};
		rows.push(row);
		await appendFile(`${directory}/results.jsonl`, JSON.stringify(row) + "\n");
		console.log(
			JSON.stringify({
				variant: row.variant,
				workload,
				rps: row.requestsPerSecond,
				cpuUsPerRequest: row.cpuUsPerRequest,
				rss: row.rssPeakMiB,
				p95: row.latencyMs.p95,
				errors: row.errors,
				cycleErrors: row.cycleErrors,
				droppedSpans: row.droppedSpans,
			}),
		);
		if (row.errors || row.cycleErrors || !row.state.Running || row.state.OOMKilled)
			throw new Error("Invalid comparison: " + JSON.stringify(row.errorExamples));
	}
}
let report =
	"# Session reuse, shared heap snapshot and Better Auth tracing\n\nReal Loglog API, one Bun 1.4.5 process, 1 CPU / 1 GiB, 16 concurrent clients, 5 s warmup + 65 s measured per case. 100% sampling, heap enabled, metrics every 60 s, no eBPF or Bun profiling. Real PostgreSQL on tmpfs, Redis and agents outside API budget; no AI inference. One pass only. Default Better Auth tracing remains enabled; the off variant is a separate opt-out measurement. Wrappers were not optimized in this step.\n\n| Variant | Workload | req/s | CPU µs/request | CPU change vs before % | Throughput change % | RSS MiB | p95 ms | HTTP errors | Flow errors | SDK span drops |\n| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n";
for (const row of rows) {
	const base = rows.find((r) => r.variant === "before" && r.workload === row.workload);
	if (!base) throw new Error("Missing baseline");
	report += `| ${row.variant} | ${row.workload} | ${row.requestsPerSecond.toFixed(2)} | ${row.cpuUsPerRequest.toFixed(2)} | ${((row.cpuUsPerRequest / base.cpuUsPerRequest - 1) * 100).toFixed(2)} | ${((row.requestsPerSecond / base.requestsPerSecond - 1) * 100).toFixed(2)} | ${row.rssPeakMiB.toFixed(2)} | ${row.latencyMs.p95.toFixed(2)} | ${row.errors} | ${row.cycleErrors} | ${row.droppedSpans} |\n`;
}
report +=
	"\n`session` is 80% session reads and 20% protected oRPC profile reads. `crud` is seven authenticated HTTP calls per complete flow, including the real agent deletion path. The oRPC session-cache change directly affects profile reads; it does not remove organization-membership validation from chat CRUD. Heap compatibility output now contains only the real old_space series, reusing the same JSC census; unsupported zero-valued V8 generation placeholders are omitted.\n\nCPU is cgroup CPU per completed HTTP request. Sampled RSS is not an allocation rate; differences in a single pass may reflect GC/JIT/allocator effects. This is a laboratory comparison rather than a production SLA. Auth-off removes detailed Better Auth spans, while HTTP/SQL/Redis/fetch tracing and actual authentication remain enabled. Metric timestamps must show a real collection during each window.\n";
await writeFile("docs/OPTIMIZATION.md", report);
console.log("Optimization comparison complete");
