# Guia para agentes de IA — OpenTelemetry para Bun

Leia este guia ao modificar este repositório ou integrar suas instrumentações em uma
aplicação Bun. Comece pelo [README](../README.md) e confirme o código instalado antes
de gerar configurações. Este arquivo fica em `.github/` para manter apenas o README
na raiz; ferramentas que descobrem somente `AGENTS.md` na raiz precisam recebê-lo
explicitamente no contexto.

## Regras do projeto

- Use APIs nativas do Bun e valide entradas externas com Zod.
- Nunca use `any`, `as any`, `as unknown`, conversões duplas ou `z.any()`.
- Preserve os resultados brutos dos benchmarks. Arquive execuções anteriores antes de repetir medições.
- Nunca apresente dados de profiler indisponíveis como medidos, nem substitua métricas indisponíveis por zeros inventados.
- Preserve os contratos das APIs instrumentadas: retornos, rejeições, transações, streams e comportamento ao desabilitar a instrumentação.
- Evite SDKs e wrappers duplicados no mesmo processo. Instrumente antes de criar clientes ou salvar referências às funções nativas.

## Mapa do repositório

| Caminho | O que consultar |
| --- | --- |
| `packages/telemetry/src/index.ts` | `createTelemetry`, `startTelemetry` e seleção das instrumentações |
| `packages/telemetry/src/env.ts` | Schema Zod, tipos, opções e defaults efetivos |
| `packages/bun-instrumentation-*/src/index.ts` | Exports públicos das instrumentações |
| `packages/bun-instrumentation-*/src/types.ts` | Opções e hooks tipados |
| `apps/server/src/otel.ts` | Bootstrap da aplicação de referência |
| `apps/server/src/index.ts` | Middleware HTTP, contexto e spans SERVER |
| `apps/server/src/repository.ts` | Clientes nativos usados pela aplicação |
| `packages/telemetry/test/` | Testes de configuração, exporters, caches e runtime |
| `test/` | Contratos e integração com serviços reais |
| `test/benchmark/` | Laboratório de carga e profiling, separado dos testes funcionais |
| `docs/` | Relatórios e evidências documentadas |
| `artifacts/` | Resultados brutos locais; não são substituídos pelos relatórios |

## Antes de instrumentar outra aplicação

1. Identifique os entry points e comandos de inicialização de cada processo: API, workers e tarefas.
2. Confira a versão do Bun, os clientes realmente usados e a existência de um SDK OpenTelemetry ou preload anterior.
3. Identifique o transporte OTLP, endpoints, autenticação e sinais necessários a partir da configuração da aplicação. Mantenha segredos fora do código e dos relatórios.
4. Use o agregador público com seu NodeSDK ou integre as classes ao SDK já existente.
5. Confira os manifests e a versão no npm. Os seis pacotes públicos usam `@bun-open-telemetry/*`; `@otel-bun/telemetry` é privado e não deve ser publicado.

O laboratório fixa Bun 1.4.5 em Linux x86_64; consulte `package.json` e `bun.lock`
para o conjunto de versões do projeto. Outras versões e plataformas precisam de
validação. Instrumentações de clientes Node não implicam cobertura das APIs nativas do Bun.

### Usar os pacotes públicos

```sh
bun add @bun-open-telemetry/auto-instrumentations @opentelemetry/api @opentelemetry/sdk-node
```

```ts
// otel.ts: executar com bun --preload ./otel.ts ./server.ts
import { NodeSDK } from "@opentelemetry/sdk-node";
import { getBunAutoInstrumentations } from "@bun-open-telemetry/auto-instrumentations";

const sdk = new NodeSDK({
    instrumentations: [getBunAutoInstrumentations({
        "@bun-open-telemetry/instrumentation-redis": { captureStatement: false },
    })],
});
sdk.start();
// Integrar await sdk.shutdown() ao encerramento da aplicação.
```

