# Arquitectura de Laru

Laru es un IDE de alto nivel: el aplicativo se desarrolla desde su documentación viva. La documentación dice qué debe
ser el aplicativo, el código se construye desde ella, los flujos grabados la prueban y Laru mantiene las tres cosas de
acuerdo ([ADR 0006](adr/0006-ide-desde-la-documentacion.md)). Cada paquete sirve a un paso de ese ciclo:
- **Documentar:** `core` y `diagrams`, la documentación con su estándar y sus diagramas.
- **Desarrollar:** la CLI, el servicio y el MCP, que le dan al agente la documentación, su contexto y el procedimiento
  de cada tarea.
- **Probar:** `runtime` y `trace`, los entornos y las pruebas grabadas.
- **Mantener viva la documentación:** `detect` y `core`, el mapa que se lee del código y los hallazgos.

Para quien cambia el código de Laru. Lo que hace cada paquete, qué importa de quién, qué corre en el host, en Docker y
en el navegador, el recorrido de `laru up` y de `laru test`, y dónde se guarda cada dato. Las decisiones detrás están
en [docs/adr/](adr/README.md) y el estándar de calidad en [CONSTRAINTS.md](../CONSTRAINTS.md).

Laru es un monorepo pnpm (`pnpm-workspace.yaml`: `packages/*` y `apps/*`) en TypeScript. Node 24 ejecuta los `.ts`
tal cual, sin compilar ([ADR 0001](adr/0001-typescript-sin-build.md)). La web es lo único que se empaqueta, con Vite.
Ningún paquete se publica: todos llevan `"private": true` y su `exports` apunta a `./src/*.ts`.

## Paquetes y apps

| Ruta | Nombre | De qué se encarga |
|---|---|---|
| `packages/detect` | `@laru/detect` | Los detectores: dado un fichero y su contenido, qué dice del sistema (Java y Spring/Quarkus, Node, `application.properties` y YAML, compose, Dockerfile, Maven, Gradle, OpenAPI, SQL, Prisma, nginx, pubspec, Xcode). Funciones puras sin I/O, para que `core` guarde su salida por hash de blob (`src/index.ts`). Solo depende de `yaml`. |
| `packages/diagrams` | `@laru/diagrams` | Las 27 clases de diagrama (`src/kinds.ts`), su modelo, Mermaid ↔ modelo (`src/model.ts`), el motor que coloca y pinta cada diagrama como SVG y coloca el mapa (`board.ts`) (`src/engine/`: escena, capas, rutas, iconos, pintura plana y en perspectiva), sin librerías, y el estándar de cada clase con su lint (`src/standards.ts`, en inglés; `src/standards-es.ts`, lo que enseña la interfaz). Sin dependencias y sin `node:`: lo usan `core`, la CLI y la web. |
| `packages/trace` | `@laru/trace` | La traza de un run (`src/trace.ts`, Trace v1) y su montaje desde lo capturado (`src/assemble.ts`), el resumen (`summarize.ts`), la cadena de causas (`chain.ts`), el comportamiento aprobado y su deriva (`behavior.ts`), el enmascarado (`mask.ts`), la lectura de correos y SMS (`messages.ts`, `mime.ts`) y el borrador de flujo de una sesión (`draft.ts`). También lo que corre dentro del runner: `flow.ts` (`@laru/flow`, lo que importa un spec), `playwright.config.ts`, `reporter.ts` y `runner-defaults.ts`. Sin dependencias; `@playwright/test` solo lo usan los ficheros del runner. |
| `packages/core` | `@laru/core` | El workspace (`src/workspace.ts`: `laru.yaml`, `laru.lock`, el home), el registro de workspaces (`registry.ts`), los proyectos (`repos.ts`, `folder.ts`), la extracción, que lee cada proyecto con `git ls-tree`/`cat-file` sin tocar la copia de trabajo (`extract.ts`), el mapa (`build.ts`, `graph.ts`), la documentación con su estándar (`src/knowledge/`), los flujos (`flows.ts`: `flow.md` ↔ spec), el impacto de un cambio (`impact.ts`), `context`/`ask`/`path` (`query.ts`) y los ficheros del agente y los hooks de Claude Code (`init.ts`, `hooks.ts`). |
| `packages/runtime` | `@laru/runtime` | Todo lo que toca Docker: los entornos (`env.ts`, `compose.ts`, `up.ts`, `join.ts`), las instantáneas de cada proyecto (`snapshot.ts`), el vault de variables y secretos (`vault.ts`), la admisión por memoria y número de entornos (`admission.ts`), el tap (`tap/`), los runs y su runner (`runs.ts`, `runner/`), las sesiones en vivo (`sessions.ts`), los teléfonos con Maestro (`mobile.ts`), los escenarios (`scenarios.ts`), los exploradores de bases, colas y ficheros (`src/explore/`), la CA local (`tls.ts`) y la limpieza (`disk.ts`, `sweep.ts`). |
| `apps/cli` | `laru` | El comando `laru` (`src/cli.ts`, `src/env-cli.ts`), el servicio local (`src/daemon.ts`: la API HTTP y la web construida) y el servidor MCP por stdio (`src/mcp.ts`). `bin/laru.js` importa `src/main.ts`; `bin/keelson.js` es el nombre de antes del cambio a Laru. |
| `apps/web` | `@laru/web` | La interfaz: React 19 y Vite. `src/api.ts` habla con el servicio; `src/pages/`, `src/components/` y `src/lib/` (la traducción incluida, [ADR 0004](adr/0004-traduccion.md)). `pnpm build` la deja en `apps/web/dist/`. |
| `apps/desktop` | `@laru/desktop` | Electron. Arranca el servicio con `laru open`, o encuentra el que corre, ejecutando la CLI con su propio binario como Node (`ELECTRON_RUN_AS_NODE`, `src/service.ts`), y lo muestra en su ventana. Instala el comando `laru` (`src/cli-install.ts`) y se actualiza (`src/updates.ts`). No importa ningún paquete de Laru. `scripts/pack.ts` construye la app del sistema donde corre. |

