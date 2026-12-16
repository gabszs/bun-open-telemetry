import { readdir, readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
const cpuSchema = z.object({
	nodes: z.array(
		z.object({
			id: z.number(),
			callFrame: z.object({
				functionName: z.string(),
				url: z.string(),
				lineNumber: z.number(),
			}),
		}),
	),
	startTime: z.number(),
	endTime: z.number(),
	samples: z.array(z.number()).default([]),
});
const heapSchema = z.object({
	snapshot: z.object({
		node_count: z.number(),
		edge_count: z.number(),
		meta: z.object({ node_fields: z.array(z.string()) }),
	}),
	nodes: z.array(z.number()),
});
const metaSchema = z.object({
	variant: z.string(),
	hostPid: z.string(),
	containerId: z.string(),
	heapFormat: z.string(),
	startedAt: z.string(),
	endedAt: z.string(),
});
const files = await readdir("artifacts/profiles");
const reports = [];
for (const file of files.filter((name) => name.endsWith(".cpuprofile")).toSorted()) {
	const variant = file.replace(".cpuprofile", "");
	const cpu = cpuSchema.parse(JSON.parse(await readFile(`artifacts/profiles/${file}`, "utf-8")));
	const heap = heapSchema.parse(
		JSON.parse(await readFile(`artifacts/profiles/${variant}.heapprofile`, "utf-8")),
	);
	const metadata = metaSchema.parse(
		JSON.parse(await readFile(`artifacts/profiles/${variant}.json`, "utf-8")),
	);
	if (cpu.samples.length === 0) throw new Error(`Empty CPU profile for ${variant}`);
	const counts = new Map<number, number>();
	for (const sample of cpu.samples) counts.set(sample, (counts.get(sample) ?? 0) + 1);
	const nodes = new Map(cpu.nodes.map((node) => [node.id, node]));
	const hot = [...counts]
		.map(([id, count]) => ({
			function: nodes.get(id)?.callFrame.functionName || "(anonymous)",
			url: nodes.get(id)?.callFrame.url ?? "",
			line: nodes.get(id)?.callFrame.lineNumber ?? -1,
			count,
			share: (count / cpu.samples.length) * 100,
		}))
		.toSorted((a, b) => b.count - a.count)
		.slice(0, 12);
	const width = heap.snapshot.meta.node_fields.length;
	const offset = heap.snapshot.meta.node_fields.indexOf("self_size");
	if (offset < 0 || width === 0 || heap.nodes.length % width !== 0)
		throw new Error(`Invalid heap graph for ${variant}`);
	let selfBytes = 0;
	for (let index = offset; index < heap.nodes.length; index += width)
		selfBytes += heap.nodes[index] ?? 0;
	reports.push({
		variant,
		samples: cpu.samples.length,
		windowSeconds: (cpu.endTime - cpu.startTime) / 1e6,
		heapNodes: heap.snapshot.node_count,
		heapSelfMiB: selfBytes / 1048576,
		metadata,
		hot,
	});
}
const clean = (value: string) => value.replaceAll("|", "\\|").replaceAll("\n", " ").slice(0, 130);
let text =
	"# CPU and heap profile inventory\n\nThese are separate diagnostic passes, not the unprofiled overhead timings. CPU percentages below are shares of captured JavaScript VM samples, not process CPU utilization or causal trace attribution. Native/kernel stacks are in the OTel eBPF file. Heap values sum object-graph self sizes after shutdown/drain; they are neither RSS nor total allocations.\n\n| Variant | CPU samples | Profile window s | Heap nodes | Heap self MiB | Linux host PID |\n| --- | ---: | ---: | ---: | ---: | --- |\n";
for (const report of reports)
	text += `| ${report.variant} | ${report.samples} | ${report.windowSeconds.toFixed(2)} | ${report.heapNodes} | ${report.heapSelfMiB.toFixed(2)} | ${report.metadata.hostPid} |\n`;
for (const report of reports) {
	text += `\n## ${report.variant}\n\nContainer: ${report.metadata.containerId}. UTC load window: ${report.metadata.startedAt} – ${report.metadata.endedAt}.\n\n| Function | File | Sample share % |\n| --- | --- | ---: |\n`;
	for (const hot of report.hot) {
		text += `| ${clean(hot.function)} | ${clean(hot.url)}:${hot.line + 1} | ${hot.share.toFixed(2)} |\n`;
	}
}
text +=
	"\nLoad .cpuprofile in Chrome DevTools Performance and .heapsnapshot in Memory. Original Bun .heapprofile files are preserved too. The host PID/container/time mapping supports temporal filtering of the eBPF stream; no sample-to-span linkage is asserted.\n";
await writeFile("docs/PROFILES.md", text);
await writeFile("artifacts/profile-summary.json", JSON.stringify(reports, null, 2));
console.log(`Validated ${reports.length} CPU profiles and heap graphs`);
