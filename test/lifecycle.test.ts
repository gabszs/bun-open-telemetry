import { expect, test } from "bun:test";
for (const [name, className, key] of [
	["pg", "BunPgInstrumentation", "SQL"],
	["redis", "BunRedisInstrumentation", "RedisClient"],
	["s3", "BunS3Instrumentation", "S3Client"],
	["fetch", "BunFetchInstrumentation", "fetch"],
]) {
	test(`${name}: enabled=false, enable and disable restore native functions`, async () => {
		const fixture = `import {${className}} from "./packages/bun-instrumentation-${name}/src/index.ts";const scope=${name === "fetch" ? "globalThis" : "Bun"};const original=scope.${key};const instance=new ${className}({enabled:false});if(scope.${key}!==original)throw new Error("patched while disabled");instance.enable();if(scope.${key}===original)throw new Error("not patched when enabled");instance.disable();if(scope.${key}!==original)throw new Error("native function not restored");`;
		const child = Bun.spawn([process.execPath, "-e", fixture], {
			cwd: new URL("..", import.meta.url).pathname,
			stdout: "pipe",
			stderr: "pipe",
		});
		const [stderr, code] = await Promise.all([new Response(child.stderr).text(), child.exited]);
		expect(stderr).toBe("");
		expect(code).toBe(0);
	});
}
