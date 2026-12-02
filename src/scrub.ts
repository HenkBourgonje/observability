// What we refuse to send to the error tracker. Events leave the app, so this is
// a trust boundary: webhooks carry secrets in headers, auth links carry tokens
// in the query string, PostgREST filters put row data in URLs, and database and
// mail errors quote e-mail addresses in their message.
//
// Two layers on purpose. `dataCollection` tells the SDK not to collect (its
// defaults collect everything). The two scrub functions then clean what is
// sent anyway: every string of an error event and of a breadcrumb is masked,
// and the request is rebuilt from an allowlist.
//
// Not covered: spans, logs and metrics. They do not pass `beforeSend`; an app
// that turns on tracing or logs needs its own hooks for those.
//
// The event and breadcrumb shapes below are the parts of the Sentry types this
// file touches, so the library needs no Sentry dependency.

interface ScrubbableEvent {
	request?: { method?: string; url?: string; headers?: Record<string, string> };
	user?: unknown;
	extra?: Record<string, unknown>;
}

interface ScrubbableBreadcrumb {
	data?: Record<string, unknown>;
}

// Bounded repeats: an unbounded local part makes a long run of letters (a
// base64 blob in a log line) take quadratic time.
const EMAIL =
	/[\p{L}\p{N}._+-]{1,64}(?:@|%40)[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})*\.\p{L}{2,24}/gu;
const URL_QUERY = /(https?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/g;

/** Cuts the query string and fragment off every URL in the text, then masks e-mail addresses. */
const maskText = (text: string) => text.replace(URL_QUERY, '$1').replace(EMAIL, '[email]');

const isPlain = (value: object) => {
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
};

/**
 * A copy of a JSON-like value with every string masked. A copy, because
 * breadcrumb data is the app's own live object. Stack traces are kept as they
 * are: their file paths (`@sentry+core@11.20.0`) are not data.
 */
function maskDeep(value: unknown, ancestors = new Set<object>()): unknown {
	if (typeof value === 'string') return maskText(value);
	if (typeof value !== 'object' || value === null) return value;
	if (ancestors.has(value)) return '[circular]';
	if (!Array.isArray(value) && !isPlain(value)) return value;

	ancestors.add(value);
	const copy = Array.isArray(value)
		? value.map((item) => maskDeep(item, ancestors))
		: Object.fromEntries(
				Object.entries(value).map(([key, item]) => [
					key,
					key === 'stacktrace' ? item : maskDeep(item, ancestors)
				])
			);
	ancestors.delete(value);
	return copy;
}

const withoutQuery = (url: string) => url.split(/[?#]/)[0];

/**
 * Returns a copy of the event in which every string outside the stack traces
 * has its URL query strings cut off and its e-mail addresses masked. Of the
 * request it keeps the method, the URL without query string and the User-Agent
 * header; cookies, body and every other header are dropped. Drops the whole
 * `user` (the IP address, and any id the app set) and `extra.arguments` (the
 * raw console arguments that `captureConsoleIntegration` adds; error objects
 * can embed row values).
 */
export function scrubEvent<E extends object>(event: E): E {
	const scrubbed = maskDeep(event) as ScrubbableEvent;
	if (scrubbed.request) {
		const { method, url, headers } = scrubbed.request;
		const userAgent = headers?.['User-Agent'] ?? headers?.['user-agent'];
		scrubbed.request = {
			method,
			url: url && withoutQuery(url),
			headers: userAgent ? { 'User-Agent': userAgent } : undefined
		};
	}
	delete scrubbed.user;
	delete scrubbed.extra?.arguments;
	return scrubbed as E;
}

/**
 * Breadcrumbs record every fetch, navigation and console call. Returns a copy
 * with every string masked like an event's. In its data it drops each key
 * containing `query`, `fragment` or `arguments` (the query string under its own
 * key, the raw console arguments) and cuts the query string off `url`, `from`
 * and `to`, which may be relative.
 */
export function scrubBreadcrumb<B extends object>(crumb: B): B {
	const scrubbed = maskDeep(crumb) as ScrubbableBreadcrumb;
	const data = scrubbed.data;
	if (data) {
		for (const [key, value] of Object.entries(data)) {
			if (/query|fragment|arguments/.test(key)) delete data[key];
			else if (typeof value === 'string' && ['url', 'from', 'to'].includes(key)) {
				data[key] = withoutQuery(value);
			}
		}
	}
	return scrubbed as B;
}

/**
 * Spread into `Sentry.init({ dsn, ...scrubbing })`, on the server and in the
 * browser. Needs an SDK that has the `dataCollection` option (Sentry v11): on
 * an older one the spread still compiles and only the two functions apply.
 */
export const scrubbing = {
	dataCollection: {
		userInfo: false,
		cookies: false,
		httpHeaders: { request: { allow: ['user-agent'] }, response: false },
		httpBodies: [],
		urlQueryParams: false,
		databaseQueryData: false,
		stackFrameVariables: false,
		graphQL: { document: false, variables: false },
		genAI: { inputs: false, outputs: false },
		mcp: { inputs: false, outputs: false },
		queues: false
	},
	beforeSend: scrubEvent,
	beforeBreadcrumb: scrubBreadcrumb
};
