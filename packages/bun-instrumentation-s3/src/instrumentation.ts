import type { Attributes, Span } from "@opentelemetry/api";

import { SpanKind, SpanStatusCode, context, diag, trace } from "@opentelemetry/api";
import {
	InstrumentationBase,
	InstrumentationNodeModuleDefinition,
} from "@opentelemetry/instrumentation";

import type {
	BunModuleExports,
	BunS3ClientConstructor,
	BunS3ClientInstance,
	BunS3FileInstance,
	FileSinkLike,
	PatchableBunScope,
	S3InstrumentationConfig,
	WrappedTarget,
} from "./types";

import { cachedMethodGetter } from "./cachedMethods";
import { WRAP_SYMBOL, isS3BucketCarrier, toS3ErrorLike } from "./types";
import {
	ATTR_AWS_EXTENDED_REQUEST_ID,
	ATTR_AWS_REQUEST_ID,
	ATTR_AWS_S3_BUCKET,
	ATTR_AWS_S3_KEY,
	ATTR_ERROR_TYPE,
	ATTR_RPC_METHOD,
	getCachedS3ConnectionAttributes,
} from "./utils";

const PACKAGE_NAME = "@bun-open-telemetry/instrumentation-s3";
const PACKAGE_VERSION = "1.0.0";

declare const Bun: PatchableBunScope | undefined;

type MethodSlot = ((...args: unknown[]) => unknown) & WrappedTarget;

async function awaitS3Result(
	result: Promise<unknown>,
	span: Span,
	rpcMethod: string,
	args: unknown[],
	config: S3InstrumentationConfig,
): Promise<unknown> {
	try {
		const res: unknown = await result;
		if (config.responseHook) {
			try {
				config.responseHook(span, rpcMethod, args, res);
			} catch (error) {
				diag.error("Error in S3 responseHook:", error);
			}
		}
		span.setStatus({ code: SpanStatusCode.OK });
		return res;
	} catch (error: unknown) {
		const err = toS3ErrorLike(error);
		span.recordException(err);
		const errorType = err.code ? String(err.code) : err.name || "Error";
		span.setAttribute(ATTR_ERROR_TYPE, errorType);
		if (err.code) {
			span.setAttribute("aws.error_code", String(err.code));
		}
		if (err.requestId) {
			span.setAttribute(ATTR_AWS_REQUEST_ID, String(err.requestId));
		}
		if (err.extendedRequestId) {
			span.setAttribute(ATTR_AWS_EXTENDED_REQUEST_ID, String(err.extendedRequestId));
		}
		span.setStatus({
			code: SpanStatusCode.ERROR,
			message: err.message,
		});
		throw error;
	} finally {
		span.end();
	}
}

async function awaitS3WriterEnd(endResult: Promise<unknown>, span: Span): Promise<unknown> {
	try {
		const res: unknown = await endResult;
		span.setStatus({ code: SpanStatusCode.OK });
		return res;
	} catch (error: unknown) {
		const err = toS3ErrorLike(error);
		span.recordException(err);
		const errorType = err.code ? String(err.code) : err.name || "Error";
		span.setAttribute(ATTR_ERROR_TYPE, errorType);
		span.setStatus({
			code: SpanStatusCode.ERROR,
			message: err.message,
		});
		throw error;
	} finally {
		span.end();
	}
}

export class BunS3Instrumentation extends InstrumentationBase {
	constructor(config: S3InstrumentationConfig = {}) {
		super(PACKAGE_NAME, PACKAGE_VERSION, config);
	}

