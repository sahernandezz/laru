# 0008. Las piezas se llaman como en la industria

- **Estado:** aceptada
- **Fecha:** 2026-11-29 (sobre `ab7e3a8`)

## Contexto

La interfaz en español traducía el nombre de cada tipo de pieza (`apps/web/src/lib/es.ts`, `PIECE`, `PIECES` y
`KIND`). También lo hacía el estándar en el idioma de la documentación (`label` en
`packages/core/src/knowledge/standard.ts`).

Algunos de esos nombres son los que los equipos usan sin traducir, también en español:

| Antes | Lo que dice la industria |
|---|---|
| «Decisión» | ADR |
| «Especificación» | Spec |
| «Forma de trabajo» | working agreement |
| «funcionalidad» | feature |
| «historia» | user story |

Traducidos, quien llega a Laru no reconoce la pieza que ya conoce. Y el agente, que lee la misma guía, los repetía
traducidos.

La [ADR 0007](0007-especificacion-la-pieza-del-cambio.md) llamó «especificación» a la pieza del cambio para no
confundirla con el fichero de prueba de un flujo.

## Decisión

**Una pieza se llama como la llama la industria, en cualquier idioma:**

- un **ADR** (tipo `decision`);
- una **Spec** (tipo `specification`);
- el **working agreement** (tipo `agreement`);
- una **feature** o una **user story** (las clases `feature` y `story` de un módulo);
- un **runbook**: una guía para operar un servicio o un almacén. El motivo de la etapa «Operar» lo dice así, y
  `laru docs scaffold` titula «Runbook de X» las que crea.

**Lo que en español se dice igual que en la industria sigue en español:** contrato, modelo de datos, plan de pruebas,
flujo, escenario, glosario, guía, arquitectura y stack.

**Solo cambian los nombres que se muestran.** Los ids, las carpetas y la numeración se quedan como están (`dec:`,
`decisions/`, `DEC-0001`, `sp:`, `specifications/`), así que ningún workspace necesita migrar.

**El fichero de prueba de un flujo es su «archivo spec»** (`<flujo>.spec.ts`, `<flujo>.maestro.yaml`); la pieza es la
Spec.

**El agente también los usa:** la guía (`packages/core/src/init.ts`) le pide nombrar las piezas así, también al hablar
con la persona.

## Alternativas

- **Todos los tipos en inglés** (Contract, Data model, Test plan, Flow…). Sería lo mismo que los ids, pero la
  interfaz en español diría en inglés lo que los equipos sí dicen en español.
- **Cambiar también los ids y la numeración** (`adr:`, `ADR-0001`, `spec:`). Coincidiría con el nombre, pero obligaría
  a reescribir cada referencia a `dec:` en los workspaces que ya existen.

## Consecuencias

- `apps/web/test/es.test.ts` comprueba los nombres en español: ADR, Spec, working agreement, feature y user story, y
  que contrato, modelo de datos y plan de pruebas siguen en español.
- `packages/core/test/hooks.test.ts` comprueba que la guía del agente los nombra así.
- Un ADR es masculino: sus estados se dicen «Aceptado», «Sustituido» y «Rechazado».
- El id `dec:` y el número `DEC-0001` no coinciden con «ADR». Quien lea un id verá `dec:`; la página y el agente dicen
  ADR.
