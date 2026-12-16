# CPU and heap profile inventory

These are separate diagnostic passes, not the unprofiled overhead timings. CPU percentages below are shares of captured JavaScript VM samples, not process CPU utilization or causal trace attribution. Native/kernel stacks are in the OTel eBPF file. Heap values sum object-graph self sizes after shutdown/drain; they are neither RSS nor total allocations.

| Variant | CPU samples | Profile window s | Heap nodes | Heap self MiB | Linux host PID |
| --- | ---: | ---: | ---: | ---: | --- |
| all | 8108 | 21.40 | 76417 | 14.27 | 169933 |
| baseline | 1921 | 21.30 | 57207 | 8.81 | 162394 |
| fetch | 2674 | 20.90 | 64650 | 11.42 | 166680 |
| host | 2039 | 21.12 | 71541 | 12.28 | 169030 |
| http | 2905 | 21.44 | 69055 | 12.21 | 168218 |
| logs-both | 8211 | 22.32 | 63285 | 10.75 | 171738 |
| logs-otlp | 1979 | 23.88 | 63202 | 10.73 | 170879 |
| pg | 3608 | 21.05 | 64457 | 11.28 | 164100 |
| redis | 2341 | 22.32 | 65203 | 11.25 | 164906 |
| runtime | 2482 | 21.22 | 68873 | 11.18 | 167474 |
| s3 | 3427 | 21.64 | 68426 | 11.95 | 165647 |
| sdk | 1930 | 26.66 | 58648 | 9.10 | 163311 |

## all

Container: 0ff52846e39b49e57af26c6ec7b2eb3a9acabaab0b75a9f17a14fd2e70538979. UTC load window: 2026-11-27T02:28:26.906Z – 2026-11-27T02:28:49.488Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| heapStats | :0 | 12.11 |
| heapStats | :0 | 11.63 |
| stringify | :0 | 4.97 |
| write | :0 | 3.61 |
| (anonymous) | :0 | 2.97 |
| delete | :0 | 2.75 |
| bytes | :0 | 2.36 |
| run | :0 | 1.68 |
| fetch | :0 | 1.64 |
| concat | :0 | 1.05 |
| toString | :0 | 1.04 |
| get | :0 | 0.99 |

## baseline

Container: 909022a71154cf592f946267a106b4eda9ab2e9ac7a4be8330de2137837a8c58. UTC load window: 2026-11-27T02:24:24.137Z – 2026-11-27T02:24:47.401Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| (anonymous) | :0 | 18.74 |
| write | :0 | 15.93 |
| delete | :0 | 12.02 |
| bytes | :0 | 10.36 |
| run | :0 | 6.87 |
| then | :0 | 4.74 |
| fetch | :0 | 3.28 |
| (anonymous) | internal:sql/shared:1 | 1.82 |
| run | :0 | 0.94 |
| createQuery | :0 | 0.88 |
| connect | internal:sql/pool:510 | 0.88 |
| set | :0 | 0.83 |

## fetch

Container: d550392ac90a069381aaf9d4281802c0257167573852f2f5297d23d67331d589. UTC load window: 2026-11-27T02:26:46.616Z – 2026-11-27T02:27:07.838Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| (anonymous) | :0 | 13.24 |
| write | :0 | 10.70 |
| fetch | :0 | 9.61 |
| delete | :0 | 7.33 |
| bytes | :0 | 6.73 |
| run | :0 | 5.87 |
| then | :0 | 2.99 |
| (anonymous) | internal:sql/shared:1 | 1.42 |
| _startFetchSpan | file:///app/packages/bun-instrumentation-fetch/src/instrumentation.ts:165 | 1.23 |
| stringify | :0 | 1.16 |
| entries | :0 | 1.08 |
| connect | internal:sql/pool:510 | 0.97 |

## host

