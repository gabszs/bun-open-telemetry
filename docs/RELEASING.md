# Publishing the native Bun packages

The first public release is `1.0.0`, licensed under Apache-2.0. The public scope is
`@bun-open-telemetry`. The `packages/telemetry` bootstrap and the example server must
remain private. Publish only these packages, in this order:

1. `instrumentation-pg`
2. `instrumentation-redis`
3. `instrumentation-s3`
4. `instrumentation-fetch`
5. `instrumentation-runtime-bun`
6. `auto-instrumentations`

The bundle pins its five instrumentation dependencies to the release version.
For future releases, update the manifests, instrumentation scope versions, bundle
dependency versions and release validation scripts together. Generate `bun.lock`
with Bun and preserve the raw results from every validation attempt.

## Validate and pack

Run from the repository root:

```sh
bun install --frozen-lockfile
bun run typecheck
bun run lint:check
bun run test:unit --timeout 15000
bun run release:pack
```

`release:pack` creates a new timestamped directory under `artifacts/releases/1.0.0/`.
It checks the private bootstrap, public metadata, version, license, file allowlist
and absence of workspace dependency references in public packages. Each tarball
contains its source TypeScript, README, Apache license and manifest. Bun loads the
TypeScript entry points directly; a JavaScript build is not required.

Validate the resulting manifest path printed by the pack command:

```sh
bun run release:validate /absolute/path/to/manifest.json
```

The validator verifies tarball SHA-512 integrity, installs all six tarballs in a new
project outside the workspace, typechecks consumer imports and runs bundle tests.
The tests cover selection, opt-outs, option forwarding, native API restoration and
correlated fetch spans received over OTLP from `NodeSDK`. Local tarball overrides
allow validation before the packages exist on npm. They are not part of the published
package manifests. The isolated project and `consumer-validation.json` remain for inspection.

## Integration with real services

Run the full suite against PostgreSQL, Redis, S3, HTTP upstream and collector in
Docker. Keep release artifacts separate from existing benchmark measurements.
The override in `test/release/compose.yaml` pins the in-network collector endpoint,
exporters and instrumentation flags so host OTEL settings do not redirect the test.
It requires a fresh evidence directory.

```sh
export RELEASE_ARTIFACT_DIR="$PWD/artifacts/release-validation/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$RELEASE_ARTIFACT_DIR"
docker compose -p otel-bun-release -f compose.yaml -f test/release/compose.yaml build server
docker compose -p otel-bun-release -f compose.yaml -f test/release/compose.yaml up -d --wait
docker compose -p otel-bun-release -f compose.yaml -f test/release/compose.yaml \
  run --rm test bun test packages/auto-instrumentations/test packages/telemetry/test test --timeout 15000
```

The integration suite reads complete newline-delimited collector records while the
collector is appending. An unfinished trailing record is deferred; malformed complete
records still fail validation. Retain logs from unsuccessful attempts as well as the
successful run. Functional release validation does not measure performance or profiler coverage.

## Publish the tested tarballs

Confirm `npm whoami` and organization access with `npm org ls bun-open-telemetry`.
After all checks pass, publish the exact tarballs listed in the release manifest:

```sh
npm publish /absolute/path/to/package.tgz --access public --tag latest --ignore-scripts
```

Publish the bundle after the five dependencies. If publishing is interrupted,
check registry state before retrying; published version numbers cannot be reused.
Authentication may require the account's interactive 2FA flow.

After publication, run the same validator against the public registry:

```sh
bun run release:validate /absolute/path/to/manifest.json --registry
```

This checks each latest version and license, downloads the published tarballs and
compares SHA-512 integrity with the tested artifacts. It also compares the registry
package document README with `package/README.md` extracted from the tested tarball. It then installs all six packages
from npm in a fresh project without tarball overrides, verifies consumer types and
checks OTLP delivery again. Evidence is saved as `registry-validation.json`. Wait for
all versions to finish registry processing before running this check. Record
what was verified, the runtime/platform and any limits in the release report.
Stop only the release Compose project after validation; preserve its evidence files.

## README rendering on npmjs.com

A README present in both the tarball and the registry package document can still be
missing from the npm website. A similar website/registry issue is documented in
[npm/cli#9405](https://github.com/npm/cli/issues/9405). The CLI validation checks
publication data; it cannot confirm the website rendered that content. Check the
package page separately before claiming visual verification. Do not republish the
same version or assume a new patch version will repair the website index.
