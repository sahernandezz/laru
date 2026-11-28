# 0002. El tap y el runner montan `packages/` en solo lectura

- **Estado:** aceptada
- **Fecha:** 2026-10-26 (`94e0a7e`, v0.1.0-beta.1)

## Contexto

Dos piezas de Laru corren en Docker, en la red de un entorno y junto a los servicios del aplicativo:

- el tap, uno por entorno, que reenvía y apunta cada intercambio;
- el runner, que juega los flujos con Playwright.

Las dos necesitan código que también usa el host. El tap enmascara con `trace/src/mask.ts` y lee correos con
`messages.ts` y `mime.ts`. El runner necesita el fixture que importa un spec (`@laru/flow`, `trace/src/flow.ts`), su
configuración y su reporter.

Ningún paquete de Laru se publica (`"private": true` en todos). Ese código tiene que llegar a los contenedores sin un
registro de paquetes.

## Decisión

Los contenedores ejecutan el código del checkout de Laru, montado: `packages/` en `/ks/packages:ro`.

- **El tap:** el servicio `ks-tap` que añade `renderCompose()` (`packages/runtime/src/compose.ts`). Usa la imagen
  `node:24-alpine` fijada por digest y ejecuta `node /ks/packages/runtime/tap/tap.ts /ks/env`. Solo usa la biblioteca
  estándar y imports relativos.
- **El runner:** `runnerArgs()` (`packages/runtime/src/runs.ts`) lo arranca con `packages/` y el workspace en solo
  lectura, y la carpeta de estado tapada con un `tmpfs`. Su imagen, `laru/runner:1.64.1`
  (`packages/runtime/runner/Dockerfile`), solo lleva Playwright y `@playwright/test`. Su `tsconfig.json` resuelve
  `@laru/flow` y el antiguo `@keelson/flow` a `/ks/packages/trace/src/flow.ts`.

Va en solo lectura porque en esos contenedores corre lo que no es de Laru: los specs del workspace y el tráfico del
aplicativo. Nada de eso puede reescribir el código de Laru que lo vigila.

## Alternativas

- **Publicar los paquetes e instalarlos en la imagen:** un registro, una versión por cambio y otra cosa que mantener
  igual entre el host y el contenedor.
- **Copiar el código de Laru dentro de las imágenes:** cada cambio reconstruye la imagen, y la imagen queda atada a
  una versión de Laru.
- **Empaquetar el tap en un solo `.js`:** un paso de build, en contra de [0001](0001-typescript-sin-build.md).
- **Correr el tap en el host:** el tap tiene que tener los alias de los servicios en la red del entorno para que cada
  llamada pase por él.

## Consecuencias

- El contenedor ejecuta el mismo código que el host. Un cambio no reconstruye ninguna imagen:
  - `up.ts` reinicia el tap si algún fichero de `packages/runtime/tap/` es más nuevo que su arranque. Un cambio solo
    en los ficheros de `trace/src` que importa no lo reinicia.
  - El hash de `packages/trace/src` entra en la clave de caché de cada flujo (`flowKeys`): un cambio ahí vuelve a
    jugar los flujos.
- Dentro de los contenedores no hay `node_modules` de Laru ni resolución de paquetes:
  - El tap importa `../../trace/src/mask.ts`, `messages.ts` y `mime.ts` por ruta relativa. Es la **excepción E1** de
    CONSTRAINTS.md («a otro paquete solo por sus `exports`»), con dueño y fecha.
  - Lo que el tap toma de `../src/types.ts` va como `import type`: se borra al ejecutar y no arrastra `@laru/trace`.
- **`flow.ts` no importa nada de su paquete.** En el runner un spec carga `flow.ts` como CommonJS, y Node rechaza un
  `.ts` hermano de un paquete `"type": "module"`. Con un solo import hermano no arrancaría ningún flujo. Por eso
  `flow.ts` solo importa `node:*` y `@playwright/test`, y copia `hitOf` y `consoleLevel` de `hits.ts`. Es la
  **excepción E2** de CONSTRAINTS.md. Dos tests la vigilan:
  - `packages/trace/test/flow-loads.test.ts` falla si `flow.ts` importa algo más.
  - `packages/runtime/test/urlenv.test.ts` compara las dos copias de `hitOf`.
- El runner trata el workspace como código ajeno. `.laru/` (o `.keelson/`) queda tapada porque guarda `mask.json`,
  con cada secreto del entorno. Los valores le llegan por un `--env-file` 0600 que se borra en cuanto `docker` lo lee
  (`startRunner()`).
