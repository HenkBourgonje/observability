import { describe, expect, it } from 'vitest';
import { scrubBreadcrumb, scrubEvent } from './scrub.js';

describe('scrubEvent', () => {
	it('keeps method, URL without query and user agent of the request, drops the rest', () => {
		const event = scrubEvent({
			request: {
				method: 'POST',
				url: '/auth/confirm?token_hash=abc#frag',
				query_string: 'token_hash=abc',
				cookies: { 'sb-access-token': 'jwt' },
				data: { email: 'candidate@example.com' },
				headers: {
					'x-intake-secret': 'secret',
					cookie: 'sb-access-token=jwt',
					'user-agent': 'Firefox'
				}
			}
		});

		expect(event.request).toEqual({
			method: 'POST',
			url: '/auth/confirm',
			headers: { 'User-Agent': 'Firefox' }
		});
	});

	it('drops the user (IP address) and the raw console arguments', () => {
		const event = scrubEvent({
			message: 'insert failed',
			user: { ip_address: '203.0.113.7' },
			extra: { arguments: [{ details: 'row data' }], attempt: 2 }
		});

		expect(event).toEqual({ message: 'insert failed', extra: { attempt: 2 } });
	});

	it('masks e-mail addresses in every string, but leaves stack traces alone', () => {
		const frames = [{ filename: 'node_modules/.pnpm/@sentry+core@11.20.0/index.js' }];
		const event = scrubEvent({
			message: 'could not mail candidate@example.com',
			transaction: 'GET /unsubscribe/candidate@example.com',
			exception: {
				values: [
					{
						type: 'EmailSendFailed',
						value: 'Key (email)=(candidate@example.com) already exists.',
						stacktrace: { frames }
					}
				]
			},
			contexts: { app: { owner: 'hr@example.com' } },
			extra: { recipient: 'candidate@example.com', nested: { cc: ['hr@example.com'] }, attempt: 2 },
			tags: { owner: 'hr@example.com', error: 'EmailSendFailed' }
		});

		expect(event).toEqual({
			message: 'could not mail [email]',
			transaction: 'GET /unsubscribe/[email]',
			exception: {
				values: [
					{
						type: 'EmailSendFailed',
						value: 'Key (email)=([email]) already exists.',
						stacktrace: { frames }
					}
				]
			},
			contexts: { app: { owner: '[email]' } },
			extra: { recipient: '[email]', nested: { cc: ['[email]'] }, attempt: 2 },
			tags: { owner: '[email]', error: 'EmailSendFailed' }
		});
	});

	it('recognises encoded and non-ASCII addresses, and leaves package versions alone', () => {
		const mask = (message: string) => scrubEvent({ message }).message;

		expect(mask('to candidate%40example.com')).toBe('to [email]');
		expect(mask('to jürgen@müller.de')).toBe('to [email]');
		expect(mask('in @sveltejs+kit@2.5.0')).toBe('in @sveltejs+kit@2.5.0');
	});

	it('cuts the query string off a URL inside an error message', () => {
		const event = scrubEvent({
			exception: {
				values: [{ value: 'GET https://x.supabase.co/rest/v1/c?apikey=sb_secret_123&id=eq.7 failed' }]
			}
		});
		expect(event.exception.values[0]!.value).toBe('GET https://x.supabase.co/rest/v1/c failed');
	});
});

describe('scrubBreadcrumb', () => {
	it('drops the separate query and fragment keys of a server fetch breadcrumb', () => {
		const crumb = scrubBreadcrumb({
			category: 'http',
			data: {
				url: 'https://x.supabase.co/rest/v1/candidates',
				'url.query': '?email=eq.candidate@example.com',
				'url.fragment': '#x',
				status_code: 200
			}
		});
		expect(crumb.data).toEqual({ url: 'https://x.supabase.co/rest/v1/candidates', status_code: 200 });
	});

	it('strips the query string inside browser fetch and navigation URLs', () => {
		const fetchCrumb = scrubBreadcrumb({
			category: 'fetch',
			data: { url: '/candidates?search=jansen', status_code: 200 }
		});
		expect(fetchCrumb.data).toEqual({ url: '/candidates', status_code: 200 });

		const navigation = scrubBreadcrumb({
			category: 'navigation',
			data: { from: '/candidates?search=jansen', to: '/candidates/1' }
		});
		expect(navigation.data).toEqual({ from: '/candidates', to: '/candidates/1' });
	});

	it('drops the raw arguments of a console breadcrumb and masks its message', () => {
		const crumb = scrubBreadcrumb({
			category: 'console',
			message: '[EmailSendFailed] no mailbox for candidate@example.com',
			data: { arguments: [{ recipient: 'candidate@example.com' }], logger: 'console' }
		});
		expect(crumb).toEqual({
			category: 'console',
			message: '[EmailSendFailed] no mailbox for [email]',
			data: { logger: 'console' }
		});
	});

	it('masks a copy: the app’s own object in the data is left as it was', () => {
		const candidate = Object.freeze({ email: 'candidate@example.com', seen: new Date(0) });
		const crumb = scrubBreadcrumb({ category: 'app', data: { candidate } });

		expect(crumb.data).toEqual({ candidate: { email: '[email]', seen: new Date(0) } });
		expect(candidate.email).toBe('candidate@example.com');
	});

	it('survives data that refers to itself', () => {
		const node: Record<string, unknown> = { email: 'candidate@example.com' };
		node.self = node;

		expect(scrubBreadcrumb({ data: { node } }).data).toEqual({
			node: { email: '[email]', self: '[circular]' }
		});
	});

	it('stays fast on a long message without any address', () => {
		const started = performance.now();
		scrubBreadcrumb({ message: 'a'.repeat(200_000) });
		// An unbounded pattern needs seconds here; the bounded one a few milliseconds.
		expect(performance.now() - started).toBeLessThan(500);
	});

	it('leaves a breadcrumb without data alone', () => {
		expect(scrubBreadcrumb({ category: 'console', message: 'hello' })).toEqual({
			category: 'console',
			message: 'hello'
		});
	});
});
