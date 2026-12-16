import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";

import { loadResultSchema } from "./schemas";
const directory = process.env.CAPACITY_ARTIFACT_DIR ?? "artifacts/capacity-loglog";
const output = process.env.CAPACITY_REPORT ?? "docs/CAPACITY-LOGLOG.md";
const rowSchema = loadResultSchema.extend({
	cpus: z.number(),
	memoryGiB: z.number(),
	phase: z.enum(["ramp", "confirmation"]),
	startedAt: z.iso.datetime(),
	endedAt: z.iso.datetime(),
	qualified: z.boolean(),
	cpuCores: z.number(),
	cpuQuotaPercent: z.number(),
	rssPeakMiB: z.number(),
	cgroupPeakMiB: z.number(),
	throttledPeriods: z.number(),
	periods: z.number(),
	state: z.object({ Running: z.boolean(), OOMKilled: z.boolean() }),
});
const rows = (await readFile(`${directory}/results.jsonl`, "utf8"))
	.trim()
	.split("\n")
	.map((line) => rowSchema.parse(JSON.parse(line)));
const confirmations = [
	...new Map(
		rows
			.filter((row) => row.phase === "confirmation")
			.map((row) => [`${row.cpus}-${row.workload}`, row]),
	).values(),
];
if (confirmations.length !== new Set(rows.map((row) => row.workload)).size * 2)
	throw new Error("Expected six sustained confirmations");
const metricSchema = z.object({
	resourceMetrics: z.array(
		z.object({
			scopeMetrics: z.array(
				z.object({
					metrics: z.array(
						z.object({
							name: z.string(),
							gauge: z
								.object({
									dataPoints: z.array(
										z.object({
											timeUnixNano: z.string().regex(/^\d+$/),
											asInt: z.string().optional(),
											asDouble: z.number().optional(),
										}),
									),
								})
								.optional(),
						}),
					),
				}),
			),
		}),
	),
});
const heapPoints = [];
for (const line of (await readFile(`${directory}/metrics.jsonl`, "utf8"))
	.trim()
	.split("\n")
	.filter(Boolean))
	for (const resource of metricSchema.parse(JSON.parse(line)).resourceMetrics)
		for (const scope of resource.scopeMetrics)
			for (const metric of scope.metrics)
				if (metric.name === "node.runtime.heap.size")
					for (const point of metric.gauge?.dataPoints ?? [])
						heapPoints.push({
							time: BigInt(point.timeUnixNano),
							value: point.asDouble ?? Number(point.asInt ?? 0),
						});
const verify = [];
for (const row of confirmations) {
	const start = BigInt(Date.parse(row.startedAt)) * 1000000n,
		end = BigInt(Date.parse(row.endedAt)) * 1000000n;
	const points = heapPoints.filter(
		(point) => point.time >= start && point.time <= end && point.value > 0,
	);
	if (!points.length)
		throw new Error(`No actual timed heap collection: ${row.cpus} ${row.workload}`);
	verify.push({ cpus: row.cpus, workload: row.workload, timedHeapCollections: points.length });
}
await writeFile(`${directory}/verification.json`, JSON.stringify(verify, null, 2));
const fmt = (value: number) => value.toFixed(1);
let report = `# Capacidade instrumentada da API Loglog\n\nAPI real em Bun 1.4.5 Linux, um processo por contêiner, limites de **1 CPU / 1 GiB** e **2 CPUs / 2 GiB**. OTel ativo, sampling de 100%, heap JSC e compatibilidade ligados, métricas a cada 60 s, sem eBPF e sem profiling Bun. Traces/logs chegam a um collector real e são descartados após decodificação; métricas são gravadas para verificar a coleta. Logs usam OTLP+console, sem adicionar logs artificiais por requisição.\n\nPostgreSQL 17, Redis e o serviço real de agentes rodam fora do orçamento da API. PostgreSQL usa volume em disco com fsync/synchronous_commit ligados, pool da API de 10 conexões. O agente é utilizado na exclusão do chat, incluindo sua chamada HTTP de volta à API para verificar propriedade; nenhuma inferência de IA é executada. O gerador de carga também fica fora do limite.\n\nOito usuários foram cadastrados pela API, com senhas hashadas de verdade. A verificação de email foi marcada diretamente apenas na preparação das fixtures, sem envio de email externo. Login medido sempre valida a senha real via Bun.password.verify. Organizações, sessões e 96 registros iniciais de chat foram criados pelos endpoints reais. Cookies, autorização, isolamento de organização, validação de payload e persistência permanecem ativos. Rate limits foram desligados apenas no laboratório para medir capacidade sem respostas 429.\n\n## Capacidade sustentada observada\n\nRampa de 15 s por nível, seguida de confirmação de 65 s no melhor candidato. Critério adotado: zero erros de HTTP/contrato, p95 por requisição ≤250 ms e p99 ≤1 s para sessão/CRUD; para login, p95 do endpoint de login ≤2 s e p99 ≤5 s. CPU é uso agregado do cgroup da API; 100% da cota corresponde a todos os núcleos permitidos. RSS e memória do cgroup são picos amostrados a cada 500 ms, não alocações totais. Cada confirmação contém coleta real e positiva de heap.\n\n| Limite | Cenário | Concorrência | HTTP req/s | Fluxos/s | p95 HTTP ms | p95 login ms | CPU núcleos | CPU da cota % | RSS MiB | Cgroup MiB | Critério atendido |\n| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |\n`;
for (const row of confirmations) {
	report += `| ${row.cpus} CPU / ${row.memoryGiB} GiB | ${row.workload} | ${row.concurrency} | ${fmt(row.requestsPerSecond)} | ${fmt(row.cyclesPerSecond)} | ${fmt(row.latencyMs.p95)} | ${row.workload === "login" ? fmt(row.endpoints["auth.login"]?.p95 ?? 0) : "—"} | ${row.cpuCores.toFixed(2)} | ${fmt(row.cpuQuotaPercent)} | ${fmt(row.rssPeakMiB)} | ${fmt(row.cgroupPeakMiB)} | ${row.qualified ? "sim" : "não"} |\n`;
}
report +=
	"\n## O que cada fluxo faz\n\n- `session`: 80% GET da sessão autenticada e 20% GET de perfil protegido, passando por Better Auth, Redis e PostgreSQL. Um fluxo é uma requisição HTTP.\n- `crud`: GET da sessão, POST de chat, GET, PATCH, GET de confirmação, QUERY paginada e DELETE. **Sete requisições HTTP por fluxo CRUD**, além das chamadas internas reais do agente. O update é relido para verificar persistência; os payloads retornados são validados.\n- `login`: POST de login com senha real, GET da sessão retornada e POST de logout. **Três requisições HTTP por login completo**; use fluxos/s para saber logins/s.\n\n## Rampa, saturação e confirmações anteriores\n\n| Limite CPU | Cenário | Fase | Concorrência | req/s | p95 HTTP ms | CPU da cota % | RSS MiB | Erros HTTP | Erros de fluxo | OOM | Critério |\n| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |\n";
