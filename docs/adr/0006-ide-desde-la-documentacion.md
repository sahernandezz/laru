# 0006. Laru es un IDE de alto nivel: se desarrolla desde la documentación viva

- **Estado:** aceptada
- **Fecha:** 2026-11-28 (sobre `3466bd6`)

## Contexto

Hasta la versión `0.1.0-beta.24`, Laru se definía como una herramienta para entender, documentar y probar un
aplicativo entero desde la máquina (`README.md`, «Entiende, documenta y prueba tu aplicativo entero desde tu
máquina»). La documentación era una función más, junto al mapa, los entornos y las pruebas grabadas.

En el uso real, el trabajo va en el otro sentido: lo primero es la documentación, y el código se construye desde ella.

- **Cada pieza dice qué debe ser el aplicativo.** Es el caso del aplicativo, sus módulos, contratos, modelos de datos,
  flujos y decisiones, con un estándar que mide que sean asertivas (`packages/core/src/knowledge/standard.ts`).
- **El agente que escribe el código la lee primero:** la guía y los procedimientos por tarea
  (`packages/core/src/playbooks.ts`, commit `520edea`) y el contexto exacto de lo que toca (`context`).
- **Lo que falta por documentar tiene su lista** (`knowledge_todo`, commit `5c39f9b`).
- **Lo que deja de ser cierto se avisa:** las piezas `STALE` cuando su código cambia, los endpoints sin contrato, lo
  que contradicen los runs (`findings`) y los diagramas que no se dibujan (commit `326a98d`).
- **Los flujos de punta a punta prueban la documentación,** no solo el código: un flujo es una pieza con sus «Pasos»
  y un spec que la juega (`packages/core/src/flows.ts`).

La definición vieja no decía nada de esto. Quien llegaba a Laru veía una herramienta de observabilidad y pruebas, y la
documentación como un extra.

## Decisión

**Laru es un IDE de alto nivel: el aplicativo se desarrolla desde su documentación viva.**

- **Nivel.** Se trabaja con el aplicativo entero: varios repositorios, servicios, datos, colas y fronts, vistos como
  módulos, contratos, flujos y decisiones. No se trabaja fichero a fichero.
- **Fuente de verdad.** La documentación dice qué debe ser el aplicativo. El código lo construye y los flujos lo
  prueban. Cuando no coinciden, es un hallazgo que se resuelve: o el código cambia, o la documentación estaba mal.
- **El orden del trabajo:**
  1. Documentar.
  2. Construir el código desde la documentación (lo hace una persona o, sobre todo, su agente de IA).
  3. Probarlo con un flujo grabado.
  4. Verificar que la documentación sigue diciendo lo que el código hace.

  La guía del agente lo dice en su procedimiento «Develop a feature or a fix from the documentation»
  (`packages/core/src/playbooks.ts`).
- **Viva** significa contrastada todo el tiempo:
  - con el código, por el mapa que Laru lee de cada repositorio;
  - con los runs, por lo que vio el entorno;
  - con su propio estándar, por `check` y `knowledge_todo`.
- **Fuera del alcance:**
  - **Editar texto de código.** Laru no es un editor: el código se escribe en los repositorios, con el editor y el
    agente de siempre.
  - **Instalarse dentro de los repositorios.**
  - **Desplegar o vigilar producción.** Laru trabaja en la máquina de quien desarrolla.

## Alternativas

- **Seguir como herramienta para entender y probar, con la documentación como una función más.** Describe lo que Laru
  hace, pero no cómo se usa ni por qué la documentación tiene un estándar, una nota y un `check`. Quien la adopta así
  documenta al final, si documenta.
- **Convertir Laru en un editor de código,** con su propio editor de texto. Compite con los editores y los agentes que
  ya existen, y baja Laru al nivel del fichero. Laru aporta lo que está por encima: qué es el aplicativo y si el código
  y las pruebas lo cumplen.

## Consecuencias

- `README.md`, `docs/architecture.md` y `AGENTS.md` dicen la nueva definición. El README ordena sus funciones por el
  ciclo: primero la documentación viva y el desarrollo con el agente desde ella; después el mapa, los entornos y las
  pruebas que la contrastan.
- La guía del agente lo dice desde su primera línea. Su procedimiento de código empieza por la documentación cuando lo
  pedido cambia lo que el aplicativo hace; un arreglo que hace cumplir lo ya documentado no la toca.
- Una función nueva se juzga por si ayuda a ir de la documentación al código y de vuelta.
- Queda por hacer, y no forma parte de esta decisión:
  - una acción en la interfaz para desarrollar desde una pieza, que entregue al agente la pieza, su contexto y el
    procedimiento;
  - un estado por pieza que diga si el código y los flujos ya la cumplen.
