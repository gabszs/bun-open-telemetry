import type { Attributes, Span } from "@opentelemetry/api";

import { context, diag, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import {
	InstrumentationBase,
	InstrumentationNodeModuleDefinition,
	isWrapped,
} from "@opentelemetry/instrumentation";

import type {
	BunModuleExports,
	BunSQLConstructor,
	BunSQLInstance,
	PgInstrumentationConfig,
} from "./types";

import { cachedMethodGetter } from "./cachedMethods";
import { WRAP_SYMBOL } from "./types";
import {
	ATTR_DB_OPERATION_NAME,
	ATTR_DB_QUERY_TEXT,
	ATTR_ERROR_TYPE,
	getCachedPgMetadata,
	parseNormalizedOperationName,
} from "./utils";

const PACKAGE_NAME = "@bun-open-telemetry/instrumentation-pg";
const PACKAGE_VERSION = "1.0.0";

declare const Bun: BunModuleExports | undefined;

type WrappedMethod = (...args: unknown[]) => unknown;

type WrappedConstructor = ((...args: unknown[]) => unknown) & {
	[WRAP_SYMBOL]: boolean;
	_original: BunSQLConstructor;
	prototype: object;
};

type SQLParent = BunModuleExports;

export class BunPgInstrumentation extends InstrumentationBase {
	private _methodCache = new WeakMap<
		object,
		Map<string, { source: WrappedMethod; wrapped: WrappedMethod }>
	>();
	private _instanceCache = new WeakMap<object, BunSQLInstance>();
	private _templateCache = new WeakMap<
		readonly string[],
		{ text: string; operation: string | undefined }
	>();

	constructor(config: PgInstrumentationConfig = {}) {
		super(PACKAGE_NAME, PACKAGE_VERSION, config);
	}

	public override enable(): void {
		super.enable();
		if (Bun?.SQL) {
			this._patchSQL(Bun, "SQL");
		}
	}
	public override disable(): void {
		if (Bun?.SQL) {
			this._unpatchSQL(Bun, "SQL");
		}
		super.disable();
	}
	protected init() {
		return [
			new InstrumentationNodeModuleDefinition(
				"bun",
				["*"],
				(moduleExports: BunModuleExports) => {
					if (moduleExports?.SQL) {
						diag.debug("SQL found in bun module exports, patching...");
						this._patchSQL(moduleExports, "SQL");
					}
					return moduleExports;
				},
				(moduleExports: BunModuleExports) => {
					if (moduleExports?.SQL) {
						this._unpatchSQL(moduleExports, "SQL");
					}
				},
			),
		];
	}

	private _patchSQL(parent: SQLParent, key: string) {
		if (isWrapped(parent[key])) {
			return;
		}

		const originalSQL = parent[key] as BunSQLConstructor;
		const wrapSqlInstance = (instance: BunSQLInstance) => this._wrapSqlInstance(instance);

		// must be a regular function to support `new SQL()`
		const wrapFn = function wrapFn(...args: unknown[]) {
			const instance = Reflect.construct(originalSQL, args) as BunSQLInstance;
			return wrapSqlInstance(instance);
		};
		const wrappedSQL: WrappedConstructor = Object.assign(wrapFn, {
			[WRAP_SYMBOL]: true as const,
			_original: originalSQL,
			prototype: originalSQL.prototype,
		});

		// Copy static properties and prototype from originalSQL
		Object.defineProperties(wrappedSQL, Object.getOwnPropertyDescriptors(originalSQL));

		try {
			parent[key] = wrappedSQL;
		} catch (error) {
			diag.error(`Failed to patch ${key}:`, error);
		}
	}

	private _unpatchSQL(parent: SQLParent, key: string) {
		const current = parent[key] as WrappedConstructor | undefined;
		if (current?.[WRAP_SYMBOL]) {
			try {
				parent[key] = current._original;
			} catch (error) {
				diag.error(`Failed to unpatch ${key}:`, error);
			}
		}
	}

	private _startPgSpan(instance: BunSQLInstance, operation?: string, queryText?: string): Span {
		const config = this._config as PgInstrumentationConfig;
		const maxQueryLength = config.maxQueryLength ?? 4096;

		const metadata = getCachedPgMetadata(instance);
		const dbName = metadata.databaseName;
		const baseName = operation || "query";
		const spanName = dbName ? `${baseName} ${dbName}` : baseName;

		const attributes: Attributes = {
			...metadata.attributes,
		};

		if (operation) {
			attributes[ATTR_DB_OPERATION_NAME] = operation;
		}

		if (queryText) {
			const safeQueryText =
				queryText.length > maxQueryLength
					? `${queryText.slice(0, maxQueryLength)}... [truncated]`
					: queryText;
			attributes[ATTR_DB_QUERY_TEXT] = safeQueryText;
		}

		return this.tracer.startSpan(spanName, {
			kind: SpanKind.CLIENT,
			attributes,
		});
	}

	private _wrapSqlInstance(instance: BunSQLInstance): BunSQLInstance {
		const originalInstance = instance as BunSQLInstance & Record<symbol, unknown>;
		const known = this._instanceCache.get(originalInstance);
		if (known) return known;

		// Prevent double wrapping
		if (originalInstance[WRAP_SYMBOL]) {
			return originalInstance;
		}

		const methodCache = this._methodCache;
		const handleQuery = (target: BunSQLInstance, argArray: unknown[]) =>
			this._handleQuery(target, argArray);
		const patchMethod = (prop: string, fn: WrappedMethod, target: BunSQLInstance) =>
			this._patchMethod(prop, fn, target);

		const proxy = new Proxy(originalInstance, {
			apply(target, _thisArg, argArray) {
				return handleQuery(target, argArray);
			},
			get(target, prop, receiver) {
				const value = Reflect.get(target, prop, receiver);
				if (typeof value === "function" && typeof prop === "string") {
					let instanceCache = methodCache.get(target);
					if (!instanceCache) {
						instanceCache = new Map();
						methodCache.set(target, instanceCache);
					}
					const source = value as WrappedMethod;
					const cached = instanceCache.get(prop);
					if (cached?.source === source) return cached.wrapped;
					const wrapped =
						prop === "then" || prop === "catch" || prop === "finally"
							? source.bind(target)
							: patchMethod(prop, source, target);
					instanceCache.set(prop, { source, wrapped });
					return wrapped;
				}
				return value;
			},
		}) as BunSQLInstance;
		this._instanceCache.set(originalInstance, proxy);
		this._instanceCache.set(proxy, proxy);
		return proxy;
	}

	private _patchMethod(
		name: string,
		original: WrappedMethod,
		instance: BunSQLInstance,
	): WrappedMethod {
		return (...args: unknown[]) => {
			const config = this._config as PgInstrumentationConfig;
			const hasNoParentSpan = trace.getSpan(context.active()) === undefined;

			if (config.requireParentSpan && hasNoParentSpan) {
				return original.apply(instance, args);
			}

			// 'close' usually doesn't need a span unless specified.
			if (name === "close" || (name === "connect" && config.ignoreConnectSpans)) {
				return original.apply(instance, args);
			}

			// Extract query text for specific methods
			let queryText: string | undefined;
			let operationName: string | undefined = name;
			const [firstArg] = args;

			if (name === "unsafe" && typeof firstArg === "string") {
				queryText = firstArg;
				operationName = parseNormalizedOperationName(firstArg);
			} else if (name === "begin") {
				queryText = "BEGIN";
				operationName = "BEGIN";
			} else if (name === "commit") {
				queryText = "COMMIT";
				operationName = "COMMIT";
			} else if (name === "rollback") {
				queryText = "ROLLBACK";
				operationName = "ROLLBACK";
			}

			let span: Span;
			try {
				span = this._startPgSpan(instance, operationName, queryText);
			} catch (error: unknown) {
				diag.error("Failed to start PG span in method, executing directly:", error);
				return original.apply(instance, args);
			}

			const callbackIndex = args.length - 1;
			if (
				(name === "begin" || name === "transaction") &&
				typeof args[callbackIndex] === "function"
			) {
				const wrapTx = (tx: BunSQLInstance) => this._wrapSqlInstance(tx);
				const originalCallback = args[callbackIndex] as (
					this: unknown,
					tx: BunSQLInstance,
				) => unknown;
				args[callbackIndex] = function wrappedTxCallback(
					this: unknown,
					tx: BunSQLInstance,
				) {
					const wrappedTx = wrapTx(tx);
					return originalCallback.call(this, wrappedTx);
				};
			}

			return context.with(trace.setSpan(context.active(), span), () => {
				try {
					const result = original.apply(instance, args);
					if (result !== null && typeof result === "object" && "then" in result) {
						return this._wrapQuery(result as PromiseLike<unknown>, span);
					}
					// For methods like 'begin' that return a new SQL instance synchronously
					if (name === "begin" && result && typeof result === "function") {
						return this._wrapSqlInstance(result as BunSQLInstance);
					}
					span.end();
					return result;
				} catch (error) {
					const err = error as Error & { code?: string | number };
					span.recordException(err);
					const errorType = err.code ? String(err.code) : err.name || "Error";
					span.setAttribute(ATTR_ERROR_TYPE, errorType);
					span.setStatus({
						code: SpanStatusCode.ERROR,
						message: err.message,
					});
					span.end();
					throw error;
				}
			});
		};
	}

	private _handleQuery(originalInstance: BunSQLInstance, args: unknown[]): unknown {
		const config = this._config as PgInstrumentationConfig;
		const hasNoParentSpan = trace.getSpan(context.active()) === undefined;

		if (config.requireParentSpan && hasNoParentSpan) {
			return originalInstance.apply(originalInstance, args);
		}

		// Detect query or configuration call
		const isTaggedTemplate =
			Array.isArray(args[0]) && (args[0] as { raw?: unknown }).raw !== undefined;
		const isStringQuery = typeof args[0] === "string";

		// If called with options (not a query), wrap and return the scoped instance
		if (!isTaggedTemplate && !isStringQuery) {
			const result = originalInstance.apply(originalInstance, args);
			if (result && (typeof result === "function" || typeof result === "object")) {
				return this._wrapSqlInstance(result as BunSQLInstance);
			}
			return result;
		}

		let queryText: string | undefined;
		let operation: string | undefined;
		if (isTaggedTemplate) {
			const strings = args[0] as readonly string[];
			// Native tagged-template arrays are frozen and stable per callsite. Never cache values.
			if (Object.isFrozen(strings)) {
				let cached = this._templateCache.get(strings);
				if (!cached) {
					const text = strings.join("?");
					cached = { text, operation: parseNormalizedOperationName(text) };
					if (strings.every((part) => typeof part === "string")) {
						this._templateCache.set(strings, cached);
					}
				}
				({ text: queryText, operation } = cached);
			} else {
				queryText = strings.join("?");
				operation = parseNormalizedOperationName(queryText);
			}
		} else if (isStringQuery) {
			queryText = args[0] as string;
			operation = parseNormalizedOperationName(queryText);
		}

		let span: Span;
		try {
			span = this._startPgSpan(originalInstance, operation, queryText);
		} catch (error: unknown) {
			diag.error("Failed to start PG span in query, executing directly:", error);
			return originalInstance.apply(originalInstance, args);
		}

		return context.with(trace.setSpan(context.active(), span), () => {
			try {
				const result = originalInstance.apply(originalInstance, args);

				// Bun SQL queries return a Promise-like object (DirectQuery/PostgresSQLQuery)
				if (result !== null && typeof result === "object" && "then" in result) {
					return this._wrapQuery(result as PromiseLike<unknown>, span);
				}

				span.end();
				return result;
			} catch (error) {
				const err = error as Error & { code?: string | number };
				span.recordException(err);
				const errorType = err.code ? String(err.code) : err.name || "Error";
				span.setAttribute(ATTR_ERROR_TYPE, errorType);
				span.setStatus({
					code: SpanStatusCode.ERROR,
					message: err.message,
				});
				span.end();
				throw error;
			}
		});
	}

	private _wrapQuery(query: PromiseLike<unknown>, span: Span): PromiseLike<unknown> {
		const config = this._config as PgInstrumentationConfig;
		let spanEnded = false;

		const endSpan = (err?: Error, res?: unknown) => {
			if (!spanEnded) {
				if (err) {
					span.recordException(err);
					const errWithCode = err as Error & { code?: string | number };
					const errorType = errWithCode.code
						? String(errWithCode.code)
						: err.name || "Error";
					span.setAttribute(ATTR_ERROR_TYPE, errorType);
					span.setStatus({
						code: SpanStatusCode.ERROR,
						message: err.message,
					});
				} else if (config.responseHook) {
					try {
						config.responseHook(span, res);
					} catch (error) {
						diag.error("Error in pg responseHook", error);
					}
				}
				span.end();
				spanEnded = true;
			}
		};

		const wrapMethod = (
			target: PromiseLike<unknown>,
			prop: PropertyKey,
			receiver: unknown,
			value: WrappedMethod,
		): unknown => {
			if (prop === "then") {
				return (
					onFulfilled?: (value: unknown) => unknown,
					onRejected?: (reason: unknown) => unknown,
				) =>
					(value as PromiseLike<unknown>["then"]).call(
						target,
						(res: unknown) => {
							endSpan(undefined, res);
							return onFulfilled ? onFulfilled(res) : res;
						},
						(err: Error) => {
							endSpan(err);
							if (onRejected) {
								return onRejected(err);
							}
							throw err;
						},
					);
			}
			if (prop === "catch") {
				return (onRejected?: (reason: unknown) => unknown) =>
					(value as WrappedMethod).call(target, (err: Error) => {
						endSpan(err);
						if (onRejected) {
							return onRejected(err);
						}
						throw err;
					});
			}
			if (prop === "finally") {
				return (onFinally?: () => void) =>
					(value as WrappedMethod).call(target, () => {
						endSpan();
						return onFinally ? onFinally() : undefined;
					});
			}
			// For other methods (like .values(), .expect(), etc.), wrap them to return the Proxy if they return the target
			return (...args: unknown[]) => {
				const result = (value as WrappedMethod).apply(target, args);
				if (result === target) {
					return receiver;
				}
				return result;
			};
		};
		return new Proxy(query, { get: cachedMethodGetter(wrapMethod) });
	}
}
