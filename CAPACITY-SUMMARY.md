# Baseline instrumentado da API Loglog

Teste da API real, em Bun 1.4.5 Linux, **100% de sampling, heap ligado, métricas a cada 60 s, sem eBPF e sem profiling Bun**. Os limites de CPU/RAM são **apenas da API**; PostgreSQL, Redis, agentes e collector rodam em contêineres separados. Um processo Bun atende a API em cada configuração. A aplicação original não foi alterada para obter estes números.

## Resultados sustentados

Critério adotado: zero erros, p95 ≤250 ms e p99 ≤1 s para leitura/CRUD; para login, p95 ≤2 s e p99 ≤5 s no endpoint de senha. Cada resultado abaixo foi confirmado por 65 s e incluiu uma coleta positiva de heap. Memória é pico de RSS amostrado a cada 500 ms; CPU em núcleos efetivamente usados pelo cgroup.

| Limite da API | Fluxo | Vazão | CPU usada (núcleos) | RSS MiB | p95 ms | Erros |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 CPU / 1 GiB | Leitura autenticada | 651.0 req/s | 1.00 | 255.7 | 173 | 0 |
| 1 CPU / 1 GiB | Login com senha | 4.8 logins/s | 1.00 | 343.0 | 532 | 0 |
| 1 CPU / 1 GiB | CRUD autenticado, PostgreSQL em RAM | 328.7 req/s | 1.00 | 260.7 | 102 | 0 |
| 2 CPU / 2 GiB | Leitura autenticada | 773.9 req/s | 1.13 | 280.7 | 130 | 0 |
| 2 CPU / 2 GiB | Login com senha | 9.6 logins/s | 1.98 | 325.6 | 284 | 0 |
| 2 CPU / 2 GiB | CRUD autenticado, PostgreSQL em RAM | 361.4 req/s | 1.11 | 243.7 | 93 | 0 |

Cada fluxo CRUD faz **7 chamadas HTTP**: validar sessão, criar, ler, alterar, reler, listar e excluir. Os valores equivalem a **47 e 52 fluxos CRUD/s**, respectivamente. A exclusão chama o serviço real de agentes, que também consulta a API para verificar propriedade. Nenhuma inferência de IA é executada. Cada login completo faz login, consulta de sessão e logout; a coluna já mostra **logins/s**, sem inflar o número com as duas chamadas adicionais. O hash real é Argon2id, `m=65536,t=2,p=1`.

## Limitação importante do CRUD com banco em disco

**O CRUD com PostgreSQL durável no disco desta VM não passou na confirmação sem erros**, inclusive após recuperar os serviços e reduzir concorrência. Foram registrados timeouts de 10 s em escritas e raros 404 em exclusões, preservados nos dados brutos. Não houve OOM. A sondagem de sincronização do armazenamento mostrou latência alta e variável, chegando a vários segundos em alguns testes. Não foi isolada a causa de cada falha individual.

Por isso, o CRUD da tabela é um **controle de limite superior com PostgreSQL real em tmpfs, sem durabilidade em disco**. Ele ajuda a observar o custo da API com um backend rápido; não é uma promessa de desempenho de um banco persistente. Leitura autenticada e login da tabela vêm do teste original com banco em disco. Os dois contextos ficam separados nos relatórios.

## O que limita cada caso

- Com 1 CPU, leitura autenticada, login e o controle CRUD chegaram a quase toda a cota de CPU. Aumentar concorrência além do ponto útil aumentou a latência e, em alguns casos, reduziu vazão.
- Com 2 CPUs, leitura e CRUD usaram aproximadamente **1,1 núcleo**, enquanto login utilizou quase **2 núcleos**. A captura por thread mostrou o thread principal próximo de um núcleo no cenário de leitura. Um processo Bun não apresentou escala linear nesses fluxos; o hash de senha aproveitou melhor a CPU adicional.
- Não houve OOM nas configurações testadas. Os picos de RSS sustentados da tabela ficaram em aproximadamente **244–343 MiB**. Esses valores não são a RAM total da máquina nem uma prova de estabilidade de horas.

## Evidência e abrangência

Foram **42 janelas medidas**, **320.708 requisições** e **52 erros HTTP** no conjunto, incluindo níveis deliberados de sobrecarga e as confirmações duráveis que falharam. Os seis resultados selecionados da tabela não tiveram erros. Não houve descartes de spans reportados nas confirmações; a fila do SDK descartou spans apenas em duas rampas de leitura sobrecarregadas. Isso não prova retenção integral no backend.

Foram observados spans reais de PostgreSQL, Redis, fetch, Hono e Better Auth. Os agentes de dependência não executam SDK de telemetria neste laboratório; o custo da instrumentação medido é o da API. Traces/logs são recebidos e decodificados por um collector real com destino nop; métricas são gravadas e conferidas pelos timestamps.

São janelas curtas em hypervisor compartilhado, oito usuários, 96 registros iniciais de chat, HTTP interno sem TLS e carga closed-loop sem think time. Os dados dão uma referência de capacidade por fluxo, não equivalem a usuários simultâneos de produção nem cobrem payloads grandes, consultas complexas, S3 ou IA. Misturas reais de login/leitura/escrita precisam ser dimensionadas pela frequência de cada operação.

- [Teste com banco em disco, rampas e falhas](CAPACITY-LOGLOG.md).
- [Controle CRUD com PostgreSQL em RAM](CAPACITY-LOGLOG-FASTDB.md).
- `artifacts/capacity-loglog`: limites, hashes da fonte, dump da base de laboratório, métricas, diagnóstico de filas, provas de spans, perfis de recursos e resultados originais.
- `artifacts/capacity-loglog-fastdb`: controle isolado, verificação de heap, monitoramento e limpeza.

Os serviços de laboratório foram removidos e a VM 107 foi devolvida ao estado desligado após a coleta.
