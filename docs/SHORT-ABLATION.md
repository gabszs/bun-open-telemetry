# Short heap × eBPF comparison

Resumo: com sampling de 100% e coleta a cada 60 s, a CPU das quatro configurações
ficou entre **1,90 e 1,96 ms/requisição**, contra **1,07 ms** sem SDK. O RSS amostrado
ficou em **119–120 MiB**, contra **86,5 MiB** da baseline.

Ligar o censo de heap mudou CPU/requisição em **+1,62% sem eBPF** e **−2,78% com eBPF**.
Ligar eBPF mudou CPU do servidor em **+2,13% sem heap** e **−2,29% com heap**.
Essas pequenas diferenças inconsistentes não estabelecem um custo isolado nesta rodada única.
O processo eBPF consumiu separadamente cerca de **0,05–0,06 núcleo** e seu contêiner
reportou aproximadamente **220–227 MiB** nas amostras finais das janelas medidas.

A referência curta indica que o censo de heap a cada minuto não é o principal responsável
pelo overhead observado. O custo do conjunto de criação/contexto/atributos/exportação de
spans continua presente, mesmo sem heap e sem profiling. Não foi feita nesta rodada uma
ablação que atribua uma porcentagem exata a cada uma dessas etapas.

Bun 1.4.5 Linux, real mixed CRUD/cache/S3/HTTP, 16 concurrent requests, 5 s warmup + 65 s measurement per fresh process. Sampling 100%, metrics every 60 s. SDK default span batching (5 s / 2048 / 512), logs OTLP+console with no log per mixed request. No Bun CPU/heap profiling. Target 2 CPUs / 1 GiB. One pass only; small differences and order effects are inconclusive. Heap off disables JSC census and heap-space collection, while process memory, CPU, event-loop and host metrics remain enabled. eBPF on uses the official collector at 97 Hz with real file export; off stops its process.

| Scenario | req/s | CPU µs/req | CPU Δ vs SDK off % | RSS peak MiB | p99 ms | HTTP errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| baseline | 788.11 | 1073.51 | 0.00 | 86.47 | 34.55 | 0 |
| heap-off-ebpf-off | 478.65 | 1915.59 | 78.44 | 119.42 | 53.47 | 0 |
| heap-off-ebpf-on | 452.51 | 1956.41 | 82.24 | 119.41 | 55.83 | 0 |
| heap-on-ebpf-on | 527.29 | 1901.93 | 77.17 | 119.91 | 52.27 | 0 |
| heap-on-ebpf-off | 451.98 | 1946.55 | 81.33 | 120.02 | 56.34 | 0 |

CPU is server process CPU per completed HTTP request; eBPF observer CPU is separate. RSS peaks sampled every 500 ms. Collector decodes real traces/logs and discards them, and writes metrics to prove the 60 s collection occurred. Metrics exported on prior-process shutdown are outside its timed window; validate metric timestamps against phase windows. Baseline disables the SDK. Heap/eBPF rows enable all instrumentations. Original timing matrix used different batching, concurrency and metric cadence; do not attribute differences between matrices to heap alone.

## Collection verification and separate observer cost

The received metric timestamps fall inside each instrumented load window. Heap census/space metrics are absent in heap-off phases and present in heap-on phases. Docker monitoring shows no profiler process during eBPF-off windows.

| Scenario | Timed metric points | Timed heap points | Observer mean CPU % (100% = one core) | Observer CPU µs/request, estimated |
| --- | ---: | ---: | ---: | ---: |
| baseline | 0 | 0 | 0.00 | 0.00 |
| heap-off-ebpf-off | 129 | 0 | 0.00 | 0.00 |
| heap-off-ebpf-on | 129 | 0 | 5.84 | 129.16 |
| heap-on-ebpf-on | 157 | 14 | 5.09 | 96.52 |
| heap-on-ebpf-off | 157 | 14 | 0.00 | 0.00 |

Observer values are sampled Docker CPU percentages averaged over the phase, separate from application process CPU. They include native/kernel sampling, symbol processing and real file export. See verification.json for retained evidence.
