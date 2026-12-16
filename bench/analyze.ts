import { readdir, readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
const macroSchema = z.object({
	variant: z.string(),
	repetition: z.number(),
	workload: z.string(),
	concurrency: z.number(),
	errors: z.number(),
	throughput: z.number(),
	cpuUsPerRequest: z.number(),
	rssPeak: z.number(),
	heapPeak: z.number(),
	cgroupPeak: z.number(),
	sdkDiagnostics: z.string().default(""),
	latencyMs: z.object({ p50: z.number(), p95: z.number(), p99: z.number() }),
});
const microSchema = z.object({
	variant: z.string(),
	repetition: z.number(),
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
});
const files = await readdir("artifacts");
const macro = (
	await Promise.all(
		files
			.filter((name) => name.startsWith("macro-") && name.endsWith(".jsonl"))
			.map(async (name) =>
				(await readFile(`artifacts/${name}`, "utf-8"))
					.trim()
					.split("\n")
					.filter(Boolean)
					.map((line) => macroSchema.parse(JSON.parse(line))),
			),
	)
).flat();
const micro = (
	await Promise.all(
		files
			.filter((name) => name.startsWith("micro-") && name.endsWith(".jsonl"))
			.map(async (name) =>
				(await readFile(`artifacts/${name}`, "utf-8"))
					.trim()
					.split("\n")
					.filter(Boolean)
					.map((line) => microSchema.parse(JSON.parse(line))),
			),
	)
)
	.flat()
	.flatMap((row) =>
		row.results.map((result) => ({
			...result,
			variant: row.variant,
			repetition: row.repetition,
		})),
	);
const median = (values: number[]) => {
	const sorted = [...values].toSorted((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2
		? (sorted[mid] ?? 0)
		: ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
};
const fmt = (n: number) => n.toFixed(2);
const groups = Map.groupBy(
	macro.filter((row) => row.errors === 0),
	(row) => `${row.variant}|${row.workload}|${row.concurrency}`,
);
let report = `# Measured Bun instrumentation overhead\n\nGenerated ${new Date().toISOString()}. Raw input: ${macro.length} macro samples and ${micro.length} micro samples.\n\n## Method and limits\n\nLinux x86_64 VM 107 on Proxmox, 10 vCPUs / 8 GiB. Target server is a Linux container capped at 2 CPUs and 1 GiB; Bun 1.4.5. PostgreSQL, Redis, SeaweedFS S3 and upstream calls are real. The eBPF tracer was attached during controls and instrumented runs. Its file exporter remained in an error state after a disk-full S3 calibration during the original timing matrix; raw eBPF coverage for that matrix is incomplete. Final diagnostic profile passes were repeated after restarting and verifying the exporter. Treat the timing matrix as measurements with that degraded observer, rather than a healthy-profile-export configuration. CPU/heap profiling passes are separate from these timings.\n\nMacro values are medians by variant/workload/concurrency. CPU is target process microseconds per completed request, obtained inside the load measurement window. RSS/heap/cgroup peaks are sampled at 500 ms, so transient peaks can be missed. Requests are closed-loop and include full backend cycles. CPU deltas compare process CPU per request; throughput loss is 100 × (1 − instrumented/baseline). Negative deltas can reflect noise or GC/JIT/scheduling effects. Baseline comparisons pair by repetition when available.\n\nThe SDK-only row has providers/exporters active and wrappers disabled. Subtracting SDK-only from baseline is meaningful only for the same workload. Individual wrapper rows include SDK cost; they are not pure wrapper-only costs. HTTP spans require server routing and therefore have no direct-call micro equivalent.\n\nCollector decodes real OTLP and sends to nop during benchmarks, avoiding artificial file-export bottlenecks. Tests separately verified file-exported payloads. Trace sampling is always-on, max queue 65536, batches 4096, schedule 200 ms; metrics every 1 s. The ordinary CRUD matrix uses OTLP logs with no log emitted per request. Dedicated logs rows emit one real record per request and compare none, OTLP, console and both; console includes Docker stdout cost. The application default includes both OTLP and console. Final shutdown flush is outside micro timing. These settings materially influence overhead.\n\n## Macro\n\n![Mixed workload overhead](docs/mixed-overhead.svg)\n\n| Variant | Workload | Concurrency | n | req/s | req/s min–max | p99 ms | CPU µs/request | CPU Δ % | Throughput loss % | RSS MiB | RSS Δ MiB | Heap MiB |\n| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n`;
const summary = [];
for (const [key, rows] of [...groups.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
	const [variant, workload, concurrency] = key.split("|");
	const baseline = groups.get(`baseline|${workload}|${concurrency}`) ?? [];
	const paired = rows.flatMap((row) => {
		const base = baseline.find((candidate) => candidate.repetition === row.repetition);
		return base
			? [
					{
						cpu: (row.cpuUsPerRequest / base.cpuUsPerRequest - 1) * 100,
						throughput: (1 - row.throughput / base.throughput) * 100,
						rss: (row.rssPeak - base.rssPeak) / 1048576,
					},
				]
			: [];
	});
	const value = {
		variant,
		workload,
		concurrency,
		n: rows.length,
		rps: median(rows.map((row) => row.throughput)),
		p99: median(rows.map((row) => row.latencyMs.p99)),
		cpu: median(rows.map((row) => row.cpuUsPerRequest)),
		cpuDelta: median(paired.map((row) => row.cpu)),
		throughputLoss: median(paired.map((row) => row.throughput)),
		rss: median(rows.map((row) => row.rssPeak)) / 1048576,
		rssDelta: median(paired.map((row) => row.rss)),
		heap: median(rows.map((row) => row.heapPeak)) / 1048576,
	};
	summary.push(value);
	report += `| ${variant} | ${workload} | ${concurrency} | ${value.n} | ${fmt(value.rps)} | ${fmt(Math.min(...rows.map((row) => row.throughput)))}–${fmt(Math.max(...rows.map((row) => row.throughput)))} | ${fmt(value.p99)} | ${fmt(value.cpu)} | ${paired.length ? fmt(value.cpuDelta) : "—"} | ${paired.length ? fmt(value.throughputLoss) : "—"} | ${fmt(value.rss)} | ${paired.length ? fmt(value.rssDelta) : "—"} | ${fmt(value.heap)} |\n`;
}
report +=
	"\n## Micro\n\nEach micro cycle uses real services in a fresh Bun process and a sequential loop. Wall time includes network/backend latency; process CPU excludes backend CPU. RSS/heap are end snapshots, not peaks or total allocations. Negative differences cannot demonstrate zero cost.\n\n| Variant | Operation | n | CPU µs/cycle | CPU Δ % | Wall µs/cycle | RSS after MiB | Heap after MiB |\n| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |\n";
const microGroups = Map.groupBy(micro, (row) => `${row.variant}|${row.name}`);
for (const [key, rows] of [...microGroups.entries()].toSorted(([a], [b]) => a.localeCompare(b))) {
	const [variant, name] = key.split("|");
	const base = microGroups.get(`baseline|${name}`) ?? [];
	const ratios = rows.flatMap((row) => {
		const b = base.find((candidate) => candidate.repetition === row.repetition);
		return b ? [(row.cpuUsPerCycle / b.cpuUsPerCycle - 1) * 100] : [];
	});
	report += `| ${variant} | ${name} | ${rows.length} | ${fmt(median(rows.map((row) => row.cpuUsPerCycle)))} | ${ratios.length ? fmt(median(ratios)) : "—"} | ${fmt(median(rows.map((row) => (row.elapsedMs * 1000) / row.count)))} | ${fmt(median(rows.map((row) => row.rssAfter)) / 1048576)} | ${fmt(median(rows.map((row) => row.heapAfter)) / 1048576)} |\n`;
}
report += `\n## Validation and profiles\n\n${macro.filter((row) => row.errors > 0).length} macro samples had HTTP errors. ${macro.filter((row) => /error|dropped|timeout|timed out/i.test(row.sdkDiagnostics)).length} samples contain SDK diagnostics requiring review. All raw runs and calibration failures are retained. See artifacts/validation for complete test logs.\n\nBun CPU profiles (.cpuprofile) and heap profiles / snapshots (.heapprofile) are under artifacts/profiles. OTel eBPF profiles are in artifacts/ebpf-profiles.jsonl. The eBPF receiver reports native/kernel CPU stacks; JavaScriptCore stack symbolization is not promised by upstream. Do not infer JS allocations from CPU samples. Separate profile timestamps identify diagnostic runs; no trace-to-profile sample linkage is fabricated.\n\nThese are lab observations, not universal production guarantees. The Proxmox host is shared with other VMs; use ranges and repeated measurements before treating small deltas as significant. PostgreSQL uses tmpfs; S3 uses an isolated Docker volume with real writes. Kernel observer CPU/memory belongs to a separate container and is captured in system monitoring.\n`;
await writeFile("BENCHMARKS.md", report);
await writeFile(
	"artifacts/summary.json",
	JSON.stringify(
		{ macro: summary, macroSamples: macro.length, microSamples: micro.length },
		null,
		2,
	),
);
console.log(`Analyzed ${macro.length} macro and ${micro.length} micro samples`);
