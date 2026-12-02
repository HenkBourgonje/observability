# observability

Report errors to a Sentry-compatible tracker (GlitchTip) in one shape, in every project.

- **`defineErrors`**: the one list of errors an app can report or show.
- **`createReporter`**: builds the app's `reportError`, the replacement for `console.error`.
- **`scrubbing`**: what error events and breadcrumbs may not carry (secrets, query strings, IP addresses, e-mail addresses).

Plain TypeScript with no runtime dependencies. It imports no framework and no Sentry: the app passes in the function that sends.

```sh
pnpm add @studiovaart/observability
```

## Use

```ts
// src/lib/errors.ts: the one list
import { defineErrors } from '@studiovaart/observability';

export const Errors = defineErrors({
	EmailSendFailed: { message: 'The e-mail could not be sent. Try again.' },
	CalendarEventFailed: { message: 'The appointment could not be added to the calendar.' }
});
```

```ts
// src/lib/observability.ts: the only file that calls the SDK to report
import * as Sentry from '@sentry/sveltekit';
import { createReporter } from '@studiovaart/observability';

export const reportError = createReporter({ capture: Sentry.captureException });
```

```ts
// anywhere: a request handler, a worker, a script
try {
	await sendMail(candidate);
} catch (cause) {
	reportError(Errors.EmailSendFailed, cause, { template: 'date-proposal', candidateId });
	return fail(502, { message: Errors.EmailSendFailed.message });
}
```

```ts
// where the SDK starts, on the server and in the browser
import * as Sentry from '@sentry/sveltekit';
import { scrubbing } from '@studiovaart/observability';

Sentry.init({ dsn, ...scrubbing });
```

`scrubbing` needs Sentry v11 or newer: it turns collection off through the `dataCollection` option. It covers error events and breadcrumbs. Spans and logs do not pass through it, so leave tracing and logs off or add your own hooks for them.

## Rules

- **An error is the kind of thing that fails.** The variant goes into the context: one `EmailSendFailed` with `{ template }`, not an error per template.
- **Names are stable.** The name starts the issue title and is half of the grouping key in the tracker; renaming it starts new issues.
- **Only entries of the list can be reported.** Passing the caught error itself as the first argument does not compile.
- **Context is flat ids and codes.** No names, e-mail addresses or free text.
- **The message is a default.** A call site may write its own sentence when the situation asks for it.
- **Report what someone has to act on**, also when the user notices nothing. Never report validation errors or other 4xx.

## What a report looks like in the tracker

| Field | Value |
|---|---|
| Title | `EmailSendFailed: <message of the cause>` |
| Grouping | name + the cause's `code`, else its error class, else its type (`string`, `object`) |
| Tags | `error`, `error_code` |
| Additional data | the context |
| Stack traces | the call site, and the cause's own |

A cause with another code (or class) becomes a new issue; causes that share one are grouped. Give errors you throw yourself a `code` when they should be told apart.

## Develop

```sh
pnpm install
pnpm check   # types
pnpm test    # unit tests, and one test against the real Sentry SDK
pnpm build   # dist/
```

## Release

Releases are published by CI, never from a laptop. Bump `version` in `package.json`, merge, then tag the commit:

```sh
git tag v0.2.0 && git push origin v0.2.0
```

The `publish` workflow checks, tests, builds and publishes that tag to npm through trusted publishing, so there is no token to keep.
