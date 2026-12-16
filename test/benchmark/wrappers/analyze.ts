import { readFile, writeFile, readdir } from "node:fs/promises";
import { z } from "zod";
const directory = "artifacts/wrappers";
const phases = ["before", "after-full", "after-no-statement", "after-no-lua", "after-lean"];
const macroSchema = z.object({
	variant: z.string(),
	workload: z.string(),
	concurrency: z.number(),
	repetition: z.number(),
	cpuUsPerRequest: z.number(),
	completed: z.number(),
	throughput: z.number(),
	errors: z.number(),
	rssPeak: z.number(),
	heapPeak: z.number(),
	cgroupPeak: z.number(),
	sdkDiagnostics: z.string(),
	latencyMs: z.object({ p50: z.number(), p95: z.number(), p99: z.number() }),
});
const microSchema = z.object({
	variant: z.string(),
	repetition: z.number(),
	results: z.array(
		z.object({
			name: z.string(),
			count: z.number(),
			cpuUsPerCycle: z.number(),
			elapsedMs: z.number(),
			rssBefore: z.number(),
			rssAfter: z.number(),
			heapBefore: z.number(),
			heapAfter: z.number(),
		}),
	),
});
const apiSchema = z.object({
	phase: z.string(),
	cpus: z.number(),
	workload: z.string(),
	completed: z.number(),
	errors: z.number(),
	cycleErrors: z.number(),
	requestsPerSecond: z.number(),
	cpuCores: z.number(),
	cpuUsPerRequest: z.number(),
	rssPeakMiB: z.number(),
	cgroupPeakMiB: z.number(),
	droppedSpans: z.number(),
	latencyMs: z.object({ p95: z.number() }),
});
const median = (values: number[]) => {
	const sorted = values.toSorted((a, b) => a - b);
	const at = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? (sorted[at] ?? 0) : ((sorted[at - 1] ?? 0) + (sorted[at] ?? 0)) / 2;
};
const range = (values: number[]) => ({
	median: median(values),
	min: Math.min(...values),
	max: Math.max(...values),
});
const change = (after: number, before: number) => (before ? (after / before - 1) * 100 : 0);
const macros = [];
const micros = [];
const lua = [];
for (const phase of phases) {
	const path = `${directory}/${phase}/artifacts`;
	const files = await readdir(path);
	for (const file of files) {
		if (file.startsWith("macro-") && file.endsWith(".jsonl")) {
			const stamp = file.slice(6, -6);
			const environment = z
				.object({
					cfg: z.object({ REPETITIONS: z.number(), DURATION_SECONDS: z.number() }),
				})
				.parse(JSON.parse(await readFile(`${path}/environment-${stamp}.json`, "utf8")));
			for (const line of (await readFile(`${path}/${file}`, "utf8")).trim().split("\n")) {
				const row = macroSchema.parse(JSON.parse(line));
				const diagnostics =
					/Dropped|queue.*full|failed to export|export.*failed|ECONN|ETIMEDOUT|timed out/iu.test(
						row.sdkDiagnostics,
					);
				macros.push({
					...row,
					phase,
					stage: environment.cfg.REPETITIONS > 1 ? "confirm" : "coverage",
					qualified: row.errors === 0 && !diagnostics,
					source: `${path}/${file}`,
				});
			}
		}
		if (file.startsWith("micro-") && file.endsWith(".jsonl"))
			for (const line of (await readFile(`${path}/${file}`, "utf8")).trim().split("\n")) {
				const row = microSchema.parse(JSON.parse(line));
				for (const result of row.results)
					micros.push({
						...result,
						variant: row.variant,
						repetition: row.repetition,
						phase,
					});
			}
		if (file === "lua-micro.jsonl")
			for (const line of (await readFile(`${path}/${file}`, "utf8")).trim().split("\n"))
				lua.push({
					phase,
					...z
						.object({
							repetition: z.number(),
							count: z.number(),
							cpuUsPerCycle: z.number(),
							rssBefore: z.number(),
							rssAfter: z.number(),
							heapBefore: z.number(),
							heapAfter: z.number(),
						})
						.parse(JSON.parse(line)),
				});
	}
}
const microGroups = [];
for (const key of new Set(
	micros.map((row) => JSON.stringify([row.phase, row.variant, row.name])),
)) {
	const [phase, variant, workload] = z
		.tuple([z.string(), z.string(), z.string()])
		.parse(JSON.parse(key));
	const rows = micros.filter(
		(row) => row.phase === phase && row.variant === variant && row.name === workload,
	);
	microGroups.push({
		phase,
		variant,
		workload,
		n: rows.length,
		cpuUs: range(rows.map((row) => row.cpuUsPerCycle)),
		rssAfterMiB: range(rows.map((row) => row.rssAfter / 1048576)),
		heapAfterMiB: range(rows.map((row) => row.heapAfter / 1048576)),
	});
}
const macroGroups = [];
for (const key of new Set(
	macros.map((row) =>
		JSON.stringify([row.phase, row.stage, row.variant, row.workload, row.concurrency]),
	),
)) {
	const [phase, stage, variant, workload, concurrency] = z
		.tuple([z.string(), z.string(), z.string(), z.string(), z.number()])
		.parse(JSON.parse(key));
	const rows = macros.filter(
		(row) =>
			row.phase === phase &&
			row.stage === stage &&
			row.variant === variant &&
			row.workload === workload &&
			row.concurrency === concurrency,
	);
	const qualified = rows.filter((row) => row.qualified);
	macroGroups.push({
		phase,
		stage,
		variant,
		workload,
		concurrency,
		n: rows.length,
		qualified: qualified.length,
		errors: rows.reduce((sum, row) => sum + row.errors, 0),
		cpuUs: qualified.length ? range(qualified.map((row) => row.cpuUsPerRequest)) : null,
		rps: qualified.length ? range(qualified.map((row) => row.throughput)) : null,
		rssMiB: qualified.length ? range(qualified.map((row) => row.rssPeak / 1048576)) : null,
		p95: qualified.length ? range(qualified.map((row) => row.latencyMs.p95)) : null,
	});
}
if (macros.length !== 276 || micros.length !== 126 || lua.length !== 15)
	throw new Error(
		`Incomplete template matrix: ${macros.length} macro, ${micros.length} micro, ${lua.length} Lua`,
	);