	public override enable(): void {
		super.enable();
		if (Bun?.S3Client) {
			this._patchS3Client(Bun.S3Client);
			this._patchS3Constructor(Bun);
		}
	}
	public override disable(): void {
		if (Bun?.S3Client) {
			this._unpatchS3Client(Bun.S3Client);
			const original: unknown = Reflect.get(Bun.S3Client, "_original");
			if (Bun.S3Client[WRAP_SYMBOL] && typeof original === "function") {
				Bun.S3Client = original as BunS3ClientConstructor;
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
					if (moduleExports?.S3Client) {
						diag.debug("S3Client found in bun module exports, patching...");
						this._patchS3Client(moduleExports.S3Client);
						this._patchS3Constructor(moduleExports);
					}
					return moduleExports;
				},
				(moduleExports: BunModuleExports) => {
					if (moduleExports?.S3Client) {
						this._unpatchS3Client(moduleExports.S3Client);
					}
				},
			),
		];
	}

	private _patchS3Constructor(parent: PatchableBunScope): void {
		const original = parent.S3Client;
		if (!original || original[WRAP_SYMBOL]) return;

		const wrapped: BunS3ClientConstructor = new Proxy(original, {
			construct(target, argArray, newTarget) {
				const [options] = argArray;
				const instance = Reflect.construct(target, argArray, newTarget);
				instance._otel_options =
					options && typeof options === "object" && !Array.isArray(options)
						? { ...options }
						: {};
				return instance;
			},
			get(target, prop, receiver) {
				if (prop === WRAP_SYMBOL) return true;
				if (prop === "_original") return original;
				return Reflect.get(target, prop, receiver);
			},
		});

		try {
			parent.S3Client = wrapped;
		} catch (error) {
			diag.error("Failed to patch S3Client constructor:", error);
		}
	}

	private _patchS3Client(S3Client: BunS3ClientConstructor): void {
		const proto = S3Client.prototype;

		const operations: Record<string, string> = {
			write: "PutObject",
			delete: "DeleteObject",
			unlink: "DeleteObject",
			exists: "HeadObject",
			stat: "HeadObject",
			size: "HeadObject",
			presign: "Presign",
			list: "ListObjectsV2",
		};

		for (const [command, rpcMethod] of Object.entries(operations)) {
			const candidate = proto[command];
			if (typeof candidate === "function" && !candidate[WRAP_SYMBOL]) {
				const original = candidate;
				const wrapped = this._patchClientMethod(command, rpcMethod, original);
				try {
					proto[command] = wrapped;
				} catch (error) {
					diag.error(`Failed to patch S3Client.prototype.${command}:`, error);
				}
			}
		}

		// Patch .file() to return a wrapped S3File
		const candidateFile = proto.file;
		if (typeof candidateFile === "function" && !candidateFile[WRAP_SYMBOL]) {
			const originalFile = candidateFile;
			const wrapS3File = (
				file: BunS3FileInstance,
				client: BunS3ClientInstance,
				key: string,
			) => this._wrapS3File(file, client, key);
			const wrappedFile = Object.assign(
				function wrappedFile(
					this: BunS3ClientInstance,
					...args: unknown[]
				): BunS3FileInstance {
					const key = typeof args[0] === "string" ? args[0] : String(args[0]);
					const s3File = originalFile.call(this, key, args[1]) as BunS3FileInstance;
					return wrapS3File(s3File, this, key);
				},
				{
					[WRAP_SYMBOL]: true,
					_original: originalFile,
				},
			);

			try {
				proto.file = wrappedFile;
			} catch (error) {
				diag.error("Failed to patch S3Client.prototype.file:", error);
			}
		}
	}

	private _unpatchS3Client(S3Client: BunS3ClientConstructor): void {
		const proto = S3Client.prototype;
		for (const key of Object.getOwnPropertyNames(proto)) {
			const value: unknown = Object.getOwnPropertyDescriptor(proto, key)?.value;
			if (typeof value !== "function") continue;
			const slot = value as MethodSlot;
			if (slot?.[WRAP_SYMBOL] && slot._original) {
				try {
					proto[key] = slot._original as MethodSlot;
				} catch (error) {
					diag.error(`Failed to unpatch S3Client.prototype.${key}:`, error);
				}
			}
		}
	}

	private _patchClientMethod(
		_commandName: string,
		rpcMethod: string,
		original: (...args: unknown[]) => unknown,
	): MethodSlot {
		const getConfig = () => this._config as S3InstrumentationConfig;
		const { tracer } = this;
		const methodFn = function methodFn(this: BunS3ClientInstance, ...args: unknown[]) {
			const config = getConfig();
			const hasNoParentSpan = trace.getSpan(context.active()) === undefined;

			if (config.requireParentSpan && hasNoParentSpan) {
				return original.apply(this, args);
			}

			const optBucket =
				(isS3BucketCarrier(args[0]) && args[0].bucket) ||
				(isS3BucketCarrier(args[1]) && args[1].bucket) ||
				(isS3BucketCarrier(args[2]) && args[2].bucket) ||
				undefined;

			const bucket =
				optBucket ||
				this._otel_options?.bucket ||
				process.env.AWS_BUCKET ||
				process.env.S3_BUCKET;

			const key = typeof args[0] === "string" ? args[0] : undefined;

			const spanName = `S3.${rpcMethod}`;
			const attributes: Attributes = {
				...getCachedS3ConnectionAttributes(this),
				[ATTR_RPC_METHOD]: rpcMethod,
			};
			if (bucket) attributes[ATTR_AWS_S3_BUCKET] = bucket;
			if (key) attributes[ATTR_AWS_S3_KEY] = key;

			let span: Span;
			try {
				span = tracer.startSpan(spanName, {
					kind: SpanKind.CLIENT,
					attributes,
				});
			} catch (error: unknown) {
				diag.error("Failed to start S3 client span, executing directly:", error);
				return original.apply(this, args);
			}

			return context.with(trace.setSpan(context.active(), span), () => {
				try {
					const result = original.apply(this, args);

					if (result instanceof Promise) {
						return awaitS3Result(result, span, rpcMethod, args, config);
					}

					// Synchronous return (e.g. presign)
					span.setStatus({ code: SpanStatusCode.OK });
					span.end();
					return result;
				} catch (error: unknown) {
					const err = toS3ErrorLike(error);
					span.recordException(err);
					const errorType = err.code ? String(err.code) : err.name || "Error";
					span.setAttribute(ATTR_ERROR_TYPE, errorType);
					if (err.code) {
						span.setAttribute("aws.error_code", String(err.code));
					}
					span.setStatus({
						code: SpanStatusCode.ERROR,
						message: err.message,
					});
					span.end();
					throw error;
				}
			});
		};

		return Object.assign(methodFn, {
			[WRAP_SYMBOL]: true,
			_original: original,
		});
	}

	private _wrapS3File(
		s3File: BunS3FileInstance,
		client: BunS3ClientInstance,
		fileKey: string,
	): BunS3FileInstance {
		const getConfig = () => this._config as S3InstrumentationConfig;
		const { tracer } = this;
		const wrapS3File = (file: BunS3FileInstance, s3Client: BunS3ClientInstance, key: string) =>
			this._wrapS3File(file, s3Client, key);
		const fileMethods: Record<string, string> = {
			text: "GetObject",
			json: "GetObject",
			arrayBuffer: "GetObject",
			bytes: "GetObject",
			stream: "GetObject",
			formData: "GetObject",
			write: "PutObject",
			delete: "DeleteObject",
			unlink: "DeleteObject",
			exists: "HeadObject",
			stat: "HeadObject",
			presign: "Presign",
		};

		const wrapMethod = (
			target: BunS3FileInstance,
			prop: PropertyKey,
			_receiver: unknown,
			origValue: unknown,
		): unknown => {
			// Support file.writer() streaming writes
			if (prop === "writer" && typeof origValue === "function") {
				const callableWriter = origValue as (...writerArgs: unknown[]) => unknown;
				return function wrappedWriter(...args: unknown[]) {
					const config = getConfig();
					const hasNoParentSpan = trace.getSpan(context.active()) === undefined;

					if (config.requireParentSpan && hasNoParentSpan) {
						return callableWriter.apply(target, args);
					}

					const bucket =
						target.bucket ||
						client._otel_options?.bucket ||
						process.env.AWS_BUCKET ||
						process.env.S3_BUCKET;
					const key = target.name || fileKey;

					let span: Span;
					try {
						span = tracer.startSpan("S3.PutObject", {
							kind: SpanKind.CLIENT,
							attributes: {
								...getCachedS3ConnectionAttributes(client),
								[ATTR_RPC_METHOD]: "PutObject",
								...(bucket ? { [ATTR_AWS_S3_BUCKET]: bucket } : {}),
								...(key ? { [ATTR_AWS_S3_KEY]: key } : {}),
							},
						});
					} catch (error: unknown) {
						diag.error(
							"Failed to start S3 writer span, creating writer directly:",
							error,
						);
						return callableWriter.apply(target, args);
					}

					const writer = callableWriter.apply(target, args) as FileSinkLike;
					if (!writer || typeof writer !== "object" || typeof writer.end !== "function") {
						span.setStatus({ code: SpanStatusCode.OK });
						span.end();
						return writer;
					}

					const wrapSinkMethod = (
						sinkTarget: FileSinkLike,
						sinkProp: PropertyKey,
						_sinkReceiver: unknown,
						value: (...args: unknown[]) => unknown,
					): unknown => {
						if (sinkProp === "end") {
							return function wrappedEnd(...endArgs: unknown[]) {
								try {
									const endResult = sinkTarget.end(
										...(endArgs as [Error | undefined]),
									);
									if (endResult instanceof Promise) {
										return awaitS3WriterEnd(endResult, span);
									}
									span.setStatus({ code: SpanStatusCode.OK });
									span.end();
									return endResult;
								} catch (error: unknown) {
									const err = toS3ErrorLike(error);
									span.recordException(err);
									const errorType = err.code
										? String(err.code)
										: err.name || "Error";
									span.setAttribute(ATTR_ERROR_TYPE, errorType);
									span.setStatus({
										code: SpanStatusCode.ERROR,
										message: err.message,
									});
									span.end();
									throw error;
								}
							};
						}
						return value.bind(sinkTarget);
					};
					return new Proxy(writer, { get: cachedMethodGetter(wrapSinkMethod) });
				};
			}

			// Support file.slice() chaining
			if (prop === "slice" && typeof origValue === "function") {
				const callableSlice = origValue as (...sliceArgs: unknown[]) => BunS3FileInstance;
				return function wrappedSlice(...args: unknown[]) {
					const sliced = callableSlice.apply(target, args);
					return wrapS3File(sliced, client, fileKey);
				};
			}

			if (typeof origValue === "function" && typeof prop === "string" && fileMethods[prop]) {
				const rpcMethod = fileMethods[prop];
				const callableMethod = origValue as (...methodArgs: unknown[]) => unknown;

				return function wrappedFileMethod(...args: unknown[]) {
					const config = getConfig();
					const hasNoParentSpan = trace.getSpan(context.active()) === undefined;

					if (config.requireParentSpan && hasNoParentSpan) {
						return callableMethod.apply(target, args);
					}

					const bucket =
						target.bucket ||
						client._otel_options?.bucket ||
						process.env.AWS_BUCKET ||
						process.env.S3_BUCKET;
					const key = target.name || fileKey;

					const spanName = `S3.${rpcMethod}`;
					const attributes: Attributes = {
						...getCachedS3ConnectionAttributes(client),
						[ATTR_RPC_METHOD]: rpcMethod,
					};
					if (bucket) attributes[ATTR_AWS_S3_BUCKET] = bucket;
					if (key) attributes[ATTR_AWS_S3_KEY] = key;

					let span: Span;
					try {
						span = tracer.startSpan(spanName, {
							kind: SpanKind.CLIENT,
							attributes,
						});
					} catch (error: unknown) {
						diag.error("Failed to start S3 file span, executing directly:", error);
						return callableMethod.apply(target, args);
					}

					return context.with(trace.setSpan(context.active(), span), () => {
						try {
							const result = callableMethod.apply(target, args);

							if (result instanceof Promise) {
								return awaitS3Result(result, span, rpcMethod, args, config);
							}

							// Synchronous methods (e.g. presign)
							span.setStatus({ code: SpanStatusCode.OK });
							span.end();
							return result;
						} catch (error: unknown) {
							const err = toS3ErrorLike(error);
							span.recordException(err);
							const errorType = err.code ? String(err.code) : err.name || "Error";
							span.setAttribute(ATTR_ERROR_TYPE, errorType);
							if (err.code) {
								span.setAttribute("aws.error_code", String(err.code));
							}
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
			return origValue;
		};
		return new Proxy(s3File, { get: cachedMethodGetter(wrapMethod) });
	}
}
