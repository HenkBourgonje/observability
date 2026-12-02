export { scrubbing, scrubEvent, scrubBreadcrumb } from './scrub.js';

/** Only `defineErrors` makes definitions: a caught error or a loose object is not one. */
declare const defined: unique symbol;

/** One entry of an app's error list. */
export interface ErrorDefinition {
	/**
	 * The key it was defined under. It starts the issue title in the tracker and
	 * is half of the grouping key (with the cause's code), so renaming it starts
	 * new issues there.
	 */
	readonly name: string;
	/** Default text for the user. A call site may write its own sentence. */
	readonly message: string;
	readonly [defined]: true;
}

type Defined<T> = { readonly [K in keyof T & string]: T[K] & ErrorDefinition & { readonly name: K } };

/**
 * The one list of errors an app can report or show. Call sites use
 * `Errors.EmailSendFailed`, so the same failure cannot end up under two names.
 * An entry may carry extra fields of the app's own (an HTTP status, say).
 */
export function defineErrors<const T extends Record<string, { readonly message: string }>>(
	definitions: T
): Defined<T> {
	return Object.fromEntries(
		Object.entries(definitions).map(([name, definition]) => [name, { ...definition, name }])
	) as Defined<T>;
}

/** Flat values only: ids and codes. No names, e-mail addresses or free text. */
export type ReportContext = Record<string, string | number | boolean | null | undefined>;

/** What `reportError` hands to the tracker next to the error. */
export interface CaptureHint {
	tags: Record<string, string>;
	fingerprint: string[];
	extra: ReportContext;
}

export interface ReporterOptions {
	/** Sends the error to the tracker. Pass the SDK's own `Sentry.captureException`. */
	capture: (error: Error, hint: CaptureHint) => unknown;
	/**
	 * Where the report is logged as well. Defaults to `console.error`, looked up
	 * on every call: test spies and the SDK's own console wrapper replace it
	 * after this reporter is made.
	 */
	log?: (...args: unknown[]) => void;
}

export type ReportError = (
	definition: ErrorDefinition,
	cause: unknown,
	context?: ReportContext
) => void;

/**
 * Builds the app's `reportError`. It logs the failure, sends it to the tracker
 * under the definition's name, and never throws: it runs inside catch blocks,
 * where a second failure would hide the first.
 */
export function createReporter({ capture, log }: ReporterOptions): ReportError {
	const safeLog = (...args: unknown[]) =>
		attempt(() => (log ?? console.error)(...args), undefined);

	const reportError: ReportError = (definition, cause, context = {}) => {
		safeLog(`[${definition.name}]`, cause, context);
		try {
			const code = attempt(() => codeOf(cause), 'unknown');
			const error = new Error(
				attempt(() => messageOf(cause), 'unknown'),
				{ cause }
			);
			error.name = definition.name;
			// Start the stack at the caller, so the tracker points at the app's code.
			Error.captureStackTrace?.(error, reportError);
			capture(error, {
				tags: { error: definition.name, error_code: code },
				// Name plus code: a cause with another code or class becomes its own issue.
				fingerprint: [definition.name, code],
				extra: context
			});
		} catch (captureFailure) {
			safeLog('[reportError] could not send the report', captureFailure);
		}
	};
	return reportError;
}

/** For causes that throw when read: a null-prototype object, a throwing getter. */
function attempt<T>(read: () => T, fallback: T): T {
	try {
		return read();
	} catch {
		return fallback;
	}
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null;

/**
 * The cause's own code (Postgres, Node, Graph), else its `name` (the error
 * class), else its type. An empty code or name counts as none: supabase-js
 * returns `code: ''` when the request never reached the database.
 */
function codeOf(cause: unknown): string {
	if (isObject(cause)) {
		if (typeof cause.code === 'number' || (typeof cause.code === 'string' && cause.code)) {
			return String(cause.code);
		}
		if (typeof cause.name === 'string' && cause.name) return cause.name;
	}
	return typeof cause;
}

function messageOf(cause: unknown): string {
	if (isObject(cause) && typeof cause.message === 'string') return cause.message;
	return String(cause);
}