## Quién importa a quién

El grafo real de imports entre paquetes, comprobado en el código:

```mermaid
flowchart BT
  detect["@laru/detect"]
  diagrams["@laru/diagrams"]
  trace["@laru/trace"]
  core["@laru/core"]
  runtime["@laru/runtime"]
  tap["packages/runtime/tap"]
  cli["apps/cli"]
  web["apps/web"]
  desktop["apps/desktop"]

  core --> detect
  core --> diagrams
  runtime --> core
  runtime --> trace
  tap -.->|"../../trace/src, excepción E1"| trace
  cli --> core
  cli --> runtime
  cli --> trace
  cli --> diagrams
  web -.->|solo tipos| core
  web -.->|solo tipos| runtime
  web -->|"tipos, y valores de subrutas sin Node"| trace
  web --> diagrams
  desktop -.->|"ejecuta bin/laru.js"| cli
```

- **Hojas:** `detect`, `diagrams` y `trace` no importan ningún paquete de Laru.
- **`core`** importa `@laru/detect` (en `extract.ts`, `impact.ts` y otros) y `@laru/diagrams`. Nunca `runtime`, `trace`
  ni `apps/`. Los `'@laru/flow'` que aparecen en `core/src/flows.ts` son texto de un spec generado, no imports.
- **`runtime`** importa `@laru/core` y `@laru/trace`.
- **El tap** (`packages/runtime/tap/`) es la excepción E1 de CONSTRAINTS.md: importa
  `../../trace/src/mask.ts`, `messages.ts` y `mime.ts` por ruta relativa, porque en su contenedor no hay paquetes
  instalados ([ADR 0002](adr/0002-packages-montado-solo-lectura.md)). De `../src/types.ts` solo importa tipos.
- **La CLI** importa `core`, `runtime`, `trace` y `diagrams`.
- **La web** ([ADR 0003](adr/0003-web-solo-tipos.md)):
  - De `@laru/core` y `@laru/runtime`, solo `import type` y `export type`, en `apps/web/src/api.ts` y
    `apps/web/src/lib/sql.ts`.
  - De la raíz de `@laru/trace`, solo tipos. Valores, de las subrutas `@laru/trace/trace`, `/chain`, `/summarize` y
    `/assemble`, que no importan ningún `node:`. La raíz reexporta `mask.ts` y `mime.ts`, que sí lo hacen.
  - De `@laru/diagrams`, tipos y valores: no usa Node.
