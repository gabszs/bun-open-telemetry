# Release 1.0.0 validation

Status: published. All six public npm packages are available as version `1.0.0`
with the `latest` tag and Apache-2.0 license. The downloaded registry tarballs match
the SHA-512 integrity values of the exact artifacts validated before publication.
The private `@otel-bun/telemetry` bootstrap was not published.

## Release contents

All six public packages use Apache-2.0 and version `1.0.0`:

- `@bun-open-telemetry/instrumentation-pg`
- `@bun-open-telemetry/instrumentation-redis`
- `@bun-open-telemetry/instrumentation-s3`
- `@bun-open-telemetry/instrumentation-fetch`
- `@bun-open-telemetry/instrumentation-runtime-bun`
- `@bun-open-telemetry/auto-instrumentations`

`@otel-bun/telemetry` and the example server remain private. The public bundle has
no dependency on that private bootstrap. Packages ship native TypeScript entry points
for Bun 1.4.5+, config types, README, license and explicit public exports.

## Completed checks

| Check | Observed result |
| --- | --- |
| Frozen workspace install | Passed, with no lockfile changes |
| Workspace TypeScript | Passed |
| Lint and formatting | Passed |
| macOS arm64, Bun 1.4.5 unit suite | 28 passed, 0 failed |
| Linux aarch64, Bun 1.4.5 full suite | 45 passed, 0 failed; 174 assertions |
| Public tarball manifests and contents | Six packages checked; expected license, version, source entries and file allowlist |
| Public dependency closure | No private telemetry dependency or workspace specifier |
| Tarball integrity | SHA-512 checked against npm pack metadata |
| Independent tarball installation | Passed in a temporary project outside the workspace |
| Independent consumer TypeScript | Passed for all six public imports and typed bundle configuration |
| Independent bundle tests | 4 passed, covering selection, opt-outs, config forwarding and correlated OTLP fetch spans |
| Compose release override | Configuration validated |
| Registry README contents | All six README fields exactly match the README included in their tested tarballs |
| Public npm metadata and tarballs | All six latest versions, Apache license and SHA-512 integrity match the release manifest |
| Public bundle dependency closure | All five native instrumentation dependencies pinned to 1.0.0; no private bootstrap dependency |
| Independent npm installation | Passed without workspace links, file dependencies or tarball overrides |
| Independent npm consumer types and OTLP | Typecheck passed; 4 bundle tests passed, including correlated fetch spans |
| Bundle-only npm installation | Passed with only the bundle, OpenTelemetry API and NodeSDK declared; five instrumentations initialized and SDK shut down successfully |

The Linux suite exercises real PostgreSQL queries/transactions/errors, Redis commands
and Lua capture controls, S3 uploads/downloads/streams, HTTP upstream requests,
collector delivery of correlated spans, runtime metrics and logs, and native API
restoration. Before publication, the independent consumer installed the exact tarballs using local
overrides. After publication, a new independent consumer installed all six versions
from npm without overrides and passed the same type and bundle checks. A separate
consumer installed only the bundle and its API/SDK peers, confirming transitive
instrumentation dependencies.

## Attempts and limits

The first publish attempt was rejected with HTTP 403 because publishing authentication
required 2FA. After the owner enabled 2FA, each of the six publish operations was
authorized through npm's browser authentication flow and accepted. Registry metadata
and install indexes propagated asynchronously. Early post-publication checks saw
placeholders or HTTP 404 responses; final checks passed after all indexes became available.

An initial unit run exceeded a 5-second timeout while a Docker build was active;
the final unit suite passed with a 15-second limit. Initial integration attempts
pointed to `localhost:4318` inherited from the host, leaving collector files empty.
The release override now explicitly sets the collector service address and signal
configuration. The test reader also handles an unfinished final JSONL record without
suppressing malformed complete records. The full suite passed with the explicit
release configuration and a fresh evidence directory.

This validation does not measure overhead, allocations or profiler coverage. Previous
benchmark results were preserved and were not rerun as release measurements. Fresh
installation from npm without tarball overrides, registry integrity comparison,
consumer TypeScript and OTLP delivery checks all passed.

## Retained local evidence

- `artifacts/release-validation/1.0.0/`: build logs, initial attempts, passing unit logs, publication receipts, independent tarball/npm consumer logs and bundle-only npm installation evidence.
- `artifacts/release-validation/1.0.0-linux/`: passing full-suite log, collector JSONL payloads and service logs.
- `artifacts/releases/1.0.0/2026-12-16T01-12-29.172Z/`: six tested tarballs, `manifest.json`, `consumer-validation.json` and `registry-validation.json`.

These paths are local ignored artifacts. Reports do not replace the raw payloads or
make them available in GitHub. Use [the publishing procedure](RELEASING.md) to reproduce the validation workflow.
The public entry package is [@bun-open-telemetry/auto-instrumentations](https://www.npmjs.com/package/@bun-open-telemetry/auto-instrumentations).

## README follow-up

After reports that the Redis, fetch, runtime and bundle npm pages did not display
the README, a new registry validation confirmed all six package documents contain
the complete README and exactly match the tested tarball contents. The consumer
typecheck and four bundle tests also passed again. Evidence is retained in
`artifacts/release-validation/1.0.0/registry-readme-validation.log`.

Automated npm page access was blocked with HTTP 403, and the browser automation
host was unavailable, so webpage rendering could not be verified or repaired. A
similar website/registry mismatch is documented in
[npm/cli#9405](https://github.com/npm/cli/issues/9405); that report does not establish
the cause of this particular rendering failure. No additional npm version was
published for this follow-up.
