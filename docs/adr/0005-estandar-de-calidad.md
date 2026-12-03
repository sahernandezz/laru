# 0005. El estándar de calidad, con trinquetes

- **Estado:** aceptada
- **Fecha:** 2026-11-27 (`CONSTRAINTS.md`, medido sobre `5817f48`)

## Contexto

Laru lo desarrollan a la vez una persona y varios agentes. Hasta este cambio el listón no estaba escrito. El
`package.json` solo tenía `pnpm test` y `pnpm typecheck`, sin lint, sin formato, sin umbral de cobertura y sin regla de
capas.

La medida sobre `5817f48` da: 87 `any` explícitos en `src`, 323 funciones con complejidad mayor de 15, 5 ciclos entre
ficheros, 3.249 errores con `noUncheckedIndexedAccess`, 9 de 64 tools MCP con un test que las llama y 0 de 31 pantallas
con smoke e2e.

Un agente con prisa puede llegar a verde rebajando una comprobación: una supresión, un test saltado o un umbral más
bajo. Nada lo impedía.

## Decisión

`CONSTRAINTS.md` es el contrato: qué significa «listo para entregar» y el comando detrás de cada regla.

- **Cuatro etapas, con su presupuesto:** `check:fast` tras cada edición (menos de 5 s), `check:task` al dar una tarea
  por terminada (menos de 90 s), `check:full` en CI en cada PR y `check:nightly` con Docker real y mutación.
- **El mínimo bloquea siempre**, sobre el diff contra `main`: ninguna supresión nueva, ningún trabajo a medias, ningún
  test saltado o borrado sin motivo, ningún secreto, ningún dato de un cliente real. Lo comprueba
  `node scripts/floor-guard.ts --base origin/main`.
- **Trinquetes:** las cifras medidas hoy son el suelo. Un cambio no puede empeorar ninguna. El que la mejora la sube en
  `CONSTRAINTS.md` en el mismo cambio, con 0,5 puntos de tolerancia en las coberturas.
- **Plazo:** lint, formato, cobertura, seguridad y arquitectura avisan hasta el 2026-12-11 y bloquean desde entonces.
  El mínimo y los tipos bloquean desde ya.
- **Excepciones:** solo en su tabla, con id, regla, sitio, motivo, dueño y fecha de caducidad. Nunca una supresión
  suelta en el código.
- `CONSTRAINTS.md` no se rebaja en el mismo cambio que lo necesitaría para pasar.
- Al menos tres comprobaciones no las decide el propio código de Laru: `pnpm audit` y osv-scanner, gitleaks y Semgrep.

## Alternativas

- **Arreglar todo antes de exigir nada:** semanas sin poder entregar, con miles de errores de
  `noUncheckedIndexedAccess`.
- **Objetivos sin suelo:** una cifra que solo se apunta baja en silencio.
- **Bloquear todo desde el primer día:** lo que ya existe frenaría cada cambio.
- **Solo comprobaciones en CI, sin documento:** quien escribe código no conoce la regla hasta que falla.

## Consecuencias

- Cada regla tiene su comando, y el listón solo sube.
- Quien mejora una cifra edita `CONSTRAINTS.md` en ese mismo cambio.
- Varias reglas son de la fase 1: `scripts/floor-guard.ts`, `pnpm lint`, `pnpm format:check`, `pnpm arch` y la
  cobertura de las líneas nuevas. Hasta que existan, las revisa quien lee el diff.
- Las excepciones caducan. E1, E2 y E3 vencen el 2027-02-25: ese día se renuevan con su motivo o se arregla el
  código.
- Las comprobaciones que dependen de Docker real (`LARU_E2E`, `LARU_HEAVY`) van a `check:nightly` y nunca bloquean
  un PR.
