import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { z } from "zod";

const directory = "artifacts/short-ablation";
const compose = [
	"docker",
	"compose",
	"-f",
	"compose.yaml",
	"-f",
	"test/benchmark/compose.short.yaml",
];
const statsSchema = z.object({
	cpu: z.object({ user: z.number(), system: z.number() }),
	memory: z.object({ rss: z.number(), heapUsed: z.number() }),
});
const loadSchema = z.object({
	statsBefore: statsSchema,
	statsAfter: statsSchema,
	completed: z.number().positive(),
	errors: z.number(),
	throughput: z.number(),
	elapsedSeconds: z.number(),
	latencyMs: z.object({ p50: z.number(), p95: z.number(), p99: z.number() }),
});
async function command(args: string[]) {
	const process = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([
		new Response(process.stdout).text(),
		new Response(process.stderr).text(),
		process.exited,
	]);
	if (code) throw new Error(`${args.join(" ")} (${code}): ${stderr}\n${stdout}`);
	return stdout;
}
async function load(seconds: number) {
	const output = await command([
		"docker",
		"exec",
		"-e",
		"WORKLOAD=mixed",
		"-e",
		"CONCURRENCY=16",
		"-e",
		`DURATION_SECONDS=${seconds}`,
		"otel-bun-loadgen",
		"bun",
		"/app/test/benchmark/load.ts",
	]);
	return loadSchema.parse(JSON.parse(output.trim().split("\n").at(-1) ?? "null"));
}
const phases = [
	{ name: "baseline", heap: false, ebpf: false, disabled: true },
	{ name: "heap-off-ebpf-off", heap: false, ebpf: false, disabled: false },
	{ name: "heap-off-ebpf-on", heap: false, ebpf: true, disabled: false },
	{ name: "heap-on-ebpf-on", heap: true, ebpf: true, disabled: false },
	{ name: "heap-on-ebpf-off", heap: true, ebpf: false, disabled: false },
];
await mkdir(directory, { recursive: true });
await writeFile(
	`${directory}/environment.json`,
	JSON.stringify(
		{
			startedAt: new Date().toISOString(),
			kernel: await command(["uname", "-a"]),
			cpu: await readFile("/proc/cpuinfo", "utf8"),
			target: await command(["docker", "inspect", "otel-bun-lab-server-1"]),
			phases,
			concurrency: 16,
			warmupSeconds: 5,
			durationSeconds: 65,
			sampling: "always_on",
			metricIntervalMs: 60000,
		},
		null,
		2,
	),
);
const rows = [];
for (const phase of phases) {
	await command([
		...compose,
		"--profile",
		"profiling",
		phase.ebpf ? "up" : "stop",
		...(phase.ebpf ? ["-d"] : []),
		"profiler",
	]);
	if (phase.ebpf) await Bun.sleep(3000);
	const id = crypto.randomUUID();
	const env = {
		OTEL_SDK_DISABLED: String(phase.disabled),
		OTEL_SERVICE_NAME: `short-${phase.name}`,
		OTEL_TRACES_SAMPLER: "always_on",
		OTEL_METRIC_EXPORT_INTERVAL: "60000",
		OTEL_BSP_SCHEDULE_DELAY: "5000",
		OTEL_BSP_MAX_QUEUE_SIZE: "2048",
		OTEL_BSP_MAX_EXPORT_BATCH_SIZE: "512",
		OTEL_BLRP_SCHEDULE_DELAY: "1000",
		OTEL_BLRP_MAX_QUEUE_SIZE: "2048",
		OTEL_BLRP_MAX_EXPORT_BATCH_SIZE: "512",
		OTEL_INSTRUMENTATION_RUNTIME_COLLECT_JSC_HEAP: String(phase.heap),
		OTEL_INSTRUMENTATION_RUNTIME_COLLECT_HEAP_SPACES: String(phase.heap),
	};
	await writeFile("artifacts/current-env.json", JSON.stringify({ id, env }));
	let ready = false;
	for (let attempt = 0; attempt < 200; attempt += 1) {
		const state = z
			.object({ id: z.string(), pid: z.number() })
			.safeParse(
				JSON.parse(
					await readFile("artifacts/server-ready.json", "utf8").catch(() => "null"),
				),
			);
		if (state.success && state.data.id === id) {
			ready = true;
			break;
		}
		await Bun.sleep(100);
	}
	if (!ready) throw new Error(`Server not ready: ${phase.name}`);
	await load(5);
	const startedAt = new Date().toISOString();
	const samples: z.infer<typeof statsSchema>[] = [];
	let sampling = true;
	const observer = (async () => {
		while (sampling) {
			samples.push(
				statsSchema.parse(
					await (await fetch("http://127.0.0.1:3100/control/stats")).json(),
				),
			);
			await Bun.sleep(500);
		}
	})();
	const result = await load(65);
	sampling = false;
	await observer;
	const cpu =
		result.statsAfter.cpu.user +
		result.statsAfter.cpu.system -
		result.statsBefore.cpu.user -
		result.statsBefore.cpu.system;
	const diagnostics = await command([
		...compose,
		"logs",
		"--no-color",
		"--since",
		startedAt,
		"server",
	]);
	await writeFile(`${directory}/${phase.name}.log`, diagnostics);
	if (result.errors) throw new Error(`Request errors in ${phase.name}`);
	const row = {
		...phase,
		startedAt,
		endedAt: new Date().toISOString(),
		...result,
		cpuUsPerRequest: cpu / result.completed,
		rssPeakMiB: Math.max(...samples.map((s) => s.memory.rss)) / 1048576,
		heapPeakMiB: Math.max(...samples.map((s) => s.memory.heapUsed)) / 1048576,
		samples,
		sdkDiagnostics: diagnostics,
	};
	rows.push(row);
	await appendFile(`${directory}/results.jsonl`, JSON.stringify(row) + "\n");
	console.log(
		JSON.stringify({
			phase: phase.name,
			rps: row.throughput,
			cpuUsPerRequest: row.cpuUsPerRequest,
			rssMiB: row.rssPeakMiB,
			errors: row.errors,
		}),
	);
}
const baseline = rows[0];
if (!baseline) throw new Error("No baseline");
let report =
	"# Short heap × eBPF comparison\n\nBun 1.4.5 Linux, real mixed CRUD/cache/S3/HTTP, 16 concurrent requests, 5 s warmup + 65 s measurement per fresh process. Sampling 100%, metrics every 60 s. SDK default span batching (5 s / 2048 / 512), logs OTLP+console with no log per mixed request. No Bun CPU/heap profiling. Target 2 CPUs / 1 GiB. One pass only; small differences and order effects are inconclusive. Heap off disables JSC census and heap-space collection, while process memory, CPU, event-loop and host metrics remain enabled. eBPF on uses the official collector at 97 Hz with real file export; off stops its process.\n\n| Scenario | req/s | CPU µs/req | CPU Δ vs SDK off % | RSS peak MiB | p99 ms | HTTP errors |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: |\n";
for (const row of rows)
	report += `| ${row.name} | ${row.throughput.toFixed(2)} | ${row.cpuUsPerRequest.toFixed(2)} | ${((row.cpuUsPerRequest / baseline.cpuUsPerRequest - 1) * 100).toFixed(2)} | ${row.rssPeakMiB.toFixed(2)} | ${row.latencyMs.p99.toFixed(2)} | ${row.errors} |\n`;
report +=
	"\nCPU is server process CPU per completed HTTP request; eBPF observer CPU is separate. RSS peaks sampled every 500 ms. Collector decodes real traces/logs and discards them, and writes metrics to prove the 60 s collection occurred. Metrics exported on prior-process shutdown are outside its timed window; validate metric timestamps against phase windows. Baseline disables the SDK. Heap/eBPF rows enable all instrumentations. Original timing matrix used different batching, concurrency and metric cadence; do not attribute differences between matrices to heap alone.\n";
await writeFile("docs/SHORT-ABLATION.md", report);
console.log(`Saved ${directory}`);
