import { z } from "zod";

const root = new URL("../", import.meta.url).pathname;
const directories = [
	"bun-instrumentation-pg",
	"bun-instrumentation-redis",
	"bun-instrumentation-s3",
	"bun-instrumentation-fetch",
	"bun-instrumentation-runtime",
	"auto-instrumentations",
];
const releaseVersion = "1.0.0";
const output = new URL(
	`../artifacts/releases/${releaseVersion}/${new Date().toISOString().replaceAll(":", "-")}/`,
	import.meta.url,
).pathname;
await Bun.$`mkdir -p ${output}`.quiet();
const manifestSchema = z.object({
	name: z.string().startsWith("@bun-open-telemetry/"),
	version: z.literal(releaseVersion),
	private: z.literal(false).optional(),
	license: z.literal("Apache-2.0"),
	files: z.array(z.string()),
	dependencies: z.record(z.string(), z.string()).default({}),
	publishConfig: z.object({ access: z.literal("public") }),
});
const packEntrySchema = z.object({
	name: z.string(),
	version: z.string(),
	filename: z.string().regex(/^[a-z0-9._-]+\.tgz$/u),
	integrity: z.string(),
	shasum: z.string(),
	files: z.array(z.object({ path: z.string() })),
});
const packSchema = z
	.union([
		z.array(packEntrySchema),
		z.record(z.string(), packEntrySchema).transform((entries) => Object.values(entries)),
	])
	.pipe(z.array(packEntrySchema).length(1));
const privatePackage = z.object({ private: z.literal(true) });
privatePackage.parse(await Bun.file(`${root}packages/telemetry/package.json`).json());
const packages = [];
for (const directory of directories) {
	const cwd = `${root}packages/${directory}`;
	const manifest = manifestSchema.parse(await Bun.file(`${cwd}/package.json`).json());
	for (const [name, version] of Object.entries(manifest.dependencies)) {
		if (name === "@otel-bun/telemetry" || version.startsWith("workspace:")) {
			throw new Error(`Unpublishable dependency in ${manifest.name}: ${name}`);
		}
	}
	const child = Bun.spawn(
		["npm", "pack", "--json", "--ignore-scripts", "--pack-destination", output],
		{ cwd, stdout: "pipe", stderr: "pipe" },
	);
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code !== 0) throw new Error(`Packing ${manifest.name} failed: ${stderr}`);
	const [packed] = packSchema.parse(JSON.parse(stdout));
	if (!packed || packed.name !== manifest.name || packed.version !== releaseVersion) {
		throw new Error(`Unexpected packed manifest for ${manifest.name}`);
	}
	const paths = new Set(packed.files.map((file) => file.path));
	for (const required of ["LICENSE", "README.md", "package.json", "src/index.ts"]) {
		if (!paths.has(required)) throw new Error(`${manifest.name} is missing ${required}`);
	}
	for (const path of paths) {
		if (!["LICENSE", "README.md", "package.json"].includes(path) && !path.startsWith("src/")) {
			throw new Error(`Unexpected file in ${manifest.name}: ${path}`);
		}
	}
	packages.push({ ...packed, tarball: `${output}${packed.filename}` });
	console.log(`${packed.name}@${packed.version}: ${paths.size} files`);
}
await Bun.write(
	`${output}manifest.json`,
	JSON.stringify({ version: releaseVersion, packages }, null, 2),
);
console.log(`Release artifacts: ${output}`);
