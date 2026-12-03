# 0001. TypeScript sin paso de build

- **Estado:** aceptada
- **Fecha:** 2026-10-26 (`94e0a7e`, v0.1.0-beta.1)

## Contexto

Laru se instala desde su repositorio: `git clone`, `pnpm install`, `pnpm build` para la web y
`pnpm --dir apps/cli link --global` (README, «Instalación»). Su código corre en cuatro sitios:

- en el host, como CLI, servicio y servidor MCP;
- dentro de un contenedor `node:24-alpine` sin nada instalado, el tap;
- dentro de la imagen de Playwright, el runner;
- dentro de Electron, la app de escritorio.

Con un paso de compilación habría un `dist/` que mantener al día en cada uno de esos sitios. Los contenedores, que
montan `packages/` ([0002](0002-packages-montado-solo-lectura.md)), tendrían que montar lo compilado y no el código
que se edita. Una traza de error apuntaría a una línea de otro fichero.

## Decisión

Node 24 ejecuta los `.ts` directamente, quitando los tipos (`engines.node: ">=24"` en `package.json`). El
`tsconfig.json` de la raíz lo hace posible y solo comprueba:

- `erasableSyntaxOnly`: solo sintaxis que se borra sin dejar nada. Nada de `enum`, `namespace`, propiedades de
  parámetro en un constructor ni `import x = require()`.
- `verbatimModuleSyntax`: un tipo se importa con `import type`, y así desaparece al ejecutar.
- `allowImportingTsExtensions`: los imports llevan su `.ts` (`'./workspace.ts'`), como los resuelve Node.
- `noEmit`: `tsc` no escribe nada. `pnpm typecheck` es solo una comprobación.

El `exports` de cada paquete apunta a `./src/*.ts`, y `apps/cli/bin/laru.js` importa `../src/main.ts`.

La excepción es la web: Vite la empaqueta (`pnpm build`, a `apps/web/dist/`), porque un navegador no ejecuta
TypeScript ni resuelve los paquetes del monorepo.

## Alternativas

- **`tsc` con salida a `dist/`:** dos árboles por paquete, un `dist/` que montar en los contenedores y source maps
  para leer cada traza de error.
- **Un bundler para la CLI (esbuild, tsup):** otro paso antes de cada ejecución, y el tap y el runner seguirían
  necesitando su propia salida.
- **Un cargador como tsx o ts-node:** una dependencia más en tiempo de ejecución, también dentro de la imagen del tap,
  que hoy es la de Node sin cambios.
- **JavaScript con JSDoc:** sin paso de build, pero los tipos se leen peor y se pierden en los límites entre paquetes.

## Consecuencias

- La CLI, el servicio, el MCP, el tap y el runner ejecutan el mismo fichero que se edita. Un cambio en `packages/`
  llega al tap en el siguiente `laru up` y al runner en el siguiente run, sin reconstruir imágenes.
- Una traza de error señala la línea real del `.ts`.
- Solo vale la sintaxis borrable. Un `enum` falla al cargar el módulo; en su lugar, un `as const` con su tipo
  (`ROLES` en `packages/core/src/workspace.ts`).
- Node no comprueba tipos: un error de tipos no impide ejecutar. Lo para `pnpm typecheck` en `check:fast`,
  `check:task` y `check:full` (CONSTRAINTS.md).
- Laru necesita Node 24 o superior en todas partes, también dentro del contenedor del tap.
- Dentro del runner, Playwright carga los specs y `flow.ts` con su propia transformación, como CommonJS. Eso pone el
  límite que cuenta [0002](0002-packages-montado-solo-lectura.md).
