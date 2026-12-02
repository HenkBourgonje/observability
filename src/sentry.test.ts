// The contract with the real SDK: what one reportError call puts on the wire
// (title, grouping, tags, context, console breadcrumb). Fails when a Sentry
// upgrade changes that shape. `pnpm check` covers the option types.
import * as Sentry from '@sentry/node';
import { expect, it, vi } from 'vitest';
import { createReporter, defineErrors, scrubbing } from './index.js';

// A spread hides unknown keys, so a `dataCollection` switch the SDK renamed or
// dropped would be ignored in silence. This line stops compiling instead.
type SdkSwitches = keyof NonNullable<Sentry.NodeOptions['dataCollection']>;
const everySwitchExists: Exclude<keyof typeof scrubbing.dataCollection, SdkSwitches> extends never
	? true
	: false = true;
void everySwitchExists;

it('sends one scrubbed event, titled and grouped by the error name', async () => {
	// Before init, so the SDK wraps the silenced console and still records breadcrumbs.
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const sent: Record<string, any>[] = [];
	Sentry.init({
		dsn: 'https://key@tracker.invalid/1',
		defaultIntegrations: false,
		integrations: [Sentry.linkedErrorsIntegration(), Sentry.consoleIntegration()],
		transport: () => ({
			send: async (envelope) => {
				for (const [header, payload] of envelope[1]) {
					if (header.type === 'event') sent.push(payload as Record<string, any>);
				}
				return {};
			},
			flush: async () => true
		}),
		...scrubbing
	});
	const Errors = defineErrors({ EmailSendFailed: { message: 'The e-mail could not be sent.' } });
	const reportError = createReporter({ capture: Sentry.captureException });

	const cause = Object.assign(new Error('no mailbox for candidate@example.com'), { code: 'ErrorItemNotFound' });
	reportError(Errors.EmailSendFailed, cause, { template: 'date-proposal', recipient: 'candidate@example.com' });
	await Sentry.flush(2000);

	expect(sent).toHaveLength(1);
	const event = sent[0]!;
	// The last exception is the one a tracker uses for the issue title.
	expect(event.exception.values.map((e: any) => [e.type, e.value])).toEqual([
		['Error', 'no mailbox for [email]'],
		['EmailSendFailed', 'no mailbox for [email]']
	]);
	expect(event.fingerprint).toEqual(['EmailSendFailed', 'ErrorItemNotFound']);
	expect(event.tags).toEqual({ error: 'EmailSendFailed', error_code: 'ErrorItemNotFound' });
	expect(event.extra).toEqual({ template: 'date-proposal', recipient: '[email]' });
	// reportError's own console line becomes a breadcrumb: without its raw arguments.
	expect(event.breadcrumbs.map((b: any) => [b.category, b.message, b.data])).toEqual([
		['console', '[EmailSendFailed] Error: no mailbox for [email] [object Object]', { logger: 'console' }]
	]);
});
