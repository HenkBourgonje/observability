# observability

Shared error-reporting library for every Studio Vaart project. `README.md` describes the API and the rules for apps that use it.

## Hard rules

- **No runtime dependencies and no framework imports.** Non-test files in `src/` import nothing outside it; Sentry is a dev dependency for `src/sentry.test.ts` only.
- **The event shape is a contract.** Agents and alerts read the title, the `error` and `error_code` tags and the grouping. Changing them is a breaking change: bump the major version.
- **`src/scrub.ts` is a trust boundary.** Never loosen it without a test that shows what is still held back.
- **Publish from CI only**, never from a laptop.

## Facts

- Published as `@studiovaart/observability` on npm (public). A release is a `v*` tag; `.github/workflows/publish.yml` publishes it through npm trusted publishing.
- No database, no server, no ports.
