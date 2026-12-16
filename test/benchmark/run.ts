import { mkdir, appendFile, writeFile, readFile } from "node:fs/promises";
import { z } from "zod";

const cfg = z
	.object({
		REPETITIONS: z.coerce.number().int().positive().default(3),
		DURATION_SECONDS: z.coerce.number().positive().default(15),
		WARMUP_SECONDS: z.coerce.number().positive().default(3),
		CONCURRENCIES: z.string().default("16,64,256"),
		BENCH_VARIANTS: z.string().optional(),
		BENCH_WORKLOADS: z.string().optional(),
	})
	.parse(process.env);
const concurrencies = z
	.array(z.coerce.number().int().positive())
	.parse(cfg.CONCURRENCIES.split(","));
const statsSchema = z.object({
	cpu: z.object({ user: z.number(), system: z.number() }),
	memory: z.object({
		rss: z.number(),
		heapUsed: z.number(),
		heapTotal: z.number(),
		external: z.number(),
	}),
	cgroup: z.string().nullable(),
	pid: z.number(),
});
const loadSchema = z.object({
	statsBefore: statsSchema,
	statsAfter: statsSchema,
	workload: z.string(),
	concurrency: z.number(),
	elapsedSeconds: z.number(),
	completed: z.number(),
	errors: z.number(),
	throughput: z.number(),
	latencyMs: z.object({ p50: z.number(), p95: z.number(), p99: z.number(), max: z.number() }),
});
const variants = [
	"baseline",
	"sdk",
	"pg",
	"redis",
	"s3",
	"fetch",
	"runtime",
	"http",
	"host",
	"all",
	"logs-none",
	"logs-otlp",
	"logs-console",
	"logs-both",
] as const;
type Variant = (typeof variants)[number];
const workloads = ["pg", "cache", "s3", "fetch", "mixed", "cpu", "logs"];
const workloadFilter = cfg.BENCH_WORKLOADS
	? new Set<string>(
			z
				.array(z.enum(["pg", "cache", "s3", "fetch", "mixed", "cpu", "logs"]))
				.parse(cfg.BENCH_WORKLOADS.split(",")),
		)
	: undefined;
const selected = cfg.BENCH_VARIANTS
	? z.array(z.enum(variants)).parse(cfg.BENCH_VARIANTS.split(","))
	: [...variants];
