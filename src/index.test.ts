import { describe, expect, it, vi } from 'vitest';
import { createReporter, defineErrors, type CaptureHint } from './index.js';

const Errors = defineErrors({
	EmailSendFailed: { message: 'The e-mail could not be sent.', status: 502 },
	CandidateNotFound: { message: 'This candidate no longer exists.' }
});

function setup() {
	const captured: { error: Error; hint: CaptureHint }[] = [];
	const log = vi.fn();
	const reportError = createReporter({ capture: (error, hint) => captured.push({ error, hint }), log });
	return { captured, log, reportError };
}

// Checked by `pnpm check`: only an entry of the list can be reported.
() => {
	const { reportError } = setup();
	// @ts-expect-error an error that is not in the list does not compile
	void Errors.Typo;
	// @ts-expect-error the caught error itself is not a definition
	reportError(new TypeError('boom'), null);
	// @ts-expect-error neither is a loose object
	reportError({ name: 'AdHoc', message: '' }, null);
};

describe('defineErrors', () => {
	it('fills in the name from the key and keeps the entry’s own fields', () => {
		expect(Errors.EmailSendFailed).toEqual({
			name: 'EmailSendFailed',
			message: 'The e-mail could not be sent.',
			status: 502
		});
		expect(Errors.CandidateNotFound.name).toBe('CandidateNotFound');
	});
});

describe('reportError', () => {
	it('sends the error under its name, grouped by name and cause code, with the context', () => {
		const { captured, reportError } = setup();
		const cause = Object.assign(new Error('duplicate key value'), { code: '23505' });

		reportError(Errors.EmailSendFailed, cause, { template: 'date-proposal', candidateId: 7 });

		expect(captured).toHaveLength(1);
		const { error, hint } = captured[0]!;
		expect(error.name).toBe('EmailSendFailed');
		expect(error.message).toBe('duplicate key value');
		expect(error.cause).toBe(cause);
		expect(hint).toEqual({
			tags: { error: 'EmailSendFailed', error_code: '23505' },
			fingerprint: ['EmailSendFailed', '23505'],
			extra: { template: 'date-proposal', candidateId: 7 }
		});
	});

	it('starts the stack at the caller, not inside the library', () => {
		const { captured, reportError } = setup();
		reportError(Errors.EmailSendFailed, new Error('boom'));
		expect(captured[0]!.error.stack?.split('\n')[1]).toContain('index.test.ts');
	});

	it('groups by the error class when the cause has no code', () => {
		const { captured, reportError } = setup();
		reportError(Errors.EmailSendFailed, new TypeError('fetch failed'));
		expect(captured[0]!.hint.fingerprint).toEqual(['EmailSendFailed', 'TypeError']);
	});

	it('accepts a cause that is not an error', () => {
		const { captured, reportError } = setup();
		reportError(Errors.EmailSendFailed, 'mailbox is full');
		reportError(Errors.EmailSendFailed, { message: 'throttled', code: 429 });
		reportError(Errors.EmailSendFailed, undefined);

		expect(captured.map(({ error, hint }) => [error.message, hint.fingerprint])).toEqual([
			['mailbox is full', ['EmailSendFailed', 'string']],
			['throttled', ['EmailSendFailed', '429']],
			['undefined', ['EmailSendFailed', 'undefined']]
		]);
	});

	it('treats an empty code as no code', () => {
		const { captured, reportError } = setup();
		reportError(Errors.EmailSendFailed, { message: 'TypeError: fetch failed', code: '' });
		reportError(Errors.EmailSendFailed, Object.assign(new TypeError('fetch failed'), { code: '' }));

		expect(captured.map(({ hint }) => hint.fingerprint)).toEqual([
			['EmailSendFailed', 'object'],
			['EmailSendFailed', 'TypeError']
		]);
	});

	it('logs to the console.error of the moment, not the one at creation', () => {
		const reportError = createReporter({ capture: () => {} });
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const cause = new Error('boom');

		reportError(Errors.EmailSendFailed, cause);

		expect(spy).toHaveBeenCalledExactlyOnceWith('[EmailSendFailed]', cause, {});
		spy.mockRestore();
	});

	it('still sends the report when the cause throws on being read', () => {
		const { captured, reportError } = setup();
		const hostile = {
			get code(): string {
				throw new Error('no');
			}
		};
		reportError(Errors.EmailSendFailed, Object.create(null));
		reportError(Errors.EmailSendFailed, hostile);

		expect(captured.map(({ error, hint }) => [error.message, hint.fingerprint])).toEqual([
			['unknown', ['EmailSendFailed', 'object']],
			['[object Object]', ['EmailSendFailed', 'unknown']]
		]);
	});

	it('logs the failure as well', () => {
		const { log, reportError } = setup();
		const cause = new Error('boom');
		reportError(Errors.EmailSendFailed, cause, { candidateId: 7 });
		expect(log).toHaveBeenCalledExactlyOnceWith('[EmailSendFailed]', cause, { candidateId: 7 });
	});

	it('never throws when sending fails, and logs that failure', () => {
		const log = vi.fn();
		const sendFailure = new Error('tracker unreachable');
		const reportError = createReporter({
			capture: () => {
				throw sendFailure;
			},
			log
		});

		expect(() => reportError(Errors.EmailSendFailed, new Error('boom'))).not.toThrow();
		expect(log).toHaveBeenLastCalledWith('[reportError] could not send the report', sendFailure);
	});

	it('never throws when logging fails, and still sends the report', () => {
		const captured: Error[] = [];
		const reportError = createReporter({
			capture: (error) => captured.push(error),
			log: () => {
				throw new Error('console is closed');
			}
		});

		expect(() => reportError(Errors.EmailSendFailed, new Error('boom'))).not.toThrow();
		expect(captured.map((error) => error.name)).toEqual(['EmailSendFailed']);
	});
});