Container: 940f4f2c46781f8add70e240308b0cb1f7e35b91bfb0abec8e20d51d6773d4a9. UTC load window: 2026-11-27T02:28:03.246Z – 2026-11-27T02:28:24.345Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| (anonymous) | :0 | 18.24 |
| write | :0 | 13.73 |
| delete | :0 | 9.71 |
| bytes | :0 | 8.48 |
| run | :0 | 7.45 |
| fetch | :0 | 4.17 |
| then | :0 | 2.75 |
| spawnSync | :0 | 2.35 |
| (anonymous) | internal:sql/shared:1 | 1.18 |
| createQuery | :0 | 1.03 |
| arrayBuffer | :0 | 1.03 |
| run | :0 | 0.93 |

## http

Container: 7eefdf23c9cdd5216844b95555d3c47dd70320c288767c7aa108c0d0bd4697d0. UTC load window: 2026-11-27T02:27:40.202Z – 2026-11-27T02:28:01.132Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| (anonymous) | :0 | 14.70 |
| write | :0 | 10.19 |
| delete | :0 | 7.02 |
| run | :0 | 6.64 |
| bytes | :0 | 6.20 |
| fetch | :0 | 2.89 |
| then | :0 | 2.65 |
| (anonymous) | internal:sql/shared:1 | 1.17 |
| stringify | :0 | 0.86 |
| writeBuffered | :0 | 0.86 |
| (anonymous) | file:///app/apps/server/src/index.ts:42 | 0.65 |
| createQuery | :0 | 0.62 |

## logs-both

Container: 1e44cd8cbe5752cc3a17fd00216c0280b9d1d2f3e698e989d43ffc3322e8b7f5. UTC load window: 2026-11-27T02:29:22.144Z – 2026-11-27T02:29:52.994Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| dir | :0 | 72.79 |
| Response | :0 | 6.75 |
| stringify | :0 | 1.92 |
| toString | :0 | 1.50 |
| stringify | :0 | 1.23 |
| (anonymous) | file:///app/apps/server/src/index.ts:117 | 0.95 |
| doExport | file:///app/node_modules/.bun/@opentelemetry+sdk-logs@3.1.1+fd0131cfa2565288/node_modules/@opentelemetry/sdk-logs/dist/export/Simp:29 | 0.85 |
| (anonymous) | file:///app/node_modules/.bun/@opentelemetry+api@1.10.0/node_modules/@opentelemetry/api/dist/context/context.mjs:25 | 0.56 |
| Response | :0 | 0.54 |
| hrTimeToNanos | file:///app/node_modules/.bun/@opentelemetry+otlp-transformer@0.301.2+fd0131cfa2565288/node_modules/@opentelemetry/otlp-transforme:4 | 0.47 |
| (anonymous) | file:///app/node_modules/.bun/hono@4.13.23/node_modules/hono/dist/context.js:1 | 0.45 |
| #dispatch | file:///app/node_modules/.bun/hono@4.13.23/node_modules/hono/dist/hono-base.js:261 | 0.44 |

## logs-otlp

Container: 06333e699374e5ac8cb9e6416c7930b40f31773053d31cc1ada78db2c4f63acb. UTC load window: 2026-11-27T02:28:53.867Z – 2026-11-27T02:29:19.910Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| toString | :0 | 16.42 |
| stringify | :0 | 13.44 |
| Response | :0 | 12.78 |
| hrTimeToNanos | file:///app/node_modules/.bun/@opentelemetry+otlp-transformer@0.301.2+fd0131cfa2565288/node_modules/@opentelemetry/otlp-transforme:4 | 4.95 |
| encode | :0 | 3.64 |
| concat | :0 | 3.13 |
| BigInt | :0 | 2.93 |
| map | :1 | 2.83 |
| writeBuffered | :0 | 2.17 |
| toLogRecord | file:///app/node_modules/.bun/@opentelemetry+otlp-transformer@0.301.2+fd0131cfa2565288/node_modules/@opentelemetry/otlp-transforme:41 | 2.02 |
| toKeyValue | file:///app/node_modules/.bun/@opentelemetry+otlp-transformer@0.301.2+fd0131cfa2565288/node_modules/@opentelemetry/otlp-transforme:25 | 1.97 |
| (anonymous) | file:///app/node_modules/.bun/hono@4.13.23/node_modules/hono/dist/context.js:1 | 1.62 |

## pg