O agregador exporta também o tipo `BunAutoInstrumentationsConfig`. Use nomes completos
dos pacotes como chaves. Todas as cinco instrumentações vêm habilitadas;
`enabled: false` omite a instrumentação correspondente. O agregador não cria SDK,
exporters ou handlers de sinais e não lê os flags customizados do laboratório.
Os pacotes individuais também podem ser instalados separadamente.
Veja o [guia do agregador](../packages/auto-instrumentations/README.md).

### Bootstrap privado do laboratório

O exemplo abaixo é interno a este workspace. Não instrua consumidores npm a instalar
`@otel-bun/telemetry`. Ao modificar esse bootstrap, preserve `private: true` no manifest.

Crie um módulo sem imports de clientes ou do servidor da aplicação:

```ts
// src/otel.ts
import { startTelemetry } from "@otel-bun/telemetry";
import { telemetryEnvSchema } from "@otel-bun/telemetry/env";

const settings = telemetryEnvSchema("my-service").parse(process.env);
export const sdk = startTelemetry(settings);
```

Inicialize cada processo com esse módulo preloaded:

```sh
bun --preload ./src/otel.ts ./src/index.ts
```

O preload deve ocorrer antes de qualquer módulo que construa `Bun.SQL`,
`Bun.RedisClient`, `Bun.S3Client` ou capture uma referência a `fetch`.
`startTelemetry` inicia o SDK e instala handlers de encerramento. Quando a aplicação
já gerencia sinais e encerramento, use `createTelemetry(settings)`, chame `sdk.start()`
e integre `await sdk.shutdown()` ao ciclo existente. Nesse modo, a coleta de host
precisa ser conectada explicitamente; veja `apps/server/src/otel.ts`.

Se já houver um `NodeSDK`, adicione apenas as classes necessárias à lista existente
de `instrumentations`, antes de iniciar esse SDK. As classes individuais recebem
configuração pelo construtor; as variáveis específicas deste workspace são traduzidas
pelo pacote `telemetry`, não automaticamente por cada classe.

### Selecionar as instrumentações

| API / necessidade | Classe | Referência |
| --- | --- | --- |
| `Bun.SQL`, PostgreSQL | `BunPgInstrumentation` | [PostgreSQL](../packages/bun-instrumentation-pg/README.md) |
| `Bun.RedisClient` | `BunRedisInstrumentation` | [Redis](../packages/bun-instrumentation-redis/README.md) |
| `Bun.S3Client` | `BunS3Instrumentation` | [S3](../packages/bun-instrumentation-s3/README.md) |
| `globalThis.fetch` | `BunFetchInstrumentation` | [Fetch](../packages/bun-instrumentation-fetch/README.md) |
| Heap JSC, CPU, memória e event loop | `BunRuntimeInstrumentation` | [Runtime](../packages/bun-instrumentation-runtime/README.md) |

### Configuração inicial

Exemplo para uma aplicação fora do Docker, com collector HTTP local:

```env
OTEL_SERVICE_NAME=my-service
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
OTEL_TRACES_EXPORTER=otlp
OTEL_METRICS_EXPORTER=otlp
OTEL_LOGS_EXPORTER=otlp
OTEL_METRIC_EXPORT_INTERVAL=60000
```

Use o endereço acessível pelo processo. No Compose, `localhost` aponta para o próprio
container; o laboratório usa o serviço `collector`. O endpoint HTTP geral recebe os
sufixos `/v1/traces`, `/v1/metrics` e `/v1/logs`; endpoints específicos de sinal são URLs completas.

O default de logs do workspace é `otlp,console`; o exemplo seleciona somente OTLP.
Exporters aceitam `otlp`, `console`, `otlp,console` ou `none`. As instrumentações
`PG`, `REDIS`, `S3`, `FETCH`, `HTTP`, `RUNTIME` e `HOST` vêm habilitadas; use
`OTEL_INSTRUMENTATION_<NAME>_ENABLED=false` para desabilitar uma delas.
`OTEL_SDK_DISABLED=true` desabilita a instrumentação. Métricas `none` também pula
as coletas de runtime e host. Reinicie o processo após alterar as variáveis.
Consulte o schema e o [guia completo](../packages/telemetry/README.md) para os demais controles.

