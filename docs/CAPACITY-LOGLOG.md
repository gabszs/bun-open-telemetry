# Capacidade instrumentada da API Loglog

API real em Bun 1.4.5 Linux, um processo por contêiner, limites de **1 CPU / 1 GiB** e **2 CPUs / 2 GiB**. OTel ativo, sampling de 100%, heap JSC e compatibilidade ligados, métricas a cada 60 s, sem eBPF e sem profiling Bun. Traces/logs chegam a um collector real e são descartados após decodificação; métricas são gravadas para verificar a coleta. Logs usam OTLP+console, sem adicionar logs artificiais por requisição.

PostgreSQL 17, Redis e o serviço real de agentes rodam fora do orçamento da API. PostgreSQL usa volume em disco com fsync/synchronous_commit ligados, pool da API de 10 conexões. O agente é utilizado na exclusão do chat, incluindo sua chamada HTTP de volta à API para verificar propriedade; nenhuma inferência de IA é executada. O gerador de carga também fica fora do limite.

Oito usuários foram cadastrados pela API, com senhas hashadas de verdade. A verificação de email foi marcada diretamente apenas na preparação das fixtures, sem envio de email externo. Login medido sempre valida a senha real via Bun.password.verify. Organizações, sessões e 96 registros iniciais de chat foram criados pelos endpoints reais. Cookies, autorização, isolamento de organização, validação de payload e persistência permanecem ativos. Rate limits foram desligados apenas no laboratório para medir capacidade sem respostas 429.

## Capacidade sustentada observada

Rampa de 15 s por nível, seguida de confirmação de 65 s no melhor candidato. Critério adotado: zero erros de HTTP/contrato, p95 por requisição ≤250 ms e p99 ≤1 s para sessão/CRUD; para login, p95 do endpoint de login ≤2 s e p99 ≤5 s. CPU é uso agregado do cgroup da API; 100% da cota corresponde a todos os núcleos permitidos. RSS e memória do cgroup são picos amostrados a cada 500 ms, não alocações totais. Cada confirmação contém coleta real e positiva de heap.

| Limite | Cenário | Concorrência | HTTP req/s | Fluxos/s | p95 HTTP ms | p95 login ms | CPU núcleos | CPU da cota % | RSS MiB | Cgroup MiB | Critério atendido |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1 CPU / 1 GiB | session | 64 | 651.0 | 651.0 | 173.3 | — | 1.00 | 99.7 | 255.7 | 211.0 | sim |
| 1 CPU / 1 GiB | crud | 8 | 131.6 | 18.7 | 89.2 | — | 0.49 | 48.8 | 234.5 | 189.6 | não |
| 1 CPU / 1 GiB | login | 2 | 14.4 | 4.8 | 470.9 | 532.2 | 1.00 | 99.8 | 343.0 | 298.2 | sim |
| 2 CPU / 2 GiB | session | 64 | 773.9 | 773.9 | 129.6 | — | 1.13 | 56.4 | 280.7 | 236.4 | sim |
| 2 CPU / 2 GiB | crud | 8 | 121.0 | 17.2 | 111.7 | — | 0.48 | 24.1 | 220.7 | 175.4 | não |
| 2 CPU / 2 GiB | login | 2 | 28.7 | 9.6 | 226.3 | 284.4 | 1.98 | 99.0 | 325.6 | 280.7 | sim |

## O que cada fluxo faz

- `session`: 80% GET da sessão autenticada e 20% GET de perfil protegido, passando por Better Auth, Redis e PostgreSQL. Um fluxo é uma requisição HTTP.
- `crud`: GET da sessão, POST de chat, GET, PATCH, GET de confirmação, QUERY paginada e DELETE. **Sete requisições HTTP por fluxo CRUD**, além das chamadas internas reais do agente. O update é relido para verificar persistência; os payloads retornados são validados.
- `login`: POST de login com senha real, GET da sessão retornada e POST de logout. **Três requisições HTTP por login completo**; use fluxos/s para saber logins/s.

## Rampa, saturação e confirmações anteriores

