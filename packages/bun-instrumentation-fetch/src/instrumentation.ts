import type { Span, Tracer } from "@opentelemetry/api";

import { SpanKind, SpanStatusCode, context, diag, propagation, trace } from "@opentelemetry/api";
import { InstrumentationBase } from "@opentelemetry/instrumentation";
import {
	ATTR_ERROR_TYPE,
	ATTR_HTTP_REQUEST_METHOD,
	ATTR_HTTP_RESPONSE_STATUS_CODE,
	ATTR_SERVER_ADDRESS,
	ATTR_SERVER_PORT,
	ATTR_URL_FULL,
	ATTR_URL_PATH,
	ATTR_URL_QUERY,
	ATTR_URL_SCHEME,
} from "@opentelemetry/semantic-conventions";

import type { FetchInput, FetchInstrumentationConfig, WrappedFetchFunction } from "./types";

import { WRAP_SYMBOL, toError } from "./types";

const PACKAGE_NAME = "@bun-open-telemetry/instrumentation-fetch";
const PACKAGE_VERSION = "1.0.0";

const DEFAULT_IGNORE_PATTERNS = [
	/:4318(?:\/|$)/u,
	/:4317(?:\/|$)/u,
	/\/v1\/traces/u,
	/\/v1\/metrics/u,
	/\/v1\/logs/u,
	/\/v1development\/profiles/u,
];

const DEFAULT_SENSITIVE_QUERY_PARAMS = new Set([
	"token",
	"access_token",
	"auth",
	"key",
	"api_key",
	"apikey",
	"secret",
	"signature",
	"sig",
	"password",
	"passwd",
	"pwd",
	"x-amz-signature",
	"x-amz-security-token",
	"x-amz-credential",
]);

function sanitizeUrl(
	url: URL,
	additionalSensitiveParams?: string[],
): { fullUrl: string; query: string | undefined } {
	const clone = new URL(url.toString());
	if (clone.password) {
		clone.password = "REDACTED";
	}

	const sensitiveSet = additionalSensitiveParams?.length
		? new Set([
				...DEFAULT_SENSITIVE_QUERY_PARAMS,
				...additionalSensitiveParams.map((p) => p.toLowerCase()),
			])
		: DEFAULT_SENSITIVE_QUERY_PARAMS;

	for (const [key] of clone.searchParams.entries()) {
		if (sensitiveSet.has(key.toLowerCase())) {
			clone.searchParams.set(key, "REDACTED");
		}
	}

	return {
		fullUrl: clone.toString(),
		query: clone.search ? clone.search.slice(1) : undefined,
	};
}

function parseTargetRequest(
	input: FetchInput,
	init?: RequestInit,
): { method: string; outgoingHeaders: Headers; targetUrl: URL } {
	let targetUrl: URL;
	let method = "GET";
	const outgoingHeaders = new Headers();

	if (input instanceof Request) {
		targetUrl = new URL(input.url);
		method = input.method || "GET";
		for (const [key, value] of input.headers.entries()) {
			outgoingHeaders.set(key, value);
		}
	} else if (input instanceof URL) {
		targetUrl = input;
		method = init?.method || "GET";
	} else {
		const strInput = String(input);
		targetUrl = strInput.startsWith("/")
			? new URL(strInput, "http://localhost")
			: new URL(strInput);
		method = init?.method || "GET";
	}

	if (init?.headers) {
		const initHeaders = new Headers(init.headers);
		for (const [key, value] of initHeaders.entries()) {
			outgoingHeaders.set(key, value);
		}
	}

	return { method, outgoingHeaders, targetUrl };
}

function recordParseErrorSpan(tracer: Tracer, method: string, error: unknown): void {
	const parseErr = toError(error);
	const span = tracer.startSpan(`HTTP ${method.toUpperCase()}`, {
		kind: SpanKind.CLIENT,
		attributes: {
			[ATTR_HTTP_REQUEST_METHOD]: method.toUpperCase(),
			[ATTR_ERROR_TYPE]: parseErr.name || "TypeError",
		},
	});
	span.recordException(parseErr);
	span.setStatus({
		code: SpanStatusCode.ERROR,
		message: parseErr.message,
	});
	span.end();
}

export class BunFetchInstrumentation extends InstrumentationBase {
	constructor(config: FetchInstrumentationConfig = {}) {
		super(PACKAGE_NAME, PACKAGE_VERSION, config);
	}

	protected init() {
		return [];
	}

	override enable() {
		super.enable();
		this._patchFetch();
	}

	override disable() {
		this._unpatchFetch();
		super.disable();
	}

	private _shouldIgnore(urlString: string): boolean {
		const config = this._config as FetchInstrumentationConfig;
		const ignoreUrls = config.ignoreUrls || DEFAULT_IGNORE_PATTERNS;

		return ignoreUrls.some((pattern) => {
			if (typeof pattern === "string") {
				return urlString.includes(pattern);
			}
			if (pattern instanceof RegExp) {
				return pattern.test(urlString);
			}
			return false;
		});
	}

