import type {
	BatchObservableCallback,
	BatchObservableResult,
	Observable,
	ObservableGauge,
} from "@opentelemetry/api";

import { diag } from "@opentelemetry/api";
import { InstrumentationBase } from "@opentelemetry/instrumentation";
import { monitorEventLoopDelay } from "node:perf_hooks";

import type { BunRuntimeInstrumentationConfig, JscHeapStats } from "./types";

import {
	ATTR_BUN_HEAP_SPACE,
	ATTR_BUN_OBJECT_TYPE,
	DEFAULT_EVENT_LOOP_RESOLUTION_MS,
	DEFAULT_METRIC_PREFIX,
	DEFAULT_TOP_OBJECT_TYPES,
	MICROSECONDS_PER_SECOND,
	NS_PER_SECOND,
	UNIT_BYTES,
	UNIT_OBJECTS,
	UNIT_SECONDS,
} from "./semconv";
import { safeCpuUsage, safeHeapStats, safeMemoryUsage } from "./utils";

type EventLoopHistogram = ReturnType<typeof monitorEventLoopDelay>;

const PACKAGE_NAME = "@bun-open-telemetry/instrumentation-runtime-bun";
const PACKAGE_VERSION = "1.0.0";

export class BunRuntimeInstrumentation extends InstrumentationBase {
	private _loopDelay?: EventLoopHistogram;
	private _observables: Observable[] = [];
	private _batchCallback?: BatchObservableCallback;

	// JSC Heap Gauges
	private _heapSize?: ObservableGauge;
	private _heapCapacity?: ObservableGauge;
	private _extraMemory?: ObservableGauge;
	private _objectsCount?: ObservableGauge;
	private _protectedObjects?: ObservableGauge;
	private _objectsByType?: ObservableGauge;

	// Heap Space Gauges
	private _spaceUsed?: ObservableGauge;

	// Process Memory Gauges
	private _heapUsed?: ObservableGauge;
	private _heapTotal?: ObservableGauge;
	private _external?: ObservableGauge;
	private _arrayBuffers?: ObservableGauge;
	private _rss?: ObservableGauge;

	// Event Loop Delay Gauges
	private _delayMean?: ObservableGauge;
	private _delayP50?: ObservableGauge;
	private _delayP90?: ObservableGauge;
	private _delayP99?: ObservableGauge;
	private _delayMax?: ObservableGauge;
	private _delayMin?: ObservableGauge;

	// Process CPU Gauges
	private _cpuUser?: ObservableGauge;
	private _cpuSystem?: ObservableGauge;

	constructor(config: BunRuntimeInstrumentationConfig = {}) {
		super(PACKAGE_NAME, PACKAGE_VERSION, config);
	}

	protected init() {
		// Runtime telemetry does not wrap modules; it measures system and VM metrics directly.
		return [];
	}

	public override enable(): void {
		super.enable();
		if (this._observables) this._updateMetricInstruments();
		this._loopDelay?.enable();
	}

	public override disable(): void {
		super.disable();
		this._loopDelay?.disable();
		if (this._batchCallback) {
			this.meter.removeBatchObservableCallback(this._batchCallback, this._observables);
			this._batchCallback = undefined;
		}
	}

