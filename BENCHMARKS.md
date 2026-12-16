# Measured Bun instrumentation overhead

Generated 2026-11-27T02:41:20.438Z. Raw input: 123 macro samples and 54 micro samples.

## Method and limits

Linux x86_64 VM 107 on Proxmox, 10 vCPUs / 8 GiB. Target server is a Linux container capped at 2 CPUs and 1 GiB; Bun 1.4.5. PostgreSQL, Redis, SeaweedFS S3 and upstream calls are real. The eBPF tracer was attached during controls and instrumented runs. Its file exporter remained in an error state after a disk-full S3 calibration during the original timing matrix; raw eBPF coverage for that matrix is incomplete. Final diagnostic profile passes were repeated after restarting and verifying the exporter. Treat the timing matrix as measurements with that degraded observer, rather than a healthy-profile-export configuration. CPU/heap profiling passes are separate from these timings.

Macro values are medians by variant/workload/concurrency. CPU is target process microseconds per completed request, obtained inside the load measurement window. RSS/heap/cgroup peaks are sampled at 500 ms, so transient peaks can be missed. Requests are closed-loop and include full backend cycles. CPU deltas compare process CPU per request; throughput loss is 100 × (1 − instrumented/baseline). Negative deltas can reflect noise or GC/JIT/scheduling effects. Baseline comparisons pair by repetition when available.

The SDK-only row has providers/exporters active and wrappers disabled. Subtracting SDK-only from baseline is meaningful only for the same workload. Individual wrapper rows include SDK cost; they are not pure wrapper-only costs. HTTP spans require server routing and therefore have no direct-call micro equivalent.

Collector decodes real OTLP and sends to nop during benchmarks, avoiding artificial file-export bottlenecks. Tests separately verified file-exported payloads. Trace sampling is always-on, max queue 65536, batches 4096, schedule 200 ms; metrics every 1 s. The ordinary CRUD matrix uses OTLP logs with no log emitted per request. Dedicated logs rows emit one real record per request and compare none, OTLP, console and both; console includes Docker stdout cost. The application default includes both OTLP and console. Final shutdown flush is outside micro timing. These settings materially influence overhead.

## Macro

![Mixed workload overhead](docs/mixed-overhead.svg)

