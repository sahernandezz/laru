# Seguridad

## Cómo avisar de una vulnerabilidad

No la publiques en un issue. Repórtala en privado desde la pestaña **Security → Report a vulnerability**
de este repositorio. Respondemos en un plazo de 7 días y, cuando la corrección esté publicada,
te damos crédito en el CHANGELOG si quieres.

## Versiones con soporte

Mientras Laru esté en beta, solo la última versión publicada recibe correcciones de seguridad.

## Qué protege Laru y qué no

Laru corre en tu máquina y trabaja con el código de tus aplicativos. Estas son las garantías que da y
lo que da por hecho.

### El servicio local

- **Solo tu máquina:** escucha únicamente en `127.0.0.1` y solo acepta las cabeceras `Host` `localhost` y `127.0.0.1`, lo que corta los ataques de DNS rebinding.
- **Solo su propia página:** rechaza las peticiones que hace otra página (Fetch Metadata), los `POST` que no son JSON o de más de 10 MB y que lo incrusten en otra web (`frame-ancestors`, `X-Frame-Options`).
- **Solo su propio código:** la interfaz se sirve con una Content Security Policy que solo ejecuta sus propios scripts. Un script metido en lo que muestra (una pieza, una traza, un correo) no se ejecuta.
- **Solo tu navegador:** `laru serve` y `laru open` lo arrancan siempre con un token. La dirección que imprimen lo lleva y deja a ese navegador una cookie; sin ella no responden ni la API ni la interfaz, tampoco a un contenedor que llegue a tu máquina por `host.docker.internal`. El token se guarda en `~/.laru/daemon.json` con permisos `0600`.

### Secretos

- **Cifrado:** los secretos del workspace se cifran con AES‑256‑GCM. La clave vive en el llavero del sistema (Keychain en macOS, Secret Service en Linux), nunca en el workspace.
- **Lo que sale de tu máquina va enmascarado, siempre:** la evidencia que comparte git (`evidence/`), las grabaciones de los mocks (`mocks/`) y lo que responde el servidor MCP. Se enmascaran los valores del vault, las cabeceras, campos y parámetros con nombre de secreto (`authorization`, `cookie`, `password`, `token`…) y las credenciales con forma conocida (JWT, `Bearer`, claves PEM, contraseñas en una URL). El `trace.zip` de Playwright, que guarda la página y la red sin enmascarar, no se comparte nunca.
- **En tu pantalla ves lo que pasó:** por defecto (`mask: false` en `~/.laru/config.yaml`), la interfaz y los ficheros de tu máquina muestran el tráfico, los logs y los resultados tal cual. Con `mask: true` se enmascaran también ahí.
- **Lo que no se puede enmascarar:** los vídeos y las capturas de pantalla se comparten como se grabaron. Un secreto que no está en el vault, no tiene nombre de secreto ni forma conocida no se reconoce.
- **En disco:** lo que pasa por un entorno (su registro de tráfico, su correo, los valores que enmascara) y la autoridad de certificados local solo los puede leer tu usuario (`0700` y `0600`).
- **Correo y SMS:** los que envía un entorno se quedan en ese entorno; no salen de tu máquina.

### Lo que Laru ejecuta

- **Código de tus proyectos:** `laru up` construye y arranca los servicios con los `Dockerfile` y `docker-compose` de tus proyectos, y `laru test` ejecuta sus flujos (Playwright). **Eso es ejecutar el código de esos repositorios**: añade solo proyectos en los que confías, igual que harías al clonarlos y ejecutarlos a mano.
- **El `laru.yaml` del workspace:** se comparte con el equipo, así que se valida al leerlo. Una URL o una rama que `git` interpretaría como una opción o como un programa se rechaza, y `git clone` recibe la URL siempre después de `--`.
- **Imágenes propias:** las imágenes de Laru (la del tap que ve el tráfico y la base del runner) están fijadas por digest.

### Agentes de IA

- **Qué se le da al agente:** el servidor MCP le da contexto y herramientas sobre tus entornos locales. Ninguna herramienta revela el valor de un secreto del vault: los logs, la salida de un comando, los resultados SQL, las colas y la evidencia de los runs van enmascarados, diga lo que diga `mask`. De un correo o un SMS del buzón le da los códigos y los enlaces tal cual, porque los necesita para seguir un flujo. Las acciones destructivas piden confirmación explícita.
- **Consultas de solo lectura:** `db_query` corre con un usuario que solo puede leer: en Postgres el rol `ks_reader`, que rechaza los comandos de `psql` (`\c`, `\!`) y empieza cada transacción en solo lectura; en MySQL un usuario con `SELECT` y nada más, sin los comandos propios del cliente. Escribir es otra herramienta, `db_write`, marcada como destructiva.
- **Inyección de instrucciones:** el agente lee contenido de tus repositorios, de tu documentación y de las trazas. Un texto malicioso en ellos puede intentar darle instrucciones. Revisa lo que el agente propone antes de aprobarlo, como con cualquier agente.

### Dependencias

- **Pocas y fijadas:** las dependencias directas son pocas y van con versión fijada en `pnpm-lock.yaml`.
- **Vulnerabilidades conocidas:** las transitivas con avisos de seguridad se fuerzan a versiones corregidas (`overrides` en `pnpm-workspace.yaml`). `pnpm audit` debe salir limpio antes de cada versión.