const api = z.array(apiSchema).parse(
	(await readFile(`${directory}/api/results.jsonl`, "utf8"))
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line)),
);
if (api.length !== 18 || api.some((row) => row.errors || row.cycleErrors || row.droppedSpans))
	throw new Error("Incomplete/unqualified actual API run");
const summary = {
	generatedAt: new Date().toISOString(),
	macroCases: macros.length,
	microCases: micros.length,
	luaCases: lua.length,
	apiCases: api.length,
	unqualifiedMacroCases: macros.filter((row) => !row.qualified),
	macroGroups,
	microGroups,
	lua,
	api,
};
await writeFile(`${directory}/summary.json`, JSON.stringify(summary, null, 2));
let report =
	"# Wrapper caches: measured before/after\n\nBun 1.4.5 Linux x86_64, real PostgreSQL/Redis/S3/HTTP dependencies, 100% root sampling. Before is a frozen image/source snapshot. After-full enables metadata/proxy/tagged-template caches and preserves default attributes. The other after variants independently disable Redis statement or direct Lua detail capture. No performance gain is assumed. The test VM runs on a shared Proxmox host; phases are sequential rather than interleaved. Host contention and drift limit causal interpretation of small differences.\n\nThe original template micro/macro/profile scenarios are covered. The coverage pass uses 16/64/256 clients, 2 s warmup + 5 s measurement, one pass per case; use it as broad coverage, not statistical proof. Four all-instrumentation cases repeat three times at 64 clients, 3 s warmup + 15 s measurement. Micro cases repeat three times with 2,000 cycles. Every macro sample starts a fresh Bun child under the same supervisor protocol before/after; target budget is 2 CPUs / 1 GiB, including the supervisor in cgroup memory. The generator has 2 CPUs / 1 GiB; high-concurrency coverage throughput can be client-limited, so the repeated all-instrumentation cases and CPU/request comparisons carry more weight than native maximum-throughput claims. eBPF stays active in template phases. Metrics collect each second, matching the earlier template matrix.\n\nThe earlier Docker-recreate calibration remains in artifacts/wrappers/calibration-docker-recreate and is excluded from these comparisons. Actual API results separately use 60 s metrics and no profiler/eBPF.\n\n## Repeated macro cases\n\n| Phase | Workload | n valid/total | req/s median | CPU µs/request median (min–max) | CPU change vs before % | Sampled RSS MiB median | p95 ms median |\n| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |\n";
for (const row of macroGroups.filter((item) => item.stage === "confirm")) {
	const before = macroGroups.find(
		(base) =>
			base.phase === "before" &&
			base.stage === row.stage &&
			base.variant === row.variant &&
			base.workload === row.workload &&
			base.concurrency === row.concurrency,
	);
	if (!row.cpuUs || !row.rps || !row.rssMiB || !row.p95 || !before?.cpuUs) continue;
	report += `| ${row.phase} | ${row.workload} | ${row.qualified}/${row.n} | ${row.rps.median.toFixed(1)} | ${row.cpuUs.median.toFixed(2)} (${row.cpuUs.min.toFixed(2)}–${row.cpuUs.max.toFixed(2)}) | ${change(row.cpuUs.median, before.cpuUs.median).toFixed(2)} | ${row.rssMiB.median.toFixed(2)} | ${row.p95.median.toFixed(2)} |\n`;
}
report +=
	"\n## Micro\n\nCPU includes the native operation, SDK/context/export work and wrapper. It is not pure proxy CPU. Memory is a before/after snapshot, not an allocation rate or sampled peak.\n\n| Phase | Instrumentation mode | Workload | n | CPU µs/cycle median (min–max) | Change vs matching before % | RSS after MiB median |\n| --- | --- | --- | ---: | ---: | ---: | ---: |\n";
