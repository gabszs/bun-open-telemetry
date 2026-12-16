import type { Span } from "@opentelemetry/api";
import type { InstrumentationConfig } from "@opentelemetry/instrumentation";

export const WRAP_SYMBOL: unique symbol = Symbol("opentelemetry.bun-redis.wrapped");

export interface WrappedRedisTarget {
	[WRAP_SYMBOL]?: boolean;
	_original?: (...args: unknown[]) => unknown;
}

/** Opções internas que o Bun.RedisClient armazena na instância. */
export interface BunRedisClientInternalOptions {
	db?: number;
	url?: string;
	socket?: {
		host?: string;
		port?: number;
	};
}

export interface BunRedisClientOptionsMap {
	url?: string;
	db?: number;
	database?: number;
	host?: string;
	port?: number;
	username?: string;
	password?: string;
	socket?: {
		host?: string;
		port?: number;
	};
	[key: string]: unknown;
}

export interface BunRedisClientInstance extends WrappedRedisTarget {
	readonly options?: BunRedisClientInternalOptions;
	_otel_options?: BunRedisClientOptionsMap;
	[key: string]: unknown;
}

export interface BunRedisClientConstructor extends WrappedRedisTarget {
	new (
		urlOrOptions?: string | BunRedisClientOptionsMap,
		options?: BunRedisClientOptionsMap,
	): BunRedisClientInstance;
	readonly prototype: Record<string, ((...args: unknown[]) => unknown) & WrappedRedisTarget>;
}

export interface BunModuleExports {
	RedisClient?: BunRedisClientConstructor;
	[key: string]: unknown;
}

export type DbStatementSerializer = (
	cmdName: string,
	cmdArgs: (string | Buffer | number)[],
) => string;

export type RedisResponseCustomAttributeFunction = (
	span: Span,
	cmdName: string,
	cmdArgs: (string | Buffer | number)[],
	response: unknown,
) => void;

export interface RedisInstrumentationConfig extends InstrumentationConfig {
	/** Capture serialized command text in db.query.text. Default: true. */
	captureStatement?: boolean;
	/** Capture EVAL source / EVALSHA identifier in db.stored_procedure.name. Default: true. */
	captureLuaScript?: boolean;
	/** Custom serializer function for the db.statement tag */
	dbStatementSerializer?: DbStatementSerializer;

	/** Function for adding custom attributes on db response */
	responseHook?: RedisResponseCustomAttributeFunction;

	/** Require parent to create redis span, default when unset is false */
	requireParentSpan?: boolean;

	/**
	 * Maximum length of db.query.text statement.
	 * Statements longer than this will be truncated with '... [truncated]'.
	 * @default 2048
	 */
	maxStatementLength?: number;
}
