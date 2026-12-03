# Plan: la seguridad como apartado central de Laru

Laru ya sabe cosas que un escáner genérico no sabe: el diseño (mapa, contratos, ADRs, convenciones, modelo de
amenazas), el tráfico real de cada flujo (HTTP y SQL en las trazas), cómo levantar entornos desechables donde atacar sin
riesgo, quién es quién en cada flujo (actores y roles) y un agente que razona sobre todo eso. Este plan convierte esas
piezas en un módulo de seguridad que evalúa el **diseño**, no solo una lista de vulnerabilidades.

Cada punto sigue la regla de la casa: está hecho cuando se vio funcionar en un workspace real (una copia aislada), con
sus pruebas, su texto en español e inglés, `pnpm check:task` en verde y el escritorio refrescado.

## Principios

1. **Declarar y verificar.** Lo que el equipo declara (zonas, clasificación de datos, quién puede qué, amenazas) Laru lo
   contrasta con el código y con lo que pasa de verdad en los runs. Una declaración sin evidencia se ve como tal.
2. **Atacar solo lo desechable.** Las pruebas activas corren en entornos de flujo (`f-<flujo>`) o en uno creado para la
   prueba, nunca en uno que use una persona, y nunca contra un host que no sea del entorno.
3. **Nada sale de la máquina.** Bases de datos de vulnerabilidades y reglas se descargan; el código, los datos y los
   hallazgos no se envían a ningún sitio.
4. **Un hallazgo es reproducible.** Cada uno dice dónde, cómo reproducirlo (un flujo, una petición, un comando) y cómo
   se arregla; se acepta con responsable, motivo y caducidad.
5. **Para el agente primero.** Todo lo que se ve en la web se puede pedir por MCP y por la CLI, con el mismo texto.

## Fase 0 — La sección

- **0.1 Seguridad con menú propio.** La sección `#/security` pasa de una página a un apartado con su menú interno
  (como Documentación): Resumen, Superficie y zonas, Datos, Autorización, Amenazas, Pruebas activas, Librerías,
  Infraestructura, Nivel ASVS, Riesgos aceptados. El Resumen es la página de hoy (librerías frente a aplicativo).
  - **El Resumen** dibuja además el diagrama de seguridad (el mapa con su capa «Seguridad») y dice qué tiene Laru y cómo
    está: cada funcionalidad cumple (corrió y no hay nada abierto), tiene problemas, está pendiente (sin correr o sin
    declarar) o está disponible (ayuda al agente y no mide la app). También en la parte `features` de
    `security_context` y en `laru security --part features`.
- **0.2 `security_context(servicio?)`** (MCP y `laru security`): en una llamada, la superficie de ataque, la
  clasificación de los datos, las zonas, la matriz de autorización, las amenazas y los hallazgos abiertos.

## Fase 1 — El diseño declarado y verificado

- **1. Zonas de confianza.** Cada servicio, almacén y externo pertenece a una zona (internet, perímetro, interna,
  datos). Se declaran en la Arquitectura (tabla «Zonas»); Laru propone una a partir del mapa (lo que publica un puerto
  hacia fuera es perímetro; un almacén, datos; un externo, internet). Cada flecha que cruza de zona debe llevar
  autenticación, TLS y validación: las que no, hallazgo `zone-crossing-unprotected`. En el mapa, una capa «Zonas».
- **2. Clasificación de datos.** En el Modelo de datos, cada columna puede llevar su clase (pública, interna,
  personal, financiera, secreta). Laru propone la clase por el nombre (`email`, `password`, `card`, `token`, `dni`).
  Lo que se hace con ella está en los puntos 13–15.
- **3. Matriz de autorización.** En cada Contrato, la columna «Roles» de cada operación (quién puede llamarla:
  `público`, `cliente`, `admin`, `dueño`). La sección Autorización la dibuja: roles en filas, operaciones en columnas.
  Una operación sin roles declarados es un hueco que se ve.
- **4. Amenazas con evidencia.** La tabla «Modelo de amenazas» gana la columna «Evidencia»: un caso de abuso (flujo),
  una convención o un tipo de hallazgo. Una amenaza solo cuenta como mitigada con evidencia en verde; si la evidencia
  falla, vuelve a abierta sola (`threat-evidence-failing`).