	protected override _updateMetricInstruments(): void {
		if (!this.isEnabled()) return;
		const config = this._config as BunRuntimeInstrumentationConfig;
		const prefix = config.prefix || DEFAULT_METRIC_PREFIX;

		// Clean up existing callbacks if updating meter
		if (this._batchCallback) {
			this.meter.removeBatchObservableCallback(this._batchCallback, this._observables);
			this._batchCallback = undefined;
		}
		this._observables = [];

		const collectJsc = config.collectJscHeap !== false;
		const collectSpaces = config.collectHeapSpaces !== false;
		const collectMemory = config.collectProcessMemory !== false;
		const collectDelay = config.collectEventLoopDelay !== false;
		const collectCpu = config.collectCpuUsage !== false;

		// 1. JavaScriptCore Heap Metrics
		if (collectJsc) {
			this._heapSize = this.meter.createObservableGauge(`${prefix}.heap.size`, {
				description: "JavaScriptCore heap memory currently in use",
				unit: UNIT_BYTES,
			});
			this._heapCapacity = this.meter.createObservableGauge(`${prefix}.heap.capacity`, {
				description: "Total allocated capacity of JavaScriptCore heap",
				unit: UNIT_BYTES,
			});
			this._extraMemory = this.meter.createObservableGauge(`${prefix}.heap.extra_memory`, {
				description: "Extra native memory retained by JSC heap objects",
				unit: UNIT_BYTES,
			});
			this._objectsCount = this.meter.createObservableGauge(`${prefix}.objects.count`, {
				description: "Total count of live objects in the JSC heap",
				unit: UNIT_OBJECTS,
			});
			this._protectedObjects = this.meter.createObservableGauge(
				`${prefix}.objects.protected`,
				{
					description: "Count of JSC objects protected from Garbage Collection",
					unit: UNIT_OBJECTS,
				},
			);
			this._objectsByType = this.meter.createObservableGauge(`${prefix}.objects.by_type`, {
				description: "Count of live JSC objects broken down by type",
				unit: UNIT_OBJECTS,
			});

			this._observables.push(
				this._heapSize,
				this._heapCapacity,
				this._extraMemory,
				this._objectsCount,
				this._protectedObjects,
				this._objectsByType,
			);
		}

		// 2. V8 Heap Spaces (Compatible Bun emulation of heap space memory)
		if (collectSpaces) {
			this._spaceUsed = this.meter.createObservableGauge(`${prefix}.heap.space.used`, {
				description: "Used size of heap space",
				unit: UNIT_BYTES,
			});
			this._observables.push(this._spaceUsed);
		}

		// 3. Process Memory
		if (collectMemory) {
			this._heapUsed = this.meter.createObservableGauge(`${prefix}.memory.heap_used`, {
				description: "Process memory heap used (process.memoryUsage().heapUsed)",
				unit: UNIT_BYTES,
			});
			this._heapTotal = this.meter.createObservableGauge(`${prefix}.memory.heap_total`, {
				description: "Process memory heap total (process.memoryUsage().heapTotal)",
				unit: UNIT_BYTES,
			});
			this._external = this.meter.createObservableGauge(`${prefix}.memory.external`, {
				description: "Process external memory (process.memoryUsage().external)",
				unit: UNIT_BYTES,
			});
			this._arrayBuffers = this.meter.createObservableGauge(
				`${prefix}.memory.array_buffers`,
				{
					description: "Memory allocated for ArrayBuffers",
					unit: UNIT_BYTES,
				},
			);
			this._rss = this.meter.createObservableGauge(`${prefix}.memory.rss`, {
				description: "Resident Set Size (RSS) physical process memory",
				unit: UNIT_BYTES,
			});

			this._observables.push(
				this._heapUsed,
				this._heapTotal,
				this._external,
				this._arrayBuffers,
				this._rss,
			);
		}

		// 4. Event Loop Delay
		if (collectDelay) {
			this._delayMean = this.meter.createObservableGauge(`${prefix}.event_loop.delay.mean`, {
				description: "Mean event loop delay",
				unit: UNIT_SECONDS,
			});
			this._delayP50 = this.meter.createObservableGauge(`${prefix}.event_loop.delay.p50`, {
				description: "50th percentile (median) event loop delay",
				unit: UNIT_SECONDS,
			});
			this._delayP90 = this.meter.createObservableGauge(`${prefix}.event_loop.delay.p90`, {
				description: "90th percentile event loop delay",
				unit: UNIT_SECONDS,
			});
			this._delayP99 = this.meter.createObservableGauge(`${prefix}.event_loop.delay.p99`, {
				description: "99th percentile event loop delay",
				unit: UNIT_SECONDS,
			});
			this._delayMax = this.meter.createObservableGauge(`${prefix}.event_loop.delay.max`, {
				description: "Maximum event loop delay",
				unit: UNIT_SECONDS,
			});
			this._delayMin = this.meter.createObservableGauge(`${prefix}.event_loop.delay.min`, {
				description: "Minimum event loop delay",
				unit: UNIT_SECONDS,
			});

			this._observables.push(
				this._delayMean,
				this._delayP50,
				this._delayP90,
				this._delayP99,
				this._delayMax,
				this._delayMin,
			);

			const resolution = config.eventLoopResolutionMs || DEFAULT_EVENT_LOOP_RESOLUTION_MS;
			this._loopDelay = monitorEventLoopDelay({ resolution });
			if (this.isEnabled()) {
				this._loopDelay.enable();
			}
		}

		// 5. Process CPU
		if (collectCpu) {
			this._cpuUser = this.meter.createObservableGauge(`${prefix}.cpu.user`, {
				description: "Total user CPU time spent by the process",
				unit: UNIT_SECONDS,
			});
			this._cpuSystem = this.meter.createObservableGauge(`${prefix}.cpu.system`, {
				description: "Total system CPU time spent by the process",
				unit: UNIT_SECONDS,
			});

			this._observables.push(this._cpuUser, this._cpuSystem);
		}

		// Register single batch observable callback
		this._batchCallback = (result: BatchObservableResult) => {
			this._observe(result);
		};

		this.meter.addBatchObservableCallback(this._batchCallback, this._observables);
	}

