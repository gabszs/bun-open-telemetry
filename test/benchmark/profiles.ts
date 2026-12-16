import { mkdir, writeFile, readFile, copyFile } from "node:fs/promises";
import { z } from "zod";

import { variantEnv } from "./run";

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
	"logs-otlp",
	"logs-both",
] as const;
async function command(args: string[], env: Record<string, string> = {}) {
	const p = Bun.spawn(args, { env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([
		new Response(p.stdout).text(),
		new Response(p.stderr).text(),
		p.exited,
	]);
	if (code) throw new Error(`${args.join(" ")}: ${err}\n${out}`);
	if (args.includes("/app/test/benchmark/wrappers/luaMicro.ts") && err.trim())
		throw new Error("Lua export diagnostics: " + err);
	return args[0] === "docker" && args[1] === "logs" ? out + err : out;
}
await mkdir("artifacts/profiles", { recursive: true });
const selected = process.env.PROFILE_VARIANTS
	? z.array(z.enum(variants)).parse(process.env.PROFILE_VARIANTS.split(","))
	: [...variants];
for (const variant of selected) {
	const name = `otel-bun-profile-${variant}`;
	await command(["docker", "compose", "stop", "server"]);
	const args = ["docker", "compose", "run", "-d", "--no-deps", "--name", name];
	for (const [key, value] of Object.entries(variantEnv(variant))) {
		args.push("-e", `${key}=${value}`);
	}
	args.push(
		"-e",
		`OTEL_SERVICE_NAME=otel-bun-profile-${variant}`,
		"-e",
		`OTEL_RESOURCE_ATTRIBUTES=benchmark.variant=${variant},benchmark.phase=profile`,
	);
	args.push(
		"server",
		"bun",
		"--cpu-prof",
		`--cpu-prof-name=${variant}.cpuprofile`,
		"--cpu-prof-dir=/artifacts/profiles",
		"--heap-prof",
		`--heap-prof-name=${variant}.heapprofile`,
		"--heap-prof-dir=/artifacts/profiles",
		"--preload",
		"./src/otel.ts",
		"./src/index.ts",
	);
	await command(args);
	let ready = false;
	for (let i = 0; i < 100; i++) {
		try {
			await command([
				"docker",
				"exec",
				name,
				"bun",
				"-e",
				"if(!(await fetch('http://localhost:3000/health')).ok)process.exit(1)",
			]);
			ready = true;
			break;
		} catch {
			await Bun.sleep(200);
		}
	}
	if (!ready) throw new Error(`${variant} profile server unavailable`);
	const containerId = (await command(["docker", "inspect", "--format", "{{.Id}}", name])).trim();
	const hostPid = (
		await command(["docker", "inspect", "--format", "{{.State.Pid}}", name])
	).trim();
	const startedAt = new Date().toISOString();
	const generator = process.env.BENCH_LOADGEN_CONTAINER;
	const loadArgs = generator
		? ["docker", "exec"]
		: ["docker", "compose", "run", "--rm", "--no-deps"];
	loadArgs.push(
		"-e",
		`BASE_URL=http://${name}:3000`,
		"-e",
		`WORKLOAD=${variant.startsWith("logs-") ? "logs" : "mixed"}`,
		"-e",
		"CONCURRENCY=64",
		"-e",
		`DURATION_SECONDS=${process.env.PROFILE_SECONDS ?? 20}`,
	);
	if (generator) loadArgs.push(generator, "bun", "/app/test/benchmark/load.ts");
	else loadArgs.push("load");
	const load = await command(loadArgs);
	await command(["docker", "stop", "--time", "30", name]);
	const heapText = await readFile(`artifacts/profiles/${variant}.heapprofile`, "utf-8");
	const heapFormat = z
		.object({ snapshot: z.object({ meta: z.object({ node_fields: z.array(z.string()) }) }) })
		.safeParse(JSON.parse(heapText)).success
		? "heap-snapshot"
		: "heap-profile";
	if (heapFormat === "heap-snapshot")
		await copyFile(
			`artifacts/profiles/${variant}.heapprofile`,
			`artifacts/profiles/${variant}.heapsnapshot`,
		);
	const consoleOutput = await command(["docker", "logs", name]);
	await writeFile(
		`artifacts/profiles/${variant}.json`,
		JSON.stringify(
			{
				variant,
				containerId,
				hostPid,
				heapFormat,
				startedAt,
				endedAt: new Date().toISOString(),
				load,
				consoleOutputBytes: Buffer.byteLength(consoleOutput),
				logs: variant.startsWith("logs-") ? consoleOutput.slice(-20000) : consoleOutput,
			},
			null,
			2,
		),
	);
	await command(["docker", "rm", name]);
	console.log(`Profiled ${variant}`);
}

// Wrapper-suite extension: real Lua commands expose the two independent Redis detail costs.
// This is a separate unprofiled timing pass; the eBPF observer remains active.
if (process.env.WRAPPERS_IMAGE && process.env.BENCH_LOADGEN_CONTAINER) {
	const { appendFile } = await import("node:fs/promises");
	for (let repetition = 0; repetition < 3; repetition++) {
		const output = await command([
			"docker",
			"exec",
			"-e",
			"OTEL_TRACES_EXPORTER=otlp",
			"-e",
			"OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318",
			"-e",
			"OTEL_EXPORTER_OTLP_PROTOCOL=http/json",
			"-e",
			"OTEL_BSP_SCHEDULE_DELAY=200",
			"-e",
			"OTEL_BSP_MAX_QUEUE_SIZE=65536",
			"-e",
			"OTEL_BSP_MAX_EXPORT_BATCH_SIZE=512",
			"-e",
			"OTEL_NODE_RESOURCE_DETECTORS=env",
			"-e",
			`OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT=${process.env.REDIS_STATEMENT ?? "true"}`,
			"-e",
			`OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT=${process.env.REDIS_LUA ?? "true"}`,
			process.env.BENCH_LOADGEN_CONTAINER,
			"bun",
			"/app/test/benchmark/wrappers/luaMicro.ts",
		]);
		const line = output.trim().split("\n").at(-1);
		if (!line) throw new Error("Missing Lua result");
		const result = z
			.object({ type: z.literal("lua-micro"), count: z.number(), cpuUsPerCycle: z.number() })
			.passthrough()
			.parse(JSON.parse(line));
		await appendFile(
			"artifacts/lua-micro.jsonl",
			JSON.stringify({ repetition, ...result }) + "\n",
		);
	}
}

// Optional wrapper-suite barrier: finish all before measurements before building/testing
// the final after image. The active timing passes never overlap a Docker build.
if (process.env.WRAPPERS_IMAGE === "otel-bun-wrappers:before" && process.env.WRAPPERS_ARTIFACTS) {
	const { resolve } = await import("node:path");
	const shared = resolve(process.env.WRAPPERS_ARTIFACTS, "../..");
	if (await Bun.file(`${shared}/after-build-request.json`).exists()) {
		await writeFile(
			`${shared}/before-phase-ready.json`,
			JSON.stringify({ at: new Date().toISOString() }),
		);
		while (!(await Bun.file(`${shared}/after-image-ready.json`).exists()))
			await Bun.sleep(1000);
	}
}
