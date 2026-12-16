# Release 1.0.0 validation

Status: prepared and validated; publication is pending npm publishing authentication.
The first publish attempt for `@bun-open-telemetry/instrumentation-pg@1.0.0` was
rejected with HTTP 403 because npm requires 2FA or an appropriately authorized token.
A subsequent registry check confirmed that version was not published. No other
package publication was attempted at this stage.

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

The Linux suite exercises real PostgreSQL queries/transactions/errors, Redis commands
and Lua capture controls, S3 uploads/downloads/streams, HTTP upstream requests,
collector delivery of correlated spans, runtime metrics and logs, and native API
restoration. The independent consumer installs the exact tarballs using local overrides
because the public versions do not yet exist in the registry.

## Attempts and limits

An initial unit run exceeded a 5-second timeout while a Docker build was active;
the final unit suite passed with a 15-second limit. Initial integration attempts
pointed to `localhost:4318` inherited from the host, leaving collector files empty.
The release override now explicitly sets the collector service address and signal
configuration. The test reader also handles an unfinished final JSONL record without
suppressing malformed complete records. The full suite passed with the explicit
release configuration and a fresh evidence directory.

This validation does not measure overhead, allocations or profiler coverage. Previous
benchmark results were preserved and were not rerun as release measurements. A fresh
installation from npm without tarball overrides and registry integrity verification
remain pending successful publication.

## Retained local evidence

- `artifacts/release-validation/1.0.0/`: build logs, initial attempts, passing unit logs and independent consumer logs.
- `artifacts/release-validation/1.0.0-linux/`: passing full-suite log, collector JSONL payloads and service logs.
- `artifacts/releases/1.0.0/2026-12-16T01-12-29.172Z/`: six tested tarballs, `manifest.json` and `consumer-validation.json`.

These paths are local ignored artifacts. Reports do not replace the raw payloads or
make them available in GitHub. Follow [the publishing procedure](RELEASING.md) to
resume using the tested tarballs after publishing authentication is available.
