import type { InstrumentationConfig } from "@opentelemetry/instrumentation";

export interface BunRuntimeInstrumentationConfig extends InstrumentationConfig {
	/**
	 * Metric name prefix. Supports "node.runtime", "nodejs", "bun.runtime", etc.
	 * @default "node.runtime"
	 */
	prefix?: string;

	/**
	 * Maximum number of top object types to record for `objects.by_type`.
	 * Prevents high-cardinality label explosion.
	 * @default 10
	 */
	topObjectTypes?: number;

	/**
	 * Resolution in milliseconds for `monitorEventLoopDelay`.
	 * @default 20
	 */
	eventLoopResolutionMs?: number;

	/**
	 * Whether to collect JavaScriptCore heap metrics (via bun:jsc).
	 * @default true
	 */
	collectJscHeap?: boolean;

	/**
	 * Whether to export Bun's old_space compatibility gauge from the shared real JSC snapshot.
	 * @default true
	 */
	collectHeapSpaces?: boolean;

	/**
	 * Whether to collect process memory usage (rss, heapTotal, heapUsed, external, arrayBuffers).
	 * @default true
	 */
	collectProcessMemory?: boolean;

	/**
	 * Whether to collect event loop delay metrics (mean, p50, p90, p99, max, min).
	 * @default true
	 */
	collectEventLoopDelay?: boolean;

	/**
	 * Whether to collect process CPU usage (user, system).
	 * @default true
	 */
	collectCpuUsage?: boolean;
}

export interface JscHeapStats {
	heapSize: number;
	heapCapacity: number;
	extraMemorySize: number;
	objectCount: number;
	protectedObjectCount: number;
	globalObjectCount: number;
	protectedGlobalObjectCount: number;
	objectTypeCounts: Record<string, number>;
	protectedObjectTypeCounts: Record<string, number>;
}

export interface HeapSpaceStat {
	space_name: string;
	space_size: number;
	space_used_size: number;
	space_available_size: number;
	physical_space_size: number;
}
