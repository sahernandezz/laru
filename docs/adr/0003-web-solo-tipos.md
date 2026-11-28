# 0003. La web solo importa tipos del servidor

- **Estado:** aceptada
- **Fecha:** 2026-10-26 (`94e0a7e`, v0.1.0-beta.1)

## Contexto

La web (`apps/web`) es un paquete de Vite para el navegador. `@laru/core` y `@laru/runtime` usan `node:fs`,
`node:child_process`, git y Docker, y nada de eso corre en un navegador. Sus tipos, en cambio, son el contrato de la
API: `Trace`, `RunInfo`, `EnvStatus`, `SystemMap`, `FlowSpec` y los demás. Copiarlos a la web los haría divergir en el
primer cambio.

## Decisión

- De `@laru/core` y `@laru/runtime` la web importa **solo tipos**, con `import type` y `export type`
  (`apps/web/src/api.ts`, `apps/web/src/lib/sql.ts`). `verbatimModuleSyntax` los borra del paquete final.
- De `@laru/trace`, la raíz solo para tipos. Los valores vienen de subrutas que no importan ningún `node:`, declaradas
  en el `exports` de `packages/trace/package.json`: `./trace`, `./chain`, `./summarize`, `./assemble` y `./behavior`.
  La raíz no vale para valores porque reexporta `mask.ts` y `mime.ts`, que usan `node:`.
- `@laru/diagrams` se usa entero, tipos y valores, porque no tiene Node.
- Los paquetes del servidor son `devDependencies` de la web: solo los necesita para comprobar tipos y empaquetar.
- La lógica que la web necesita del servidor vive en un paquete o subruta sin Node. Por ejemplo, la lista de clases de
  diagrama está en `packages/diagrams/src/kinds.ts` y no en `core`, porque la web no puede importar `core`.
- La web habla con el servicio solo por HTTP (`/api/w/<id>/…`) y SSE.

## Alternativas

- **Copiar los tipos a la web:** dos definiciones que divergen.
- **Generar los tipos desde un OpenAPI:** otra fuente de verdad y otro paso que mantener.
- **Un paquete `@laru/types` aparte:** saca cada tipo de junto al código que lo produce.
- **Importar valores y simular Node en Vite:** el paquete final llevaría código que en el navegador no puede correr.

## Consecuencias

- Cada tipo tiene una sola definición, y el paquete de la web no lleva código del servidor.
- Para dar un valor a la web, se mueve a un módulo sin Node. Si es de `trace`, se añade su subruta al `exports` de
  `packages/trace/package.json`; si es de diagramas, va a `diagrams`.
- TypeScript no impide un import de valor desde `@laru/core`. La regla «Arquitectura» de CONSTRAINTS.md lo hará
  comprobar con `pnpm arch` (dependency-cruiser), en la fase 1. Hasta entonces lo revisa quien lee el diff.
- Los tests de la web (`apps/web/test/`) corren en Node y sí pueden importar valores de los paquetes del servidor:
  la regla es del paquete del navegador, no de sus tests.
