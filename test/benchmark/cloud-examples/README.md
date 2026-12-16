# Better Auth cloud examples

Use [ROUTE-TRACES.md](../../../docs/ROUTE-TRACES.md) for current, independent HTTP traces.
`run.ts` now runs `routes.ts`: the driver sends no traceparent and creates no tracing
provider or parent span. `grouped-legacy.ts` preserves the earlier grouped-flow
experiment; it is not the default. Old grouped results remain in CLOUD-EXAMPLES.md.

The dedicated Linux lab uses an existing Loglog snapshot at `/root/loglog-optimized`.

1. Start capacity Compose plus `compose.yaml` and `routes-compose.yaml` from this
   directory, with `CAPACITY_SOURCE=/root/loglog-optimized LAB_SDK_DISABLED=true`.
2. Wait for health and prepare real fixtures with `test/benchmark/capacity/fixtures.ts`.
3. Recreate only the API with `LAB_SDK_DISABLED=false AUTH_SPANS=true`; wait for
   health, then run `routes.ts` (or `run.ts`) in the load container with AUTH_SPANS=true.
4. Repeat with AUTH_SPANS=false. Save artifacts in artifacts/cloud-better-auth-routes.
5. Locally run `fetch-routes.ts` using the configured gcx Delfia context, then
   `shorten-routes.ts` to create and validate the requested Grafana links.
6. Collect artifacts, remove the lab stack/volumes and restore the lab VM state.

The collector forwards lab traces to the user-requested public collector. Starting
this stack sends telemetry there. No production application deployment is modified.
