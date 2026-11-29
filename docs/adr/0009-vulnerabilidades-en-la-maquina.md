# 0009. Las vulnerabilidades se cruzan en tu máquina

- **Estado:** aceptada
- **Fecha:** 2026-11-29 (sobre `00d21d6`)

## Contexto

Laru ya muestra las librerías de cada servicio, leídas de `pom.xml` y `package.json` (pestaña «Librerías»). Faltaba
decir cuáles tienen vulnerabilidades conocidas.

Para saberlo hay que cruzar el nombre y la versión de cada librería con una base de vulnerabilidades.

- **Lo cómodo** es preguntar a un servicio: la API de OSV, `npm audit` o Snyk. Pero eso manda fuera los nombres de las
  librerías, y entre ellas están las internas de la organización.
- **Lo que promete Laru** es otra cosa: «Todo corre en tu máquina. Nada sale de ella» (`README.md`).

## Decisión

**Laru descarga la base pública de OSV y la cruza en la máquina** (`packages/core/src/vulns.ts`).

- **La base:** un zip por ecosistema, desde `osv-vulnerabilities.storage.googleapis.com`. Se guarda en
  `~/.laru/osv/` y se vuelve a descargar cuando tiene más de un día, solo cuando alguien pide revisar. Lo único que
  viaja es la petición de ese fichero público.
- **Las versiones de npm** salen del lockfile: `package-lock.json`, `pnpm-lock.yaml` o `yarn.lock`. Así entran también
  las dependencias de las dependencias.
- **Las de Maven** salen del pom.
- **Una librería sin versión escrita** no se adivina: se dice. Son los casos de un rango sin lockfile, una propiedad o
  un BOM.
- **El orden de versiones** es el de cada ecosistema: semver en npm, el de Maven en Maven.
- **Dónde se ve:** el resultado se guarda en el estado del workspace. Lo leen la pestaña «Librerías», `context svc:<x>`
  y `laru deps audit`.

## Alternativas

- **La API de OSV, `npm audit` o un servicio comercial.** Darían el resultado sin descargar nada, pero mandan los
  nombres de las librerías fuera de la máquina.
- **osv-scanner en un contenedor.** Usa la misma base y resuelve más casos, como las transitivas de Maven. Pero ata la
  revisión a Docker y a una imagen más. En modo offline tampoco resuelve las transitivas de Maven sin consultar fuera.

## Consecuencias

- **La primera revisión descarga unos 220 MB** (la base de npm) y la de Maven unos 10 MB. Con datos reales, la
  revisión de npm tardó 6,8 s la primera vez y 1,5 s con la base ya descargada.
- **La revisión ocupa unos 500 MB de memoria mientras dura,** porque lee el zip entero. Si molesta, se puede leer por
  partes.
- **Las transitivas de Maven no entran:** hace falta resolver el árbol de dependencias. Lo dice el código con un
  comentario `ponytail:`.
- **El orden de versiones de Maven cubre los casos normales** (números, alpha, beta, rc, SNAPSHOT, Final). Un
  calificativo raro se ordena por su texto.
