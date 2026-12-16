import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises";
const root = process.cwd();
const directory = `${root}/artifacts/wrappers`;
await mkdir(directory, { recursive: true });
const phases = [
	{ name: "before", image: "otel-bun-wrappers:before", statement: true, lua: true },
	{ name: "after-full", image: "otel-bun-wrappers:after", statement: true, lua: true },
	{ name: "after-no-statement", image: "otel-bun-wrappers:after", statement: false, lua: true },
	{ name: "after-no-lua", image: "otel-bun-wrappers:after", statement: true, lua: false },
	{ name: "after-lean", image: "otel-bun-wrappers:after", statement: false, lua: false },
];
async function command(args: string[], env: Record<string, string>, cwd = root) {
	const child = Bun.spawn(args, {
		cwd,
		env: { ...process.env, ...env },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code !== 0) throw new Error(`${args.join(" ")} (${code}): ${err}\n${out}`);
	return out + err;
}
async function runScript(file: string, env: Record<string, string>, cwd: string, log: string) {
	const child = Bun.spawn([process.execPath, `${root}/test/benchmark/${file}`], {
		cwd,
		env: { ...process.env, ...env },
		stdout: Bun.file(log),
		stderr: "pipe",
	});
	const [stderr, code] = await Promise.all([new Response(child.stderr).text(), child.exited]);
	if (stderr) await appendFile(log, stderr);
	if (code !== 0)
		throw new Error(`${file} failed: ${stderr}\n${(await readFile(log, "utf8")).slice(-3000)}`);
}

await writeFile(
	`${directory}/plan.json`,
	JSON.stringify(
		{
			startedAt: new Date().toISOString(),
			phases,
			macro: {
				allPreviousVariants: true,
				concurrencies: [16, 64, 256],
				warmup: 2,
				seconds: 5,
				repetitions: 1,
				note: "Coverage pass. Confirmatory all-instrumentation cases repeat 3 times for 15 seconds.",
			},
			micro: { iterations: 2000, repetitions: 3 },
			profiles: { seconds: 10, ebpf: true },
			traceSampling: 1,
			startup:
				"fresh Bun child per case, same supervisor before/after; calibration Docker-recreate pass preserved separately",
			metricIntervalMs: 1000,
			applicationLimits: { cpu: 2, memoryGiB: 1 },
		},
		null,
		2,
	),
);
for (const [index, phase] of phases.entries()) {
	const cwd = `${directory}/${phase.name}`;
	await mkdir(`${cwd}/artifacts/profiles`, { recursive: true });
	const env: Record<string, string> = {
		COMPOSE_FILE: `${root}/compose.yaml:${root}/test/benchmark/wrappers/compose.yaml:${root}/test/benchmark/wrappers/supervised.yaml`,
		WRAPPERS_IMAGE: phase.image,
		BENCH_SUPERVISED: "true",
		BENCH_RECORD_ERRORS: "true",
		WRAPPERS_ARTIFACTS: `${cwd}/artifacts`,
		REDIS_STATEMENT: String(phase.statement),
		REDIS_LUA: String(phase.lua),
		OTEL_METRIC_EXPORT_INTERVAL: "1000",
		OTEL_BSP_SCHEDULE_DELAY: "200",
		OTEL_BSP_MAX_QUEUE_SIZE: "65536",
		OTEL_BSP_MAX_EXPORT_BATCH_SIZE: "4096",
		OTEL_TRACES_SAMPLER: "always_on",
		OTEL_NODE_RESOURCE_DETECTORS: "env,host,os",
	};
	await writeFile(`${cwd}/settings.json`, JSON.stringify(env, null, 2));
	console.log(`Starting ${phase.name}: ${new Date().toISOString()}`);
	await command(
		[
			"docker",
			"compose",
			"--profile",
			"profiling",
			"up",
			"-d",
			"--no-build",
			"server",
			"profiler",
		],
		env,
	);
	await writeFile(
		`${cwd}/container.json`,
		await command(["docker", "inspect", "otel-bun-lab-server-1"], env),
	);
	const generator = `otel-wrapper-load-${index}`;
	const args = [
		"docker",
		"run",
		"-d",
		"--name",
		generator,
		"--network",
		"otel-bun-lab_default",
		"--cpus",
		"2",
		"--memory",
		"1g",
		"-v",
		`${root}/test:/app/test:ro`,
		"-v",
		`${cwd}/artifacts:/artifacts`,
		"-w",
		"/app",
		phase.image,
		"sleep",
		"infinity",
	];
	await command(args, env);
	env.BENCH_LOADGEN_CONTAINER = generator;
	const microEnv: Record<string, string> = { ...env, REPETITIONS: "3", MICRO_ITERATIONS: "2000" };
	if (index > 1) {
		microEnv.MICRO_VARIANTS = "redis,all";
		microEnv.MICRO_WORKLOAD_FILTER = "cache";
	}
	await runScript("microRun.ts", microEnv, cwd, `${cwd}/micro.log`);
	const macroEnv: Record<string, string> = {
		...env,
		REPETITIONS: "1",
		DURATION_SECONDS: "5",
		WARMUP_SECONDS: "2",
		CONCURRENCIES: "16,64,256",
	};
	if (index > 1) {
		macroEnv.BENCH_VARIANTS = "redis,all";
		macroEnv.BENCH_WORKLOADS = "cache,mixed";
	}
	await runScript("run.ts", macroEnv, cwd, `${cwd}/macro.log`);
	// Repeat the performance-sensitive cases. Same workload and conditions; per-repetition distributions are retained.
	if (index < 2 || phase.name === "after-lean")
		await runScript(
			"run.ts",
			{
				...env,
				REPETITIONS: "3",
				DURATION_SECONDS: "15",
				WARMUP_SECONDS: "3",
				CONCURRENCIES: "64",
				BENCH_VARIANTS: "all",
				BENCH_WORKLOADS: "pg,cache,s3,mixed",
			},
			cwd,
			`${cwd}/confirm.log`,
		);
	await runScript(
		"profiles.ts",
		{ ...env, PROFILE_SECONDS: "10", ...(index > 1 ? { PROFILE_VARIANTS: "redis,all" } : {}) },
		cwd,
		`${cwd}/profiles.log`,
	);
	await writeFile(
		`${cwd}/profiler.log`,
		await command(["docker", "logs", "otel-bun-lab-profiler-1"], env),
	);
	const profileText = await readFile(`${cwd}/artifacts/ebpf-profiles.jsonl`, "utf8");
	if (!profileText.trim()) throw new Error(`Missing eBPF samples for ${phase.name}`);
	await command(["docker", "rm", "-f", generator], env);
	await command(["docker", "compose", "stop", "profiler", "server"], env);
	await writeFile(
		`${cwd}/completed.json`,
		JSON.stringify(
			{ completedAt: new Date().toISOString(), ebpfBytes: profileText.length },
			null,
			2,
		),
	);
	console.log(`Completed ${phase.name}: ${new Date().toISOString()}`);
}
await writeFile(
	`${directory}/template-suite-complete.json`,
	JSON.stringify({ completedAt: new Date().toISOString() }, null, 2),
);
console.log("All template before/after configurations completed");