- **5. ADRs de seguridad que se cumplen.** Un ADR que decide algo de seguridad (lo marca su campo «Ámbito: seguridad»
  o lo detecta el agente) debe tener una convención con su regla (`semgrep:` o `forbid:`/`require:`). Si no la tiene,
  `security-adr-unchecked`; la guía del agente le pide escribirla.

## Fase 2 — Pruebas activas en entornos desechables

- **6. Pruebas de autorización (BFLA).** `laru security authz <env>` (y la herramienta MCP `security_authz`) envía
  cada operación de los contratos sin sesión y como cada identidad del escenario aplicado en el entorno. La petición es
  el ejemplo de la operación o, sin él, la que le mandó el navegador de un flujo; la sesión, el inicio de sesión de los
  flujos repetido con el correo y la contraseña de cada identidad, llevada como la llevaba el navegador; el rol, el que
  dice la fila de la identidad en el escenario («rol ADMIN») o su token. Resultado: la matriz real junto a la
  declarada en la página Autorización, y un hallazgo `authz-open` por cada operación que deja pasar a quien su «Auth»
  deja fuera. Como envía también lo que cambia datos, solo corre en el entorno de un flujo (`f-<flujo>`) o en uno que
  se declara desechable (`--disposable`). El acceso a lo de otro usuario (IDOR/BOLA) lo prueban los casos de abuso
  (punto 7), que saben qué es de quién.
- **7. Casos de abuso.** Un flujo de clase `abuse` (`kind: abuse`) es un ataque jugado: en pantalla o por el API,
  como lo haría un atacante, sin las reglas de la historia de una persona. Pasa si la app lo rechaza. Se enlaza con su
  amenaza escribiéndolo en su «Evidencia», y entonces la prueba o la vuelve a abrir (punto 4). `security_context` lista
  las amenazas que todavía no tienen un caso de abuso que las intente para que el agente lo escriba; un caso de abuso
  que ninguna amenaza nombra es el hallazgo `abuse-unlinked`. El pedido de otro usuario (IDOR/BOLA) se prueba así.
  - **Viven en Seguridad, aparte de los flujos de los módulos:** en `docs/security/<slug>/flow.md` de la aplicación,
    con su spec al lado. «Flujos» lista solo los recorridos de negocio y enlaza a ellos.
  - **Reproducir (`laru security replay [clave]`, `security_replay`, «Seguridad › Reproducir»):** cada vulnerabilidad
    que encontró Laru, con su clave: una operación que deja entrar a quien su «Auth» no deja (`authz:`), una inyección
    que acertó (`inject:`), una entrada con la que el fuzzing rompió la app (`fuzz:`), una alerta de ZAP de riesgo alto
    o medio (`zap:`), una sesión débil (`session:`), un ataque del equipo rojo (`redteam:`) y una amenaza sin caso
    (`threat:`, salvo las de denegación de servicio, que prueba el caos). Con la clave escribe su caso de abuso como
    borrador (`replays: <clave>` en su cabecera): el spec manda la petición tal como salió (las pruebas guardan ahora
    la petición exacta de cada hallazgo), al puerto del servicio en el entorno, como la identidad que la mandó, que
    inicia sesión como lo hacen los flujos (`signIn` de `@laru/flow`, sin escribir nunca su contraseña), y pasa cuando
    la app aguanta: la rechaza, responde sin fallar por dentro o ya no enseña la señal del ataque. Lo que ninguna
    petición muestra (un token falsificado, una amenaza) queda marcado `todo` para escribirlo; el caso de una amenaza
    entra en su «Evidencia». Cada vulnerabilidad dice cómo está su caso: sin flujo, sin ejecutar, se reproduce o la
    app la rechaza.
