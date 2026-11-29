# 0007. La especificación es la pieza del cambio

- **Estado:** aceptada; su nombre lo cambia la [0008](0008-nombres-de-la-industria.md)
- **Fecha:** 2026-11-29 (sobre `9bc3015`)

## Contexto

La [ADR 0006](0006-ide-desde-la-documentacion.md) deja por hacer «un estado por pieza que diga si el código y los
flujos ya la cumplen».

Las piezas del estándar (`packages/core/src/knowledge/standard.ts`) dicen lo que el aplicativo **es**. Un módulo de
clase `feature` o `story` ya lleva qué hace, sus casos de uso con el flujo que prueba cada uno, sus interfaces y sus
criterios de aceptación. Ninguna pieza dice lo que **va a cambiar**: en qué piezas, cómo se sabe que está hecho y en
qué punto va.

El procedimiento de código (`packages/core/src/playbooks.ts`) pedía escribir o actualizar las piezas antes que el
código. Pero no había dónde decir de qué cambio se trataba ni cuándo terminaba.

## Decisión

**Una pieza nueva, la especificación (`sp:`),** en la etapa «Diseñar», en el aplicativo o en un módulo. Sus
secciones:

- **Objetivo.**
- **Cambios:** una fila por pieza que crea o cambia (`mod:`, `proc:`, `ctr:`, `dm:`, `dec:`, `conv:`, `arch:`,
  `flow:`, `scn:`, `gls:`) y qué cambia en ella.
- **Criterios de aceptación:** cada uno con el `flow:` que lo prueba.
- **Fuera de alcance.**

**Su estado no lo escribe nadie: lo calcula Laru** desde sus flujos y sus piezas (`specProgress`, en
`packages/core/src/knowledge/coverage.ts`):

- **Sin empezar:** ninguno de sus flujos tiene spec y el código de sus piezas no se ha movido.
- **En construcción:** ya hay algo hecho, pero falta alguna de las condiciones de «hecha».
- **Hecha:** se cumplen las dos condiciones.
  - El flujo de cada criterio pasó en un run posterior al último cambio de la especificación y de ese flujo.
  - Cada pieza que cambia está escrita y no está desactualizada.

**Dónde se ve y quién la usa:**

- `context sp:<id>`, la página de la pieza y la lista de su módulo dicen en qué estado está y qué le falta.
- El procedimiento de código del agente empieza por la especificación y no da el trabajo por terminado hasta que ella
  dice «hecha».

## Alternativas

- **Usar el módulo de clase `story`.** Ya dice qué es una funcionalidad, pero mezclaría lo que el aplicativo es con lo
  que va a cambiar. Al terminar, la historia sobraría o quedaría como una copia del módulo que acaba contradiciéndolo.
- **Llamarla «spec», con prefijo `spec:`.** En Laru un spec ya es el fichero de prueba de un flujo (`flow_scaffold`,
  `<flujo>.spec.ts`, `<flujo>.maestro.yaml`). El agente no sabría cuál de los dos le piden.
- **Un estado escrito a mano** (propuesta, en curso, hecha). Se desactualiza como cualquier texto; el que dan los
  flujos no.

## Consecuencias

- El estándar pasa a tener 25 tipos: 7 contenedores y 18 facetas.
- «Hecha» se mide por la fecha de los ficheros, no por su contenido. Cualquier cambio en la especificación o en su
  flujo, aunque sea una errata o un checkout, obliga a jugar el flujo otra vez.
- La guía del agente la llama especificación, nunca spec.
- De la ADR 0006 sigue pendiente la acción de la interfaz para desarrollar desde una pieza. Esa acción ya tiene una
  pieza natural que entregar al agente: la especificación.
