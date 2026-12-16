# Wrapper profile inventory

Separate diagnostic passes, not unprofiled timings. Each app ran in Linux with CPU and retained-heap capture plus the host eBPF observer. Every diagnostic host PID has timestamped eBPF samples inside its recorded load window. The observer was stopped during the controlled final-image build between before/after measurements. eBPF is not a guaranteed JSC unwinder and no sample-to-span correlation is invented.

| Phase | Mode | JS CPU samples | Retained heap self MiB | eBPF samples in load window | Host PID |
| --- | --- | ---: | ---: | ---: | --- |
| before | baseline | 1145 | 10.08 | 896 | 92946 |
| before | fetch | 1502 | 12.87 | 936 | 96214 |
| before | redis | 2143 | 13.23 | 1038 | 95076 |
| before | all | 4045 | 13.99 | 1118 | 98708 |
| before | sdk | 1156 | 10.35 | 900 | 93894 |
| before | runtime | 1322 | 11.92 | 926 | 96787 |
| before | pg | 1908 | 12.04 | 972 | 94482 |
| before | logs-both | 7817 | 11.74 | 530 | 100122 |
| before | s3 | 2012 | 12.83 | 988 | 95630 |
| before | host | 865 | 12.78 | 569 | 97987 |
| before | http | 1657 | 13.03 | 915 | 97389 |
| before | logs-otlp | 1201 | 12.12 | 990 | 99565 |
| after-full | baseline | 1122 | 10.11 | 887 | 154121 |
| after-full | fetch | 1375 | 11.55 | 884 | 157619 |
| after-full | redis | 2073 | 12.86 | 1023 | 156152 |
| after-full | all | 3736 | 15.06 | 1046 | 160426 |
| after-full | sdk | 1101 | 10.38 | 910 | 154788 |
| after-full | runtime | 1373 | 11.27 | 955 | 158365 |
| after-full | pg | 1989 | 12.84 | 1012 | 155488 |
| after-full | logs-both | 4261 | 12.17 | 1019 | 161676 |
| after-full | s3 | 1692 | 11.99 | 982 | 156964 |
| after-full | host | 1260 | 12.54 | 913 | 159696 |
| after-full | http | 1110 | 13.11 | 558 | 159078 |
| after-full | logs-otlp | 1159 | 12.14 | 1015 | 161090 |
| after-no-statement | redis | 1988 | 12.81 | 1040 | 167832 |
| after-no-statement | all | 3744 | 14.84 | 1040 | 168528 |
| after-no-lua | redis | 2026 | 14.33 | 1043 | 174634 |
| after-no-lua | all | 3614 | 14.99 | 1044 | 175213 |
| after-lean | redis | 1894 | 13.68 | 1014 | 188722 |
| after-lean | all | 4004 | 13.52 | 1130 | 189294 |

Heap self sizes describe retained objects after shutdown/draining; they are not RSS, peak memory or allocation rates. CPU samples are JavaScript VM sample counts, not function invocation counts or causal overhead attribution. Full sampled-function lists and raw CPU/heap/eBPF artifacts are retained per phase.