- **8. Inyección dirigida por las trazas.** De las trazas de los últimos runs, qué parámetro de cada petición del
  navegador llega a una consulta (su valor dentro de un literal SQL que mandó la app), a una URL saliente (a un
  externo) o vuelve en la respuesta. `laru security inject <env>` (y `security_inject`) prueba solo esos, como el
  primer llamante al que la app deja pasar: una comilla y un par verdadero/falso para SQL, una dirección de esta
  máquina para una URL saliente, expresiones de plantilla para la respuesta. Lo que la app toma como código es el
  hallazgo `injection`, con la carga y la consulta o dirección a la que llegaba el valor. Igual que la 6, solo en el
  entorno de un flujo o uno desechable. Un comando del sistema no se ve en las trazas: queda fuera.
- **9. Sesiones y tokens.** `laru security session <env>` (y `security_session`) inicia sesión como los flujos y
  busca una petición de los flujos cuya respuesta cambia sin la sesión (la sonda). Con ella prueba un JWT con
  `alg: none`, uno firmado con otra clave, si la clave que los firma está entre los secretos escritos en el código
  (se comprueba en esta máquina; el valor nunca se escribe), uno caducado hace una hora firmado con esa clave, y el
  token tras cerrar sesión si un flujo la cierra en el servidor. Luego intenta adivinar: doce contraseñas erróneas
  seguidas contra el inicio de sesión y doce códigos contra uno de recuperación o de un solo uso, y mira si la app las
  cuenta (429, bloqueo, otra respuesta). Cada debilidad es el hallazgo `session-weak`. Solo en el entorno de un flujo
  o uno desechable: puede bloquear cuentas.
- **10. Fuzzing desde los contratos.** `laru security fuzz <env>` (y `security_fuzz`) envía cada operación de los
  contratos (su ejemplo, o lo que le mandó un flujo) cambiando una entrada cada vez: el tipo equivocado, null, un texto
  de 10 000 caracteres, comillas y un byte NUL, un número de más de 64 bits o negativo, y un campo que no declara. Un
  error del servidor (también el `INTERNAL_ERROR` de GraphQL con un 200), una respuesta que enseña sus tripas (una traza
  de pila, el nombre de una excepción del framework) o una entrada errónea que da por buena (texto donde va un número,
  el campo de más que vuelve en la respuesta) es el hallazgo `fuzz`, con la entrada y lo que respondió. Solo en el
  entorno de un flujo o uno desechable.
- **11. DAST activo con OWASP ZAP.** `laru security zap <env>` (y `security_zap`) corre ZAP 2.17.0, fijado por su
  digest, en un contenedor en la red del propio entorno. Le da la petición de cada operación de los contratos (su
  ejemplo, o lo que le mandó un flujo) y ZAP la envía, lee las respuestas con sus reglas pasivas y ataca cada entrada
  con las activas: inyecciones, recorrido de rutas, ejecución de órdenes… Las operaciones que comparten ruta (las de
  GraphQL) se distinguen con un parámetro estructural, `laruOp`; la app nunca lo lee, así que lo que ZAP diga de
  él se descarta.
  - Lleva la sesión de un flujo (la de un admin si alguno entra), pasada por su entorno y nunca por la línea de
    órdenes.
  - Su alcance son solo las direcciones de los servicios del entorno, y con `-silent` no pide nada a nadie más.
  - El escaneo activo tiene 15 minutos de tope.
  - Una alerta de riesgo medio o alto, con confianza de ZAP media o alta, es el hallazgo `zap`. Las demás (riesgo
    bajo, informativo, o una conjetura de confianza baja) se ven en «Código y ejecución». ZAP adivina desde fuera y da falsos positivos: uno que se comprueba en el código se acepta como
    cualquier hallazgo, con su porqué.
  - Solo en el entorno de un flujo o uno desechable.
