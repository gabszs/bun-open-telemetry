import type { Span } from "@opentelemetry/api";

import { context, diag, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import {
	InstrumentationBase,
	InstrumentationNodeModuleDefinition,
} from "@opentelemetry/instrumentation";
import { defaultDbStatementSerializer } from "@opentelemetry/redis-common";
import {
	ATTR_DB_OPERATION_NAME,
	ATTR_DB_QUERY_TEXT,
	ATTR_DB_RESPONSE_STATUS_CODE,
	ATTR_DB_STORED_PROCEDURE_NAME,
	ATTR_ERROR_TYPE,
} from "@opentelemetry/semantic-conventions";

import type {
	BunModuleExports,
	BunRedisClientConstructor,
	BunRedisClientInstance,
	BunRedisClientOptionsMap,
	RedisInstrumentationConfig,
} from "./types";

import { WRAP_SYMBOL } from "./types";
import { getCachedRedisAttributes } from "./utils";

const PACKAGE_NAME = "@bun-open-telemetry/instrumentation-redis";
const PACKAGE_VERSION = "1.0.0";

// bun-types declares Bun as a non-optional global namespace, but in non-Bun
// environments it won't exist. This local declaration shadows the global one
// to allow optional-chaining and reflect the true runtime possibility.
declare const Bun: BunModuleExports | undefined;

type MethodSlot = ((...args: unknown[]) => unknown) & {
	[WRAP_SYMBOL]?: boolean;
	_original?: (...args: unknown[]) => unknown;
};

function formatSafeRedisArgs(args: unknown[]): (string | Buffer | number)[] {
	return args.map((arg) => {
		if (typeof arg === "string") {
			return arg.length > 512 ? `${arg.slice(0, 512)}...[truncated]` : arg;
		}
		if (typeof arg === "number") {
			return arg;
		}
		if (arg instanceof Uint8Array || (typeof Buffer !== "undefined" && Buffer.isBuffer(arg))) {
			return `<Buffer ${arg.byteLength} bytes>`;
		}
		if (arg === null || arg === undefined) {
			return String(arg);
		}
		return typeof arg === "object" ? "[Object]" : String(arg);
	});
}

export class BunRedisInstrumentation extends InstrumentationBase {
	constructor(config: RedisInstrumentationConfig = {}) {
		super(PACKAGE_NAME, PACKAGE_VERSION, config);
	}

	public override enable(): void {
		super.enable();
		if (Bun?.RedisClient) {
			this._patchRedisClient(Bun.RedisClient);
			this._patchRedisConstructor(Bun);
		}
	}
	public override disable(): void {
		if (Bun?.RedisClient) {
			this._unpatchRedisClient(Bun.RedisClient);
			const original: unknown = Reflect.get(Bun.RedisClient, "_original");
			if (Bun.RedisClient[WRAP_SYMBOL] && typeof original === "function") {
				Bun.RedisClient = original as BunRedisClientConstructor;
			}
		}
		super.disable();
	}
	protected init() {
		return [
			new InstrumentationNodeModuleDefinition(
				"bun",
				["*"],
				(moduleExports: BunModuleExports) => {
					if (moduleExports?.RedisClient) {
						diag.debug("RedisClient found in module exports, patching...");
						this._patchRedisClient(moduleExports.RedisClient);
						this._patchRedisConstructor(moduleExports);
					}
					return moduleExports;
				},
				(moduleExports: BunModuleExports) => {
					if (moduleExports?.RedisClient) {
						this._unpatchRedisClient(moduleExports.RedisClient);
					}
				},
			),
		];
	}

	private _patchRedisConstructor(parent: BunModuleExports): void {
		const original = parent.RedisClient;
		if (!original || original[WRAP_SYMBOL]) return;

		const wrapped: BunRedisClientConstructor = new Proxy(original, {
			construct(target, argArray, newTarget) {
				const instance = Reflect.construct(target, argArray, newTarget);
				const [url, options] = argArray;
				let parsedOptions: BunRedisClientOptionsMap = {};
				if (typeof url === "string") {
					parsedOptions.url = url;
				} else if (url && typeof url === "object") {
					parsedOptions = { ...url };
				}
				if (options && typeof options === "object") {
					parsedOptions = { ...parsedOptions, ...options };
				}
				instance._otel_options = parsedOptions;
				return instance;
			},
			get(target, prop, receiver) {
				if (prop === WRAP_SYMBOL) return true;
				if (prop === "_original") return original;
				return Reflect.get(target, prop, receiver);
			},
		});

		try {
			parent.RedisClient = wrapped;
		} catch (error) {
			diag.error("Failed to patch RedisClient constructor:", error);
		}
	}

	private _patchRedisClient(RedisClient: BunRedisClientConstructor): void {
		const proto = RedisClient.prototype;

		// List of commands to patch, based on Bun's valkey.classes.ts
		const commands = [
			"eval",
			"evalsha",
			"get",
			"set",
			"del",
			"incr",
			"incrby",
			"incrbyfloat",
			"decr",
			"decrby",
			"exists",
			"expire",
			"expireat",
			"pexpire",
			"ttl",
			"hmset",
			"hset",
			"hsetnx",
			"hget",
			"hmget",
			"hdel",
			"hexists",
			"hrandfield",
			"hscan",
			"hgetdel",
			"hgetex",
			"hsetex",
			"hexpire",
			"hexpireat",
			"hexpiretime",
			"hpersist",
			"hpexpire",
			"hpexpireat",
			"hpexpiretime",
			"hpttl",
			"httl",
			"sismember",
			"sadd",
			"srem",
			"smembers",
			"srandmember",
			"spop",
			"hincrby",
			"hincrbyfloat",
			"bitcount",
			"blmove",
			"blmpop",
			"blpop",
			"brpop",
			"brpoplpush",
			"getbit",
			"setbit",
			"getrange",
			"setrange",
			"dump",
			"expiretime",
			"getdel",
			"getex",
			"hgetall",
			"hkeys",
			"hlen",
			"hvals",
			"keys",
			"lindex",
			"linsert",
			"llen",
			"lmove",
			"lmpop",
			"lpop",
			"lpos",
			"lrange",
			"lrem",
			"lset",
			"ltrim",
			"persist",
			"pexpireat",
			"pexpiretime",
			"pttl",
			"randomkey",
			"rpop",
			"rpoplpush",
			"scan",
			"scard",
			"sdiff",
			"sdiffstore",
			"sinter",
			"sintercard",
			"sinterstore",
			"smismember",
			"sscan",
			"strlen",
			"sunion",
			"sunionstore",
			"type",
			"zcard",
			"zcount",
			"zlexcount",
			"zpopmax",
			"zpopmin",
			"zrandmember",
			"zrange",
			"zrangebylex",
			"zrangebyscore",
			"zrangestore",
			"zrem",
			"zremrangebylex",
			"zremrangebyrank",
			"zremrangebyscore",
			"zrevrange",
			"zrevrangebylex",
			"zrevrangebyscore",
			"append",
			"getset",
			"lpush",
			"lpushx",
			"pfadd",
			"rpush",
			"rpushx",
			"setnx",
			"setex",
			"psetex",
			"zscore",
			"zincrby",
			"zmscore",
			"zadd",
			"zscan",
			"zdiff",
			"zdiffstore",
			"zinter",
			"zintercard",
			"zinterstore",
			"zunion",
			"zunionstore",
			"zmpop",
			"bzmpop",
			"bzpopmin",
			"bzpopmax",
			"mget",
			"mset",
			"msetnx",
			"ping",
			"publish",
			"script",
			"select",
			"spublish",
			"smove",
			"substr",
			"hstrlen",
			"zrank",
			"zrevrank",
			"subscribe",
			"psubscribe",
			"unsubscribe",
			"punsubscribe",
			"pubsub",
			"copy",
			"unlink",
			"touch",
			"rename",
			"renamenx",
			"send", // Generic send method
		];

		for (const command of commands) {
			if (typeof proto[command] === "function") {
				if (proto[command][WRAP_SYMBOL]) {
					continue;
				}
				const original = proto[command];
				const wrapped = this._patchCommand(command)(original) as MethodSlot;
				wrapped[WRAP_SYMBOL] = true;
				wrapped._original = original;

				try {
					// Since it's writable: true but configurable: false, we just assign it
					proto[command] = wrapped;
				} catch (error) {
					diag.error(`Failed to patch RedisClient.prototype.${command}:`, error);
				}
			}
		}
	}

	private _unpatchRedisClient(RedisClient: BunRedisClientConstructor): void {
		const proto = RedisClient.prototype;
		for (const key of Object.getOwnPropertyNames(proto)) {
			const value: unknown = Object.getOwnPropertyDescriptor(proto, key)?.value;
			if (typeof value !== "function") continue;
			const slot = value as MethodSlot;
			if (slot?.[WRAP_SYMBOL] && typeof slot._original === "function") {
				try {
					proto[key] = slot._original;
				} catch (error) {
					diag.error(`Failed to unpatch RedisClient.prototype.${key}:`, error);
				}
			}
		}
	}

	private _patchCommand(commandName: string) {
		const getConfig = () => this._config as RedisInstrumentationConfig;
		const { tracer } = this;
		const lowerCommand = commandName.toLowerCase();
		const spanName = commandName.toUpperCase();

		return (original: (...args: unknown[]) => unknown) =>
			function wrappedRedisCommand(this: BunRedisClientInstance, ...args: unknown[]) {
				const config = getConfig();
				const hasNoParentSpan = trace.getSpan(context.active()) === undefined;

				if (config.requireParentSpan && hasNoParentSpan) {
					return original.apply(this, args);
				}

				// Span name SHOULD follow the command name (e.g., "GET", "SET")
				let span: Span;
				try {
					span = tracer.startSpan(spanName, {
						kind: SpanKind.CLIENT,
						attributes: {
							...getCachedRedisAttributes(this),
							[ATTR_DB_OPERATION_NAME]: spanName,
						},
					});
				} catch (error: unknown) {
					diag.error("Failed to start Redis telemetry span:", error);
					return original.apply(this, args);
				}

				// Handle Lua scripts (EVAL/EVALSHA)
				if (
					config.captureLuaScript !== false &&
					(lowerCommand === "eval" || lowerCommand === "evalsha") &&
					args.length > 0 &&
					typeof args[0] === "string"
				) {
					span.setAttribute(ATTR_DB_STORED_PROCEDURE_NAME, args[0]);
				}

				const safeArgs =
					config.captureStatement !== false || config.responseHook
						? formatSafeRedisArgs(args)
						: undefined;
				const serializer = config.dbStatementSerializer || defaultDbStatementSerializer;
				const maxStatementLength = config.maxStatementLength ?? 2048;

				try {
					let statement =
						config.captureStatement !== false && safeArgs
							? serializer(commandName, safeArgs)
							: undefined;
					if (statement) {
						if (statement.length > maxStatementLength) {
							statement = `${statement.slice(0, maxStatementLength)}... [truncated]`;
						}
						span.setAttribute(ATTR_DB_QUERY_TEXT, statement);
					}
				} catch (error) {
					diag.error("Error serializing redis statement", error);
				}

				return context.with(trace.setSpan(context.active(), span), () => {
					const result = original.apply(this, args);

					if (result instanceof Promise) {
						return (async () => {
							try {
								const res: unknown = await result;
								if (config.responseHook) {
									try {
										config.responseHook(span, commandName, safeArgs ?? [], res);
									} catch (error) {
										diag.error("Error in redis responseHook", error);
									}
								}
								return res;
							} catch (error: unknown) {
								const err =
									error instanceof Error ? error : new Error(String(error));
								span.recordException(err);

								// error.type SHOULD match the canonical name of exception or status code
								span.setAttribute(ATTR_ERROR_TYPE, err.name || "Error");

								// Extract Redis error prefix if available (e.g., "ERR", "WRONGTYPE")
								if (err.message && typeof err.message === "string") {
									const match = /^(?<code>[A-Z]+)\s/u.exec(err.message);
									if (match?.groups?.code) {
										span.setAttribute(
											ATTR_DB_RESPONSE_STATUS_CODE,
											match.groups.code,
										);
									}
								}

								span.setStatus({
									code: SpanStatusCode.ERROR,
									message: err.message,
								});
								throw error;
							} finally {
								span.end();
							}
						})();
					}

					// If it's not a promise (unlikely for Bun Redis commands, but possible for some methods)
					span.end();
					return result;
				});
			};
	}
}
