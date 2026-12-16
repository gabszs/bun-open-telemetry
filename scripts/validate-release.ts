import { z } from "zod";

const root = new URL("../", import.meta.url).pathname;
const [manifestPath] = z.tuple([z.string().min(1)]).parse(process.argv.slice(2));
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
for (const pkg of manifest.packages) {
	const digest = new Bun.CryptoHasher("sha512")
		.update(await Bun.file(pkg.tarball).arrayBuffer())
		.digest("base64");
	if (`sha512-${digest}` !== pkg.integrity) throw new Error(`Integrity mismatch: ${pkg.name}`);
}
const overrides = Object.fromEntries(
	manifest.packages.map((pkg) => [pkg.name, `file:${pkg.tarball}`]),
);
await Bun.write(
	`${consumer}/package.json`,
	JSON.stringify({
		name: "bun-open-telemetry-release-consumer",
		private: true,
		type: "module",
		dependencies: {
			...overrides,
			"@opentelemetry/api": "^1.10.0",
			"@opentelemetry/sdk-node": "0.301.2",
			zod: "^4.6.7",
		},
		overrides,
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
const evidence = new URL("consumer-validation.json", Bun.pathToFileURL(manifestPath));
await Bun.write(
	evidence,
	JSON.stringify(
		{
			version: manifest.version,
			consumer,
			checkedAt: new Date().toISOString(),
			checks: ["tarball-integrity", "isolated-install", "bundle-tests", "consumer-typecheck"],
			packages: manifest.packages,
		},
		null,
		2,
	),
);
console.log(`Independent tarball consumer: ${consumer}`);