- **12. Caos que verifica amenazas.** `laru security chaos <env> [elemento]` (y la herramienta MCP `security_chaos`)
  toma cada amenaza de denegación de servicio del modelo («si cae la réplica…»). La pieza que cae es su elemento, o el
  extremo lejano de su flecha (`svc:api -> ext:stripe` tumba Stripe). Laru la tumba en el tap del entorno: corta las
  conexiones que tenía abiertas (un pool las guarda) y rechaza las nuevas, en HTTP, TCP y Postgres. Así, sin parar
  ningún contenedor, vuelve a jugar los flujos cuyo último run la usó y pasó; los que fallaron antes se dejan fuera,
  porque no dirían nada. Después la devuelve.
  - **Resultado:** si todos pasan, la app aguanta sin ella. Si alguno falla, el hallazgo `chaos` dice cuáles y en qué
    paso, salvo que el riesgo esté aceptado. Con «chaos» en la «Evidencia» de la amenaza, su mitigación depende de
    que aguante. Si en el run no hubo ninguna conexión cortada a la pieza, no cuenta: queda «sin tumbar» con el
    motivo (los flujos ya no la usan, o el tap del entorno corre código anterior).
  - **Escenarios y último resultado:** la caída va por un canal propio de las reglas del tap (`down`), que los fallos
    de un escenario no borran. El run de caos queda en el historial con su etiqueta, pero no es el último resultado
    de sus flujos.
  - **Dónde corre:** solo en el entorno de un flujo, o en uno que se declara desechable.
  - **Lo que hizo falta antes:** dos servicios TCP en el mismo puerto (un maestro y su réplica en el 5432) no se
    distinguían, y el tráfico de la réplica llegaba al maestro. Ahora cada uno que comparte puerto tiene su propia red
    en el entorno, donde el tap responde solo por él.

## Fase 3 — Los datos en ejecución

- **13. Datos canario.** Los valores sensibles que envían los actores de cada flujo (por el nombre de su campo: un
  correo, una contraseña, una tarjeta) se siguen por la traza de su último run hasta donde no deben estar: el log de un
  servicio, una URL, una llamada a un externo, una respuesta que devuelve un secreto o una consulta que lo lleva tal
  como se escribió (sin hash). Hallazgo `canary-leak` con dónde apareció, sin repetir el valor; con el enmascarado
  activo funciona igual, porque un valor se lee como la misma marca en todo el entorno. Un dato que llega a la
  respuesta de otro usuario lo comprueban las pruebas de autorización (punto 6), que saben quién es quién.
- **14. Exposición de datos de más.** El runner de cada flujo vigila su página. Lee como campos
  (`data.getMyOrders[].customer.email`) cada respuesta JSON que la página recibe y, al final de cada paso, mira si
  alguno de sus valores aparece en la pantalla (su texto o el valor de un formulario). También mira si la página lo
  vuelve a enviar en una petición posterior (un token en una cabecera, un id en la URL) o lo guarda para enviarlo
  (localStorage, sessionStorage, una cookie).
  - **Qué llega a la traza:** solo dónde está cada campo y esas dos marcas; los valores no salen del runner.
  - **Hallazgo:** un campo con nombre de personal, financiero o secreto que ningún flujo vio en pantalla, ni guardó, ni
    reenvió es `excess-data-exposure` (error si es secreto o financiero, aviso si es personal). Que la respuesta no lo
    lleve; si lo muestra una pantalla que ningún flujo visita, se resuelve con un flujo que la visite.
  - **Entre flujos:** si un flujo lo muestra, cuenta como usado en todos, porque la misma respuesta sirve a todas las
    pantallas que la piden.
  - **Límite:** un valor se compara tal como llega. Uno que la pantalla da con otro formato (una fecha, un teléfono
    con espacios) cuenta como no mostrado. Uno que la página ya tenía por otro lado (el email del propio usuario,
    guardado al entrar) cuenta como usado. Solo se vigila la pantalla principal de cada flujo.
- **15. Secretos guardados sin proteger.** `laru security hashes <env>` (y `security_hashes` por MCP) recorre las
  bases relacionales del entorno y toma sus columnas secretas: por la clase del Modelo de datos o, si no la tiene, por
  el nombre (`password`, `token`, `recovery_code`).
  - **Cómo lo comprueba:** lee hasta 50 valores de cada una con la identidad de solo lectura y mira su forma: un hash
    lento (bcrypt, argon2, scrypt, PBKDF2, SHA-crypt), un resumen rápido sin sal (MD5 o SHA en hex o base64) o el
    secreto tal cual. Solo guarda los recuentos, nunca un valor.
  - **Hallazgo:** `secret-stored-plain`, error si hay un valor tal cual y aviso si solo hay resúmenes rápidos.
  - **Dónde corre:** solo lee, así que vale cualquier entorno en marcha.
  - **Límite:** un token aleatorio de 32 o 64 caracteres hexadecimales se lee como resumen rápido.