for (const row of rows)
	report += `| ${row.cpus} | ${row.workload} | ${row.phase} | ${row.concurrency} | ${fmt(row.requestsPerSecond)} | ${fmt(row.latencyMs.p95)} | ${fmt(row.cpuQuotaPercent)} | ${fmt(row.rssPeakMiB)} | ${row.errors} | ${row.cycleErrors} | ${row.state.OOMKilled ? "sim" : "não"} | ${row.qualified ? "sim" : "não"} |\n`;
report += `\n## Limites da conclusão\n\nForam ${rows.reduce((sum, row) => sum + row.completed, 0)} requisições medidas, com ${rows.reduce((sum, row) => sum + row.errors, 0)} erros HTTP e ${rows.reduce((sum, row) => sum + row.cycleErrors, 0)} fluxos falhos; níveis de sobrecarga ficam registrados, mesmo quando não qualificam. Não se contam respostas rápidas de erro como capacidade utilizável. A confirmação não é uma garantia de produção: são janelas de 65 s em uma VM de hypervisor compartilhado, com base pequena, tráfego HTTP interno sem TLS, sem think time e carga closed-loop sem correção de coordinated omission. Não há conclusão de vazamento ou de estabilidade de horas.\n\nO PostgreSQL apresentou latência alta de sincronização do disco neste host, registrada em pg-fsync.log. O CRUD pode atingir o limite de armazenamento/pool/dependências antes do limite de CPU da API. Dois núcleos para um único processo Bun também não significam automaticamente o dobro de capacidade do JavaScript. Não extrapole esses valores para respostas grandes, consultas complexas, S3 ou inferência de IA. Uma mistura de login e CRUD deve ser dimensionada conforme a frequência real de cada fluxo.\n\nDados brutos, configurações, limites efetivos, CPU throttling, amostras de memória e métricas: artifacts/capacity-loglog. O monitor Docker registra separadamente o consumo dos serviços externos e do gerador. A aplicação original não foi modificada para aumentar artificialmente os números.\n`;
if (process.env.CAPACITY_FASTDB === "true") {
	report = report
		.replace(
			"# Capacidade instrumentada da API Loglog",
			"# Controle da API Loglog com PostgreSQL em memória\n\n**Controle de limite superior: PostgreSQL real em tmpfs, sem persistência durável. Não substitui o resultado em disco. Apenas CRUD foi repetido; não houve inferência de IA nem mock de autenticação ou SQL.**",
		)
		.replace(
			"PostgreSQL usa volume em disco com fsync/synchronous_commit ligados",
			"PostgreSQL usa tmpfs (fsync configurado, mas sem persistência em disco)",
		)
		.replace("Rampa de 15 s por nível", "Rampa de 10 s por nível");
}
await writeFile(output, report);
console.log(
	JSON.stringify(
		{ confirmations: confirmations.length, rows: rows.length, heapVerified: verify },
		null,
		2,
	),
);
