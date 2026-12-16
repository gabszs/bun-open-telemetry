import { expect, test } from "bun:test";
test("native SQL connect, values, transactions and rollback preserve contracts", async () => {
	const fixture = `
 import {createTelemetry} from "./packages/telemetry/src/index.ts";
 import {telemetryEnvSchema} from "./packages/telemetry/src/env.ts";
 import {z} from "zod";
 const sdk=createTelemetry(telemetryEnvSchema("pg-contracts").parse(process.env));sdk.start();
 const sql=new Bun.SQL(process.env.DATABASE_URL??"postgresql://lab:lab@postgres:5432/lab");
 await sql.connect();
 const values=await sql\`SELECT 42 AS value\`.values();if(values[0]?.[0]!==42)throw new Error("values contract changed");
 const id=crypto.randomUUID();
 await sql.begin(async tx=>{await tx\`INSERT INTO items(id,name) VALUES (\${id},'transaction')\`;});
 const rows=await sql\`SELECT name FROM items WHERE id=\${id}\`;
 if(z.object({name:z.string()}).parse(rows[0]).name!=="transaction")throw new Error("transaction commit missing");
 const rollbackId=crypto.randomUUID();
 let failed=false;
 try{await sql.begin(async tx=>{await tx\`INSERT INTO items(id,name) VALUES (\${rollbackId},'rollback')\`;throw new Error("expected rollback");});}catch(error){if(!(error instanceof Error)||error.message!=="expected rollback")throw error;failed=true;}
 if(!failed||(await sql\`SELECT id FROM items WHERE id=\${rollbackId}\`).length)throw new Error("rollback failed");
 await sql\`DELETE FROM items WHERE id=\${id}\`;
 await sql.close();await sdk.shutdown();console.log("PG_CONTRACTS_OK");
 `;
	const child = Bun.spawn([process.execPath, "-e", fixture], {
		cwd: new URL("..", import.meta.url).pathname,
		env: {
			PATH: process.env.PATH,
			OTEL_TRACES_EXPORTER: "console",
			OTEL_METRICS_EXPORTER: "none",
			OTEL_LOGS_EXPORTER: "none",
			OTEL_NODE_RESOURCE_DETECTORS: "env",
			OTEL_INSTRUMENTATION_PG_IGNORE_CONNECT_SPANS: "true",
			OTEL_INSTRUMENTATION_REDIS_ENABLED: "false",
			OTEL_INSTRUMENTATION_S3_ENABLED: "false",
			OTEL_INSTRUMENTATION_FETCH_ENABLED: "false",
			OTEL_INSTRUMENTATION_HTTP_ENABLED: "false",
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	expect(stderr).toBe("");
	expect(code).toBe(0);
	expect(stdout).toContain("PG_CONTRACTS_OK");
	expect(stdout).toContain('name: "BEGIN');
	expect(stdout).not.toContain('name: "connect');
}, 30000);