## Fase 4 — Infraestructura y cadena de suministro

- **16. Configuración de infraestructura.** `laru security infra` (y `security_infra` por MCP) revisa cada proyecto.
  - **Trivy:** en modo configuración, sobre Dockerfiles, Kubernetes, Helm y Terraform. Corre en su contenedor fijado
    por digest, sin ninguna red (`--network none`) y con los chequeos que trae (`--skip-check-update`); el proyecto va
    montado en solo lectura.
  - **Laru:** revisa los compose, que Trivy no lee. Busca contenedores privilegiados, el socket de Docker montado, la
    red o los procesos del anfitrión, capacidades como `SYS_ADMIN`, imágenes sin versión o `latest` y secretos
    escritos como literal en el entorno, sin repetir nunca su valor.
  - **Hallazgo:** `iac-misconfig` por cada comprobación que falla: error si es crítica o alta, aviso si es media,
    informativo si es baja. En la web tiene su página, «Infraestructura».
  - **Límite:** una etiqueta que se mueve (`lts`) cuenta como versión fijada.
- **17. Exposición de red.** Qué publica cada pieza hacia fuera, frente a su zona.
  - **Compose:** lo cubre `zone-exposed` (punto 1): un almacén o algo interno que publica un puerto en el anfitrión.
    Ahora se lee también la dirección: un puerto publicado solo en `127.0.0.1` (o `::1`) no cuenta, y la página de
    zonas lo muestra como «solo en esta máquina».
  - **Kubernetes:** dentro de `laru security infra`, un Service de tipo LoadBalancer o NodePort saca del clúster lo
    que selecciona. Si es un almacén (por su imagen), es alto; si no, se dice como informativo, para que su zona lo
    juzgue. Los charts de Helm se leen ya renderizados.
  - **Límite:** los puertos que publica un servicio que se construye desde el código no entran en las zonas; solo los
    de las imágenes (almacenes e infraestructura).
- **18. Alcance real de las vulnerabilidades.** De cada librería vulnerable, dos preguntas: si la importa el código
  de su servicio (con los imports que Laru ya indexa por fichero) y si ese servicio corrió en el último run de algún
  flujo (lo dicen las trazas).
  - **Niveles, por este orden:**
    - **se usa:** la importa el código y su servicio corre en los flujos;
    - **solo importada:** la importa el código, pero ningún flujo pasa por su servicio;
    - **cargada:** no la importa el código, pero su servicio corre; la trae un framework, como Tomcat o un parser JSON;
    - **solo pruebas o herramientas:** la marca el lockfile como de desarrollo (con pnpm 9, si solo la traen
      devDependencies) o solo la importan pruebas y configuraciones de herramientas;
    - **sin uso visto.**
  - **Dónde se ve:** en la página Librerías, «Por alcance», y en `security_context`.
  - **Cómo empareja Maven:** por el paquete que nombra el artefacto, no por el grupo (`spring-security-web` →
    `org.springframework.security.web`), para que un grupo compartido como `org.springframework` no case todo.
  - **Límite:** un artefacto cuyo paquete no dice ni su grupo ni sus palabras (Tomcat con `org.apache.catalina`,
    `spring-webmvc` con `web.servlet`) cuenta como no importado, aunque sí está cargado.
