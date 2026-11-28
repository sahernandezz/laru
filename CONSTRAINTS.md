# Estándar de calidad de Laru

Qué significa «listo para entregar» en el código de Laru. Lo lee cualquiera que desarrolle Laru, persona o agente,
antes de escribir código. Nunca se rebaja para que un cambio pase: si una regla estorba, se abre una excepción con
dueño y fecha (abajo), o se discute en su propio cambio.

Última revisión: 2026-11-27, por sahernandezz. Medido sobre `main` en `5817f48` más el cambio del cursor de las
historias.

## Cómo se aplica

| Etapa | Cuándo | Qué corre | Presupuesto |
|---|---|---|---|
| `check:fast` | después de cada edición | tipos del fichero, lint del fichero, el mínimo | < 5 s |
| `check:task` | al dar una tarea por terminada | tipos de todo, lint, formato, los tests de lo que cambió, cobertura de las líneas nuevas | < 90 s |
| `check:full` | en CI, en cada PR | todo lo anterior más la suite entera, seguridad y arquitectura | sin límite |
| `check:nightly` | CI, cada noche y cada semana | los tests con Docker real (`LARU_E2E`, `LARU_HEAVY`) y la mutación | sin límite |

- **Bloquea desde ya:** el mínimo y los tipos.
- **Avisa hasta el 2026-12-11 y bloquea desde entonces:** lint y formato, cobertura, seguridad y arquitectura. Dos
  semanas para que lo que ya existe no frene el trabajo; lo que se escriba nuevo ya debe cumplirlas.
- **Cifras:** lo de hoy es el suelo (trinquete). Un cambio no puede empeorar ninguna cifra de «Medido»; cuando una
  mejora, se sube aquí en el mismo cambio. Tolerancia: 0,5 puntos en las coberturas, por el ruido de mover código.

## El mínimo (siempre, bloquea)

Se comprueba sobre el diff contra `main`, añadidos y borrados, ficheros nuevos incluidos.

- Ninguna supresión nueva: `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error`, `eslint-disable` (salvo con
  `-- <motivo>`), `biome-ignore`, `istanbul ignore`, `c8 ignore`, `nosemgrep`, `gitleaks:allow`, `Stryker disable`.
- Ningún trabajo a medias: `throw new Error('not implemented')`, `catch {}` vacío (un `catch` que ignora lleva su
  comentario: `catch { /* not kept */ }`), `TODO` o `FIXME` sin issue.
- Ningún test saltado o borrado sin motivo en el mensaje del commit: `.skip`, `.only`, `.todo`, `skip:` que no pase
  por el gate de `test/guard.ts`, un `*.test.ts` borrado, aserciones quitadas de un test que se queda.
- Ningún secreto en el código. Los datos de prueba nuevos con forma de secreto viven solo en
  `packages/trace/test/mask.test.ts`; los tests de antes del estándar que ya traían los suyos están en E3.
- Ningún dato de un cliente real en código, tests, ejemplos ni documentación: ni nombres de empresas, ni claves de
  ticket, ni repos o servicios suyos. Los ejemplos son neutros (`SHOP-123`, `shop-api`, `acme`).
- Este fichero no se rebaja en el mismo cambio que lo necesitaría para pasar.

Comando: `pnpm floor` (`node scripts/floor-guard.ts`, contra `--base origin/main` por defecto; salida 0 limpio, 1 viola
el mínimo, 2 no pudo correr; un 2 nunca vale como 0). Corre en `check:fast`, `check:task`, `check:full` y en la CI de
cada PR.

## Con números