| Variant | Workload | Concurrency | n | req/s | req/s min–max | p99 ms | CPU µs/request | CPU Δ % | Throughput loss % | RSS MiB | RSS Δ MiB | Heap MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| all | cache | 256 | 2 | 3820.84 | 3680.37–3961.31 | 174.10 | 300.28 | 275.63 | 69.81 | 163.87 | 75.53 | 40.60 |
| all | cache | 64 | 3 | 4116.50 | 4074.96–4262.82 | 67.34 | 275.88 | 246.33 | 67.41 | 148.48 | 62.69 | 41.92 |
| all | cpu | 256 | 2 | 2103.28 | 2055.95–2150.62 | 182.56 | 509.71 | 12.53 | 5.29 | 168.26 | 52.26 | 22.49 |
| all | cpu | 64 | 3 | 1899.09 | 1728.90–2132.98 | 80.54 | 571.43 | 30.63 | 17.91 | 155.91 | 38.99 | 20.34 |
| all | fetch | 256 | 2 | 7118.41 | 6884.42–7352.40 | 110.06 | 214.50 | -71.79 | -432.68 | 145.39 | 57.38 | 31.02 |
| all | fetch | 64 | 3 | 8006.30 | 7625.63–8505.36 | 45.85 | 188.90 | 88.95 | 49.82 | 142.86 | 58.88 | 31.43 |
| all | mixed | 256 | 2 | 575.61 | 549.72–601.51 | 726.88 | 2106.95 | 50.30 | -10.39 | 152.88 | 56.30 | 38.54 |
| all | mixed | 64 | 3 | 401.57 | 247.15–533.99 | 2697.06 | 2232.72 | 92.97 | 47.28 | 132.75 | 41.16 | 26.60 |
| all | pg | 256 | 2 | 3017.66 | 2851.74–3183.57 | 212.92 | 383.58 | 196.84 | 61.48 | 164.87 | 71.95 | 37.23 |
| all | pg | 64 | 3 | 2291.77 | 2289.38–2306.75 | 94.70 | 494.12 | 113.11 | 47.15 | 144.18 | 56.93 | 32.90 |
| all | s3 | 256 | 2 | 862.86 | 839.90–885.81 | 545.17 | 920.83 | 97.93 | 10.66 | 121.41 | 32.05 | 24.95 |
| all | s3 | 64 | 3 | 959.97 | 911.39–1016.55 | 150.35 | 795.86 | 68.65 | 2.10 | 121.32 | 36.36 | 22.97 |
| baseline | cache | 256 | 2 | 12660.41 | 12570.93–12749.89 | 35.73 | 79.97 | 0.00 | 0.00 | 88.33 | 0.00 | 13.75 |
| baseline | cache | 64 | 3 | 13023.23 | 12632.02–13854.70 | 8.65 | 77.72 | 0.00 | 0.00 | 85.74 | 0.00 | 12.96 |
| baseline | cpu | 256 | 2 | 2233.19 | 2039.49–2426.89 | 175.79 | 455.49 | 0.00 | 0.00 | 116.00 | 0.00 | 12.61 |
| baseline | cpu | 64 | 3 | 2313.51 | 2310.80–2419.08 | 49.35 | 437.44 | 0.00 | 0.00 | 116.16 | 0.00 | 12.71 |
| baseline | fetch | 256 | 2 | 1447.15 | 1024.13–1870.16 | 510.34 | 817.54 | 0.00 | 0.00 | 88.01 | 0.00 | 14.65 |
| baseline | fetch | 64 | 3 | 16450.96 | 15805.63–16950.53 | 8.60 | 97.83 | 0.00 | 0.00 | 84.64 | 0.00 | 13.37 |
| baseline | logs | 64 | 3 | 34661.36 | 34420.79–34877.61 | 5.28 | 28.42 | 0.00 | 0.00 | 84.43 | 0.00 | 11.64 |
| baseline | mixed | 256 | 2 | 631.46 | 379.33–883.58 | 948.12 | 1928.67 | 0.00 | 0.00 | 96.58 | 0.00 | 14.63 |
| baseline | mixed | 64 | 3 | 793.33 | 761.64–820.31 | 168.78 | 1157.03 | 0.00 | 0.00 | 91.59 | 0.00 | 13.51 |
| baseline | pg | 256 | 2 | 7857.11 | 7599.19–8115.02 | 50.82 | 129.62 | 0.00 | 0.00 | 92.92 | 0.00 | 13.77 |
| baseline | pg | 64 | 3 | 4336.49 | 4291.30–4938.77 | 24.12 | 233.58 | 0.00 | 0.00 | 87.95 | 0.00 | 13.99 |
| baseline | s3 | 256 | 2 | 965.79 | 965.25–966.33 | 478.58 | 465.05 | 0.00 | 0.00 | 89.36 | 0.00 | 13.34 |
| baseline | s3 | 64 | 3 | 980.61 | 645.52–1066.36 | 136.44 | 441.74 | 0.00 | 0.00 | 84.96 | 0.00 | 11.84 |
| fetch | fetch | 64 | 3 | 11829.23 | 11709.52–12137.46 | 31.80 | 136.00 | 39.02 | 28.09 | 133.86 | 49.22 | 26.49 |
| fetch | mixed | 64 | 3 | 516.13 | 251.24–767.25 | 3260.09 | 1290.17 | 11.51 | 32.23 | 104.86 | 11.87 | 17.95 |
| host | cpu | 64 | 3 | 2434.61 | 2294.38–2496.75 | 46.94 | 417.65 | -2.54 | -3.21 | 133.55 | 16.88 | 16.22 |
| host | mixed | 64 | 3 | 757.92 | 306.84–826.23 | 165.69 | 1188.38 | 1.78 | 4.46 | 98.61 | 6.67 | 17.26 |
| http | fetch | 64 | 3 | 11782.60 | 11374.41–13588.86 | 23.85 | 134.36 | 40.97 | 30.49 | 119.89 | 35.25 | 22.60 |
| http | mixed | 64 | 3 | 712.42 | 255.07–758.33 | 215.34 | 1332.55 | 15.24 | 10.20 | 106.88 | 13.77 | 18.79 |
| logs-both | logs | 64 | 3 | 11786.94 | 11108.40–12060.84 | 14.73 | 87.58 | 210.49 | 66.20 | 102.20 | 17.77 | 17.04 |
| logs-console | logs | 64 | 3 | 11514.05 | 10785.98–11776.56 | 12.03 | 87.83 | 211.40 | 66.99 | 86.56 | 2.31 | 13.63 |
| logs-none | logs | 64 | 3 | 34967.86 | 30670.72–36634.41 | 5.46 | 28.21 | -0.73 | -0.88 | 85.70 | 1.43 | 12.69 |
| logs-otlp | logs | 64 | 3 | 25149.64 | 24617.28–28250.55 | 13.30 | 41.32 | 45.39 | 27.44 | 108.84 | 24.32 | 18.13 |
| pg | mixed | 64 | 3 | 730.68 | 703.99–806.36 | 158.55 | 1456.62 | 24.75 | 7.57 | 111.36 | 19.65 | 20.17 |
| pg | pg | 64 | 3 | 2932.70 | 2854.28–2977.70 | 53.79 | 366.90 | 62.04 | 34.18 | 135.93 | 47.98 | 29.16 |
| redis | cache | 64 | 3 | 5430.31 | 5080.24–5662.08 | 48.67 | 204.36 | 173.49 | 59.78 | 138.99 | 53.25 | 34.39 |
| redis | mixed | 64 | 3 | 761.32 | 735.09–796.95 | 156.49 | 1467.87 | 25.71 | 3.49 | 117.77 | 26.18 | 23.42 |
| runtime | cpu | 64 | 3 | 2474.21 | 2336.66–2505.44 | 50.73 | 410.86 | -6.08 | -6.95 | 132.09 | 15.45 | 14.50 |
| runtime | mixed | 64 | 3 | 832.09 | 775.18–879.29 | 151.49 | 1084.79 | -2.53 | -1.78 | 97.12 | 5.53 | 15.95 |
| s3 | mixed | 64 | 3 | 772.07 | 702.71–827.20 | 161.59 | 1364.67 | 17.95 | 2.68 | 114.21 | 20.71 | 19.45 |
| s3 | s3 | 64 | 3 | 985.58 | 936.22–1053.40 | 130.61 | 684.54 | 45.37 | 4.53 | 110.52 | 25.55 | 19.01 |
| sdk | cpu | 64 | 3 | 2423.06 | 2288.01–2587.07 | 48.19 | 417.39 | -4.70 | -4.86 | 119.49 | 3.58 | 12.98 |
| sdk | mixed | 64 | 3 | 781.78 | 765.22–805.27 | 162.39 | 1198.60 | 2.65 | -1.51 | 92.34 | -0.32 | 13.45 |

