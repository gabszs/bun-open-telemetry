import type { Attributes } from "@opentelemetry/api";

import {
	ATTR_DB_NAMESPACE,
	ATTR_DB_SYSTEM_NAME,
	ATTR_NETWORK_PEER_ADDRESS,
	ATTR_NETWORK_PEER_PORT,
	ATTR_SERVER_ADDRESS,
	ATTR_SERVER_PORT,
} from "@opentelemetry/semantic-conventions";
import { DB_SYSTEM_NAME_VALUE_REDIS } from "@opentelemetry/semantic-conventions/incubating";

import type { BunRedisClientInstance } from "./types";

export { ATTR_DB_NAMESPACE } from "@opentelemetry/semantic-conventions";

export function getClientAttributes(client: BunRedisClientInstance): Attributes {
	const attributes: Attributes = {
		[ATTR_DB_SYSTEM_NAME]: DB_SYSTEM_NAME_VALUE_REDIS,
	};

	const options = client.options || client._otel_options;

	// Extract from options or stored connection metadata
	if (options) {
		// Extract db.namespace (database index)
		if (options.db !== undefined) {
			attributes[ATTR_DB_NAMESPACE] = String(options.db);
		}

		if (options.socket) {
			const host = options.socket.host || "localhost";
			const port = options.socket.port || 6379;

			attributes[ATTR_SERVER_ADDRESS] = host;
			attributes[ATTR_SERVER_PORT] = port;
			attributes[ATTR_NETWORK_PEER_ADDRESS] = host;
			attributes[ATTR_NETWORK_PEER_PORT] = port;
		} else if (options.url) {
			try {
				const url = new URL(options.url);
				const port = Math.trunc(Number(url.port)) || 6379;
				attributes[ATTR_SERVER_ADDRESS] = url.hostname;
				attributes[ATTR_SERVER_PORT] = port;
				attributes[ATTR_NETWORK_PEER_ADDRESS] = url.hostname;
				attributes[ATTR_NETWORK_PEER_PORT] = port;

				// Extract db index from URL if not already set
				if (attributes[ATTR_DB_NAMESPACE] === undefined) {
					const path = url.pathname.slice(1);
					if (path && !Number.isNaN(Math.trunc(Number(path)))) {
						attributes[ATTR_DB_NAMESPACE] = path;
					}
				}
			} catch {
				// Fallback
			}
		}
	}

	return attributes;
}

interface RedisMetadata {
	hasSocket: boolean;
	attributes: Attributes;
	url: string | undefined;
	db: number | undefined;
	host: string | undefined;
	port: number | undefined;
}
const metadataCache = new WeakMap<BunRedisClientInstance, RedisMetadata>();
/** Internal immutable metadata; scalar comparisons also detect in-place option changes. */
export function getCachedRedisAttributes(client: BunRedisClientInstance): Attributes {
	const options = client.options || client._otel_options;
	const url = options?.url;
	const db = options?.db;
	const socket = options?.socket;
	const host = socket?.host;
	const port = socket?.port;
	const hasSocket = Boolean(socket);
	const cached = metadataCache.get(client);
	if (
		cached &&
		cached.hasSocket === hasSocket &&
		cached.url === url &&
		cached.db === db &&
		cached.host === host &&
		cached.port === port
	) {
		return cached.attributes;
	}
	const attributes = Object.freeze(getClientAttributes(client));
	metadataCache.set(client, { attributes, url, db, host, port, hasSocket });
	return attributes;
}