- **19. Cadena de suministro.** `laru security supply` (y `security_supply` por MCP) revisa lo que hay en la máquina y no
  pregunta nada a ningún registro, porque preguntar ya revelaría los nombres de las dependencias.
  - **Licencias:** de cada librería que corre un servicio, en su versión fijada (las de desarrollo quedan fuera). Salen
    de sus propios ficheros: `node_modules` (también el almacén de pnpm), el `package-lock` o el POM del repositorio
    local de Maven y de sus padres. Se normalizan a SPDX y se comparan con `policies.licencias` de `laru.yaml`:
    `prohibidas` y `permitidas`. Sin política, se rechazan AGPL, GPL (no LGPL ni GPL con excepción de Classpath) y
    SSPL. En una alternativa (`OR`) basta con que una sirva.
  - **Lockfiles:** paquetes sin hash de integridad, descargados por http o tomados de git o de una carpeta
    (package-lock, pnpm-lock, yarn.lock), y manifiestos sin lockfile.
  - **Typosquatting:** dependencias directas cuyo nombre está a una letra (dos si es largo) de un paquete muy usado
    de npm o de PyPI.
  - **Imágenes base sin versión:** las cubre la 16 (Trivy y la regla de compose).
  - **Hallazgo:** `supply-chain`. En la web, Librerías → «Cadena de suministro».
  - **Límite:** sin `node_modules` ni el árbol de Maven resuelto en la máquina, la licencia no se sabe, y se dice
    cuántas faltan y cómo traerlas.

## Fase 5 — El agente como experto en seguridad

- **20. Revisión de seguridad de cada cambio.** `laru impact` (y la herramienta MCP `impact`) añaden una sección
  «security» al impacto que Laru ya calcula.
  - **Qué dice:**
    - la superficie de ataque: endpoints añadidos o quitados, y los nuevos que el código deja sin autenticación;
    - las operaciones de los contratos detrás de cada endpoint que cambia, con su «Auth», en qué contratos están y
      cuántas no la tienen o cuyo código pide otra cosa;
    - las amenazas del modelo cuyo elemento toca;
    - los cruces de zona en los que entran sus servicios.
  - **Avisos:**
    - si la superficie cambia y el modelo de amenazas no;
    - si un endpoint nuevo no pide autenticación;
    - si una operación cambiada no tiene «Auth».
  - **Dónde más aparece:** en la descripción del pull request que Laru escribe desde una Spec (sección «Seguridad»,
    en el idioma de la documentación). La guía que el hook da al agente le pide actualizar el modelo cuando la
    superficie cambia.
- **21. `security_context`** (fase 0.2) enriquecido con lo de cada fase. Junta las partes de las fases 1 a 5, cada
  una con lo último que se corrió, y abre con un resumen:
  - los hallazgos abiertos por gravedad, los ocho más graves con su tipo y sujeto;
  - cada prueba contra la app en marcha (autorización, inyección, sesiones, fuzzing, ZAP, caos, secretos guardados) y
    cada revisión del código y su construcción (librerías, infraestructura, cadena de suministro), con cuándo se
    corrió y en qué entorno, o el comando que la corre.
  - **Una sola parte:** `part` (en la CLI, `--part`) devuelve solo esa parte, sin el resumen, para no cargar todo:
    surface, libraries, reach, supply, zones, data, authz, injection, sessions, fuzz, zap, infra, findings, threats,
    missing.
- **22. Modo equipo rojo.** El agente ataca la app en marcha dentro de una sesión en vivo, con un tiempo límite (de 5
  a 120 minutos, 30 por defecto), y solo en el entorno de un flujo o en uno desechable. Va por MCP:
  - **`redteam_start`:** abre la sesión y le da el plan de ataque desde lo que Laru sabe (amenazas abiertas o con la
    evidencia en rojo, endpoints que no piden nada, operaciones sin «Auth», lo que dejó pasar la prueba de
    autorización, entradas que llegan a una consulta, amenazas sin caso de abuso), las direcciones del entorno y
    quién puede entrar, sin contraseñas.
  - **Durante la ronda:** el agente ataca con sus propias herramientas, solo ese entorno, y marca cada intento con
    `session_mark`.
  - **`redteam_found`:** apunta cada ataque que funciona con las peticiones que lo hicieron. Con el tiempo agotado,
    se niega.
  - **`redteam_stop`:** guarda la sesión como run y escribe cada hallazgo como borrador de un caso de abuso en
    Seguridad (`docs/security/`): un flujo `kind: abuse` cuyo spec repite las peticiones y pasa cuando la app las
    rechaza (un 4xx o 5xx, o un GraphQL con errores). Nunca pisa uno que exista.
  - **Dónde se ve:** las rondas, con lo que lograron, en `laru security redteam` y en la parte «threats» de
    `security_context`.
