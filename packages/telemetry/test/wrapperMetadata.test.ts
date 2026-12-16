import { expect, test } from "bun:test";

import type { BunSQLInstance } from "../../bun-instrumentation-pg/src/types";
import type { BunRedisClientOptionsMap } from "../../bun-instrumentation-redis/src/types";
import type { BunS3ClientInstance } from "../../bun-instrumentation-s3/src/types";

import {
	getCachedPgMetadata,
	getClientAttributes as pgAttributes,
} from "../../bun-instrumentation-pg/src/utils";
import {
	getCachedRedisAttributes,
	getClientAttributes as redisAttributes,
} from "../../bun-instrumentation-redis/src/utils";
import { getCachedS3ConnectionAttributes } from "../../bun-instrumentation-s3/src/utils";
import { telemetryEnvSchema } from "../src/env";

test("PG metadata invalidates on in-place connection option changes and public attributes stay independent", () => {
	const options = { url: "postgresql://first@db-a:5433/one" };
	const client = Object.assign((...args: unknown[]) => args, { options }) as BunSQLInstance;
	const first = getCachedPgMetadata(client);
	expect(first.attributes["server.address"]).toBe("db-a");
	expect(first.databaseName).toBe("one");
	expect(getCachedPgMetadata(client)).toBe(first);
	const publicCopy = pgAttributes(client);
	publicCopy["server.address"] = "modified";
	expect(getCachedPgMetadata(client).attributes["server.address"]).toBe("db-a");
	options.url = "postgresql://second@db-b:5444/two";
	const changed = getCachedPgMetadata(client);
	expect(changed).not.toBe(first);
	expect(changed.attributes["server.address"]).toBe("db-b");
	expect(changed.attributes["server.port"]).toBe(5444);
	expect(changed.databaseName).toBe("two");
});

test("Redis metadata follows URL, namespace and nested socket option changes", () => {
	const options: BunRedisClientOptionsMap = { url: "redis://redis-a:6380/2" };
	const client = { _otel_options: options };
	const first = getCachedRedisAttributes(client);
	expect(first["server.address"]).toBe("redis-a");
	expect(first["db.namespace"]).toBe("2");
	expect(getCachedRedisAttributes(client)).toBe(first);
	redisAttributes(client)["server.address"] = "modified";
	expect(getCachedRedisAttributes(client)["server.address"]).toBe("redis-a");
	options.socket = {};
	expect(getCachedRedisAttributes(client)["server.address"]).toBe("localhost");
	options.socket = undefined;
	expect(getCachedRedisAttributes(client)["server.address"]).toBe("redis-a");
	options.socket = { host: "socket-host", port: 6382 };
	options.db = 7;
	const changed = getCachedRedisAttributes(client);
	expect(changed["server.address"]).toBe("socket-host");
	expect(changed["server.port"]).toBe(6382);
	expect(changed["db.namespace"]).toBe("7");
	options.socket.host = "another-host";
	expect(getCachedRedisAttributes(client)["server.address"]).toBe("another-host");
});

test("S3 metadata follows endpoint and region updates", () => {
	const options = { endpoint: "http://s3-a:9000", region: "us-east-1" };
	const client = { _otel_options: options } as BunS3ClientInstance;
	const first = getCachedS3ConnectionAttributes(client);
	expect(first["server.address"]).toBe("s3-a");
	expect(getCachedS3ConnectionAttributes(client)).toBe(first);
	options.endpoint = "https://s3-b";
	options.region = "sa-east-1";
	const changed = getCachedS3ConnectionAttributes(client);
	expect(changed["server.address"]).toBe("s3-b");
	expect(changed["server.port"]).toBe(443);
	expect(changed["cloud.region"]).toBe("sa-east-1");
});

test("Redis detail envs preserve defaults and validate each switch", () => {
	const schema = telemetryEnvSchema("redis-detail");
	const defaults = schema.parse({});
	expect(defaults.OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT).toBe(true);
	expect(defaults.OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT).toBe(true);
	const disabled = schema.parse({
		OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT: "false",
		OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT: "false",
	});
	expect(disabled.OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT).toBe(false);
	expect(disabled.OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT).toBe(false);
	expect(() =>
		schema.parse({ OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT: "invalid" }),
	).toThrow();
	expect(() =>
		schema.parse({ OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT: "invalid" }),
	).toThrow();
});

test("S3 metadata invalidates when live environment fallbacks change", () => {
	const previousRegion = process.env.AWS_REGION;
	const previousEndpoint = process.env.AWS_ENDPOINT_URL_S3;
	try {
		process.env.AWS_REGION = "us-east-1";
		process.env.AWS_ENDPOINT_URL_S3 = "http://environment-a:9001";
		const client = { _otel_options: {} } as BunS3ClientInstance;
		expect(getCachedS3ConnectionAttributes(client)["server.address"]).toBe("environment-a");
		expect(getCachedS3ConnectionAttributes(client)["cloud.region"]).toBe("us-east-1");
		process.env.AWS_REGION = "sa-east-1";
		process.env.AWS_ENDPOINT_URL_S3 = "https://environment-b";
		expect(getCachedS3ConnectionAttributes(client)["server.address"]).toBe("environment-b");
		expect(getCachedS3ConnectionAttributes(client)["server.port"]).toBe(443);
		expect(getCachedS3ConnectionAttributes(client)["cloud.region"]).toBe("sa-east-1");
	} finally {
		if (previousRegion === undefined) delete process.env.AWS_REGION;
		else process.env.AWS_REGION = previousRegion;
		if (previousEndpoint === undefined) delete process.env.AWS_ENDPOINT_URL_S3;
		else process.env.AWS_ENDPOINT_URL_S3 = previousEndpoint;
	}
});
