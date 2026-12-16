import { z } from "zod";

import { BunRedisInstrumentation } from "../../packages/bun-instrumentation-redis/src/index.ts";
import { telemetryEnvSchema } from "../../packages/telemetry/src/env.ts";
import { createTelemetry } from "../../packages/telemetry/src/index.ts";
const point = z.object({
	key: z.string(),
	value: z.object({ stringValue: z.string().optional() }),
});
const payload = z.object({
	resourceSpans: z.array(
		z.object({
			scopeSpans: z.array(
				z.object({
					scope: z.object({ name: z.string() }),
					spans: z.array(
						z.object({
							name: z.string(),
							attributes: z.array(point).default([]),
							status: z.object({ code: z.number().optional() }).optional(),
						}),
					),
				}),
			),
		}),
	),
});
const captureStatement =
	z.enum(["true", "false"]).parse(process.env.OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT) ===
	"true";
const captureLua =
	z.enum(["true", "false"]).parse(process.env.OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT) ===
	"true";
const records: {
	scope: string;
	name: string;
	attributes: z.infer<typeof point>[];
	status?: { code?: number };
}[] = [];
const collector = Bun.serve({
	port: 0,
	fetch: async (request) => {
		for (const resource of payload.parse(await request.json()).resourceSpans)
			for (const scope of resource.scopeSpans)
				for (const span of scope.spans) records.push({ ...span, scope: scope.scope.name });
		return Response.json({});
	},
});
process.env.OTEL_EXPORTER_OTLP_ENDPOINT = collector.url.origin;
const nativeObserver = new Bun.SQL("postgresql://lab:lab@postgres:5432/lab");
const useHook = process.env.WRAPPER_RESPONSE_HOOK === "true";
const hookCalls: { command: string; args: (string | Buffer | number)[] }[] = [];
const settings = telemetryEnvSchema("wrapper-contracts").parse(process.env);
const sdk = createTelemetry(
	useHook ? { ...settings, OTEL_INSTRUMENTATION_REDIS_ENABLED: false } : settings,
);
sdk.start();
const manualRedis = useHook
	? new BunRedisInstrumentation({
			captureStatement,
			captureLuaScript: captureLua,
			responseHook: (_span, command, args) => {
				hookCalls.push({ command, args });
			},
		})
	: undefined;
const sql = new Bun.SQL("postgresql://lab:lab@postgres:5432/lab");
const id = crypto.randomUUID();
const lazy = sql`INSERT INTO items(id,name) VALUES (${id},'lazy')`;
if (
	lazy.then !== lazy.then ||
	lazy.catch !== lazy.catch ||
	lazy.finally !== lazy.finally ||
	lazy.values !== lazy.values
)
	throw new Error("SQL method identities are unstable");
const count = await nativeObserver`SELECT count(*)::int AS n FROM items WHERE id=${id}`;
if (z.object({ n: z.number() }).parse(count[0]).n !== 0)
	throw new Error("Reading proxy methods executed a lazy query");
await lazy;
const stored = await nativeObserver`SELECT name FROM items WHERE id=${id}`;
if (z.object({ name: z.string() }).parse(stored[0]).name !== "lazy")
	throw new Error("Lazy insert did not execute");
function tagged(value: number) {
	return sql`SELECT ${value}::int AS value`;
}
const first = await tagged(11);
const second = await tagged(29);
if (
	z.object({ value: z.number() }).parse(first[0]).value !== 11 ||
	z.object({ value: z.number() }).parse(second[0]).value !== 29
)
	throw new Error("Tagged-template cache reused a parameter/result");
let sqlFailed = false;
try {
	await sql.unsafe("SELECT * FROM missing_wrapper_contract_table");
} catch {
	sqlFailed = true;
}
if (!sqlFailed) throw new Error("SQL error swallowed");
const redis = new Bun.RedisClient("redis://redis:6379");
await redis.connect();
const key = "wrapper-contract:" + id;
await redis.set(key, "value");
if ((await redis.get(key)) !== "value") throw new Error("Redis result changed");
const result: unknown = await redis.eval("return ARGV[1]", 0, "lua-value");
if (result !== "lua-value") throw new Error("Lua result changed");
const sha = z.string().parse(await redis.send("SCRIPT", ["LOAD", "return ARGV[1]"]));
const shaResult: unknown = await redis.evalsha(sha, 0, "sha-value");
if (shaResult !== "sha-value") throw new Error("EVALSHA result changed");
await redis.set(key, "x".repeat(1024));
if ((await redis.get(key))?.length !== 1024)
	throw new Error("Sanitizing telemetry changed the native value");
await redis.del(key);
if (
	useHook &&
	!hookCalls.some(
		(call) =>
			call.command === "set" &&
			typeof call.args[1] === "string" &&
			call.args[1].includes("[truncated]") &&
			call.args[1].length < 1024,
	)
)
	throw new Error("Response hook lost sanitized arguments with capture disabled");
const s3 = new Bun.S3Client({
	endpoint: "http://s3:9000",
	bucket: "lab",
	accessKeyId: "lab-access",
	secretAccessKey: "lab-secret-key",
	region: "us-east-1",
	virtualHostedStyle: false,
});
const file = s3.file("wrapper-contract-" + id);
if (file.text !== file.text || file.slice !== file.slice || file.writer !== file.writer)
	throw new Error("S3 file method identities are unstable");
const writer = file.writer();
if (writer.end !== writer.end || writer.write !== writer.write || writer.flush !== writer.flush)
	throw new Error("S3 writer method identities are unstable");
writer.write(new TextEncoder().encode("real-stream"));
await writer.end();
if ((await file.text()) !== "real-stream") throw new Error("S3 writer result changed");
const bytes = await file.arrayBuffer();
if (new TextDecoder().decode(bytes) !== "real-stream") throw new Error("S3 bytes changed");
await file.delete();
await sql`DELETE FROM items WHERE id=${id}`;
await sql.close();
await nativeObserver.close();
redis.close();
await sdk.shutdown();
manualRedis?.disable();
collector.stop(true);
const redisSpans = records.filter((span) => span.scope.endsWith("bun-instrumentation-redis"));
const attr = (span: (typeof records)[number], name: string) =>
	span.attributes.find((attribute) => attribute.key === name)?.value.stringValue;
if (!redisSpans.some((span) => span.name === "GET")) throw new Error("Redis GET span missing");
for (const span of redisSpans) {
	if (!attr(span, "db.system.name") || !attr(span, "db.operation.name"))
		throw new Error("Core Redis attributes lost");
	if (Boolean(attr(span, "db.query.text")) !== captureStatement)
		throw new Error("Statement flag not applied: " + JSON.stringify(span));
}
const luaSpans = redisSpans.filter((span) => span.name === "EVAL" || span.name === "EVALSHA");
if (luaSpans.length !== 2) throw new Error("Lua span coverage missing");
for (const span of luaSpans)
	if (Boolean(attr(span, "db.stored_procedure.name")) !== captureLua)
		throw new Error("Lua flag not applied");
if (
	!records.some(
		(span) => span.scope.endsWith("bun-instrumentation-pg") && span.status?.code === 2,
	)
)
	throw new Error("SQL exception span missing");
if (
	!records.some(
		(span) => span.scope.endsWith("bun-instrumentation-s3") && span.name === "S3.PutObject",
	)
)
	throw new Error("S3 streaming span missing");
console.log("REAL_WRAPPER_CONTRACTS_OK");