- **El escritorio** no importa nada de Laru: ejecuta la CLI.

Dependencias que no son imports, y que una regla de capas no ve:

- `packages/runtime/src/runs.ts` (`startRun`) y `packages/runtime/src/sessions.ts` lanzan
  `apps/cli/bin/laru.js` como proceso aparte: `runtime` necesita la CLI a su lado.
- `apps/cli/src/daemon.ts` sirve `apps/web/dist/` y resuelve `packages/trace` para encontrar el visor de trazas de
  Playwright.
- Los tests cruzan paquetes por ruta relativa: `../../core/test/fixture.ts` y `../../trace/src/flow.ts`.

`pnpm arch` (dependency-cruiser, fase 1 de CONSTRAINTS.md, regla «Arquitectura») comprobará estas capas en CI.

## Qué corre dónde

### En el host

- **La CLI**: un proceso por comando.
- **El servicio** (`laru serve`, o `laru open`, que lo arranca en segundo plano): uno por home y por máquina, en
  `127.0.0.1`, en el 4100 o el siguiente puerto libre. Sirve la API (`/api/w/<id>/…` para cada workspace,
  `/api/workspaces` y `/api/machine` para la máquina), los eventos en vivo (SSE) y `apps/web/dist/`. Su
  `~/.laru/daemon.json` (0600) guarda el pid, el puerto y el token. Lo que protege al servicio está en
  [SECURITY.md](../SECURITY.md).
- **El servidor MCP** (`laru mcp`): un proceso por sesión de agente, por stdio, declarado en el `.mcp.json` del
  workspace.
- **Los procesos en segundo plano**: un run pedido desde la web o el MCP es un `laru -C <workspace> test … --run <id>`
  separado (`startRun` en `runs.ts`), y el navegador de una sesión en vivo, un `laru session browser <id>` que abre el
  Chrome instalado con `playwright-core`.
- **Los teléfonos**: Maestro juega los flujos con `device:` en un simulador de iOS o un emulador de Android de la
  máquina (`mobile.ts`).
- **La app de escritorio**: Electron, una ventana sobre el mismo servicio.

La CLI, el servicio y el MCP llaman a `core` y `runtime` en su propio proceso. Se coordinan con ficheros de bloqueo
en `~/.laru/locks/` (`withLock` de `core`; `machineLock` y `envLock` en `runtime/src/docker.ts`): `machine.lock`
mientras un `up` reclama puertos, subredes y memoria, y uno por entorno y por run.

### En contenedores

Todos llevan las etiquetas de Laru (`LABEL` en `packages/runtime/src/docker.ts`). La limpieza solo toca lo que las
lleva.

- **Los servicios del aplicativo**, del compose de cada proyecto tal como lo reescribe Laru en
  `.laru/envs/<env>/compose.yml`.
- **El tap** (`ks-tap`), uno por entorno: la imagen `node:24-alpine` fijada por digest (`TAP_IMAGE` en
  `runtime/src/compose.ts`) ejecuta `node /ks/packages/runtime/tap/tap.ts /ks/env`. Monta `packages/` en
  `/ks/packages` **en solo lectura** y la carpeta `tap/` del entorno en `/ks/env`. Lleva los alias de cada servicio
  interceptado, reenvía cada intercambio sin cambiarlo y lo apunta, enmascarado, en `traffic.jsonl`. También aplica los
  fallos inyectados, responde por los mocks y atrapa el correo y los SMS.
- **El runner**, uno por grupo de flujos de un run: la imagen `laru/runner:1.64.1-axe4.14.0` (`RUNNER_IMAGE` en
  `runtime/src/runs.ts`), que `ensureRunner()` construye en la máquina desde `packages/runtime/runner/Dockerfile`.
  Lleva Playwright, `@playwright/test`, axe-core (que `flow.ts` pasa por la página tras cada paso de una historia) y
  un `tsconfig.json` que resuelve `@laru/flow` a
  `/ks/packages/trace/src/flow.ts`. `runnerArgs()` lo arranca así:
  - `packages/` en `/ks/packages` y el workspace en `/ks/ws`, los dos en solo lectura;
  - la carpeta de estado (`.laru`) tapada con un `tmpfs`, porque guarda `mask.json`, con cada secreto;
  - solo `out/` con escritura, y el diario del tap en solo lectura;
  - con `-c /ks/packages/trace/src/playwright.config.ts`, cuyo reporter escribe `/ks/out/events.jsonl`.