| Dimensión | Regla | Comando | Etapa | Estado |
|---|---|---|---|---|
| Tipos | 0 errores en todo el código, tests de la web incluidos (`apps/web/tsconfig.json` incluye `test`) | `pnpm typecheck` | fast, task, full | corre hoy |
| Tipos estrictos | `noFallthroughCasesInSwitch`, `noUncheckedSideEffectImports`, `noImplicitOverride`, `noImplicitReturns`, `allowUnreachableCode: false` activos | `pnpm typecheck` | fast | corre hoy |
| Tests | Todos pasan; ningún test depende de `$HOME`, `/Applications` ni contenedores ajenos | `pnpm test` | task, full | corre hoy |
| Cobertura total (ficheros cargados) | líneas ≥ 91,3 %, ramas ≥ 83,9 %, funciones ≥ 81,4 % (hoy menos 0,5) | `pnpm test:coverage` (sale 1 si no llega; escribe `coverage/lcov.info`) | full | corre hoy y pasa |
| Cobertura de las líneas nuevas | ≥ 90 % de las líneas que cambia el diff | `node scripts/coverage-diff.ts coverage/lcov.info --base origin/main --min=90` | task, full | corre hoy |
| Cobertura real | contando los ficheros que ningún test carga: total ≥ 67 %, web ≥ 35 % | `node scripts/coverage-all.ts coverage/lcov.info --min-total=67 --min-web=35` | full | corre hoy |
| Superficie probada | cada pantalla de la web tiene su smoke e2e; cada ruta HTTP y cada tool MCP nueva llega con un test que la llama | `npx playwright test -c apps/web/e2e`; lista de rutas y tools sin test, que solo encoge | full | fase 2 |
| Lint | 0 errores nuevos de ESLint con typescript-eslint con tipos y `react-hooks` (lo de hoy, congelado con `--suppress-all`, solo baja) | `pnpm lint` | fast, task, full | corre hoy |
| Formato | Prettier: ancho 120, comillas simples, `;`, coma final | `pnpm format:check` | fast, task, full | corre hoy; falta el commit de formato (con `.git-blame-ignore-revs`) |
| Arquitectura | sin ciclos; `detect`, `diagrams` y `trace` no importan otro paquete de Laru; `core` no importa `runtime`, `trace` ni `apps`; `packages/` nunca importa `apps/`; la web toma de `core` y `runtime` solo tipos; a otro paquete solo se entra por sus `exports` | `pnpm arch` (dependency-cruiser) | full | corre hoy |
| Secretos | 0 hallazgos | `gitleaks git --redact --verbose --no-banner --config .gitleaks.toml .` | full | en la CI (`.github/workflows/ci.yml`, job `security`), sin instalar nada en local |
| Seguridad del código | 0 hallazgos altos | `semgrep scan --error --severity ERROR --config p/typescript --config p/nodejsscan apps packages` | full | en la CI (job `security`) |
| Dependencias | nada de severidad alta o crítica | `pnpm audit --audit-level high` y `osv-scanner scan source -r .` | full | `pnpm audit` corre hoy (0); osv-scanner en la CI (job `security`) |
| Evidencia sin secretos | lo que sale de la máquina (evidencia compartida, grabaciones de mocks, respuestas del MCP) va enmascarado siempre | `node --test packages/trace/test/mask.test.ts packages/runtime/test/evidence-mask.test.ts packages/core/test/evidence.test.ts packages/runtime/test/tap.test.ts apps/cli/test/mcp-mask.test.ts` | full | corre hoy (también dentro de `pnpm test`) |
| Escala | a 40× (unas 2.000 piezas y 10.000 archivos) ninguna operación tarda más veces su tiempo a 1× que su presupuesto: cada gancho a través del servicio 2; gancho de shell 1,4; de edición 1,5; `context` 1,5; `docs tree` 1,7; `check` 2,1, y sin índices 3; `map` sin cambios, con un proyecto de carpeta por cada 1×, 2. Hoy: 1,0, 1,2, 1,2, 1,4, 1,7, 2,5 y 1,0; en el Mac de referencia, cada gancho a través del servicio en 45 ms (1,0 de 1× a 40×), sin él el de shell en 0,24 s y el de edición en 0,30 s, `check` en 0,42 s y `map` con 40 carpetas en 0,43 s | `pnpm bench:scale --check` | full | en la CI (job `scale`) |
| Mutación | el score de `trace/src/mask.ts`, `runtime/src/vault.ts` y `runtime/src/admission.ts` no baja más de 5 puntos del primero medido | `npx stryker run` | nightly (semanal) | fase 3 |

Al menos tres de estas comprobaciones no las decide el propio código de Laru: `pnpm audit`/osv-scanner (bases de
vulnerabilidades), gitleaks y Semgrep (reglas de terceros).

## Medido, todavía no exigido (trinquetes: no pueden empeorar)