## Instrumentação HTTP, contexto e logs

- `HttpInstrumentation` do Node não cria automaticamente spans de entrada para `Bun.serve`. Adapte o middleware de `apps/server/src/index.ts` ao framework usado.
- Extraia o contexto W3C dos headers de entrada com `propagation.extract` e crie um span `SpanKind.SERVER` dentro desse contexto. Execute o handler com o span ativo para que SQL, Redis, S3 e fetch sejam filhos da requisição.
- Use método e template da rota nos nomes e em `http.route`. Evite IDs, URLs completas e valores de usuário nos nomes de spans ou labels de métricas.
- Registre status HTTP e exceções e finalize spans em `finally`, preservando a resposta e o tratamento de erros da aplicação. Exclua health checks e endpoints de controle conforme a necessidade.
- O wrapper de fetch propaga contexto, mas seu span termina ao receber os headers; a leitura posterior do corpo não está incluída nessa duração.
- `console.log` e `console.error` não se tornam registros OTLP automaticamente. Emita logs pela API OpenTelemetry usada pelo SDK instalado; confira os imports e exemplos do servidor.
- O flag de Better Auth só tem efeito quando a aplicação o conecta a `experimental.instrumentation.enabled`; ele não aplica um patch automático à biblioteca.

## Dados sensíveis e custo de coleta

SQL, argumentos Redis, chaves S3 e URLs podem conter dados de aplicação. Avalie os
campos capturados antes de habilitar a exportação. Use os limites de statements e
`OTEL_INSTRUMENTATION_FETCH_SENSITIVE_QUERY_PARAMS` para redactions adicionais.
Para omitir os detalhes Redis, desabilite tanto
`OTEL_INSTRUMENTATION_REDIS_CAPTURE_STATEMENT` quanto
`OTEL_INSTRUMENTATION_REDIS_CAPTURE_LUA_SCRIPT`.

Heap JSC e heap spaces compartilham um censo real por coleta. Para evitar esse censo,
desabilite tanto `OTEL_INSTRUMENTATION_RUNTIME_COLLECT_JSC_HEAP` quanto
`OTEL_INSTRUMENTATION_RUNTIME_COLLECT_HEAP_SPACES`. A série `old_space` representa
compatibilidade com o snapshot JSC; não demonstra gerações V8. Escolha o intervalo
de métricas e sampling conforme a aplicação e meça o custo com a configuração real.

## Verificar uma integração

1. Inicie com o preload e confirme que operações reais geram spans e métricas recebidos pelo collector. Um processo iniciado sem erro não comprova entrega OTLP.
2. Execute uma requisição com contexto W3C conhecido e confira o span SERVER, seus filhos nativos e a propagação para o upstream.
3. Verifique sucesso e falhas reais, status, exceções e correlação. Confirme os contratos de queries, transações, streams e respostas.
4. Desabilite o SDK e cada wrapper relevante e confira o comportamento original. Evite duplicação de spans ao reiniciar ou registrar instrumentações.
5. Confirme flush no encerramento e registre quais sinais foram observados, com ambiente e limitações.

Para mudanças neste repositório, execute a partir da raiz:

```sh
bun install --frozen-lockfile
bun run typecheck
bun run lint:check
bun run test:unit
```

Para integração, suba os serviços reais com `docker compose up -d --build` e execute
`docker compose run --rm test`. Os testes de integração dependem de PostgreSQL, Redis,
S3, upstream HTTP e collector. Consulte [validação](../docs/VALIDATION.md) para evidências
anteriores e o [laboratório](../test/benchmark/README.md) para medir desempenho.

Ao entregar uma mudança, descreva a configuração aplicada, os arquivos alterados,
os testes executados e as limitações observadas. Separe resultados medidos de hipóteses;
benchmarks anteriores não garantem o overhead da aplicação integrada.