	private _startFetchSpan(
		targetUrl: URL,
		method: string,
		config: FetchInstrumentationConfig,
	): Span | null {
		try {
			const { fullUrl: sanitizedUrlString, query: sanitizedQuery } = sanitizeUrl(
				targetUrl,
				config.sensitiveQueryParams,
			);
			const spanName = `${method.toUpperCase()} ${targetUrl.pathname || "/"}`;
			return this.tracer.startSpan(spanName, {
				kind: SpanKind.CLIENT,
				attributes: {
					[ATTR_HTTP_REQUEST_METHOD]: method.toUpperCase(),
					[ATTR_URL_FULL]: sanitizedUrlString,
					[ATTR_URL_SCHEME]: targetUrl.protocol.replace(":", ""),
					[ATTR_URL_PATH]: targetUrl.pathname,
					...(sanitizedQuery ? { [ATTR_URL_QUERY]: sanitizedQuery } : {}),
					[ATTR_SERVER_ADDRESS]: targetUrl.hostname,
					[ATTR_SERVER_PORT]:
						Number(targetUrl.port) || (targetUrl.protocol === "https:" ? 443 : 80),
				},
			});
		} catch (error: unknown) {
			diag.error("Failed to initialize fetch telemetry span:", error);
			return null;
		}
	}

	private _patchFetch() {
		const currentFetch = globalThis.fetch as WrappedFetchFunction | undefined;
		if (typeof currentFetch !== "function" || currentFetch[WRAP_SYMBOL]) {
			return;
		}

		const originalFetch = globalThis.fetch;

		const wrappedFetchFn = (input: FetchInput, init?: RequestInit): Promise<Response> => {
			const config = this._config as FetchInstrumentationConfig;
			const hasNoParentSpan = trace.getSpan(context.active()) === undefined;

			if (config.requireParentSpan && hasNoParentSpan) {
				return originalFetch.call(globalThis, input, init);
			}

			let parsed: ReturnType<typeof parseTargetRequest>;
			try {
				parsed = parseTargetRequest(input, init);
			} catch (error: unknown) {
				const fallbackMethod =
					input instanceof Request ? input.method || "GET" : init?.method || "GET";
				recordParseErrorSpan(this.tracer, fallbackMethod, error);
				return originalFetch.call(globalThis, input, init);
			}

			const { method, outgoingHeaders, targetUrl } = parsed;
			if (this._shouldIgnore(targetUrl.toString())) {
				return originalFetch.call(globalThis, input, init);
			}

			const span = this._startFetchSpan(targetUrl, method, config);
			if (!span) {
				return originalFetch.call(globalThis, input, init);
			}

			return context.with(trace.setSpan(context.active(), span), async () => {
				propagation.inject(context.active(), outgoingHeaders, {
					set: (carrier, key, value) => carrier.set(key, String(value)),
				});

				const finalInput: FetchInput =
					input instanceof Request
						? new Request(input, { headers: outgoingHeaders })
						: input;
				const finalInit: RequestInit = init
					? { ...init, headers: outgoingHeaders }
					: { headers: outgoingHeaders };

				try {
					const response = await originalFetch.call(globalThis, finalInput, finalInit);
					span.setAttribute(ATTR_HTTP_RESPONSE_STATUS_CODE, response.status);

					if (response.status >= 400) {
						span.setAttribute(ATTR_ERROR_TYPE, String(response.status));
						span.setStatus({
							code: SpanStatusCode.ERROR,
							message: `HTTP ${response.status}`,
						});
					} else {
						span.setStatus({ code: SpanStatusCode.OK });
					}

					if (config.applyCustomAttributesOnSpan) {
						try {
							config.applyCustomAttributesOnSpan(span, input, response);
						} catch (error) {
							diag.error("Error in applyCustomAttributesOnSpan hook:", error);
						}
					}

					return response;
				} catch (error: unknown) {
					const err = toError(error);
					span.recordException(err);
					span.setAttribute(ATTR_ERROR_TYPE, err.name || "Error");
					span.setStatus({
						code: SpanStatusCode.ERROR,
						message: err.message,
					});
					throw error;
				} finally {
					span.end();
				}
			});
		};

		const wrappedFetch: typeof globalThis.fetch & {
			[WRAP_SYMBOL]?: boolean;
			_original?: typeof globalThis.fetch;
		} = Object.assign(wrappedFetchFn, originalFetch, {
			[WRAP_SYMBOL]: true,
			_original: originalFetch,
		});

		try {
			globalThis.fetch = wrappedFetch;
		} catch (error) {
			diag.error("Failed to patch globalThis.fetch:", error);
		}
	}

	private _unpatchFetch() {
		const currentFetch = globalThis.fetch as WrappedFetchFunction | undefined;
		if (currentFetch?._original && currentFetch[WRAP_SYMBOL]) {
			globalThis.fetch = currentFetch._original;
		}
	}
}