	private _observe(result: BatchObservableResult): void {
		const config = this._config as BunRuntimeInstrumentationConfig;

		try {
			if (config.collectJscHeap !== false || config.collectHeapSpaces !== false) {
				const stats = safeHeapStats();
				if (stats) {
					if (config.collectJscHeap !== false) {
						this._observeJscHeap(result, config, stats);
					}
					if (config.collectHeapSpaces !== false) this._observeHeapSpaces(result, stats);
				}
			}
			if (config.collectProcessMemory !== false) {
				this._observeProcessMemory(result);
			}
			if (config.collectEventLoopDelay !== false) {
				this._observeEventLoopDelay(result);
			}
			if (config.collectCpuUsage !== false) {
				this._observeCpuUsage(result);
			}
		} catch (error) {
			diag.error("Failed to observe Bun runtime metrics (zero blast radius):", error);
		}
	}

	private _observeJscHeap(
		result: BatchObservableResult,
		config: BunRuntimeInstrumentationConfig,
		stats: JscHeapStats,
	): void {
		if (this._heapSize) result.observe(this._heapSize, stats.heapSize);
		if (this._heapCapacity) result.observe(this._heapCapacity, stats.heapCapacity);
		if (this._extraMemory) result.observe(this._extraMemory, stats.extraMemorySize);
		if (this._objectsCount) result.observe(this._objectsCount, stats.objectCount);
		if (this._protectedObjects) {
			result.observe(this._protectedObjects, stats.protectedObjectCount);
		}

		if (this._objectsByType && stats.objectTypeCounts) {
			const limit = config.topObjectTypes ?? DEFAULT_TOP_OBJECT_TYPES;
			const sortedEntries = Object.entries(stats.objectTypeCounts)
				.toSorted((a, b) => b[1] - a[1])
				.slice(0, limit);

			for (const [type, count] of sortedEntries) {
				result.observe(this._objectsByType, count, {
					[ATTR_BUN_OBJECT_TYPE]: type,
				});
			}
		}
	}

	private _observeHeapSpaces(result: BatchObservableResult, stats: JscHeapStats): void {
		// Bun's node:v8 compatibility API obtains old_space from the same JSC census.
		// Reuse the real snapshot and omit unsupported V8 generations with placeholder zeros.
		if (this._spaceUsed) {
			result.observe(this._spaceUsed, stats.heapSize, {
				[ATTR_BUN_HEAP_SPACE]: "old_space",
			});
		}
	}

	private _observeProcessMemory(result: BatchObservableResult): void {
		const mem = safeMemoryUsage();
		if (!mem) return;

		if (this._heapUsed) result.observe(this._heapUsed, mem.heapUsed);
		if (this._heapTotal) result.observe(this._heapTotal, mem.heapTotal);
		if (this._external) result.observe(this._external, mem.external);
		if (this._arrayBuffers) result.observe(this._arrayBuffers, mem.arrayBuffers);
		if (this._rss) result.observe(this._rss, mem.rss);
	}

	private _observeEventLoopDelay(result: BatchObservableResult): void {
		const loopDelay = this._loopDelay;
		if (!loopDelay || loopDelay.count <= 0) return;

		if (this._delayMean) result.observe(this._delayMean, loopDelay.mean / NS_PER_SECOND);
		if (this._delayP50) {
			result.observe(this._delayP50, loopDelay.percentile(50) / NS_PER_SECOND);
		}
		if (this._delayP90) {
			result.observe(this._delayP90, loopDelay.percentile(90) / NS_PER_SECOND);
		}
		if (this._delayP99) {
			result.observe(this._delayP99, loopDelay.percentile(99) / NS_PER_SECOND);
		}
		if (this._delayMax) result.observe(this._delayMax, loopDelay.max / NS_PER_SECOND);
		if (this._delayMin) result.observe(this._delayMin, loopDelay.min / NS_PER_SECOND);
		loopDelay.reset();
	}

	private _observeCpuUsage(result: BatchObservableResult): void {
		const cpu = safeCpuUsage();
		if (!cpu) return;

		if (this._cpuUser) result.observe(this._cpuUser, cpu.user / MICROSECONDS_PER_SECOND);
		if (this._cpuSystem) {
			result.observe(this._cpuSystem, cpu.system / MICROSECONDS_PER_SECOND);
		}
	}
}
