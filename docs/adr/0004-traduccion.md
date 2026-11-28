# 0004. Cómo se traduce

- **Estado:** aceptada
- **Fecha:** 2026-11-16 (`de21287`, v0.1.0-beta.19, que trajo la interfaz en inglés). La traducción de los mensajes
  del servicio llegó en 0.1.0-beta.23 (`ee40df6`, 2026-11-23).

## Contexto

En Laru conviven varios idiomas:

- En inglés: el código, sus comentarios, la CLI, el servidor MCP, los mensajes del servicio y las guías que Laru
  escribe en cada workspace (`CLAUDE.md`, `AGENTS.md`).
- En español: el README, el CHANGELOG y la interfaz por defecto. Desde 0.1.0-beta.19 la interfaz también se usa en
  inglés.
- La documentación de cada workspace está en su propio idioma (`docsLanguage` en `laru.yaml`, `--docs-language` en
  `laru init`).

Cada fuente de texto necesita su forma de llegar al idioma de quien lee, sin que un texto nuevo quede sin traducir.

## Decisión

Cinco mecanismos, uno por fuente de texto:

1. **Los textos de la interfaz:** `tr()` y `trx()` de `apps/web/src/lib/i18n.ts`.
   - La clave es el propio texto en español (`tr('Guardar')`), y `apps/web/src/lib/en.ts` da su inglés.
   - `{nombre}` recibe un valor. `@@` distingue una palabra con dos sentidos: `tr('Tema@@Kafka')` es un tema de
     Kafka y `tr('Tema')` el aspecto de la interfaz.
   - El idioma es la elección del navegador (`localStorage`, clave `laru.lang`, en Ajustes › Idioma) o, si no hay,
     el idioma del navegador. Cambiarlo recarga la página. `LOCALE` da las fechas, los números y las listas.
2. **Lo que el core dice con un código estable:** `apps/web/src/lib/es.ts`. Los motivos, los problemas del vault
   (`VarIssue.code`) y los hallazgos llevan un código, y `es.ts` dice en español lo que corresponde a cada uno. Un
   código que falte cae al inglés del core, nunca a un hueco.
3. **Los mensajes libres del servicio:** `apps/web/src/lib/service-es.ts`.
   - Los errores y los problemas de un proyecto están en una tabla: cada plantilla inglesa, con sus valores como
     `{0}`, `{1}`…, tiene su español.
   - `toSpanish()` encuentra la plantilla y traduce también los valores que son otros mensajes.
   - `fromService()` solo actúa con la interfaz en español.
4. **El estándar, en el idioma de la documentación:**
   - `packages/core/src/knowledge/standard-es.ts`: las pistas de cada sección (`HINT_ES`) y los ejemplos
     (`EXAMPLE_ES`). `write.ts` los elige con `docsLang()` del workspace.
   - `packages/diagrams/src/standards-es.ts`: `inSpanish()`, lo que la interfaz enseña de cada clase de diagrama. El
     inglés de `standards.ts` es lo que leen el agente y el lint.
5. **La app de escritorio:** `say(es, en)` en `apps/desktop/src/main.ts`, según el idioma del sistema.

La CLI, el MCP y las guías del agente solo hablan inglés.

Tres tests impiden que un texto quede sin traducir:

- `apps/web/test/i18n.test.ts` lee las fuentes de la web con el parser de Vite. Falla si una clave de `tr()` no tiene
  su inglés, si una entrada de `en.ts` ya no se usa o si aparece un texto en español fuera de `tr()`.
- `apps/web/test/es.test.ts` comprueba que cada código tiene su español.
- `apps/web/test/service-es.test.ts`, con `apps/web/test/service-messages.ts`, recorre `packages/core/src`,
  `packages/runtime/src`, `packages/trace/src` y `apps/cli/src/daemon.ts`. Falla si un mensaje no tiene su español o si
  sobra una entrada.

## Alternativas

- **Una librería (react-intl, i18next):** otra dependencia, y los textos se separan del código que los usa.
- **Claves abstractas (`settings.save`):** el código deja de leerse y ya no se puede detectar un texto en español
  escrito sin `tr()`.
- **Que el servicio traduzca sus mensajes (`Accept-Language`):** dos idiomas en el servidor, cuando la CLI y el agente
  leen inglés.

## Consecuencias

- Un texto sin traducir hace fallar un test, y el código se lee con el español tal cual sale en pantalla.
- Cambiar un texto en español cambia su clave: su entrada de `en.ts` se cambia en el mismo cambio.
- Un mensaje nuevo del servicio necesita su entrada en `service-es.ts`, y un código nuevo del core su caso en
  `es.ts`.
- Unos pocos textos del runtime están escritos en español y llegan tal cual a la interfaz en inglés:
  - `rebuildText()` en `packages/runtime/src/up.ts`;
  - las notas de un run (`run.note`) de `runFlows()` y `startRun()`, y el `run.error` de un flujo que necesita un
    proyecto que el entorno no tiene, en `packages/runtime/src/runs.ts`.

  Van contra este reparto: el servicio habla inglés.
