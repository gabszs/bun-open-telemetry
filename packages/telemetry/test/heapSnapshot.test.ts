import { expect, test } from "bun:test";

for (const [jscEnabled, spacesEnabled] of [
	[true, true],
	[true, false],
	[false, true],
	[false, false],
]) {
	test(`heap census is shared: JSC=${jscEnabled}, spaces=${spacesEnabled}`, async () => {
		const fixture = `
   import {spyOn} from "bun:test";
   import * as jsc from "bun:jsc";
   import {MetricReader,MeterProvider} from "@opentelemetry/sdk-metrics";
   const original=jsc.heapStats;let calls=0;let last: ReturnType<typeof jsc.heapStats> | undefined;
   const spy=spyOn(jsc,"heapStats").mockImplementation(()=>{calls++;last=original();return last;});
   const {BunRuntimeInstrumentation}=await import("@bun-open-telemetry/instrumentation-runtime-bun");
   class Reader extends MetricReader {constructor(){super();}async onForceFlush(){} async onShutdown(){}}
   const reader=new Reader();const provider=new MeterProvider({readers:[reader]});
   const runtime=new BunRuntimeInstrumentation({collectJscHeap:${jscEnabled},collectHeapSpaces:${spacesEnabled},collectProcessMemory:false,collectEventLoopDelay:false,collectCpuUsage:false});
   runtime.setMeterProvider(provider);
   const result=await reader.collect();
   const expected=${jscEnabled || spacesEnabled ? 1 : 0};if(calls!==expected)throw new Error("Expected "+expected+" real censuses, got "+calls);
   const metrics=result.resourceMetrics.scopeMetrics.flatMap(scope=>scope.metrics);
   const heap=metrics.find(metric=>metric.descriptor.name==="node.runtime.heap.size");
   const spaces=metrics.find(metric=>metric.descriptor.name==="node.runtime.heap.space.used");
   if(${jscEnabled}&&heap?.dataPoints[0]?.value!==last?.heapSize)throw new Error("JSC does not match real snapshot");
   if(${spacesEnabled}){if(spaces?.dataPoints.length!==1||spaces.dataPoints[0].attributes["node.heap.space"]!=="old_space"||spaces.dataPoints[0].value!==last?.heapSize)throw new Error("Compatibility gauge does not share snapshot: "+JSON.stringify(spaces));}
   if(!${jscEnabled}&&heap)throw new Error("JSC unexpectedly exported");
   if(!${spacesEnabled}&&spaces)throw new Error("Spaces unexpectedly exported");
   runtime.disable();await provider.shutdown();spy.mockRestore();console.log("SHARED_REAL_HEAP_OK");
  `;
		const child = Bun.spawn([process.execPath, "-e", fixture], {
			cwd: new URL("..", import.meta.url).pathname,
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
		expect(stdout).toContain("SHARED_REAL_HEAP_OK");
	});
}
