import { readFile, writeFile, appendFile } from "node:fs/promises";
import { z } from "zod";

import { command } from "./run";
const directory = process.env.CAPACITY_ARTIFACT_DIR ?? "artifacts/capacity-loglog";
const output = process.env.CAPACITY_REPORT ?? "docs/CAPACITY-LOGLOG.md";
const schema = z.object({
	cpus: z.number(),
	workload: z.string(),
	phase: z.string(),
	startedAt: z.string(),
	endedAt: z.string(),
	qualified: z.boolean(),
});
const rows = (await readFile(`${directory}/results.jsonl`, "utf8"))
	.trim()
	.split("\n")
	.map((line) => schema.parse(JSON.parse(line)));
const evidence = [];
for (const [index, row] of rows.entries()) {
	const logs = await command([
		"docker",
		"logs",
		"--timestamps",
		"--since",
		row.startedAt,
		"--until",
		row.endedAt,
		"loglog-capacity-api-1",
	]);
	await writeFile(
		`${directory}/phase-${index}-${row.cpus}cpu-${row.workload}-${row.phase}.log`,
		logs,
	);
	const dropped = [...logs.matchAll(/Dropped (\d+) spans because maxQueueSize reached/gu)].reduce(
		(sum, match) => sum + Number(match[1]),
		0,
	);
	evidence.push({
		...row,
		droppedSpans: dropped,
		diagnostics: logs.split("\n").filter((line) => /error|warn|Dropped|timeout/iu.test(line)),
	});
}
await writeFile(`${directory}/diagnostics.json`, JSON.stringify(evidence, null, 2));
await appendFile(
	output,
	"\n## Diagnósticos do SDK por janela\n\nO sampling configurado é 100%, mas descarte por fila cheia é uma condição diferente. Os logs foram recortados pelos horários reais de cada medição. Estes contadores não provam retenção completa no backend.\n\n| CPU | Cenário | Fase | Qualificado HTTP/latência | Spans descartados reportados |\n| ---: | --- | --- | --- | ---: |\n" +
		evidence
			.filter((row) => row.droppedSpans > 0 || row.phase === "confirmation")
			.map(
				(row) =>
					`| ${row.cpus} | ${row.workload} | ${row.phase} | ${row.qualified ? "sim" : "não"} | ${row.droppedSpans} |`,
			)
			.join("\n") +
		"\n",
);
console.log(
	JSON.stringify(
		evidence.filter((row) => row.droppedSpans > 0),
		null,
		2,
	),
);
