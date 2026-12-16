import type { Span } from "@opentelemetry/api";
import type { InstrumentationConfig } from "@opentelemetry/instrumentation";

export const WRAP_SYMBOL: unique symbol = Symbol("opentelemetry.bun-fetch.wrapped");

export type FetchInput = Request | string | URL;

export interface WrappedFetchFunction {
	(input: FetchInput, init?: RequestInit): Promise<Response>;
	[WRAP_SYMBOL]?: boolean;
	_original?: typeof globalThis.fetch;
}

export function toError(err: unknown): Error {
	if (err instanceof Error) {
		return err;
	}
	return new Error(String(err));
}

export type FetchCustomAttributeFunction = (
	span: Span,
	request: FetchInput,
	response?: Response,
) => void;

export interface FetchInstrumentationConfig extends InstrumentationConfig {
	/**
	 * Function for adding custom attributes on response
	 */
	applyCustomAttributesOnSpan?: FetchCustomAttributeFunction;

	/**
	 * URLs to ignore from tracing (e.g. otel collector endpoints)
	 */
	ignoreUrls?: (string | RegExp)[];

	/**
	 * Require parent span to create a client span. Default: false
	 */
	requireParentSpan?: boolean;

	/**
	 * Additional query parameter names to redact from url.full and url.query.
	 * Default list already includes tokens, api keys, passwords, and AWS signatures.
	 */
	sensitiveQueryParams?: string[];
}
