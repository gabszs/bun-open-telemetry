import { z } from "zod";

const root = new URL("../", import.meta.url).pathname;
const [manifestPath, mode] = z
	.tuple([z.string().min(1), z.literal("--registry").optional()])
	.parse(process.argv.slice(2));
const manifest = z
	.object({
		version: z.literal("1.0.0"),
		packages: z
			.array(
				z.object({
					name: z.string().startsWith("@bun-open-telemetry/"),
					tarball: z.string().min(1),
					integrity: z.string().startsWith("sha512-"),
				}),
			)
			.length(6),
	})
	.parse(await Bun.file(manifestPath).json());
const consumer = `${Bun.env.TMPDIR ?? "/tmp"}/bun-open-telemetry-release-${crypto.randomUUID()}`;
const registrySchema = z.object({
	name: z.string(),
	version: z.literal("1.0.0"),
	license: z.literal("Apache-2.0"),
	dependencies: z.record(z.string(), z.string()).default({}),
	dist: z.object({ integrity: z.string(), tarball: z.url() }),
});
const readmeSchema = z.object({
	name: z.string(),
	readme: z.string().min(80),
	readmeFilename: z.literal("README.md"),
});
for (const pkg of manifest.packages) {
	let bytes: ArrayBuffer;
	if (mode === "--registry") {
		const response = await fetch(
			`https://registry.npmjs.org/${encodeURIComponent(pkg.name)}/latest`,
		);
		if (!response.ok) throw new Error(`Registry returned ${response.status}: ${pkg.name}`);
		const published = registrySchema.parse(await response.json());
		if (published.name !== pkg.name || published.dist.integrity !== pkg.integrity) {
			throw new Error(`Published metadata mismatch: ${pkg.name}`);
		}
		const documentResponse = await fetch(
			`https://registry.npmjs.org/${encodeURIComponent(pkg.name)}`,
		);
		if (!documentResponse.ok) throw new Error(`README metadata unavailable: ${pkg.name}`);
		const document = readmeSchema.parse(await documentResponse.json());
		const extract = Bun.spawn(["tar", "-xOf", pkg.tarball, "package/README.md"], {
			stdout: "pipe",
			stderr: "pipe",
		});
		const [expectedReadme, extractError, extractCode] = await Promise.all([
			new Response(extract.stdout).text(),
			new Response(extract.stderr).text(),
			extract.exited,
		]);
		if (extractCode !== 0) throw new Error(`README extraction failed: ${extractError}`);
		if (document.name !== pkg.name || document.readme !== expectedReadme) {
			throw new Error(`Published README differs from tested tarball: ${pkg.name}`);
		}
		console.log(
			`${pkg.name}: registry README matches tarball (${document.readme.length} characters)`,
		);
		for (const [name, version] of Object.entries(published.dependencies)) {
			if (name === "@otel-bun/telemetry" || version.startsWith("workspace:")) {
				throw new Error(`Private or workspace dependency published: ${pkg.name}`);
			}
		}
		if (pkg.name === "@bun-open-telemetry/auto-instrumentations") {
			for (const dependency of manifest.packages.filter((entry) => entry.name !== pkg.name)) {
				if (published.dependencies[dependency.name] !== manifest.version) {
					throw new Error(`Bundle dependency mismatch: ${dependency.name}`);
				}
			}
		}
		const tarball = await fetch(published.dist.tarball);
		if (!tarball.ok) throw new Error(`Tarball download failed: ${pkg.name}`);
		bytes = await tarball.arrayBuffer();
	} else {
		bytes = await Bun.file(pkg.tarball).arrayBuffer();
	}
	const digest = new Bun.CryptoHasher("sha512").update(bytes).digest("base64");
	if (`sha512-${digest}` !== pkg.integrity) throw new Error(`Integrity mismatch: ${pkg.name}`);
	console.log(`${pkg.name}@${manifest.version}: integrity verified (${mode ?? "tarball"})`);
}
const overrides = Object.fromEntries(
	manifest.packages.map((pkg) => [pkg.name, `file:${pkg.tarball}`]),
);
const dependencies =
	mode === "--registry"
		? Object.fromEntries(manifest.packages.map((pkg) => [pkg.name, manifest.version]))
		: overrides;
await Bun.write(
	`${consumer}/package.json`,
	JSON.stringify({
		name: "bun-open-telemetry-release-consumer",
		private: true,
		type: "module",
		dependencies: {
			...dependencies,
			"@opentelemetry/api": "^1.10.0",
			"@opentelemetry/sdk-node": "0.301.2",
			zod: "^4.6.7",
		},
		...(mode === "--registry" ? {} : { overrides }),
		devDependencies: { "@types/bun": "1.4.5", typescript: "7.0.2" },
	}),
);
await Bun.write(
	`${consumer}/tsconfig.json`,
	JSON.stringify({
		compilerOptions: {
			target: "ESNext",
			module: "Preserve",
			moduleResolution: "bundler",
			strict: true,
			noEmit: true,
			skipLibCheck: true,
			types: ["bun"],
		},
		include: ["consumer.ts"],
	}),
);
await Bun.write(
	`${consumer}/test/bundle.test.ts`,
	await Bun.file(`${root}packages/auto-instrumentations/test/bundle.test.ts`).text(),
);
await Bun.write(
	`${consumer}/consumer.ts`,
	`
import {NodeSDK} from "@opentelemetry/sdk-node";
import {getBunAutoInstrumentations,type BunAutoInstrumentationsConfig} from "@bun-open-telemetry/auto-instrumentations";
import {BunPgInstrumentation} from "@bun-open-telemetry/instrumentation-pg";
import {BunRedisInstrumentation} from "@bun-open-telemetry/instrumentation-redis";
import {BunS3Instrumentation} from "@bun-open-telemetry/instrumentation-s3";
import {BunFetchInstrumentation} from "@bun-open-telemetry/instrumentation-fetch";
import {BunRuntimeInstrumentation} from "@bun-open-telemetry/instrumentation-runtime-bun";
const config:BunAutoInstrumentationsConfig={"@bun-open-telemetry/instrumentation-runtime-bun":{enabled:false}};
const sdk=new NodeSDK({instrumentations:[getBunAutoInstrumentations(config)]});
void sdk; void [BunPgInstrumentation,BunRedisInstrumentation,BunS3Instrumentation,BunFetchInstrumentation,BunRuntimeInstrumentation];
`,
);
for (const cmd of [
	["bun", "install"],
	["bun", "test", "--timeout", "15000"],
	["bun", "x", "--no-install", "tsc", "--noEmit"],
]) {
	const child = Bun.spawn(cmd, { cwd: consumer, stdout: "inherit", stderr: "inherit" });
	if ((await child.exited) !== 0)
		throw new Error(`Consumer verification failed: ${cmd.join(" ")}`);
}
const evidence = new URL(
	mode === "--registry" ? "registry-validation.json" : "consumer-validation.json",
	Bun.pathToFileURL(manifestPath),
);
await Bun.write(
	evidence,
	JSON.stringify(
		{
			version: manifest.version,
			source: mode === "--registry" ? "npm-registry" : "local-tarballs",
			consumer,
			checkedAt: new Date().toISOString(),
			checks: [
				"tarball-integrity",
				...(mode === "--registry" ? ["registry-readme-matches-tarball"] : []),
				"isolated-install",
				"bundle-tests",
				"consumer-typecheck",
			],
			packages: manifest.packages,
		},
		null,
		2,
	),
);
console.log(`Independent ${mode === "--registry" ? "registry" : "tarball"} consumer: ${consumer}`);
