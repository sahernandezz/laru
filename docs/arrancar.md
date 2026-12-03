# Arrancar Laru

Laru, el IDE de alto nivel con el que desarrollas tu aplicativo desde su documentación viva, corre como un **servicio
local**: uno por máquina, en `127.0.0.1`, que sirve la interfaz web y la API de todos tus workspaces. La app de escritorio es una ventana sobre ese mismo servicio. Todas las formas de abajo arrancan ese
servicio o encuentran el que ya está en marcha; nunca hay dos con el mismo home (`LARU_HOME`, por defecto `~/.laru`).

**La forma predeterminada es la app de escritorio:** arranca más rápido y la sesión queda iniciada. Con la app
instalada, `laru open` la abre en el workspace donde estás; `laru open --browser` da la dirección para un navegador.

Los comandos son los mismos en macOS, Linux y Windows (PowerShell o `cmd`). Las diferencias están al final.

| Quieres | Con `laru` instalado | Desde el código (en la carpeta de Laru, tras `pnpm install`) |
|---|---|---|
| La app de escritorio (predeterminada) | `laru open`, o abrir la app Laru | `pnpm desktop` |
| La interfaz en el navegador | `laru open --browser` | `pnpm start` |
| El servicio en una terminal | `laru serve` | `pnpm laru serve` |
| Pararlo | `laru serve --stop` | `pnpm laru serve --stop` |
| La interfaz con recarga en caliente, para trabajar en ella | — | `pnpm dev` |
| Construir la app de este sistema | — | `pnpm desktop:pack` |

## La interfaz en el navegador

`laru open --browser` (o `laru open` sin la app instalada) arranca el servicio si no está en marcha, o encuentra el que ya corre, y escribe su dirección con el token:
`http://127.0.0.1:4100/w/<workspace>/?token=…`. Ábrela en tu navegador. El token inicia la sesión de ese navegador
y desaparece de la dirección. Laru no abre el navegador por su cuenta: así el token no pasa por la línea de comandos de
otro programa.

- Dentro de la carpeta de un workspace abre ese workspace. Fuera, abre la página con todos.
- El servicio usa el 4100. Si está ocupado, toma el siguiente libre, y `--port <n>` fija uno.
- El servicio sigue en marcha al cerrar el navegador. Lo para `laru serve --stop`.

## El servicio en una terminal

`laru serve` deja el servicio en primer plano y escribe su dirección. Ctrl-C lo para. `laru serve --stop` para el que
esté en marcha, lo arrancara quien lo arrancara.

Parar o reiniciar el servicio corta lo que esté en marcha: los runs y las sesiones «Probar en vivo». Antes, comprueba
que no haya ninguno abierto (`laru runs` en cada workspace; `laru workspace list` los lista).

### Un servicio de prueba, sin tocar el tuyo

Otro home es otro servicio, con sus propios workspaces:

```bash
LARU_HOME=/tmp/laru-prueba laru serve --port 4110          # macOS y Linux
```

```powershell
$env:LARU_HOME = "$env:TEMP\laru-prueba"; laru serve --port 4110   # PowerShell
```

## La interfaz con recarga en caliente

Para trabajar en la interfaz (`apps/web`): `pnpm dev` arranca Vite en `http://127.0.0.1:5180` y pasa la API al servicio
del 4100.

1. Arranca el servicio (`pnpm start`) y abre una vez su dirección en ese navegador, en `127.0.0.1` y no en
   `localhost`. Así el navegador tiene la cookie de la sesión, que vale para los dos puertos.
2. Arranca `pnpm dev` y abre `http://127.0.0.1:5180/w/<workspace>/`.

Lo que cambia en `apps/web` se ve al momento. Lo que cambia en `packages/*` o en `apps/cli` necesita reiniciar el servicio
(con lo de arriba sobre los runs abiertos).

Contra un servicio de prueba, abre antes su dirección una vez y arranca `LARU_API=http://127.0.0.1:4110 pnpm dev`. En
PowerShell: `$env:LARU_API = "http://127.0.0.1:4110"; pnpm dev`.

## La app de escritorio

La app usa el servicio que ya corre o lo arranca, y lo muestra en su ventana con la sesión iniciada. Lo
que no es Laru se abre en tu navegador. Cada vez que arranca anota dónde está (`app.json` en el home de Laru), y así
`laru open` la abre a ella, en el workspace desde el que lo llamas; si ya está abierta, cambia a ese workspace.

Arranca sin esperas: encuentra el servicio en marcha por su fichero y su token, sin lanzar la CLI, y usa el `PATH` que
tu shell le dio la vez anterior mientras se lo vuelve a preguntar para la siguiente (la primera vez lo espera). Lleva Laru y Node dentro: quien la usa no necesita instalar nada más que Docker y
git.

### Desde el código

`pnpm desktop`. La primera vez descarga Electron (unos 100 MB). Con `LARU_HOME=<carpeta>` arranca un servicio propio, en
el siguiente puerto libre.

