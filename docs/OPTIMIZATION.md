# Session reuse, shared heap snapshot and Better Auth tracing

Real Loglog API, one Bun 1.4.5 process, 1 CPU / 1 GiB, 16 concurrent clients, 5 s warmup + 65 s measured per case. 100% sampling, heap enabled, metrics every 60 s, no eBPF or Bun profiling. Real PostgreSQL on tmpfs, Redis and agents outside API budget; no AI inference. One pass only. Default Better Auth tracing remains enabled; the off variant is a separate opt-out measurement. Wrappers were not optimized in this step.

| Variant            | Workload |  req/s | CPU µs/request | CPU change vs before % | Throughput change % | RSS MiB | p95 ms | HTTP errors | Flow errors | SDK span drops |
| ------------------ | -------- | -----: | -------------: | ---------------------: | ------------------: | ------: | -----: | ----------: | ----------: | -------------: |
| before             | session  | 616.97 |        1621.08 |                   0.00 |                0.00 |  230.48 |  52.79 |           0 |           0 |              0 |
| before             | crud     | 312.64 |        3197.13 |                   0.00 |                0.00 |  244.79 | 109.38 |           0 |           0 |              0 |
| optimized-auth-on  | session  | 666.43 |        1501.04 |                  -7.40 |                8.02 |  239.39 |  44.32 |           0 |           0 |              0 |
| optimized-auth-on  | crud     | 308.49 |        3243.22 |                   1.44 |               -1.33 |  244.67 | 110.27 |           0 |           0 |              0 |
| optimized-auth-off | session  | 681.46 |        1467.61 |                  -9.47 |               10.45 |  234.85 |  44.58 |           0 |           0 |              0 |
| optimized-auth-off | crud     | 347.22 |        2880.68 |                  -9.90 |               11.06 |  250.36 |  98.59 |           0 |           0 |              0 |

`session` is 80% session reads and 20% protected oRPC profile reads. `crud` is seven authenticated HTTP calls per complete flow, including the real agent deletion path. The oRPC session-cache change directly affects profile reads; it does not remove organization-membership validation from chat CRUD. Heap compatibility output now contains only the real old_space series, reusing the same JSC census; unsupported zero-valued V8 generation placeholders are omitted.

CPU is cgroup CPU per completed HTTP request. Sampled RSS is not an allocation rate; differences in a single pass may reflect GC/JIT/allocator effects. This is a laboratory comparison rather than a production SLA. Auth-off removes detailed Better Auth spans, while HTTP/SQL/Redis/fetch tracing and actual authentication remain enabled. Metric timestamps must show a real collection during each window.

## Interpretation

Across the six measured windows, **190,858 HTTP requests** completed, with no HTTP
errors, flow errors, SDK queue drops or exporter failures in the retained case logs.
Every case exercised a real heap collection inside its measurement window.

With defaults preserved, the session workload improved by 8.0% in throughput and
used 7.4% less CPU per request. Its sampled peak RSS rose from 230.5 to 239.4 MiB.
CRUD changed from 312.6 to 308.5 req/s (CPU/request +1.4%), with RSS effectively flat
at 244.8 versus 244.7 MiB. No consistent memory saving was demonstrated.

Compared specifically with the optimized auth-on variant, disabling Better Auth's
internal spans used 2.2% less CPU/request in the session workload and 11.2% less in
CRUD. CRUD throughput rose from 308.5 to 347.2 req/s; sampled peak RSS rose from
244.7 to 250.4 MiB. The off variant trades internal auth-span detail for efficiency;
it does not disable authentication or the native client/HTTP instrumentations.

All cases saturated approximately one CPU core (0.996–0.998 cores). The CPU saving
therefore appears as more requests per core, not a lower total CPU load at saturation.
One pass does not establish statistical significance for small differences. The
shared census removes duplicate work but, at one collection per 60 seconds, this run
does not isolate or demonstrate a separate macro-level heap performance gain.

`artifacts/optimization/verification.json` validates actual container limits, envs,
collection timestamps and heap values. `source-manifest.json` confirms the four
native wrapper sources are identical across snapshots; `changes.patch` records the
application/runtime changes. See [VALIDATION.md](VALIDATION.md) for test outcomes
and unrelated full-workspace check failures. Wrapper optimization remains the next step.