- **La calibración del vídeo** (`calibrate()` en `runs.ts`) usa el mismo runner con `packages/trace/calibrate/`.

Como el tap y el runner leen `packages/` del checkout, un cambio en su código no reconstruye ninguna imagen:

- Lo de `packages/runtime/tap/` llega al tap en el siguiente `laru up`. `up.ts` lo reinicia si algún fichero de esa
  carpeta es más nuevo que su arranque. Un cambio solo en los ficheros de `trace/src` que importa no lo reinicia.
- Lo de `packages/trace/src/` llega al runner en el siguiente run: su hash entra en la clave de caché de cada flujo
  (`flowKeys`).

### En el navegador

La web, servida por el servicio. Pide `/api/w/<id>/…` con la cookie de sesión y recibe los cambios por SSE.
`pnpm dev` la sirve con Vite en `127.0.0.1:5180` y pasa `/api` al servicio del 4100, o al de `LARU_API`
(`apps/web/vite.config.ts`).

## El recorrido de `laru up`

1. `apps/cli/bin/laru.js` importa `src/main.ts`, que llama a `run()` de `src/cli.ts`. `up` no es de `cli.ts`: pasa a
   `runtimeCommand()` de `src/env-cli.ts`.
2. `sweepOrphans()` quita antes los entornos de runs efímeros que acabaron mal.
3. `up(ws, { env })` de `packages/runtime/src/up.ts`, bajo el bloqueo del entorno, emite una fase tras otra:
   - **snapshot:** cada proyecto, en la ref del entorno (`resolveEnvRef`), se copia con `git archive` a
     `~/.laru/<app>/snapshots/<repo>@<sha7>` (`snapshot.ts`). Con `--worktree`, desde la copia de trabajo.
   - **import:** el compose, tal como lo lee compose (`importCompose`). Los nombres únicos de cada servicio salen del
     mapa (`names.ts`) y un entorno conjunto une los composes de sus miembros (`join.ts`).
   - **values:** el vault (`vault.ts`) busca cada `${VAR}` en sus niveles. Si falta un valor, `up` se para antes de
     crear nada y dice el fichero y la línea.
   - Con el bloqueo de la máquina: los puertos y las subredes que reclama y la admisión (`admission.ts`: `maxEnvs` y
     memoria).
   - **render:** `renderCompose()` (`compose.ts`) escribe `.laru/envs/<env>/compose.yml` con el tap añadido,
     `normalized.json` y, en `tap/`, `routes.json`, `rules.json` y `mask.json`.
   - **pull** y **build:** construye con el builder propio de Laru (`laru`). Si ese builder no puede, construye con el
     de Docker.
   - Después, `docker compose up -d --no-build --remove-orphans`. Los valores viajan en el entorno de ese proceso,
     nunca en la línea de comandos.
   - **ready:** espera a que cada servicio esté sano y reinicia el tap si cambiaron sus rutas o su código.
   - **consumers:** espera a que cada consumidor de Kafka tenga sus particiones.
   - **data:** toma la instantánea «base» de cada base de datos.
4. Cada evento queda en `.laru/envs/<env>/events.jsonl`. La CLI escribe las direcciones de cada servicio y los avisos.
   Sale con 0, o con 1 si el entorno no arrancó.

La web llama a lo mismo con `POST /api/w/<id>/env/up`: `up()` corre dentro del proceso del servicio. El MCP llama a
`up()` desde su tool `env_up`.

## El recorrido de `laru test`

1. `runtimeCommand()` (`apps/cli/src/env-cli.ts`, `case 'test'`) elige los flujos: los que nombras, los que fallaron
   (`--failed`, `failedFlows`) o los que toca tu cambio (`--affected`, `affected()` sobre `core/src/impact.ts`). Sin
   `--env`, toma el entorno más pequeño que corre todos sus proyectos (`runEnv`).