Container: 0bafe7f77aeaed1c47db60334c1e19e8f0d67d9112f3a95dd7dd4f6925f2d226. UTC load window: 2026-11-27T02:25:17.994Z – 2026-11-27T02:25:38.995Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| (anonymous) | :0 | 8.59 |
| write | :0 | 7.34 |
| run | :0 | 6.35 |
| bytes | :0 | 4.49 |
| delete | :0 | 4.38 |
| stringify | :0 | 4.30 |
| (anonymous) | internal:sql/shared:1 | 2.05 |
| then | :0 | 1.97 |
| fetch | :0 | 1.55 |
| toString | :0 | 1.39 |
| isUnsafeTransactionStart | internal:sql/shared:78 | 1.22 |
| concat | :0 | 1.19 |

## redis

Container: cb10fb5fb965351dedd69a3a3cd08435037bc7fe1e32b92d514b99c36b198f2d. UTC load window: 2026-11-27T02:25:40.856Z – 2026-11-27T02:26:03.402Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| (anonymous) | :0 | 7.18 |
| stringify | :0 | 6.62 |
| write | :0 | 6.24 |
| delete | :0 | 3.29 |
| bytes | :0 | 3.20 |
| get | :0 | 2.82 |
| run | :0 | 2.31 |
| fetch | :0 | 2.18 |
| set | :0 | 1.96 |
| then | :0 | 1.79 |
| entries | :0 | 1.71 |
| toString | :0 | 1.67 |

## runtime

Container: 3acf705a72322a33a7f236764baa7d4fd21feaf1cec0f82a207b9075d99d443e. UTC load window: 2026-11-27T02:27:13.594Z – 2026-11-27T02:27:34.678Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| (anonymous) | :0 | 13.94 |
| write | :0 | 11.64 |
| heapStats | :0 | 9.79 |
| heapStats | :0 | 8.54 |
| delete | :0 | 7.86 |
| bytes | :0 | 7.66 |
| run | :0 | 6.12 |
| then | :0 | 3.34 |
| fetch | :0 | 2.70 |
| (anonymous) | internal:sql/shared:1 | 1.05 |
| run | :0 | 1.01 |
| createQuery | :0 | 0.81 |

## s3

Container: 118e28acf6f1e064f1596d7edeb9df6302a7e0d3b664459bd3fdbf315fc22392. UTC load window: 2026-11-27T02:26:06.868Z – 2026-11-27T02:26:28.532Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| write | :0 | 12.55 |
| delete | :0 | 10.85 |
| (anonymous) | :0 | 9.28 |
| bytes | :0 | 8.78 |
| run | :0 | 4.09 |
| stringify | :0 | 3.91 |
| fetch | :0 | 2.68 |
| then | :0 | 2.45 |
| entries | :0 | 1.55 |
| (anonymous) | internal:sql/shared:1 | 1.25 |
| entries | :0 | 1.14 |
| cleanAttributesInternal | file:///app/node_modules/.bun/@opentelemetry+core@3.1.1+fd0131cfa2565288/node_modules/@opentelemetry/core/dist/common/attributes.m:85 | 1.05 |

## sdk

Container: 5b64ef30f110f375b049c3dd5688a549433017b6f2a096adfb7c4367ecb4b009. UTC load window: 2026-11-27T02:24:49.670Z – 2026-11-27T02:25:16.250Z.

| Function | File | Sample share % |
| --- | --- | ---: |
| (anonymous) | :0 | 19.69 |
| write | :0 | 16.32 |
| delete | :0 | 11.30 |
| bytes | :0 | 9.90 |
| run | :0 | 7.36 |
| fetch | :0 | 5.18 |
| then | :0 | 3.68 |
| (anonymous) | internal:sql/shared:1 | 1.61 |
| createQuery | :0 | 1.35 |
| connect | internal:sql/pool:510 | 1.14 |
| isUnsafeTransactionStart | internal:sql/shared:78 | 0.93 |
| #serveNext | internal:sql/pool:383 | 0.88 |

Load .cpuprofile in Chrome DevTools Performance and .heapsnapshot in Memory. Original Bun .heapprofile files are preserved too. The host PID/container/time mapping supports temporal filtering of the eBPF stream; no sample-to-span linkage is asserted.