| Métrica | Hoy | Dirección | Objetivo |
|---|---|---|---|
| Tests | 996 (975 pasan, 21 con Docker real saltados) | no baja | — |
| Tiempo de `pnpm test` | 47 s de reloj | no sube de 60 s | ≤ 60 s |
| `any` explícito en `src` | 87 | baja | ≤ 20 |
| `as unknown as` en `src` · `!` no nulos | 14 · 1.142 | baja | — |
| `catch` que devuelve un valor por defecto sin comentario ni registro | 224 | baja | 0 en código nuevo |
| Promesas flotantes o mal usadas en `src` | 54 | baja | 0 |
| `eslint-disable` sin motivo | 17 (los 4 que no hacían nada ya no están) | baja | 0 |
| Imports y variables sin uso | 88 | baja | 0 |
| Líneas de más de 120 caracteres | 13.057 | baja | solo en ficheros de datos (`en.ts`, `techIcons.ts`) |
| Funciones con complejidad > 15 | 323 | baja | 15 como límite para lo nuevo |
| Funciones de más de 80 líneas · ficheros de más de 500 líneas de código | 68 · 19 | baja | 0 nuevos |
| Ciclos entre ficheros | 5 | baja | 0 |
| Imports de página a página en la web | 19 | baja | 0 |
| `export *` en los `index.ts` de servidor | 34 | baja | 0 |
| `noUncheckedIndexedAccess` | 3.249 errores | baja | activo paquete a paquete (desktop, cli, …) |
| Tools MCP con un test que las llama · rutas HTTP con test | 9/64 · 28/130 | sube | todas |
| Pantallas de la web con smoke e2e | 0/31 | sube | 31/31 |
| Hallazgos medios de Semgrep (`--severity WARNING`) | 46: 38 `regex_dos`, 7 `node_sha1`, 1 `Math.random` | baja | 0 en código nuevo |

## Excepciones

| Id | Regla | Dónde | Motivo | Dueño | Caduca |
|---|---|---|---|---|---|
| E1 | a otro paquete solo por sus `exports` | `packages/runtime/tap/**` importa `../../trace/src` | el tap corre en su propio contenedor con `packages/` montado, sin instalar paquetes | sahernandezz | 2027-02-25 |
| E2 | sin código duplicado | `packages/trace/src/flow.ts` copia `hitOf` y `consoleLevel` de `hits.ts` | dentro del runner un spec carga `flow.ts` como CommonJS y Node rechaza el módulo hermano; dos tests de `packages/runtime/test/urlenv.test.ts` vigilan que sigan iguales | sahernandezz | 2027-02-25 |
| E3 | sin secretos | `packages/trace/test/mask.test.ts`; los tests de antes del estándar `apps/cli/test/scenarios-{api,confirm}.test.ts` y `packages/runtime/test/{mocks,recording-mail,runner-start,scenarios-apply,sink,tap}.test.ts`; `apps/web/src/generated/libraries/*.excalidrawlib.json`; la línea de un `aria-keyshortcuts` | datos de prueba falsos con forma de secreto (valores del vault, tokens, cabeceras) que prueban el enmascarado y las grabaciones; ids y nonces de las librerías de formas, copias exactas de `excalidraw-libraries`; el atajo de un botón, que gitleaks lee como clave. Allowlist de `.gitleaks.toml`; lo nuevo con forma de secreto va solo a `mask.test.ts`, y `pnpm floor` lo vigila en el diff | sahernandezz | 2027-02-25 |
| E4 | `packages/` nunca depende de `apps/` | `packages/runtime/src/runs.ts` y `sessions.ts` arrancan `apps/cli/bin/laru.js` como proceso (no es un import, así que `pnpm arch` no lo ve) | un run y el navegador de una sesión siguen vivos aunque termine la petición que los lanzó; el arreglo es que la app le pase a runtime cómo arrancarse | sahernandezz | 2027-02-25 |
| E5 | cobertura de las líneas nuevas | `packages/trace/src/flow.ts` (lista `OUT_OF_PROCESS` de `scripts/coverage-diff.ts`, que la nombra en su salida) | corre en el worker de Playwright del runner y, convertido en texto, dentro de la página: la cobertura de Node del proceso de tests no lo ve. Lo prueban `packages/trace/test/flow-person.test.ts` (en Chromium) y el e2e nocturno. Arreglo: recoger la cobertura V8 del worker (`NODE_V8_COVERAGE`) y juntarla con el lcov | sahernandezz | 2027-02-25 |
| E6 | ningún test depende de la máquina | `packages/runtime/test/urlenv.test.ts`, el run en un env por URL (gate `noHostLoopback` de `packages/runtime/test/guard.ts`) | con Docker Engine en Linux el runner no llega al `localhost` de la máquina (`host-gateway` es la IP del puente, y una app escuchando en `127.0.0.1` no se ve desde ahí) y lo que escribe en el workspace queda de root: un bug de Laru en Linux, no del test. Arreglo: en Linux, correr el runner de un env por URL con `--network host` y el uid de la persona | sahernandezz | 2027-02-25 |