### Construirla

`pnpm desktop:pack` construye la app **del sistema en el que corre**: cada sistema construye la suya, porque lleva las
dependencias que ese sistema instaló (ffmpeg incluido). Hace falta `pnpm install` hecho en esa máquina.

| Sistema | Deja en `apps/desktop/out/` | Cómo se abre |
|---|---|---|
| macOS | `Laru.app` y `Laru-<versión>-mac-<arch>.zip` | Doble clic, o `open apps/desktop/out/Laru.app`. Va firmada solo para el Mac que la construye: descargada en otro Mac, macOS la bloquea hasta que vaya firmada y notarizada por Apple. |
| Windows | `Laru\Laru.exe` y `Laru-<versión>-win-<arch>.zip` | Doble clic en `Laru.exe`. No va firmada: la primera vez SmartScreen avisa, y se abre con «Más información» → «Ejecutar de todas formas». |
| Linux | `Laru/Laru` y `Laru-<versión>-linux-<arch>.tar.gz` | `./Laru` en su carpeta. Si no arranca por el sandbox de Chromium, en esa carpeta: `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`. |

`pnpm --filter @laru/desktop icons` vuelve a dibujar sus iconos desde `docs/assets/logo.svg`, en un Mac, si el logo cambia.

### Qué hace en cada sistema

- **El comando `laru`**: en el menú Laru, «Instalar el comando laru…».
  - En macOS y Linux escribe un script en el PATH, y pregunta antes de sustituir otro `laru`. Si su carpeta no está en
    el PATH, ofrece añadir la línea a tu perfil (`.zprofile`; en Linux, `.profile`).
  - En Windows escribe `laru.cmd` en `%LOCALAPPDATA%\Laru\bin` y ofrece ponerla la primera en tu PATH de usuario.
  - En los tres, lo ven las terminales y los agentes que abras después.
- **Atrás y Adelante**: los botones ← y → de la barra de Laru, el menú «Ir», ⌘[ y ⌘] en macOS (Alt+← y Alt+→ en
  Windows y Linux) y los botones de atrás y adelante del ratón.
- **Al cerrar la ventana**: en macOS la app sigue (el Dock la trae) y el servicio también; en Windows y Linux la app sale.
- **Al salir**: para el servicio solo si lo arrancó ella. Si hay runs o sesiones abiertos, pregunta antes.
- **Actualizaciones**: en macOS se descarga e instala sola cuando no hay nada en marcha. En Windows y Linux avisa de la
  versión nueva y lleva a su página.

## El comando `laru`

- **Con la app**: «Instalar el comando laru…», arriba.
- **Desde el código**, en los tres sistemas:

  ```bash
  pnpm --dir apps/cli link --global
  ```

  Si pnpm dice que no tiene carpeta de comandos globales, ejecuta antes `pnpm setup` y abre otra terminal.
- `laru doctor` comprueba Docker, Compose, git y lo demás, y dice cómo arreglar lo que falle.

## Diferencias por sistema

- **macOS.** Si Xcode está instalado sin haber aceptado su licencia, `git` falla, y Laru lee los repositorios con git.
  Para evitarlo, pon `/Library/Developer/CommandLineTools/usr/bin` el primero en el PATH de la terminal que arranca el
  servicio. La app lo hace sola.
- **Windows.** Laru corre en PowerShell o `cmd` con Docker Desktop, y también dentro de WSL2 (README, «En Windows»).
  La app corre Laru en Windows, así que necesita Docker Desktop. Si tu Docker es Docker Engine dentro de WSL, usa Laru
  dentro de WSL (`laru open --browser` en Ubuntu) y abre su dirección en el navegador de Windows, que la alcanza tal cual.
  WSL apaga una distribución 15 s después de su última sesión, y Docker Engine con ella: Laru la mantiene encendida
  mientras corre su servicio o alguno de sus contenedores, recuerda cuál es y, si desde Windows Docker deja de responder,
  la vuelve a arrancar. Una respuesta lenta (un motor que arranca, la VM de Docker Desktop que despierta) no cuenta como
  caída hasta pasar un minuto sin respuesta.
- **Linux.** Docker Engine con Compose, y tu usuario en el grupo `docker`.

## Si eres un agente

- **El token es una credencial.** `laru open --browser` escribe la dirección con el token: dásela a la persona. No la pases a otro
  programa por su línea de comandos ni la dejes en un log.
- **No cortes el trabajo de nadie.** Nunca pares ni reinicies un servicio con runs o sesiones abiertos: compruébalo antes,
  o pregunta.
- **Prueba aparte.** Para probar un cambio en Laru, usa otro home y otro puerto (`LARU_HOME`, `--port`), nunca el
  servicio de la persona.
- **Lo que ve la persona.** `laru open` le abre la app de escritorio en el workspace; sin la app, o para un navegador,
  dale la dirección de `laru open --browser`. Si trabajas en `apps/web`,
  `pnpm dev` la sirve en el 5180 con los cambios al momento.
