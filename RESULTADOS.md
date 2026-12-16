# Resultados do laboratório Bun / OpenTelemetry

A capacidade da API real Loglog com 1 CPU/1 GiB e 2 CPUs/2 GiB está em [CAPACITY-SUMMARY.md](CAPACITY-SUMMARY.md), incluindo a distinção entre banco durável e controle em RAM.

O seguimento curto com métricas a cada 60 s, 100% de sampling e heap/eBPF ligados ou desligados está em [SHORT-ABLATION.md](SHORT-ABLATION.md). Ele usa uma rodada por cenário e condições diferentes da matriz agressiva abaixo.

O template usa serviços reais: PostgreSQL, Redis, S3 compatível (SeaweedFS) e um upstream HTTP. O heap vem de `bun:jsc` e da implementação real de compatibilidade `node:v8` do Bun. Foram removidas as substituições globais que devolviam dados vazios ou zerados, inclusive no benchmark antigo do Logbit.

## Configuração entregue

- Traces: `OTEL_TRACES_EXPORTER=otlp`.
- Métricas: `OTEL_METRICS_EXPORTER=otlp`.
- Logs: `OTEL_LOGS_EXPORTER=otlp,console`.
- `otlp,console` ativa os dois destinos; `otlp` ativa só OTLP. O nome aceito pelo template é `console`; `logging` é rejeitado.
- Cada instrumentação tem uma env de ativação e opções documentadas. Endpoints, protocolos, headers, sampling, recursos e batching usam as opções do SDK.

## Medições

Foram concluídas **123 amostras macro**, **54 micro** e **12 cenários de perfis de CPU e heap**. As amostras macro aceitaram **5.988.958 requisições concluídas**, sem erros HTTP. Isso não prova entrega de todos os spans ou logs: não foi feita uma contagem de retenção no backend.

No CRUD misto, concorrência 64, três repetições de 8 s após aquecimento, o conjunto completo teve mediana de **401,57 req/s**, contra **793,33 req/s** da baseline. As diferenças pareadas por repetição foram **+92,97% de CPU por requisição**, **+41,16 MiB de RSS** e **47,28% de perda de throughput**. O servidor estava limitado a 2 CPUs / 1 GiB, com 100% de sampling e métricas a cada 1 s. São condições agressivas e há variação grande entre repetições; esses números não são previsão de produção.

Na rota que emite um log por requisição, as diferenças de CPU foram **+45,39% para OTLP**, **+211,40% para console** e **+210,49% para ambos**, em relação à baseline sem SDK. O custo de console inclui a saída real do contêiner. Não interprete a pequena diferença entre console e ambos como benefício: são apenas três repetições.

No perfil final do conjunto completo, duas entradas `heapStats` somaram **23,74% das amostras JavaScript capturadas**. Isso indica um caminho relevante para investigar na coleta frequente do heap; não significa 23,74% de toda a CPU do processo. O intervalo padrão do SDK é 60 s, enquanto o laboratório força 1 s. As envs permitem desligar separadamente o censo JSC e as estatísticas de compatibilidade.

## Limitações observadas

O disco encheu durante a calibração inicial de S3. Após liberar espaço, o exportador de arquivos eBPF continuou em erro durante a matriz original de tempos, embora o tracer estivesse anexado. Os tempos medem esse estado do observador e a cobertura eBPF dessa matriz ficou incompleta. O problema foi detectado na conferência dos artefatos; a coleta foi reiniciada e **todos os 12 perfis diagnósticos foram repetidos com exportação saudável**. Os arquivos e erros anteriores foram preservados. A validação do fluxo final encontrou amostras eBPF para o PID Linux de cada um dos 12 cenários; a contagem está em `artifacts/ebpf-summary.json`.

Perfis CPU/heap são rodadas diagnósticas separadas. O heap salvo é um snapshot após drenagem, não pico de RSS nem taxa de alocação. O eBPF fornece pilhas nativas/kernel; não foi presumido suporte a desenrolamento completo de JavaScriptCore nem inventada ligação de amostras com spans. A VM compartilha o hypervisor; amostra pequena, carga closed-loop e variação de armazenamento limitam as conclusões.

As tabelas completas por instrumentação/operação, faixas e dados brutos estão em [BENCHMARKS.md](BENCHMARKS.md). O inventário dos perfis está em [PROFILES.md](PROFILES.md), e os resultados de testes em [VALIDATION.md](VALIDATION.md).
