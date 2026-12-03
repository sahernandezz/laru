# Desarrollar Laru

Para quien cambia el código de Laru, persona o agente. Laru es un IDE de alto nivel: el aplicativo se desarrolla desde
su documentación viva ([ADR 0006](docs/adr/0006-ide-desde-la-documentacion.md)). Un cambio a Laru se juzga por si ayuda a
ir de la documentación al código y de vuelta. Antes de escribir código, lee:

- [CONSTRAINTS.md](CONSTRAINTS.md): el estándar de calidad, con el comando detrás de cada regla;
- [docs/architecture.md](docs/architecture.md): qué hace cada paquete, qué corre dónde y dónde vive cada dato;
- [docs/adr/](docs/adr/README.md): por qué el código tiene la forma que tiene, empezando por qué es Laru (ADR 0006).

Para usar Laru sobre un aplicativo, el sitio es el [README](README.md).

## Preparar el entorno

- **Node 24** o superior (`engines` en `package.json`). Ejecuta los `.ts` sin compilar
  ([ADR 0001](docs/adr/0001-typescript-sin-build.md)).
- **pnpm 10**: el `packageManager` de `package.json` fija `pnpm@10.28.0`, y `corepack enable` lo instala.
- **Git**: Laru lee los proyectos con git, y los tests crean repositorios de verdad.
- **Docker con Compose**: para levantar entornos y para los tests con Docker real (`LARU_E2E`, `LARU_HEAVY`). El resto
  de la suite no lo necesita.
- **Opcional:**
  - Google Chrome, para las sesiones en vivo.
  - Maestro con un simulador de iOS o un emulador de Android, para los flujos de teléfono.
  - El Chromium de Playwright (`pnpm exec playwright install chromium`), para `packages/trace/test/flow-person.test.ts`.
    Sin él, ese test se salta.

```bash
git clone https://github.com/sahernandezz/laru.git
cd laru
pnpm install       # también descarga ffmpeg-static para este sistema
pnpm build         # la web, en apps/web/dist/
pnpm typecheck
pnpm test
```

## Ejecutar Laru desde el código

| Quieres | Comando |
|---|---|
| Un comando de `laru` | `pnpm laru <comando>` (es `node apps/cli/src/main.ts`) |
| `laru` en el PATH, apuntando a este checkout | `pnpm --dir apps/cli link --global` |
| La interfaz | `pnpm start` (es `laru open --browser`) |
| El servicio en primer plano | `pnpm laru serve` |
| La web con recarga en caliente | `pnpm dev`: Vite en `127.0.0.1:5180`, con la API del servicio del 4100 |
| La app de escritorio | `pnpm desktop` |

Prueba siempre en un home y un puerto aparte, nunca en el servicio de la persona:

```bash
LARU_HOME=/tmp/laru-dev pnpm laru serve --port 4110
LARU_API=http://127.0.0.1:4110 pnpm dev
```

Antes de parar o reiniciar un servicio, comprueba que no tiene runs ni sesiones abiertos (`laru runs` en cada
workspace): pararlo los corta.

Cuándo llega cada cambio:

- **`apps/web`:** al momento, con `pnpm dev`. El servicio sirve `apps/web/dist/` después de `pnpm build`.
- **`packages/*` y `apps/cli`:** en el servicio, al reiniciarlo. La CLI los lee en cada comando, y el MCP en cada
  sesión nueva del agente.
- **`packages/runtime/tap/`:** en el siguiente `laru up` del entorno, que reinicia el tap.
- **`packages/trace/src/`:** en el siguiente run, sin reconstruir la imagen del runner.

Todas las formas de arrancar Laru, en macOS, Linux y Windows, están en [docs/arrancar.md](docs/arrancar.md).

## Estructura

