import { appendFile, readFile } from "node:fs/promises";
import { z } from "zod";

import { command, ready, load, state, sampler } from "./run";
const directory = "artifacts/capacity-loglog",
	api = "loglog-capacity-api-1";
const historySchema = z.object({
	cpus: z.number(),
	workload: z.string(),
	phase: z.string(),
	qualified: z.boolean(),
});
const rows = (await readFile(`${directory}/results.jsonl`, "utf8"))
	.trim()
	.split("\n")
	.map((line) => historySchema.parse(JSON.parse(line)));
for (const cpus of [1, 2]) {
	const previous = rows.findLast(
		(row) => row.cpus === cpus && row.workload === "crud" && row.phase === "confirmation",
	);
	if (previous?.qualified) continue;
	await command(["docker", "stop", "--time", "15", api, "loglog-capacity-agents-1"]);
	await command([
		"docker",
		"update",
		"--cpus",
		String(cpus),
		"--memory",
		`${cpus}g`,
		"--memory-swap",
		`${cpus}g`,
		api,
	]);
	await command(["docker", "start", api, "loglog-capacity-agents-1"]);
	await Bun.sleep(3000);
	await ready();
	await load("crud", 1, 4);
	const snapshot = await sampler(),
		before = await snapshot(),
		samples = [before];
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
	const startedAt = new Date().toISOString(),
		start = performance.now();
	const result = await load("crud", 8, 65);
	const elapsed = (performance.now() - start) / 1000;
	observing = false;
	await observer;
	try {
		samples.push(await snapshot());
	} catch {}
	const after = samples.at(-1) ?? before,
		current = await state();
	const qualified =
		result.errors === 0 &&
		result.cycleErrors === 0 &&
		current.Running &&
		!current.OOMKilled &&
		result.latencyMs.p95 <= 250 &&
		result.latencyMs.p99 <= 1000;
	const row = {
		cpus,
		memoryGiB: cpus,
		phase: "confirmation",
		reason: "Lower concurrency after failed original confirmation; earlier errors retained",
		startedAt,
		endedAt: new Date().toISOString(),
		...result,
		qualified,
		state: current,
		cpuCores: (after.cpuUs - before.cpuUs) / (elapsed * 1e6),
		cpuQuotaPercent: (100 * (after.cpuUs - before.cpuUs)) / (elapsed * 1e6 * cpus),
		cpuUsPerRequest: (after.cpuUs - before.cpuUs) / Math.max(result.completed, 1),
		rssPeakMiB: Math.max(...samples.map((value) => value.rssBytes)) / 1048576,
		cgroupPeakMiB: Math.max(...samples.map((value) => value.memoryBytes)) / 1048576,
		throttledUs: after.throttledUs - before.throttledUs,
		throttledPeriods: after.throttledPeriods - before.throttledPeriods,
		periods: after.periods - before.periods,
		samples,
	};
	await appendFile(`${directory}/results.jsonl`, JSON.stringify(row) + "\n");
	console.log(
		JSON.stringify({
			cpus,
			workload: row.workload,
			concurrency: 8,
			rps: row.requestsPerSecond,
			p95: row.latencyMs.p95,
			qualified,
			errors: row.errors,
			errorExamples: row.errorExamples,
		}),
	);
}
