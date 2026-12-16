# Controle da API Loglog com PostgreSQL em memória

**Controle de limite superior: PostgreSQL real em tmpfs, sem persistência durável. Não substitui o resultado em disco. Apenas CRUD foi repetido; não houve inferência de IA nem mock de autenticação ou SQL.**

API real em Bun 1.4.5 Linux, um processo por contêiner, limites de **1 CPU / 1 GiB** e **2 CPUs / 2 GiB**. OTel ativo, sampling de 100%, heap JSC e compatibilidade ligados, métricas a cada 60 s, sem eBPF e sem profiling Bun. Traces/logs chegam a um collector real e são descartados após decodificação; métricas são gravadas para verificar a coleta. Logs usam OTLP+console, sem adicionar logs artificiais por requisição.

PostgreSQL 17, Redis e o serviço real de agentes rodam fora do orçamento da API. PostgreSQL usa tmpfs (fsync configurado, mas sem persistência em disco), pool da API de 10 conexões. O agente é utilizado na exclusão do chat, incluindo sua chamada HTTP de volta à API para verificar propriedade; nenhuma inferência de IA é executada. O gerador de carga também fica fora do limite.

Oito usuários foram cadastrados pela API, com senhas hashadas de verdade. A verificação de email foi marcada diretamente apenas na preparação das fixtures, sem envio de email externo. Login medido sempre valida a senha real via Bun.password.verify. Organizações, sessões e 96 registros iniciais de chat foram criados pelos endpoints reais. Cookies, autorização, isolamento de organização, validação de payload e persistência permanecem ativos. Rate limits foram desligados apenas no laboratório para medir capacidade sem respostas 429.

## Capacidade sustentada observada

Rampa de 10 s por nível, seguida de confirmação de 65 s no melhor candidato. Critério adotado: zero erros de HTTP/contrato, p95 por requisição ≤250 ms e p99 ≤1 s para sessão/CRUD; para login, p95 do endpoint de login ≤2 s e p99 ≤5 s. CPU é uso agregado do cgroup da API; 100% da cota corresponde a todos os núcleos permitidos. RSS e memória do cgroup são picos amostrados a cada 500 ms, não alocações totais. Cada confirmação contém coleta real e positiva de heap.

| Limite | Cenário | Concorrência | HTTP req/s | Fluxos/s | p95 HTTP ms | p95 login ms | CPU núcleos | CPU da cota % | RSS MiB | Cgroup MiB | Critério atendido |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1 CPU / 1 GiB | crud | 16 | 328.7 | 47.0 | 102.2 | — | 1.00 | 99.6 | 260.7 | 216.0 | sim |
| 2 CPU / 2 GiB | crud | 16 | 361.4 | 51.6 | 93.1 | — | 1.11 | 55.7 | 243.7 | 198.5 | sim |

## O que cada fluxo faz

- `session`: 80% GET da sessão autenticada e 20% GET de perfil protegido, passando por Better Auth, Redis e PostgreSQL. Um fluxo é uma requisição HTTP.
- `crud`: GET da sessão, POST de chat, GET, PATCH, GET de confirmação, QUERY paginada e DELETE. **Sete requisições HTTP por fluxo CRUD**, além das chamadas internas reais do agente. O update é relido para verificar persistência; os payloads retornados são validados.
- `login`: POST de login com senha real, GET da sessão retornada e POST de logout. **Três requisições HTTP por login completo**; use fluxos/s para saber logins/s.

## Rampa, saturação e confirmações anteriores

| Limite CPU | Cenário | Fase | Concorrência | req/s | p95 HTTP ms | CPU da cota % | RSS MiB | Erros HTTP | Erros de fluxo | OOM | Critério |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 1 | crud | ramp | 4 | 243.2 | 45.3 | 99.3 | 219.2 | 0 | 0 | não | sim |
| 1 | crud | ramp | 16 | 276.8 | 123.0 | 99.0 | 241.8 | 0 | 0 | não | sim |
| 1 | crud | ramp | 64 | 367.3 | 369.7 | 99.3 | 246.8 | 0 | 0 | não | não |
| 1 | crud | ramp | 128 | 379.1 | 704.4 | 98.9 | 261.5 | 0 | 0 | não | não |
| 1 | crud | confirmation | 16 | 328.7 | 102.2 | 99.6 | 260.7 | 0 | 0 | não | sim |
| 2 | crud | ramp | 4 | 338.8 | 26.1 | 62.9 | 231.0 | 0 | 0 | não | sim |
| 2 | crud | ramp | 16 | 364.1 | 91.0 | 57.9 | 238.4 | 0 | 0 | não | sim |
| 2 | crud | ramp | 64 | 419.0 | 283.0 | 56.1 | 239.1 | 0 | 0 | não | não |
| 2 | crud | ramp | 128 | 441.1 | 580.5 | 56.2 | 259.5 | 0 | 0 | não | não |
| 2 | crud | confirmation | 16 | 361.4 | 93.1 | 55.7 | 243.7 | 0 | 0 | não | sim |

## Limites da conclusão

Foram 75446 requisições medidas, com 0 erros HTTP e 0 fluxos falhos; níveis de sobrecarga ficam registrados, mesmo quando não qualificam. Não se contam respostas rápidas de erro como capacidade utilizável. A confirmação não é uma garantia de produção: são janelas de 65 s em uma VM de hypervisor compartilhado, com base pequena, tráfego HTTP interno sem TLS, sem think time e carga closed-loop sem correção de coordinated omission. Não há conclusão de vazamento ou de estabilidade de horas.

O teste original em disco apresentou latência alta de sincronização neste host, registrada em `artifacts/capacity-loglog/pg-fsync.log`. Este controle usa tmpfs e exclui essa persistência. O CRUD pode atingir o limite de armazenamento/pool/dependências antes do limite de CPU da API. Dois núcleos para um único processo Bun também não significam automaticamente o dobro de capacidade do JavaScript. Não extrapole esses valores para respostas grandes, consultas complexas, S3 ou inferência de IA. Uma mistura de login e CRUD deve ser dimensionada conforme a frequência real de cada fluxo.

Dados brutos, configurações, limites efetivos, CPU throttling, amostras de memória e métricas: artifacts/capacity-loglog. O monitor Docker registra separadamente o consumo dos serviços externos e do gerador. A aplicação original não foi modificada para aumentar artificialmente os números.

## Diagnósticos do SDK por janela

O sampling configurado é 100%, mas descarte por fila cheia é uma condição diferente. Os logs foram recortados pelos horários reais de cada medição. Estes contadores não provam retenção completa no backend.

| CPU | Cenário | Fase | Qualificado HTTP/latência | Spans descartados reportados |
| ---: | --- | --- | --- | ---: |
| 1 | crud | confirmation | sim | 0 |
| 2 | crud | confirmation | sim | 0 |
