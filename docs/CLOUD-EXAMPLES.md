# Better Auth traces in Grafana Cloud

The current per-request examples are in [ROUTE-TRACES.md](ROUTE-TRACES.md).
The examples below retain the earlier grouped-flow experiment as historical evidence.

Real Loglog API requests on Linux Bun 1.4.5, collected on 2026-11-27 at 19:45 UTC
(16:45 America/Sao_Paulo), exported through `https://collector.gabrielcarvalho.dev`
and retrieved from the Delfia Tempo datasource `grafanacloud-traces`.

Both examples use real authenticated session/profile reads and CRUD, with real
PostgreSQL, Redis and the agents deletion dependency. Each comparison trace contains
eight successful HTTP requests under one driver root. Fixture identities are lab-only.
Only `OTEL_INSTRUMENTATION_BETTER_AUTH_ENABLED` changes; authentication and native
HTTP, SQL, Redis and fetch tracing remain enabled. No S3 operation occurs in this flow.
Runtime exports metrics rather than spans and is outside this trace-only comparison.

| Scope                  | With Better Auth | Without Better Auth |
| ---------------------- | ---------------: | ------------------: |
| Better Auth            |               40 |                   0 |
| Redis                  |               28 |                  28 |
| PostgreSQL             |               21 |                  21 |
| HTTP server            |                8 |                   8 |
| Fetch client           |                1 |                   1 |
| Comparison driver root |                1 |                   1 |
| Total                  |               99 |                  59 |

- [With Better Auth internal spans](https://delfia.grafana.net/goto/stllcq) — `459061c1108a4545ec19ee537e7ba068`
- [Without Better Auth internal spans](https://delfia.grafana.net/goto/s5mzpz) — `e3b557ab685874c65245629c83ccd66d`

Original OTLP exports are in `artifacts/cloud-better-auth/with-better-auth.otlp.json` and
`without-better-auth.otlp.json`. `cloud-evidence.json` records IDs, counts, steps and links;
`test/benchmark/cloud-examples/verify.ts` validates retrieved spans and equal native-operation
counts. The `*-cloud-trace.json` files preserve the Tempo responses. Cloud ingestion adds its own sampling metadata. These are examples, not
performance measurements: do not infer latency savings from one trace per variant.

The collector forwards real OTLP to the requested collector and also retains a local
OTLP stream. Metrics and logs export are disabled for this trace-only exercise.
Fixtures were prepared with the SDK disabled, then the API was restarted with the
SDK enabled for both examples. Better Auth was warmed before each comparison because
it lazily imports the OpenTelemetry API. The lab containers were removed afterward.