2. `runFlows()` de `packages/runtime/src/runs.ts`:
   - `confirmRun()` pide `--yes` si un escenario va a borrar datos de un entorno persistente.
   - El run recibe un id (`nextId`) y su carpeta, `.laru/runs/<id>/run.json`.
   - Los flujos salen de `listFlows()`: cada `flows/<slug>/flow.md` de `docs/`, con su `<slug>.spec.ts` (navegador) o
     su `<slug>.maestro.yaml` (teléfono).
3. **up:** un entorno propio del run con `--ephemeral`, o el persistente, que solo se levanta si no está listo. Después,
   `ensureRunner()`.
4. **Caché:** un flujo cuyas entradas son las mismas que cuando pasó por última vez queda como `cached` y no se juega
   (`flowKeys`, `passedKeys`).
5. **tests:** reparte los flujos en unidades: grupos sin escenario repartidos entre un máximo de `WORKERS_MAX` runners
   a la vez, los de escenario y los de teléfono. Cada unidad de navegador es un `startRunner()`. Sus valores llegan por
   un `--env-file` 0600 que se borra en cuanto `docker` lo lee. Las de teléfono las juega Maestro en el host.
6. **evidence:**
   - `capture()` lee lo que pasó en la ventana del run: el diario del tap, el SQL, Kafka y los logs, todo enmascarado.
   - El fotograma magenta de cada vídeo da su desfase con la traza.
   - `optimizeVideo()` (`runtime/src/encode.ts`) vuelve a codificar cada vídeo en H.264 (MP4), cada fotograma en su
     instante; se queda el grabado cuando el nuevo no pesa menos, no se decodifica, mueve algún fotograma o el fichero cambió
     mientras tanto. Uno a la vez en cada proceso, sin esperar a los de otro; solo el instante en que el nuevo ocupa su
     sitio y cambia de nombre es uno a la vez en la máquina (`locks/encode.lock`, `putInPlace()`, que también toma la
     subida del vídeo de una pantalla). El run codifica los suyos aquí
     (`encodeRecorded()`), tras leer sus marcadores y antes de `keepEvidence()`: sus eventos ya nombran el fichero que
     queda, así que `trace.json`, `variants.json`, `run.json` y la evidencia compartida lo nombran una sola vez. Son unos
     segundos más dentro del bloqueo del entorno.
   - `assemble()` de `@laru/trace` monta una traza por test.
   - `keepEvidence()` la deja en `.laru/runs/<id>/flows/<slug>/` con el vídeo y las capturas.
7. **destroy:** solo en un run efímero, que borra su entorno.
8. `shareEvidence()` (`core/src/evidence.ts`) copia cada flujo que pasó a `evidence/<flujo>/`. `prune()` recorta los
   runs viejos.
9. La CLI escribe el resumen (`summarize()` de `@laru/trace`) y la ruta de la evidencia. Sale con 0 solo si el run
   pasó.

La web llama a `POST /api/w/<id>/runs/start` y el MCP a `flow_run`. Los dos usan `startRun()`, que escribe `run.json`
y lanza `laru -C <workspace> test … --run <id>` en segundo plano. La página sigue `run.json` y los eventos de esa
carpeta.

## Dónde vive cada dato

### En el workspace, con git (lo comparte el equipo)

| Ruta | Qué guarda |
|---|---|
| `laru.yaml` | El aplicativo y sus proyectos: URL y rama, o `source: folder` (`core/src/workspace.ts`). |
| `laru.lock` | El commit en el que se verificó cada proyecto por última vez. |
| `docs/` | La documentación en piezas. Un flujo es `…/flows/<slug>/flow.md`, con su spec al lado (`core/src/knowledge/store.ts`). |
| `envs/<env>.yaml` | Cada entorno: de qué compose sale, o la URL de una app que ya corre. |
| `vault/vars.yaml`, `vault/secrets.enc` | Las variables por nivel y los secretos cifrados. La clave que los abre nunca va en git. |
| `mocks/`, `support/` | Los mocks de cada entorno y el código que comparten los specs (`@support/*` en el runner). |
| `evidence/<flujo>/` | El último run que pasó de cada flujo: traza, vídeo, capturas y eventos (`core/src/evidence.ts`). |
| `projects/<nombre>/` | La copia de cada proyecto que es una carpeta sin git, sin `.env`, sin lo ignorado y sin ficheros de más de 50 MB. |
| `CLAUDE.md`, `AGENTS.md`, `.mcp.json`, `.claude/` | La guía y los hooks del agente. Laru los reescribe con cada versión (`core/src/init.ts`). |