| Limite CPU | Cenário | Fase | Concorrência | req/s | p95 HTTP ms | CPU da cota % | RSS MiB | Erros HTTP | Erros de fluxo | OOM | Critério |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 1 | session | ramp | 4 | 564.4 | 17.9 | 98.8 | 222.4 | 0 | 0 | não | sim |
| 1 | session | ramp | 16 | 665.5 | 47.2 | 99.2 | 230.3 | 0 | 0 | não | sim |
| 1 | session | ramp | 64 | 684.4 | 159.4 | 99.2 | 247.0 | 0 | 0 | não | sim |
| 1 | session | ramp | 256 | 615.5 | 618.9 | 99.3 | 310.4 | 0 | 0 | não | não |
| 1 | session | confirmation | 64 | 651.0 | 173.3 | 99.7 | 255.7 | 0 | 0 | não | sim |
| 1 | crud | ramp | 4 | 114.0 | 32.9 | 38.8 | 215.7 | 0 | 0 | não | sim |
| 1 | crud | ramp | 16 | 183.0 | 197.9 | 62.8 | 241.8 | 0 | 0 | não | sim |
| 1 | crud | ramp | 64 | 260.4 | 552.5 | 84.4 | 242.5 | 0 | 0 | não | não |
| 1 | crud | ramp | 128 | 209.1 | 1017.8 | 59.6 | 254.1 | 0 | 0 | não | não |
| 1 | crud | confirmation | 16 | 175.2 | 174.2 | 59.6 | 242.1 | 2 | 2 | não | não |
| 1 | login | ramp | 1 | 14.4 | 225.7 | 99.1 | 290.0 | 0 | 0 | não | sim |
| 1 | login | ramp | 2 | 14.7 | 435.7 | 99.3 | 332.3 | 0 | 0 | não | sim |
| 1 | login | ramp | 4 | 14.7 | 1013.7 | 99.1 | 333.3 | 0 | 0 | não | sim |
| 1 | login | ramp | 8 | 13.0 | 1976.0 | 64.1 | 332.9 | 0 | 0 | não | não |
| 1 | login | confirmation | 2 | 14.4 | 470.9 | 99.8 | 343.0 | 0 | 0 | não | sim |
| 2 | session | ramp | 4 | 699.8 | 10.7 | 60.8 | 232.7 | 0 | 0 | não | sim |
| 2 | session | ramp | 16 | 722.5 | 40.6 | 55.0 | 221.9 | 0 | 0 | não | sim |
| 2 | session | ramp | 64 | 815.6 | 116.3 | 56.0 | 227.9 | 0 | 0 | não | sim |
| 2 | session | ramp | 256 | 738.1 | 476.6 | 61.2 | 321.3 | 0 | 0 | não | não |
| 2 | session | confirmation | 64 | 773.9 | 129.6 | 56.4 | 280.7 | 0 | 0 | não | sim |
| 2 | crud | ramp | 4 | 262.1 | 35.7 | 46.0 | 226.5 | 0 | 0 | não | sim |
| 2 | crud | ramp | 16 | 90.3 | 185.8 | 16.6 | 231.5 | 11 | 11 | não | não |
| 2 | crud | ramp | 64 | 217.7 | 396.9 | 34.2 | 233.9 | 0 | 0 | não | não |
| 2 | crud | ramp | 128 | 144.7 | 1844.4 | 22.2 | 239.6 | 21 | 21 | não | não |
| 2 | crud | confirmation | 4 | 134.0 | 84.1 | 22.8 | 228.8 | 2 | 2 | não | não |
| 2 | login | ramp | 1 | 15.2 | 195.9 | 50.9 | 266.4 | 0 | 0 | não | sim |
| 2 | login | ramp | 2 | 31.0 | 193.7 | 98.5 | 320.6 | 0 | 0 | não | sim |
| 2 | login | ramp | 4 | 29.2 | 501.1 | 99.0 | 323.9 | 0 | 0 | não | sim |
| 2 | login | ramp | 8 | 30.7 | 804.8 | 98.8 | 336.1 | 0 | 0 | não | sim |
| 2 | login | confirmation | 2 | 28.7 | 226.3 | 99.0 | 325.6 | 0 | 0 | não | sim |
| 1 | crud | confirmation | 8 | 131.6 | 89.2 | 48.8 | 234.5 | 8 | 8 | não | não |
| 2 | crud | confirmation | 8 | 121.0 | 111.7 | 24.1 | 220.7 | 8 | 8 | não | não |

## Limites da conclusão

Foram 245262 requisições medidas, com 52 erros HTTP e 52 fluxos falhos; níveis de sobrecarga ficam registrados, mesmo quando não qualificam. Não se contam respostas rápidas de erro como capacidade utilizável. A confirmação não é uma garantia de produção: são janelas de 65 s em uma VM de hypervisor compartilhado, com base pequena, tráfego HTTP interno sem TLS, sem think time e carga closed-loop sem correção de coordinated omission. Não há conclusão de vazamento ou de estabilidade de horas.

O PostgreSQL apresentou latência alta de sincronização do disco neste host, registrada em pg-fsync.log. O CRUD pode atingir o limite de armazenamento/pool/dependências antes do limite de CPU da API. Dois núcleos para um único processo Bun também não significam automaticamente o dobro de capacidade do JavaScript. Não extrapole esses valores para respostas grandes, consultas complexas, S3 ou inferência de IA. Uma mistura de login e CRUD deve ser dimensionada conforme a frequência real de cada fluxo.

Dados brutos, configurações, limites efetivos, CPU throttling, amostras de memória e métricas: artifacts/capacity-loglog. O monitor Docker registra separadamente o consumo dos serviços externos e do gerador. A aplicação original não foi modificada para aumentar artificialmente os números.

## Diagnósticos do SDK por janela

O sampling configurado é 100%, mas descarte por fila cheia é uma condição diferente. Os logs foram recortados pelos horários reais de cada medição. Estes contadores não provam retenção completa no backend.

| CPU | Cenário | Fase | Qualificado HTTP/latência | Spans descartados reportados |
| ---: | --- | --- | --- | ---: |
| 1 | session | ramp | não | 637 |
| 1 | session | confirmation | sim | 0 |
| 1 | crud | confirmation | não | 0 |
| 1 | login | confirmation | sim | 0 |
| 2 | session | ramp | não | 395 |
| 2 | session | confirmation | sim | 0 |
| 2 | crud | confirmation | não | 0 |
| 2 | login | confirmation | sim | 0 |
| 1 | crud | confirmation | não | 0 |
| 2 | crud | confirmation | não | 0 |