```
packages/
  detect/     detectores puros: qué dice cada fichero del sistema
  diagrams/   las clases de diagrama, Mermaid y el dibujo a SVG
  trace/      la traza de un run, el enmascarado y lo que corre en el runner
  core/       workspace, proyectos, extracción, mapa, documentación, flujos, impacto, hooks
  runtime/    Docker: entornos, vault, tap/, runs y runner/, sesiones, escenarios, limpieza
apps/
  cli/        el comando laru, el servicio local (daemon.ts) y el MCP (mcp.ts)
  web/        la interfaz, React y Vite
  desktop/    Electron sobre el mismo servicio
docs/         esta documentación, docs/adr/ y las imágenes del README
```

Las capas son estrictas: `detect`, `diagrams` y `trace` no importan otro paquete de Laru; `core` no importa
`runtime`, `trace` ni `apps/`; `packages/` nunca importa `apps/`. La web toma de `core` y `runtime` solo tipos. A otro
paquete solo se entra por sus `exports`. El grafo y sus excepciones están en
[docs/architecture.md](docs/architecture.md#quién-importa-a-quién).

## Las etapas de calidad

Están en [CONSTRAINTS.md](CONSTRAINTS.md), «Cómo se aplica»:

| Etapa | Cuándo la corres | Presupuesto |
|---|---|---|
| `pnpm check:fast` | después de cada edición | < 5 s |
| `pnpm check:task` | antes de dar una tarea por terminada | < 90 s |
| `pnpm check:full` | la corre CI en cada PR (`.github/workflows/ci.yml`) | sin límite |
| `pnpm check:nightly` | la corre CI cada noche (`.github/workflows/nightly.yml`) | sin límite |

- Una tarea no está terminada mientras `check:task` falle.
- El mínimo bloquea siempre: ninguna supresión nueva, ningún trabajo a medias, ningún test saltado o borrado sin
  motivo, ningún secreto, ningún dato de un cliente real.
- Las cifras de «Medido» son trinquetes: un cambio no puede empeorarlas, y el que mejora una la sube en
  `CONSTRAINTS.md` en ese mismo cambio.
- Si tocas algo que recorre la documentación o el código (los ganchos, `check`, `context`, `map`), corre
  `pnpm bench:scale`: mide cómo crece de 1× a 40×, y con `--check` falla si pasa su presupuesto (el job `scale` de CI).
- Si una regla estorba, se abre una excepción en su tabla de `CONSTRAINTS.md`, con dueño y fecha de caducidad, o se
  discute en su propio cambio. Nunca se rebaja el estándar en el cambio que lo necesitaría para pasar.

## Tests

- **Dónde:** `packages/<paquete>/test/*.test.ts` y `apps/<app>/test/*.test.ts`. `pnpm test` solo recoge ese nivel: un
  test en una subcarpeta no corre.
- **Con qué:** `node:test` y `node:assert/strict`, sin framework. Los tests de `diagrams` usan el `describe`, `it` y
  `expect` mínimos de `packages/diagrams/test/vitest.ts`.
- **Un fichero o un caso:** `node --test packages/core/test/workspace.test.ts`, y `--test-name-pattern="<texto>"` para
  un solo caso.
- **El workspace de prueba compartido:** `makeFixture()` de `packages/core/test/fixture.ts`.
  - Crea un directorio temporal, pone `LARU_HOME` dentro y prepara dos remotos git desnudos: `billing` (Quarkus,
    Postgres, Kafka) y `portal` (Express).
  - `snapshotOf()` dice si una carpeta quedó intacta.
  - Los otros paquetes lo importan por ruta relativa (`../../core/test/fixture.ts`).
  - Los ficheros fijos de cada paquete van en su `test/fixtures/`.
- **Aislados de la máquina:** ningún test depende de `$HOME`, de `/Applications` ni de contenedores ajenos.
  - `LARU_HOME` apunta a un directorio temporal: `makeFixture()` ya lo hace.
  - `LARU_VAULT_KEYSTORE=file` guarda la clave del vault en un fichero 0600 y no en el llavero.
  - `pnpm test` pone `LARU_DOCKER_CLEANUP=0`, porque los Docker falsos de la suite responden una llamada cada vez.
- **Con Docker real:** cada test de Docker decide si corre a partir de `dockerUp`, de `packages/runtime/test/guard.ts`,
  y de su variable:

  ```ts
  const heavy = !dockerUp ? 'Docker is not running' : process.env.LARU_E2E !== '1' ? 'set LARU_E2E=1' : false;
  test('an env of a small app, for real', { skip: heavy }, async (t) => { … });
  ```

  - `guard(workspaceKey(ws))` apunta los contenedores que no son del test, y su `check()`, en `t.after`, comprueba que
    ninguno cambió.
  - `LARU_E2E=1 node --test packages/runtime/test/docker-env.test.ts` corre uno.
  - `LARU_HEAVY=1` es para los de unos 2 GB cada uno (`docker-heavy.test.ts`), que corren solos y nunca junto a un
    entorno en marcha.
  - `LARU_KEEP=1` deja el workspace del test para mirarlo.
  - Un `skip:` que no pase por este gate viola el mínimo de CONSTRAINTS.md.
- **La web:** sus tests (`apps/web/test/`) corren en Node contra `src/lib/`. `i18n.test.ts`, `es.test.ts` y
  `service-es.test.ts` fallan si un texto queda sin traducir ([ADR 0004](docs/adr/0004-traduccion.md)): un texto
  nuevo de la interfaz va con `tr()` y su entrada en `en.ts`.
- **Lo nuevo llega con su test:** cada ruta HTTP y cada tool MCP nueva, con un test que la llama (CONSTRAINTS.md,
  «Superficie probada»).
- **Datos con forma de secreto:** solo en `packages/trace/test/mask.test.ts`.

## El CHANGELOG

[CHANGELOG.md](CHANGELOG.md) sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/), en español, y es para
quien **usa** Laru, no para quien lo desarrolla.

