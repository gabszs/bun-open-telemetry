import { readFile, writeFile, appendFile } from "node:fs/promises";
import { z } from "zod";
const directory = "artifacts/short-ablation";
const phases = z
	.array(
		z.object({
			name: z.string(),
			heap: z.boolean(),
			ebpf: z.boolean(),
			disabled: z.boolean(),
			startedAt: z.iso.datetime(),
			endedAt: z.iso.datetime(),
			throughput: z.number(),
			errors: z.number(),
			sdkDiagnostics: z.string(),
		}),
	)
	.parse(
		(await readFile(`${directory}/results.jsonl`, "utf8"))
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line)),
	);
if (phases.length !== 5 || phases.some((phase) => phase.errors !== 0))
	throw new Error("Expected five successful phases");
const point = z.object({ timeUnixNano: z.string().regex(/^\d+$/) });
const aggregation = z.object({ dataPoints: z.array(point) });
const payload = z.object({
	resourceMetrics: z.array(
		z.object({
			resource: z.object({
				attributes: z.array(
					z.object({
						key: z.string(),
						value: z.object({ stringValue: z.string().optional() }),
					}),
				),
			}),
			scopeMetrics: z.array(
				z.object({
					metrics: z.array(
						z.object({
							name: z.string(),
							gauge: aggregation.optional(),
							sum: aggregation.optional(),
							histogram: aggregation.optional(),
						}),
					),
				}),
			),
		}),
	),
});
const observations = [];
for (const line of (await readFile(`${directory}/metrics.jsonl`, "utf8"))
	.trim()
	.split("\n")
	.filter(Boolean)) {
	for (const resource of payload.parse(JSON.parse(line)).resourceMetrics) {
		const service = resource.resource.attributes.find(
			(attribute) => attribute.key === "service.name",
		)?.value.stringValue;
		for (const scope of resource.scopeMetrics)
			for (const metric of scope.metrics)
				for (const data of (metric.gauge ?? metric.sum ?? metric.histogram)?.dataPoints ??
					[])
					observations.push({
						service,
						name: metric.name,
						time: BigInt(data.timeUnixNano),
					});
	}
}
const stat = z.object({
	Name: z.string(),
	CPUPerc: z.string(),
	MemUsage: z.string(),
	collectedAt: z.iso.datetime({ offset: true }),
});
const stats = (await readFile(`${directory}/docker-stats.jsonl`, "utf8"))
	.trim()
	.split("\n")
	.filter(Boolean)
	.map((line) => stat.parse(JSON.parse(line)));
const verification = [];
for (const phase of phases) {
	const start = BigInt(Date.parse(phase.startedAt)) * 1000000n,
		end = BigInt(Date.parse(phase.endedAt)) * 1000000n;
	const records = observations.filter(
		(record) =>
			record.service === `short-${phase.name}` && record.time >= start && record.time <= end,
	);
	const heap = records.filter(
		(record) =>
			record.name === "node.runtime.heap.size" ||
			record.name === "node.runtime.heap.space.used",
	);
	if (!phase.disabled && records.length === 0)
		throw new Error(`No timed metric collection: ${phase.name}`);
	if (phase.heap && heap.length === 0) throw new Error(`Heap was not collected: ${phase.name}`);
	if (!phase.heap && heap.length > 0) throw new Error(`Unexpected heap census: ${phase.name}`);
	const observer = stats.filter(
		(record) =>
			record.Name === "otel-bun-lab-profiler-1" &&
			Date.parse(record.collectedAt) >= Date.parse(phase.startedAt) &&
			Date.parse(record.collectedAt) <= Date.parse(phase.endedAt),
	);
	if (phase.ebpf && observer.length === 0)
		throw new Error(`Missing observer stats: ${phase.name}`);
	if (!phase.ebpf && observer.length > 0)
		throw new Error(`eBPF active during off phase: ${phase.name}`);
	const percent = observer.length
		? observer.reduce(
				(sum, record) => sum + z.coerce.number().parse(record.CPUPerc.replace("%", "")),
				0,
			) / observer.length
		: 0;
	verification.push({
		phase: phase.name,
		timedMetricPoints: records.length,
		timedHeapPoints: heap.length,
		collectionTimestamps: [...new Set(records.map((record) => String(record.time)))],
		sdkDiagnosticLines: phase.sdkDiagnostics
			.split("\n")
			.filter((line) => /error|warn|dropped|timeout/iu.test(line)),
		observerSamples: observer.length,
		observerMeanCpuPercent: percent,
		observerCpuUsPerRequest: ((percent / 100) * 1000000) / phase.throughput,
		observerMemoryExamples: observer.slice(-3).map((record) => record.MemUsage),
	});
}
await writeFile(`${directory}/verification.json`, JSON.stringify(verification, null, 2));
await appendFile(
	"docs/SHORT-ABLATION.md",
	"\n## Collection verification and separate observer cost\n\nThe received metric timestamps fall inside each instrumented load window. Heap census/space metrics are absent in heap-off phases and present in heap-on phases. Docker monitoring shows no profiler process during eBPF-off windows.\n\n| Scenario | Timed metric points | Timed heap points | Observer mean CPU % (100% = one core) | Observer CPU µs/request, estimated |\n| --- | ---: | ---: | ---: | ---: |\n" +
		verification
			.map(
				(row) =>
					`| ${row.phase} | ${row.timedMetricPoints} | ${row.timedHeapPoints} | ${row.observerMeanCpuPercent.toFixed(2)} | ${row.observerCpuUsPerRequest.toFixed(2)} |`,
			)
			.join("\n") +
		"\n\nObserver values are sampled Docker CPU percentages averaged over the phase, separate from application process CPU. They include native/kernel sampling, symbol processing and real file export. See verification.json for retained evidence.\n",
);
console.log(JSON.stringify(verification, null, 2));
