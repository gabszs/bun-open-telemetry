import { createReadStream } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { z } from "zod";
const directory = "artifacts/wrappers";
const phases = ["before", "after-full", "after-no-statement", "after-no-lua", "after-lean"];
const metadataSchema = z.object({
	variant: z.string(),
	hostPid: z.string(),
	startedAt: z.string(),
	endedAt: z.string(),
});
const cpuSchema = z.object({
	nodes: z.array(
		z.object({
			id: z.number(),
			callFrame: z.object({ functionName: z.string(), url: z.string() }),
		}),
	),
	startTime: z.number(),
	endTime: z.number(),
	samples: z.array(z.number()),
});
const heapSchema = z.object({
	snapshot: z.object({
		node_count: z.number(),
		meta: z.object({ node_fields: z.array(z.string()) }),
	}),
	nodes: z.array(z.number()),
});
const numberString = z
	.union([z.string().regex(/^\d+$/u), z.number().int().nonnegative()])
	.transform(String);
const payloadSchema = z.object({
	dictionary: z.object({ stringTable: z.array(z.string()) }),
	resourceProfiles: z.array(
		z.object({
			resource: z.object({
				attributes: z
					.array(
						z.object({
							keyStrindex: z.number(),
							value: z.object({ intValue: numberString.optional() }),
						}),
					)
					.default([]),
			}),
			scopeProfiles: z.array(
				z.object({
					profiles: z.array(
						z.object({
							samples: z
								.array(
									z.object({
										timestampsUnixNano: z.array(numberString).default([]),
									}),
								)
								.default([]),
						}),
					),
				}),
			),
		}),
	),
});
const summary = [];
for (const phase of phases) {
	const path = `${directory}/${phase}/artifacts`;
	const files = await readdir(`${path}/profiles`);
	const profiles = [];
	for (const file of files.filter((item) => item.endsWith(".cpuprofile"))) {
		const variant = file.slice(0, -11);
		const cpu = cpuSchema.parse(JSON.parse(await readFile(`${path}/profiles/${file}`, "utf8")));
		const heap = heapSchema.parse(
			JSON.parse(await readFile(`${path}/profiles/${variant}.heapprofile`, "utf8")),
		);
		const metadata = metadataSchema.parse(
			JSON.parse(await readFile(`${path}/profiles/${variant}.json`, "utf8")),
		);
		if (!cpu.samples.length || cpu.endTime <= cpu.startTime)
			throw new Error(`Empty CPU profile: ${phase}/${variant}`);
		const width = heap.snapshot.meta.node_fields.length;
		const offset = heap.snapshot.meta.node_fields.indexOf("self_size");
		if (offset < 0 || !width || heap.nodes.length % width)
			throw new Error("Malformed heap graph");
		let bytes = 0;
		for (let index = offset; index < heap.nodes.length; index += width)
			bytes += heap.nodes[index] ?? 0;
		const counts = new Map<number, number>();
		for (const sample of cpu.samples) counts.set(sample, (counts.get(sample) ?? 0) + 1);
		const nodes = new Map(cpu.nodes.map((node) => [node.id, node]));
		const hot = [...counts]
			.map(([id, count]) => ({
				function: nodes.get(id)?.callFrame.functionName ?? "(unknown)",
				url: nodes.get(id)?.callFrame.url ?? "",
				samples: count,
				sharePercent: (count / cpu.samples.length) * 100,
			}))
			.toSorted((a, b) => b.samples - a.samples)
			.slice(0, 12);
		profiles.push({
			...metadata,
			cpuSamples: cpu.samples.length,
			cpuWindowSeconds: (cpu.endTime - cpu.startTime) / 1e6,
			heapNodes: heap.snapshot.node_count,
			retainedSelfMiB: bytes / 1048576,
			ebpfSamples: 0,
			hot,
		});
	}
	if (profiles.length !== (phase === "before" || phase === "after-full" ? 12 : 2))
		throw new Error(`Incomplete profiles for ${phase}`);
	let messages = 0;
	let totalSamples = 0;
	const byPid = new Map(profiles.map((profile) => [profile.hostPid, profile]));
	const lines = createInterface({
		input: createReadStream(`${path}/ebpf-profiles.jsonl`),
		crlfDelay: Infinity,
	});
	for await (const line of lines) {
		if (!line.trim()) continue;
		const payload = payloadSchema.parse(JSON.parse(line));
		messages++;
		for (const resource of payload.resourceProfiles) {
			const pid = resource.resource.attributes.find(
				(attribute) =>
					payload.dictionary.stringTable[attribute.keyStrindex] === "process.pid",
			)?.value.intValue;
			const target = pid ? byPid.get(pid) : undefined;
			for (const scope of resource.scopeProfiles)
				for (const profile of scope.profiles)
					for (const sample of profile.samples) {
						totalSamples += sample.timestampsUnixNano.length;
						if (target) {
							const start = BigInt(Date.parse(target.startedAt)) * 1000000n;
							const end = BigInt(Date.parse(target.endedAt)) * 1000000n;
							target.ebpfSamples += sample.timestampsUnixNano.filter((timestamp) => {
								const at = BigInt(timestamp);
								return at >= start && at <= end;
							}).length;
						}
					}
		}
	}
	if (!messages || profiles.some((profile) => !profile.ebpfSamples))
		throw new Error(`Missing eBPF samples inside a diagnostic load window: ${phase}`);
	summary.push({ phase, messages, totalSamples, profiles });
	await writeFile(
		`${path}/profile-verification.json`,
		JSON.stringify({ passed: true, phase, messages, totalSamples, profiles }, null, 2),
	);
}
await writeFile(
	`${directory}/profile-summary.json`,
	JSON.stringify({ passed: true, phases: summary }, null, 2),
);
let report =
	"# Wrapper profile inventory\n\nSeparate diagnostic passes, not unprofiled timings. Each app ran in Linux with CPU and retained-heap capture plus the host eBPF observer. Every diagnostic host PID has timestamped eBPF samples inside its recorded load window. The observer was stopped during the controlled final-image build between before/after measurements. eBPF is not a guaranteed JSC unwinder and no sample-to-span correlation is invented.\n\n| Phase | Mode | JS CPU samples | Retained heap self MiB | eBPF samples in load window | Host PID |\n| --- | --- | ---: | ---: | ---: | --- |\n";
for (const phase of summary)
	for (const profile of phase.profiles)
		report += `| ${phase.phase} | ${profile.variant} | ${profile.cpuSamples} | ${profile.retainedSelfMiB.toFixed(2)} | ${profile.ebpfSamples} | ${profile.hostPid} |\n`;
report +=
	"\nHeap self sizes describe retained objects after shutdown/draining; they are not RSS, peak memory or allocation rates. CPU samples are JavaScript VM sample counts, not function invocation counts or causal overhead attribution. Full sampled-function lists and raw CPU/heap/eBPF artifacts are retained per phase.\n";
await writeFile("docs/WRAPPER-PROFILES.md", report);
console.log(
	`Verified ${summary.reduce((sum, phase) => sum + phase.profiles.length, 0)} CPU/heap pairs and corresponding timed eBPF coverage`,
);
