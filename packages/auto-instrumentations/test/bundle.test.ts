import { expect, test } from "bun:test";

async function run(source: string) {
	const child = Bun.spawn([process.execPath, "--eval", source], {
		cwd: new URL("..", import.meta.url).pathname,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	expect(stderr).toBe("");
	expect(exitCode).toBe(0);
	return stdout;
}

const imports = `import {getBunAutoInstrumentations} from "@bun-open-telemetry/auto-instrumentations";
import {z} from "zod";
const names=["pg","redis","s3","fetch","runtime-bun"].map(name=>"@bun-open-telemetry/instrumentation-"+name);`;

test("bundle contains the five versioned public instrumentations and restores native APIs", async () => {
	const output = await run(`${imports}
const original={sql:Bun.SQL,redis:Bun.RedisClient,s3:Bun.S3Client,fetch:globalThis.fetch};
const instruments=getBunAutoInstrumentations();
try {
 if(instruments.length!==5)throw new Error("Expected five instrumentations");
 for(const [index,instrument] of instruments.entries()) {
  if(instrument.instrumentationName!==names[index])throw new Error("Unexpected instrumentation name");
  if(instrument.instrumentationVersion!=="1.0.0")throw new Error("Unexpected instrumentation version");
 }
} finally { for(const instrument of instruments)instrument.disable(); }
if(Bun.SQL!==original.sql||Bun.RedisClient!==original.redis||Bun.S3Client!==original.s3||globalThis.fetch!==original.fetch)throw new Error("Native APIs not restored");
console.log("BUNDLE_OK");`);
	expect(output).toContain("BUNDLE_OK");
});

test("disabled instrumentations are omitted without patching native APIs", async () => {
	const output = await run(`${imports}
const original=[Bun.SQL,Bun.RedisClient,Bun.S3Client,globalThis.fetch];
const instruments=getBunAutoInstrumentations(Object.fromEntries(names.map(name=>[name,{enabled:false}])));
if(instruments.length)throw new Error("Disabled instrumentation was included");
if(original.some((value,index)=>value!==[Bun.SQL,Bun.RedisClient,Bun.S3Client,globalThis.fetch][index]))throw new Error("Native API changed");
console.log("DISABLED_OK");`);
	expect(output).toContain("DISABLED_OK");
});

test("typed per-package options are passed through", async () => {
	const output = await run(`${imports}
const instruments=getBunAutoInstrumentations({
 "@bun-open-telemetry/instrumentation-pg":{maxQueryLength:99},
 "@bun-open-telemetry/instrumentation-redis":{captureStatement:false,captureLuaScript:false},
 "@bun-open-telemetry/instrumentation-runtime-bun":{enabled:false}
});
try {
 if(instruments.length!==4)throw new Error("Runtime opt-out ignored");
 const pg=z.object({maxQueryLength:z.number()}).parse(instruments[0]?.getConfig());
 const redis=z.object({captureStatement:z.boolean(),captureLuaScript:z.boolean()}).parse(instruments[1]?.getConfig());
 if(pg.maxQueryLength!==99||redis.captureStatement||redis.captureLuaScript)throw new Error("Options lost");
} finally {for(const instrument of instruments)instrument.disable();}
console.log("OPTIONS_OK");`);
	expect(output).toContain("OPTIONS_OK");
});

test("NodeSDK receives correlated fetch spans from the public bundle", async () => {
	const output = await run(`${imports}
import {NodeSDK} from "@opentelemetry/sdk-node";
import {trace} from "@opentelemetry/api";
const payloads=[];
const collector=Bun.serve({port:0,async fetch(request){payloads.push(await request.json());return Response.json({});}});
const upstream=Bun.serve({port:0,fetch(){return new Response("ok");}});
process.env.OTEL_SERVICE_NAME="bundle-test";
process.env.OTEL_TRACES_EXPORTER="otlp";
process.env.OTEL_METRICS_EXPORTER="none";
process.env.OTEL_LOGS_EXPORTER="none";
process.env.OTEL_NODE_RESOURCE_DETECTORS="env";
process.env.OTEL_EXPORTER_OTLP_PROTOCOL="http/json";
process.env.OTEL_EXPORTER_OTLP_ENDPOINT=collector.url.href;
const config=Object.fromEntries(names.map(name=>[name,{enabled:name.endsWith("-fetch")} ]));
const instruments=getBunAutoInstrumentations(config);
const sdk=new NodeSDK({instrumentations:[instruments]});
let parentTraceId="";let parentSpanId="";
try {
 sdk.start();
 await trace.getTracer("bundle-test").startActiveSpan("parent",async span=>{
  parentTraceId=span.spanContext().traceId;parentSpanId=span.spanContext().spanId;
  try {const response=await fetch(upstream.url);if(await response.text()!=="ok")throw new Error("Response changed");} finally {span.end();}
 });
 await sdk.shutdown();
 const spans=payloads.flatMap(payload=>z.object({resourceSpans:z.array(z.object({scopeSpans:z.array(z.object({scope:z.object({name:z.string()}),spans:z.array(z.object({traceId:z.string(),parentSpanId:z.string().optional()}))}))}))}).parse(payload).resourceSpans.flatMap(resource=>resource.scopeSpans));
 if(!spans.some(scope=>scope.scope.name==="@bun-open-telemetry/instrumentation-fetch"&&scope.spans.some(span=>span.traceId===parentTraceId&&span.parentSpanId===parentSpanId)))throw new Error("Correlated fetch span not exported");
 console.log("SDK_OK");
} finally {for(const instrument of instruments)instrument.disable();collector.stop(true);upstream.stop(true);}
`);
	expect(output).toContain("SDK_OK");
}, 15000);
