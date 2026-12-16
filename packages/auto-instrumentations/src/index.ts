import type { Instrumentation } from "@opentelemetry/instrumentation";

import {
	BunFetchInstrumentation,
	type FetchInstrumentationConfig,
} from "@bun-open-telemetry/instrumentation-fetch";
import {
	BunPgInstrumentation,
	type PgInstrumentationConfig,
} from "@bun-open-telemetry/instrumentation-pg";
import {
	BunRedisInstrumentation,
	type RedisInstrumentationConfig,
} from "@bun-open-telemetry/instrumentation-redis";
import {
	BunRuntimeInstrumentation,
	type BunRuntimeInstrumentationConfig,
} from "@bun-open-telemetry/instrumentation-runtime-bun";
import {
	BunS3Instrumentation,
	type S3InstrumentationConfig,
} from "@bun-open-telemetry/instrumentation-s3";

/** Configuration is passed directly to each native instrumentation. */
export interface BunAutoInstrumentationsConfig {
	"@bun-open-telemetry/instrumentation-pg"?: PgInstrumentationConfig;
	"@bun-open-telemetry/instrumentation-redis"?: RedisInstrumentationConfig;
	"@bun-open-telemetry/instrumentation-s3"?: S3InstrumentationConfig;
	"@bun-open-telemetry/instrumentation-fetch"?: FetchInstrumentationConfig;
	"@bun-open-telemetry/instrumentation-runtime-bun"?: BunRuntimeInstrumentationConfig;
}

/** Create once per process, before constructing native clients or starting NodeSDK. */
export function getBunAutoInstrumentations(
	config: BunAutoInstrumentationsConfig = {},
): Instrumentation[] {
	const instrumentations: Instrumentation[] = [];
	const pg = config["@bun-open-telemetry/instrumentation-pg"];
	const redis = config["@bun-open-telemetry/instrumentation-redis"];
	const s3 = config["@bun-open-telemetry/instrumentation-s3"];
	const fetch = config["@bun-open-telemetry/instrumentation-fetch"];
	const runtime = config["@bun-open-telemetry/instrumentation-runtime-bun"];
	if (pg?.enabled !== false) instrumentations.push(new BunPgInstrumentation(pg));
	if (redis?.enabled !== false) instrumentations.push(new BunRedisInstrumentation(redis));
	if (s3?.enabled !== false) instrumentations.push(new BunS3Instrumentation(s3));
	if (fetch?.enabled !== false) instrumentations.push(new BunFetchInstrumentation(fetch));
	if (runtime?.enabled !== false) instrumentations.push(new BunRuntimeInstrumentation(runtime));
	return instrumentations;
}