### En el workspace, fuera de git: `.laru/`

`laru init` añade `.laru/` al `.gitignore` del workspace. En un workspace creado antes del cambio de nombre, la
carpeta es `.keelson/` (`stateDir()` en `core/src/workspace.ts`).

| Ruta | Qué guarda |
|---|---|
| `map.json` | El mapa del sistema (`core/src/graph.ts`). |
| `extract/<repo>.json` | Lo extraído de cada proyecto, por hash de blob. |
| `observed.json` | Las relaciones que vieron los runs, que el mapa marca como observadas (`recordObserved()` en `runtime/src/runs.ts`). |
| `envs/<env>/` | `compose.yml`, `normalized.json`, `events.jsonl` y `tap/`, con `routes.json`, `rules.json`, `mask.json`, `traffic.jsonl` y el buzón en `mail/`. |
| `runs/<id>/` | Cada run: `run.json`, lo que dejó el runner en `out/` y la evidencia de cada flujo en `flows/<slug>/`. `runs/index.jsonl` los lista. |
| `instances/`, `hooks/`, `test-reports/`, `calibrate/`, `vault.lock` | Las instancias de entorno de cada flujo, el estado de los hooks por sesión, los informes de las pruebas propias de cada proyecto, la calibración del vídeo y el bloqueo del vault. |

### En el home de Laru: `~/.laru`

`LARU_HOME` lo cambia. Si no existe `~/.laru` pero sí `~/.keelson`, el home es este último (`laruHome()`). Las
variables que Laru lee con `envOf()` aceptan también su nombre antiguo: `KEELSON_HOME` por `LARU_HOME`.

| Ruta | Qué guarda |
|---|---|
| `workspaces.yaml` | Los workspaces registrados en esta máquina (`core/src/registry.ts`). |
| `config.yaml` | Lo de la máquina (`MachineConfig` en `runtime/src/config.ts`): cuántos entornos a la vez, los runners por run, la retención de la limpieza, el ritmo, el desfase y la calidad del vídeo y si se enmascaran los secretos. |
| `daemon.json`, `daemon.log`, `session` | El servicio en marcha (pid, puerto y token), su log y el secreto de la cookie. Los dos ficheros con secretos, en 0600. |
| `locks/` | `machine.lock`, `registry.lock` y uno por entorno (`env-<clave del workspace>-<env>.lock`). |
| `ca/` | La CA local para los entornos con TLS (`runtime/src/tls.ts`). Su clave nunca se monta en un contenedor. |
| `docker-cleanup.json` | Cuándo limpió Docker por última vez y qué liberó. |
| `<app>/checkouts.yaml` | Dónde está clonado cada proyecto en esta máquina. |
| `<app>/repos/` | Los clones que hace Laru. |
| `<app>/snapshots/<repo>@<sha7>/` | El árbol de cada proyecto en el commit que levanta un entorno. |
| `<app>/shadow/<repo>.git` | El índice git propio de cada proyecto de carpeta (`core/src/folder.ts`). |
| `<app>/vault.key` | La clave del vault cuando no hay llavero del sistema (0600). Si lo hay, la clave vive en él. |
| `<app>/overrides.yaml` | El nivel `personal` del vault: lo de cada persona. |

### En Docker

Las imágenes de cada servicio, `laru/runner:<versión de Playwright>-axe<versión de axe-core>`, la caché del builder `laru`, los volúmenes de cada
entorno y los volúmenes de caché compartidos (`ks-<app>-cache-<volumen>`), que sobreviven a un `laru down` sin
`--caches`.

### La evidencia, en resumen

Un run vive en `.laru/runs/<id>/`, en esta máquina. `prune()` deja los últimos 5 runs de cada flujo y siempre el
último que pasó. El vídeo y las capturas de los demás se borran a los 7 días. El último run que pasó de cada flujo se
copia además a `evidence/<flujo>/`, que va en git. Cuando se clona el workspace, se importa como un run de esa máquina
(`core/src/evidence.ts`).