## Micro

Each micro cycle uses real services in a fresh Bun process and a sequential loop. Wall time includes network/backend latency; process CPU excludes backend CPU. RSS/heap are end snapshots, not peaks or total allocations. Negative differences cannot demonstrate zero cost.

| Variant | Operation | n | CPU µs/cycle | CPU Δ % | Wall µs/cycle | RSS after MiB | Heap after MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| all | cache | 3 | 455.64 | 188.45 | 483.19 | 111.36 | 13.73 |
| all | cpu | 3 | 342.45 | -3.54 | 336.47 | 131.93 | 7.43 |
| all | fetch | 3 | 247.54 | 79.28 | 271.31 | 99.06 | 10.93 |
| all | pg | 3 | 756.24 | 120.27 | 963.81 | 113.02 | 15.50 |
| all | s3 | 3 | 2386.53 | 155.08 | 22504.20 | 95.77 | 10.96 |
| baseline | cache | 3 | 134.81 | 0.00 | 259.56 | 80.58 | 6.63 |
| baseline | cpu | 3 | 349.66 | 0.00 | 343.78 | 129.79 | 6.69 |
| baseline | fetch | 3 | 135.21 | 0.00 | 199.28 | 82.25 | 6.70 |
| baseline | pg | 3 | 338.47 | 0.00 | 625.64 | 88.27 | 6.88 |
| baseline | s3 | 3 | 935.61 | 0.00 | 22827.26 | 80.66 | 6.72 |
| fetch | fetch | 3 | 292.51 | 90.30 | 324.87 | 98.42 | 10.48 |
| host | cpu | 3 | 341.16 | -0.53 | 335.43 | 131.50 | 7.04 |
| http | fetch | 3 | 152.74 | 16.82 | 227.84 | 82.15 | 7.12 |
| pg | pg | 3 | 679.46 | 104.44 | 904.86 | 111.11 | 11.94 |
| redis | cache | 3 | 443.58 | 180.63 | 487.72 | 109.95 | 12.86 |
| runtime | cpu | 3 | 365.90 | 1.84 | 359.45 | 130.14 | 7.16 |
| s3 | s3 | 3 | 1658.13 | 82.43 | 23045.71 | 92.63 | 10.87 |
| sdk | cpu | 3 | 344.61 | -2.27 | 338.70 | 130.96 | 6.96 |

## Validation and profiles

0 macro samples had HTTP errors. 0 samples contain SDK diagnostics requiring review. All raw runs and calibration failures are retained. See artifacts/validation for complete test logs.

Bun CPU profiles (.cpuprofile) and heap profiles / snapshots (.heapprofile) are under artifacts/profiles. OTel eBPF profiles are in artifacts/ebpf-profiles.jsonl. The eBPF receiver reports native/kernel CPU stacks; JavaScriptCore stack symbolization is not promised by upstream. Do not infer JS allocations from CPU samples. Separate profile timestamps identify diagnostic runs; no trace-to-profile sample linkage is fabricated.

These are lab observations, not universal production guarantees. The Proxmox host is shared with other VMs; use ranges and repeated measurements before treating small deltas as significant. PostgreSQL uses tmpfs; S3 uses an isolated Docker volume with real writes. Kernel observer CPU/memory belongs to a separate container and is captured in system monitoring.
