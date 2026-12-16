import { heapStats } from "bun:jsc";
import { getHeapSpaceStatistics } from "node:v8";

import type { HeapSpaceStat, JscHeapStats } from "./types";

export function safeHeapStats(): JscHeapStats | null {
	try {
		return heapStats() as JscHeapStats;
	} catch {
		return null;
	}
}

export function safeHeapSpaceStatistics(): HeapSpaceStat[] {
	try {
		return getHeapSpaceStatistics() as HeapSpaceStat[];
	} catch {
		return [];
	}
}

export function safeMemoryUsage(): NodeJS.MemoryUsage | null {
	try {
		if (typeof process !== "undefined" && typeof process.memoryUsage === "function") {
			return process.memoryUsage();
		}
		return null;
	} catch {
		return null;
	}
}

export function safeCpuUsage(): NodeJS.CpuUsage | null {
	try {
		if (typeof process !== "undefined" && typeof process.cpuUsage === "function") {
			return process.cpuUsage();
		}
		return null;
	} catch {
		return null;
	}
}