- **23. Avisos al editar.** Antes de editar un fichero, el hook de edición mira su ruta y lo que contiene.
  - **Qué detecta:**
    - autenticación o autorización: Spring Security, `@PreAuthorize`, JWT, passport, `PasswordEncoder`…;
    - criptografía: `Cipher`, `MessageDigest`, `createHash`, `SecretKeySpec`…;
    - configuración de seguridad: CORS, CSRF, cabeceras, TLS.
  - **Qué dice al agente:** qué toca el fichero, el servicio que es su dueño, las amenazas del modelo sobre ese
    servicio y las decisiones de seguridad. Le pide que, si el cambio altera cómo se autentica, se autoriza o se
    protegen los datos, actualice en la misma tarea la amenaza (mitigación, estado, «Evidencia») o la decisión.
  - **Cuándo:** una vez por fichero y sesión, también en ficheros a los que no hay ninguna pieza anclada.
  - **Límite:** se detecta por las palabras de los frameworks habituales; uno hecho a mano con otras palabras no se ve.

## Fase 6 — Medir el nivel

- **24. Nivel OWASP ASVS.** El nivel de ASVS 4.0.3 que alcanza el aplicativo, en la parte del estándar que Laru puede
  comprobar. No es una certificación del estándar entero, y la salida lo dice.
  - **Qué comprueba Laru:** 26 requisitos de los capítulos V1, V2, V3, V4, V5, V7, V8 y V14. Cada uno sale cumplido,
    fallido o sin evidencia, según:
    - un hallazgo que no está abierto (cabeceras, cookies, CORS, secretos en el código…);
    - una prueba que corrió y resistió (sesiones, autorización, inyección, fuzzing, ZAP, hashes);
    - los casos de abuso, los canarios y el modelo de amenazas.
  - **Lo que Laru no comprueba:** se declara a mano en la tabla «ASVS» de la Arquitectura. Cada fila lleva requisito,
    estado (`met` o `not-applicable`), por qué, nivel y hasta cuándo. Pasada esa fecha, cuenta como fallido. Donde Laru
    tiene evidencia, gana a la declaración.
  - **El nivel alcanzado:** el más alto cuyos requisitos, y los de los niveles de abajo, se cumplen o están declarados.
  - **Dónde se ve:**
    - en la web, la parte «Nivel ASVS» de Seguridad, por capítulo;
    - la parte `asvs` de `security_context` y de `laru security --part asvs`;
    - la política `asvs: 2` en `laru.yaml`: la puerta falla con cada requisito de nivel 2 o menos que no se cumple.
- **25. Riesgos aceptados.** Un hallazgo se acepta con motivo, responsable y caducidad.
  - **Al aceptar:** el responsable es un equipo o un rol; la fecha, de hoy a un año como mucho. Lo piden
    `laru findings accept <clave> --reason … --owner … --until AAAA-MM-DD` y el diálogo «Aceptar» de la web.
  - **Al caducar:** el hallazgo vuelve a abrirse. Con la política `aceptados: true` en `laru.yaml`, la puerta falla con
    cada aceptación caducada y con cada una sin responsable o sin fecha (las escritas antes de pedirlos).
  - **Dónde se ve:** la parte «Riesgos aceptados» de Seguridad en la web y la parte `accepted` de `security_context`.
    Cada uno sale vigente, caducado, incompleto o «ya no se ve» (su hallazgo desapareció: la aceptación sobra).
  - **Postmortem:** su campo «Regresión» nombra el flujo que repite lo que pasó (un caso de abuso si fue un ataque).
    `laru check` avisa del postmortem que no tiene ninguno, y del flujo que ninguna amenaza nombra en su «Evidencia».

## Orden

Fase 0 → 1 (el diseño declarado es lo que las pruebas comprueban) → 3.13 canarios y 2.6 autorización (lo más valioso
y propio de Laru) → resto de fase 2 → 4 → 5 → 6. Cada punto es un commit propio en `main`.