for (const row of microGroups) {
	const base = microGroups.find(
		(before) =>
			before.phase === "before" &&
			before.variant === row.variant &&
			before.workload === row.workload,
	);
	report += `| ${row.phase} | ${row.variant} | ${row.workload} | ${row.n} | ${row.cpuUs.median.toFixed(2)} (${row.cpuUs.min.toFixed(2)}–${row.cpuUs.max.toFixed(2)}) | ${base ? change(row.cpuUs.median, base.cpuUs.median).toFixed(2) : "—"} | ${row.rssAfterMiB.median.toFixed(2)} |\n`;
}
report +=
	"\n## Independent Redis Lua capture controls\n\nTwo real native EVAL/EVALSHA commands per cycle, ~8 KiB script input, 2,000 cycles, three repetitions. Metrics/logs are disabled and trace batches are limited to 512 spans to keep the larger source payloads below receiver request limits. The before image did not patch direct EVAL/EVALSHA, so its native result is not a cache-only comparison; the four after configurations provide equivalent span coverage and isolate the detail-field cost.\n\n| Phase | CPU µs/cycle median (min–max) | Change vs after-full % | RSS after MiB median | Heap after MiB median |\n| --- | ---: | ---: | ---: | ---: |\n";
const luaFull = median(
	lua.filter((row) => row.phase === "after-full").map((row) => row.cpuUsPerCycle),
);
for (const phase of phases) {
	const rows = lua.filter((item) => item.phase === phase);
	if (!rows.length) continue;
	const stats = range(rows.map((row) => row.cpuUsPerCycle));
	report += `| ${phase} | ${stats.median.toFixed(2)} (${stats.min.toFixed(2)}–${stats.max.toFixed(2)}) | ${phase === "before" ? "not equivalent coverage" : change(stats.median, luaFull).toFixed(2)} | ${median(rows.map((row) => row.rssAfter / 1048576)).toFixed(2)} | ${median(rows.map((row) => row.heapAfter / 1048576)).toFixed(2)} |\n`;
}
report +=
	"\n## Actual Loglog API\n\nActual Better Auth, PostgreSQL on tmpfs, Redis and agents dependency; no AI inference. External dependencies are outside the API budget. One Bun process, 16 clients, 5 s warmup + 65 s measurement, 100% sampling, heap enabled and metrics every 60 s, no eBPF or Bun profiling. Better Auth internal spans remain enabled for every variant. One pass per case. Identical frozen application/dependency sources are recorded in artifacts/wrappers/api-source-manifest.json. Final integration validation uses separately refreshed source snapshots recorded in artifacts/wrappers/validation/sources-ready.json.\n\n| CPU / GiB | Phase | Workload | req/s | CPU µs/request | CPU change vs before % | CPU cores (% budget) | Sampled RSS MiB | p95 ms | Errors |\n| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n";
for (const row of api) {
	const base = api.find(
		(before) =>
			before.phase === "before" &&
			before.cpus === row.cpus &&
			before.workload === row.workload,
	);
	if (!base) throw new Error("Missing API baseline");
	report += `| ${row.cpus}/${row.cpus} | ${row.phase} | ${row.workload} | ${row.requestsPerSecond.toFixed(2)} | ${row.cpuUsPerRequest.toFixed(2)} | ${change(row.cpuUsPerRequest, base.cpuUsPerRequest).toFixed(2)} | ${row.cpuCores.toFixed(3)} (${((row.cpuCores / row.cpus) * 100).toFixed(1)}%) | ${row.rssPeakMiB.toFixed(2)} | ${row.latencyMs.p95.toFixed(2)} | ${row.errors} |\n`;
}
report += `\n## Qualification and artifacts\n\n${macros.reduce((sum, row) => sum + row.completed, 0).toLocaleString("en-US")} completed requests in template measurement windows and ${api.reduce((sum, row) => sum + row.completed, 0).toLocaleString("en-US")} in actual API measurement windows (warmups excluded). ${macros.length} template macro cases, ${micros.length} micro cases, ${lua.length} Lua cases and ${api.length} actual API cases. ${macros.filter((row) => !row.qualified).length} template macro cases are unqualified because of HTTP errors or SDK diagnostics; they remain in raw results and are excluded from valid CPU/throughput summaries. See artifacts/wrappers/summary.json for the complete coverage matrix, ranges, diagnostics and raw sources.\n\nKernel/native eBPF files and separate Bun CPU/heap diagnostic profiles are retained per phase. eBPF is not a guaranteed JSC unwinder. Heap profiles are retained-state snapshots rather than allocation-rate measurements. Unprofiled timing results are separate from Bun diagnostic profile runs.\n\nSmall differences, overlapping ranges and single-pass cases do not establish a reliable gain. Compare after-full against before to assess caches at unchanged visibility. Compare reduced-capture modes against after-full to assess the cost of the optional fields. Root-sampling defaults and span/attribute integrity are verified separately with real collector payloads and native contract tests.\n`;
await writeFile("docs/WRAPPER-OPTIMIZATION.md", report);
console.log(
	`Saved wrapper report: ${macros.length} macro, ${micros.length} micro, ${api.length} API cases`,
);
