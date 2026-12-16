import { writeFile, appendFile, mkdir } from "node:fs/promises";

import { command, ready, load, state, sampler } from "../capacity/run";
const directory = "artifacts/wrappers/api";
await mkdir(directory, { recursive: true });
const compose = [
	"docker",
	"compose",
	"-f",
	"test/benchmark/capacity/compose.yaml",
	"-f",
	"test/benchmark/wrappers/api-compose.yaml",
];
const phases = [
	{ name: "before", source: "/root/loglog-wrappers-baseline", statement: true, lua: true },
	{ name: "after-full", source: "/root/loglog-optimized", statement: true, lua: true },
	{ name: "after-lean", source: "/root/loglog-optimized", statement: false, lua: false },
];
async function composeCommand(args: string[], env: Record<string, string>) {
	const child = Bun.spawn([...compose, ...args], {
		env: { ...process.env, ...env },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code) throw new Error(out + err);
	return out + err;
}
const initial = { WRAPPER_API_SOURCE: phases[0]?.source ?? "/root/loglog-wrappers-baseline" };
await composeCommand(["--profile", "tools", "up", "-d"], initial);
await ready();
// Mastra initializes independently of API health; fixtures require its real delete route.
await command([
	"docker",
	"exec",
	"loglog-capacity-load-1",
	"bun",
	"-e",
	`
 let healthy = false;
 for (let attempt = 0; attempt < 240; attempt++) {
  try { if ((await fetch("http://agents:5053/health", {signal: AbortSignal.timeout(1000)})).ok) { healthy = true; break; } } catch {}
  await Bun.sleep(250);
 }
 if (!healthy) throw new Error("Agents dependency did not become healthy");
`,
]);
await writeFile(
	`${directory}/fixtures.log`,
	await command([
		"docker",
		"exec",
		"loglog-capacity-load-1",
		"bun",
		"/lab/test/benchmark/capacity/fixtures.ts",
	]),
);
// Existing capacity helper targets this persistent container name.
await command(["docker", "rename", "loglog-capacity-load-1", "loglog-capacity-load"]);
await writeFile(
	`${directory}/environment.json`,
	JSON.stringify(
		{
			startedAt: new Date().toISOString(),
			kernel: await command(["uname", "-a"]),
			sampling: 1,
			metricIntervalMs: 60000,
			heap: true,
			ebpf: false,
			profiling: false,
			authSpans: true,
			budgets: [
				{ cpu: 1, memoryGiB: 1 },
				{ cpu: 2, memoryGiB: 2 },
			],
			concurrency: 16,
			seconds: 65,
			warmup: 5,
			phases,
			postgres: "real PostgreSQL on tmpfs, external to the API budget",
		},
		null,
		2,
	),
);
for (const [cpus, memory] of [
	[1, "1g"],
	[2, "2g"],
] as const) {
	for (const phase of phases) {
		const env = {
			API_CPUS: String(cpus),
			API_MEMORY: memory,
			WRAPPER_API_SOURCE: phase.source,
			REDIS_STATEMENT: String(phase.statement),
			REDIS_LUA: String(phase.lua),
		};
		await composeCommand(["up", "-d", "--no-deps", "--force-recreate", "api"], env);
		await ready();
		await writeFile(
			`${directory}/${phase.name}-${cpus}-container.json`,
			await command(["docker", "inspect", "loglog-capacity-api-1"]),
		);
		for (const workload of ["session", "crud", "login"] as const) {
			await load(workload, 16, 5);
			const snapshot = await sampler();
			const before = await snapshot();
			const samples = [before];
			let observing = true;
			const observer = (async () => {
				while (observing) {
					await Bun.sleep(500);
					if (observing) samples.push(await snapshot());
				}
			})();
			const startedAt = new Date().toISOString();
			const start = performance.now();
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
			await writeFile(`${directory}/${phase.name}-${cpus}-${workload}.log`, logs);
			const row = {
				phase: phase.name,
				cpus,
				memory,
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
			await appendFile(`${directory}/results.jsonl`, JSON.stringify(row) + "\n");
			console.log(
				JSON.stringify({
					phase: phase.name,
					cpus,
					workload,
					rps: row.requestsPerSecond,
					cpuUsPerRequest: row.cpuUsPerRequest,
					rssMiB: row.rssPeakMiB,
					errors: row.errors,
					flowErrors: row.cycleErrors,
					droppedSpans: row.droppedSpans,
				}),
			);
			if (
				row.errors ||
				row.cycleErrors ||
				row.droppedSpans ||
				!row.state.Running ||
				row.state.OOMKilled
			)
				throw new Error("Unqualified API comparison: " + JSON.stringify(row.errorExamples));
		}
	}
}
await writeFile(
	`${directory}/complete.json`,
	JSON.stringify({ completedAt: new Date().toISOString() }, null, 2),
);
console.log("Actual API wrapper comparison complete");
