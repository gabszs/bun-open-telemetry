import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
const configSchema = z.object({ id: z.string(), env: z.record(z.string(), z.string()) });
let child: ReturnType<typeof Bun.spawn> | undefined;
let current = "";
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const)
	process.once(signal, () => {
		stopping = true;
		child?.kill("SIGTERM");
	});
while (!stopping) {
	let config: z.infer<typeof configSchema> | undefined;
	try {
		config = configSchema.parse(
			JSON.parse(await readFile("/artifacts/current-env.json", "utf-8")),
		);
	} catch {
		/* The controller writes the first phase after startup. */
	}
	if (config && config.id !== current) {
		if (child) {
			child.kill("SIGTERM");
			await child.exited;
		}
		current = config.id;
		child = Bun.spawn([process.execPath, "--preload", "./src/otel.ts", "./src/index.ts"], {
			env: { ...process.env, ...config.env },
			stdout: "inherit",
			stderr: "inherit",
		});
		let ready = false;
		for (let i = 0; i < 100 && !stopping; i += 1) {
			try {
				if ((await fetch("http://localhost:3000/health")).ok) {
					ready = true;
					break;
				}
			} catch {
				/* Await the fresh child's listener. */
			}
			await Bun.sleep(100);
		}
		if (!ready) throw new Error(`Server failed during phase ${current}`);
		await writeFile(
			"/artifacts/server-ready.json",
			JSON.stringify({ id: current, pid: child.pid }),
		);
	}
	await Bun.sleep(100);
}
if (child) await child.exited;
