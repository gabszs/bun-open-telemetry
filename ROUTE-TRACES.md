# Independent traces per request

Generated on 2026-11-27 around 21:44 UTC (18:44 America/Sao_Paulo).
Each HTTP request starts a separate trace in the actual Loglog API. The driver has
no tracing SDK, creates no parent span and sends no traceparent header. The API and
collector export to `https://collector.gabrielcarvalho.dev`; each trace was retrieved
from `delfia.grafana.net`, datasource `grafanacloud-traces`.

All 16 trace IDs are distinct. Every trace has exactly one SERVER span at its root.
The two GETs for the same session route are separate requests, before and after update.
Native HTTP/SQL/Redis/fetch span counts match for each paired request; Better Auth
internal spans are present only in the enabled variant. Real DB/cache, authentication,
CRUD persistence checks and the agents deletion path are exercised. No S3 operation
is part of these application routes. These are examples, not performance measurements.

| Request                                          | With Better Auth                                   | Without Better Auth                                |
| ------------------------------------------------ | -------------------------------------------------- | -------------------------------------------------- |
| GET /v1/auth/get-session (auth.session)          | [5 spans](https://delfia.grafana.net/goto/s4tx5g)  | [3 spans](https://delfia.grafana.net/goto/spvsg8)  |
| GET /orpc-openapi/profile (profile.read)         | [6 spans](https://delfia.grafana.net/goto/sgf6kv)  | [4 spans](https://delfia.grafana.net/goto/sn2pnj)  |
| POST /v1/sessions (session.create)               | [14 spans](https://delfia.grafana.net/goto/srjnpz) | [8 spans](https://delfia.grafana.net/goto/s54r2g)  |
| GET /v1/sessions/:id (session.read)              | [14 spans](https://delfia.grafana.net/goto/s4vm69) | [8 spans](https://delfia.grafana.net/goto/s54j6j)  |
| PATCH /v1/sessions/:id (session.update)          | [15 spans](https://delfia.grafana.net/goto/s5qbj4) | [9 spans](https://delfia.grafana.net/goto/sfkbw5)  |
| GET /v1/sessions/:id (session.read-after-update) | [14 spans](https://delfia.grafana.net/goto/s4n2wc) | [8 spans](https://delfia.grafana.net/goto/shqw5z)  |
| QUERY /v1/sessions (session.list)                | [14 spans](https://delfia.grafana.net/goto/slm6n6) | [8 spans](https://delfia.grafana.net/goto/sqwl25)  |
| DELETE /v1/sessions/:id (session.delete)         | [16 spans](https://delfia.grafana.net/goto/sknxbd) | [10 spans](https://delfia.grafana.net/goto/sd8btw) |

Original OTLP JSON exports are saved individually under
`artifacts/cloud-better-auth-routes/exports`. `cloud-evidence.json` contains trace IDs,
links, per-scope counts and request details. The validation scripts confirm separate
roots, expected Better Auth spans, equal native operation counts and short-link targets.

No native wrapper optimization or attribute removal was implemented in this step.
Potential wrapper optimizations discussed with the user remain proposals:

- Cache stable connection metadata per client identity, invalidating when relevant
  options change. Avoid repeatedly parsing the same connection URL.
- Cache method wrapper functions per query/file instance using bounded per-instance
  maps or WeakMaps, preserving lazy SQL, promise, streaming and error semantics.
- Cache SQL tagged-template structure by the immutable template identity, including
  its placeholder SQL and operation name. Parameter values and query results are not
  part of that cache. Avoid an unbounded cache of arbitrary SQL strings.
- Precompute fixed command names when installing Redis wrappers.

The first optimization pass should preserve all current attributes and spans.
An optional `db.query.text` capture setting could later be measured separately:
this trades SQL/Redis command detail for reduced formatting/export work and is not
required to optimize wrappers. Duration, status/errors, operation, database, destination
and trace correlation should remain. No attribute has been removed here.
