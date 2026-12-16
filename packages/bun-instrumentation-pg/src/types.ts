import type { Span } from "@opentelemetry/api";
import type { InstrumentationConfig } from "@opentelemetry/instrumentation";

export const WRAP_SYMBOL: unique symbol = Symbol("opentelemetry.bun-pg.wrapped");

export interface WrappedPgTarget {
	[WRAP_SYMBOL]?: boolean;
	_original?: unknown;
}

/** Opções internas armazenadas na instância Bun.SQL (não expostas na API pública). */
export interface BunSQLOptions {
	database?: string;
	hostname?: string;
	port?: number;
	username?: string;
	url?: string;
}

/**
 * Interface mínima de uma instância Bun.SQL com o campo `options` acessível.
 */
export interface BunSQLInstance extends WrappedPgTarget {
	readonly options?: BunSQLOptions;
	(...args: unknown[]): unknown;
	apply(thisArg: unknown, argArray: unknown[]): unknown;
	[key: string]: unknown;
}

/**
 * Construtor do Bun.SQL.
 */
export interface BunSQLConstructor extends WrappedPgTarget {
	new (...args: unknown[]): BunSQLInstance;
	(...args: unknown[]): BunSQLInstance;
	readonly prototype: object;
}

/** Módulo "bun" conforme exposto nos hooks do InstrumentationNodeModuleDefinition. */
export interface BunModuleExports {
	SQL?: BunSQLConstructor;
	[key: string]: unknown;
}

export type PgResponseHook = (span: Span, response: unknown) => void;

export interface PgInstrumentationConfig extends InstrumentationConfig {
	/**
	 * Hook que permite adicionar atributos customizados ao span com base na resposta da query.
	 */
	responseHook?: PgResponseHook;

	/**
	 * Se verdadeiro, exige um span pai para criar um novo span.
	 * @default false
	 */
	requireParentSpan?: boolean;

	/**
	 * Se verdadeiro, ignora spans de conexão.
	 * @default false
	 */
	ignoreConnectSpans?: boolean;

	/**
	 * Comprimento máximo permitido para o texto da query gravado em db.query.text.
	 * Queries maiores serão truncadas com '... [truncated]'.
	 * @default 4096
	 */
	maxQueryLength?: number;
}
