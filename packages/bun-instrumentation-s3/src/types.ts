import type { Span } from "@opentelemetry/api";
import type { InstrumentationConfig } from "@opentelemetry/instrumentation";

export const WRAP_SYMBOL: unique symbol = Symbol("opentelemetry.bun-s3.wrapped");

export interface WrappedTarget {
	[WRAP_SYMBOL]?: boolean;
	_original?: unknown;
}

export interface BunS3ClientOptions {
	accessKeyId?: string;
	secretAccessKey?: string;
	sessionToken?: string;
	bucket?: string;
	region?: string;
	endpoint?: string;
	acl?: string;
	forcePathStyle?: boolean;
}

export interface FileSinkLike {
	write(data: unknown): number;
	flush(): number | Promise<number>;
	end(error?: Error): number | Promise<number | undefined>;
	[key: string]: unknown;
}

export interface BunS3FileInstance {
	name?: string;
	bucket?: string;
	size?: number;
	type?: string;
	text(): Promise<string>;
	json(): Promise<unknown>;
	arrayBuffer(): Promise<ArrayBuffer>;
	bytes(): Promise<Uint8Array>;
	stream(): ReadableStream<Uint8Array>;
	formData?(): Promise<FormData>;
	write(data: unknown, options?: unknown): Promise<number>;
	delete(): Promise<void>;
	unlink(): Promise<void>;
	exists(): Promise<boolean>;
	stat(): Promise<unknown>;
	slice(start?: number, end?: number): BunS3FileInstance;
	presign(options?: unknown): string;
	writer(options?: unknown): FileSinkLike;
	[key: string]: unknown;
}

export interface BunS3ClientInstance {
	_otel_options?: BunS3ClientOptions;
	write(key: string, data: unknown, options?: unknown): Promise<number>;
	delete(key: string): Promise<void>;
	unlink(key: string): Promise<void>;
	exists(key: string): Promise<boolean>;
	stat(key: string): Promise<unknown>;
	size(key: string): Promise<number>;
	presign(key: string, options?: unknown): string;
	list(options?: unknown): Promise<unknown>;
	file(key: string, options?: unknown): BunS3FileInstance;
	[key: string]: unknown;
}

export interface BunS3ClientConstructor {
	new (options?: BunS3ClientOptions): BunS3ClientInstance;
	prototype: Record<string, ((...args: unknown[]) => unknown) & WrappedTarget>;
	[WRAP_SYMBOL]?: boolean;
	_original?: unknown;
}

export interface PatchableBunScope {
	S3Client?: BunS3ClientConstructor;
	s3?: BunS3ClientInstance;
	[key: string]: unknown;
}

export type BunModuleExports = PatchableBunScope;

export interface S3BucketCarrier {
	bucket?: string;
}

export function isS3BucketCarrier(val: unknown): val is S3BucketCarrier {
	return typeof val === "object" && val !== null && "bucket" in val;
}

export interface S3ErrorLike extends Error {
	code?: string | number;
	requestId?: string;
	extendedRequestId?: string;
}

export function toS3ErrorLike(err: unknown): S3ErrorLike {
	if (err instanceof Error) {
		return err as S3ErrorLike;
	}
	return new Error(String(err)) as S3ErrorLike;
}

export type S3ResponseHook = (
	span: Span,
	operation: string,
	args: unknown[],
	response: unknown,
) => void;

export interface S3InstrumentationConfig extends InstrumentationConfig {
	/**
	 * Hook executed after an S3 operation completes successfully
	 */
	responseHook?: S3ResponseHook;

	/**
	 * Require parent span to create an S3 span. Default: false
	 */
	requireParentSpan?: boolean;
}
