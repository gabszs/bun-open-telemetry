import type { Attributes } from "@opentelemetry/api";

import {
	ATTR_DB_NAMESPACE,
	ATTR_DB_SYSTEM_NAME,
	ATTR_SERVER_ADDRESS,
	ATTR_SERVER_PORT,
	DB_SYSTEM_NAME_VALUE_POSTGRESQL,
} from "@opentelemetry/semantic-conventions";
import { ATTR_DB_USER } from "@opentelemetry/semantic-conventions/incubating";

import type { BunSQLInstance, BunSQLOptions } from "./types";

export {
	ATTR_DB_NAMESPACE,
	ATTR_DB_OPERATION_NAME,
	ATTR_DB_QUERY_TEXT,
	ATTR_DB_SYSTEM_NAME,
	ATTR_ERROR_TYPE,
	ATTR_SERVER_ADDRESS,
	ATTR_SERVER_PORT,
	DB_SYSTEM_NAME_VALUE_POSTGRESQL,
} from "@opentelemetry/semantic-conventions";
export { ATTR_DB_USER } from "@opentelemetry/semantic-conventions/incubating";

export function getClientAttributes(sql: BunSQLInstance): Attributes {
	const options = sql.options ?? {};
	let { database, hostname, port, username } = options;

	if (options.url && (!hostname || !port || !database || !username)) {
		try {
			const parsed = new URL(options.url);
			hostname ||= parsed.hostname;
			if (!port && parsed.port) port = Math.trunc(Number(parsed.port));
			if (!database && parsed.pathname.length > 1) {
				database = parsed.pathname.slice(1);
			}
			username ||= parsed.username;
		} catch {
			// ignore URL parse errors
		}
	}

	return {
		[ATTR_DB_SYSTEM_NAME]: DB_SYSTEM_NAME_VALUE_POSTGRESQL,
		[ATTR_DB_NAMESPACE]: database,
		[ATTR_SERVER_ADDRESS]: hostname,
		[ATTR_SERVER_PORT]: port,
		[ATTR_DB_USER]: username,
	};
}

export function parseNormalizedOperationName(queryText: string): string | undefined {
	if (!queryText) return undefined;
	const trimmedQuery = queryText.trim();
	if (!trimmedQuery) return undefined;

	const indexOfFirstSpace = trimmedQuery.indexOf(" ");
	let sqlCommand =
		indexOfFirstSpace === -1 ? trimmedQuery : trimmedQuery.slice(0, indexOfFirstSpace);

	sqlCommand = sqlCommand.toUpperCase();
	return sqlCommand.endsWith(";") ? sqlCommand.slice(0, -1) : sqlCommand;
}

export function extractDatabaseName(options: BunSQLOptions | undefined): string | undefined {
	if (options?.database) {
		return options.database;
	}
	if (options?.url) {
		try {
			const { pathname } = new URL(options.url);
			return pathname.slice(1) || undefined;
		} catch {
			return undefined;
		}
	}
	return undefined;
}

interface PgMetadata {
	attributes: Attributes;
	databaseName: string | undefined;
	url: string | undefined;
	database: string | undefined;
	hostname: string | undefined;
	port: number | undefined;
	username: string | undefined;
}
const metadataCache = new WeakMap<BunSQLInstance, PgMetadata>();
/** Internal immutable metadata. Public getClientAttributes still returns a fresh object. */
export function getCachedPgMetadata(sql: BunSQLInstance): PgMetadata {
	const { options } = sql;
	const cached = metadataCache.get(sql);
	if (
		cached &&
		cached.url === options?.url &&
		cached.database === options?.database &&
		cached.hostname === options?.hostname &&
		cached.port === options?.port &&
		cached.username === options?.username
	) {
		return cached;
	}
	const metadata: PgMetadata = Object.freeze({
		attributes: Object.freeze(getClientAttributes(sql)),
		databaseName: extractDatabaseName(options),
		url: options?.url,
		database: options?.database,
		hostname: options?.hostname,
		port: options?.port,
		username: options?.username,
	});
	metadataCache.set(sql, metadata);
	return metadata;
}
