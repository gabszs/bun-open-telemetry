import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
const directory = "artifacts/cloud-better-auth-routes";
const evidenceSchema = z.looseObject({
	verified: z.literal(true),
	routes: z.array(
		z.looseObject({
			label: z.string(),
			variant: z.string(),
			authEnabled: z.boolean(),
			traceId: z.string(),
			method: z.string(),
			path: z.string(),
			totalSpans: z.number(),
			shortRequest: z.string(),
			url: z.string().url(),
		}),
	),
});
const evidence = evidenceSchema.parse(
	JSON.parse(await readFile(`${directory}/cloud-evidence.json`, "utf8")),
);
async function command(args: string[]) {
	const child = Bun.spawn(["gcx", ...args, "--context", "delfia", "-o", "json"], {
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code !== 0) throw new Error(stderr);
	return stdout;
}
const linked = [];
for (const route of evidence.routes) {
	const stdout = await command(["api", "/api/short-urls", "-d", `@${route.shortRequest}`]);
	const short = z
		.object({ uid: z.string().regex(/^[a-zA-Z0-9_-]+$/u), url: z.string().url() })
		.parse(JSON.parse(stdout));
	await writeFile(`${directory}/cloud/${route.variant}-${route.label}-short.json`, stdout);
	const verified = await command(["api", `/api/short-urls/${short.uid}`]);
	const metadata = z.object({ uid: z.string(), path: z.string() }).parse(JSON.parse(verified));
	if (metadata.uid !== short.uid || !decodeURIComponent(metadata.path).includes(route.traceId))
		throw new Error("Short URL does not point at the expected trace");
	await writeFile(
		`${directory}/cloud/${route.variant}-${route.label}-short-verified.json`,
		verified,
	);
	linked.push({ ...route, shortUrl: short.url });
}
await writeFile(
	`${directory}/cloud-evidence.json`,
	JSON.stringify({ ...evidence, routes: linked }, null, 2),
);
let table = "| Request | With Better Auth | Without Better Auth |\n| --- | --- | --- |\n";
for (const route of linked.filter((row) => row.authEnabled)) {
	const paired = linked.find((row) => !row.authEnabled && row.label === route.label);
	if (!paired) throw new Error("Missing paired trace");
	const path = route.path.replace(/\/[a-f0-9-]{36}$/u, "/:id");
	table += `| ${route.method} ${path} (${route.label}) | [${route.totalSpans} spans](${route.shortUrl}) | [${paired.totalSpans} spans](${paired.shortUrl}) |\n`;
}
await writeFile(`${directory}/links.md`, table);
console.log(table);