- Lo que cambia entra en `## [Sin publicar]`, bajo `### Añadido`, `### Cambiado`, `### Corregido`, `### Quitado` o
  `### Seguridad`. Las versiones antiguas dicen «Arreglado»; una entrada nueva usa «Corregido».
- Cada entrada empieza por una frase en negrita con lo que nota quien usa Laru. Después, en sus palabras, lo que pasaba
  antes y lo que pasa ahora: la pantalla, el comando o el fichero que toca, no la función interna que cambió.
- Al publicar, `## [Sin publicar]` pasa a `## [0.1.0-beta.N] - AAAA-MM-DD`, y el enlace de comparación de esa versión se
  añade al final del fichero.
- Un cambio que no nota quien usa Laru, como un refactor o un test, no entra.

## Commits

En español, con el estilo de `git log`:

- El asunto lleva un prefijo y dice qué cambia para quien usa Laru:
  - `feat:` lo nuevo;
  - `fix:` un arreglo;
  - `chore:` lo que se quita o se ordena;
  - `docs:` la documentación;
  - `release: vX.Y.Z` la versión, con su etiqueta `vX.Y.Z`.

  Por ejemplo: `fix: una réplica de Postgres en standby ya no hace fallar laru up`.
- El cuerpo cuenta qué pasaba y qué hace ahora, con los nombres que importan. Si el cambio tiene entrada en el
  CHANGELOG, acaba con «Lo que trae está en CHANGELOG.md.».
- Un commit que salta o borra un test dice por qué en su mensaje (CONSTRAINTS.md, «El mínimo»).

## Sin datos de clientes reales

Ningún dato de un cliente real se escribe en ningún sitio: ni en el código, ni en los tests ni sus fixtures, ni en los
ejemplos, la documentación, el CHANGELOG o los mensajes de commit. Eso incluye nombres de empresas, claves de ticket y
repositorios o servicios suyos. Los ejemplos son neutros: `SHOP-123`, `shop-api`, `acme`. Lo comprueba el mínimo de
CONSTRAINTS.md, y antes de cada commit lo revisa quien escribe el diff.
