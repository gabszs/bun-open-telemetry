export {
	ATTR_PROCESS_CPU_STATE,
	ATTR_PROCESS_CPU_STATE as ATTR_CPU_STATE,
} from "@opentelemetry/semantic-conventions/incubating";

/**
 * Semantic conventions for Bun / JavaScriptCore Runtime Metrics
 * Defaults to "node.runtime" prefix and standard node/process attribute keys
 * for seamless compatibility with standard Node.js dashboards and APMs.
 */

export const ATTR_OBJECT_TYPE = "node.object.type";
export const ATTR_HEAP_SPACE = "node.heap.space";
export const ATTR_BUN_OBJECT_TYPE = ATTR_OBJECT_TYPE;
export const ATTR_BUN_HEAP_SPACE = ATTR_HEAP_SPACE;

export const UNIT_BYTES = "By";
export const UNIT_OBJECTS = "{object}";
export const UNIT_SECONDS = "s";
export const UNIT_PERCENT = "1";

export const DEFAULT_METRIC_PREFIX = "node.runtime";
export const DEFAULT_TOP_OBJECT_TYPES = 10;
export const DEFAULT_EVENT_LOOP_RESOLUTION_MS = 20;
export const NS_PER_SECOND = 1e9;
export const MICROSECONDS_PER_SECOND = 1e6;