const specific: Record<Variant, string[]> = {
	baseline: workloads,
	sdk: ["cpu", "mixed"],
	pg: ["pg", "mixed"],
	redis: ["cache", "mixed"],
	s3: ["s3", "mixed"],
	fetch: ["fetch", "mixed"],
	runtime: ["cpu", "mixed"],
	http: ["fetch", "mixed"],
	host: ["cpu", "mixed"],
	all: workloads,
	"logs-none": ["logs"],
	"logs-otlp": ["logs"],
	"logs-console": ["logs"],
	"logs-both": ["logs"],
};
const logExporters: Partial<Record<Variant, string>> = {
	"logs-none": "none",
	"logs-otlp": "otlp",
	"logs-console": "console",
	"logs-both": "otlp,console",
};
export function variantEnv(variant: Variant): Record<string, string> {
	const env: Record<string, string> = {
		OTEL_SDK_DISABLED: String(variant === "baseline"),
		OTEL_LOGS_EXPORTER: logExporters[variant] ?? "otlp",
		OTEL_BLRP_SCHEDULE_DELAY: "200",
		OTEL_BLRP_MAX_QUEUE_SIZE: "65536",
		OTEL_BLRP_MAX_EXPORT_BATCH_SIZE: "4096",
		OTEL_TRACES_EXPORTER: "otlp",
		OTEL_METRICS_EXPORTER: "otlp",
	};
	for (const name of ["pg", "redis", "s3", "fetch", "runtime", "http", "host"]) {
		env[`OTEL_INSTRUMENTATION_${name.toUpperCase()}_ENABLED`] = String(
			variant === "all" || variant === name,
		);
	}
	return env;
}
async function command(args: string[], env: Record<string, string> = {}, allowLoadErrors = false) {
	const child = Bun.spawn(args, {
		env: { ...process.env, ...env },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code !== 0 && !(allowLoadErrors && code === 1))
		throw new Error(`${args.join(" ")} failed (${code}): ${stderr}\n${stdout}`);
	return stdout;
}
async function snapshot() {
	return statsSchema.parse(await (await fetch("http://127.0.0.1:3100/control/stats")).json());
}
async function ready() {
	for (let i = 0; i < 100; i++) {
		try {
			if ((await fetch("http://127.0.0.1:3100/health")).ok) return;
		} catch {}
		await Bun.sleep(200);
	}
	throw new Error("Server health timeout");
}
async function load(workload: string, concurrency: number, seconds: number) {
	const args = process.env.BENCH_LOADGEN_CONTAINER
		? [
				"docker",
				"exec",
				"-e",
				`WORKLOAD=${workload}`,
				"-e",
				`CONCURRENCY=${concurrency}`,
				"-e",
				`DURATION_SECONDS=${seconds}`,
				process.env.BENCH_LOADGEN_CONTAINER,
				"bun",
				"/app/test/benchmark/load.ts",
			]
		: [
				"docker",
				"compose",
				"run",
				"--rm",
				"--no-deps",
				"-e",
				`WORKLOAD=${workload}`,
				"-e",
				`CONCURRENCY=${concurrency}`,
				"-e",
				`DURATION_SECONDS=${seconds}`,
				"load",
			];
	const output = await command(args, {}, process.env.BENCH_RECORD_ERRORS === "true");
	return loadSchema.parse(JSON.parse(output.trim().split("\n").at(-1) ?? "null"));
}
if (import.meta.main) {
	await mkdir("artifacts", { recursive: true });
	const stamp = new Date().toISOString().replaceAll(":", "-");
	const output = `artifacts/macro-${stamp}.jsonl`;
	await writeFile(
		`artifacts/environment-${stamp}.json`,
		JSON.stringify(
			{
				date: new Date().toISOString(),
				cfg,
				concurrencies,
				selected,
				os: await command(["uname", "-a"]),
				cpu: await readFile("/proc/cpuinfo", "utf-8"),
				docker: await command(["docker", "version"]),
				images: await command([
					"docker",
					"ps",
					"--format",
					"{{.Names}} {{.Image}} {{.ID}}",
				]),
				targetImage: await command([
					"docker",
					"inspect",
					"--format",
					"{{.Image}}",
					"otel-bun-lab-server-1",
				]),
				ebpf: await command(["docker", "compose", "ps", "profiler"]),
			},
			null,
			2,
		),
	);
	for (let repetition = 0; repetition < cfg.REPETITIONS; repetition++) {
		// Rotate order each repetition to reduce systematic time/order bias.
		const order = [
			...selected.slice(repetition % selected.length),
			...selected.slice(0, repetition % selected.length),
		];
		for (const variant of order) {
			for (const concurrency of concurrencies)
				for (const workload of specific[variant].filter(
					(name) => !workloadFilter || workloadFilter.has(name),
				)) {
					const env = variantEnv(variant);
					if (process.env.BENCH_SUPERVISED === "true") {
						const id = crypto.randomUUID();
						await writeFile("artifacts/current-env.json", JSON.stringify({ id, env }));
						let matched = false;
						for (let attempt = 0; attempt < 200; attempt += 1) {
							try {
								const state = z
									.object({ id: z.string() })
									.parse(
										JSON.parse(
											await readFile("artifacts/server-ready.json", "utf-8"),
										),
									);
								if (state.id === id) {
									matched = true;
									break;
								}
							} catch {
								/* Wait for supervisor handshake. */
							}
							await Bun.sleep(100);
						}
						if (!matched) throw new Error(`Supervisor timeout for ${variant}`);
					} else {
						await command(
							[
								"docker",
								"compose",
								"up",
								"-d",
								"--no-deps",
								"--force-recreate",
								"server",
							],
							env,
						);
					}
					await ready();
					await load(workload, concurrency, cfg.WARMUP_SECONDS);
					const before = await snapshot();
					const samples = [before];
					let sampling = true;
					const sampler = (async () => {
						while (sampling) {
							await Bun.sleep(500);
							if (sampling) samples.push(await snapshot());
						}
					})();
					const startedAt = new Date().toISOString();
					const result = await load(workload, concurrency, cfg.DURATION_SECONDS);
					const after = await snapshot();
					sampling = false;
					await sampler;
					samples.push(after);
					const cpuUs =
						result.statsAfter.cpu.user +
						result.statsAfter.cpu.system -
						result.statsBefore.cpu.user -
						result.statsBefore.cpu.system;
					let sdkDiagnostics = await command([
						"docker",
						"compose",
						"logs",
						"--no-color",
						"--since",
						startedAt,
						"server",
					]);
					if (workload === "logs")
						sdkDiagnostics = sdkDiagnostics
							.split("\n")
							.filter((line) => /error|warn|dropped|timeout|timed out/iu.test(line))
							.join("\n")
							.slice(0, 20000);

					const record = {
						sdkDiagnostics,
						variant,
						repetition,
						startedAt,
						...result,
						cpuUs,
						cpuUsPerRequest: cpuUs / result.completed,
						cpuCores: cpuUs / (result.elapsedSeconds * 1e6),
						rssPeak: Math.max(...samples.map((s) => s.memory.rss)),
						heapPeak: Math.max(...samples.map((s) => s.memory.heapUsed)),
						cgroupPeak: Math.max(...samples.map((s) => Number(s.cgroup ?? 0))),
						samples,
						vmStat: await readFile("/proc/stat", "utf8"),
					};
					await appendFile(output, JSON.stringify(record) + "\n");
					console.log(
						JSON.stringify({
							variant,
							repetition,
							workload,
							concurrency,
							rps: Math.round(result.throughput),
							p99: result.latencyMs.p99,
							cpuUsPerRequest: record.cpuUsPerRequest,
							rssMiB: record.rssPeak / 1048576,
							errors: result.errors,
						}),
					);
				}
		}
	}
	console.log(`Saved ${output}`);
}
