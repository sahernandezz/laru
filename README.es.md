<p align="center">
  <img src="docs/assets/logo.svg" width="96" height="96" alt="Laru">
</p>

<h1 align="center">Laru</h1>

<p align="center">
  <b>Un IDE de alto nivel: tu aplicativo se desarrolla desde su documentación viva.</b><br>
  Describes el aplicativo entero en su documentación, tu agente de IA lo construye en el código,
  las pruebas grabadas demuestran que funciona y Laru mantiene las tres cosas de acuerdo.
</p>

<p align="center">
  <img alt="Versión" src="https://img.shields.io/badge/versi%C3%B3n-0.2.0--beta.1-22D3EE">
  <img alt="Licencia" src="https://img.shields.io/badge/licencia-FSL--1.1--ALv2-0E3B45">
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A5%2024-3c873a">
  <img alt="Local" src="https://img.shields.io/badge/todo%20corre-en%20tu%20m%C3%A1quina-444">
</p>

<p align="center"><a href="README.md">English</a> · <b>Español</b></p>

<p align="center">
  <a href="https://github.com/sahernandezz/laru">github.com/sahernandezz/laru</a>
</p>

<p align="center">
  <img src="docs/images/es/estudio.png" alt="El estudio de Laru: el vídeo de la prueba, el mapa que enciende lo que pasa, la consulta SQL con sus filas y la línea de tiempo por servicio" width="100%">
</p>

> **Beta.** Laru ya se usa a diario sobre aplicativos reales, pero puede cambiar entre versiones `0.x`.
> Cuéntanos lo que falle en [Issues](https://github.com/sahernandezz/laru/issues).

---

## Qué es

Un IDE de siempre trabaja con ficheros. Laru trabaja un nivel por encima, con el aplicativo entero: sus repositorios,
servicios, bases de datos, colas y fronts, vistos como módulos, contratos, flujos y ADR.

Su fuente de verdad es la **documentación**: dice qué debe ser el aplicativo. A partir de ella se trabaja en un ciclo:

1. **Documentas** el aplicativo con piezas que siguen un estándar: módulos, contratos, modelos de datos, flujos,
   ADR y guías. Laru mide que cada una sea asertiva y te dice qué sección falta por documentar.
2. **Desarrollas desde esa documentación.** Tu agente de IA (Claude Code, Codex u otro) lee la pieza, recibe el
   contexto exacto del código que toca y el procedimiento de cada tarea, y construye el código para que la cumpla.
3. **Lo pruebas** con flujos de punta a punta grabados, en un entorno entero con datos: el vídeo de cada prueba y la
   traza de todo lo que pasó por dentro. Y lo atacas como lo haría alguien de fuera, para ver qué resiste.
4. **La documentación sigue viva.** Laru la contrasta con el código, que lee de cada repositorio, y con lo que vieron
   las pruebas. Avisa de lo que deja de ser cierto, de lo que falta y de lo que el código contradice.

Laru vive **alrededor** de los repositorios de tu aplicativo, nunca dentro de ellos. No es un editor de código: el código
lo escribes tú, o tu agente, con el editor de siempre. Tampoco despliega ni vigila producción: trabaja en tu máquina.

Todo corre en tu máquina. Nada sale de ella: ni el código, ni los datos, ni los correos que tu aplicativo envía.

### La interfaz, por lo que vienes a hacer

El menú se agrupa en cuatro:
- **Ver:** «Mapa y estado», la casa de Laru; «Seguridad»; y «Aplicación», el árbol de la documentación.
- **Probar:** «Pruebas», los runs y «Mocks y fallos».
- **Construir:** los módulos, los procesos, los clientes y las piezas con las que se planifica y se diseña.
- **Operar:** «Infraestructura», los entornos y los proyectos.

Pruebas, Seguridad, Infraestructura, la documentación y los Ajustes tienen cada uno su propio menú a la izquierda.
`⌘K` busca cualquier pieza, pantalla o acción.

## Cómo se desarrolla con Laru

Una feature nueva, por ejemplo devolver un pedido, de principio a fin:

1. **La describes.** Primero su Spec: qué va a cambiar, en qué piezas y qué flujo prueba cada criterio de
   aceptación. Después, en su módulo, qué hace y sus reglas, la operación que añade a su contrato y los pasos de su
   flujo. Puedes escribirlo tú en la interfaz, o pedírselo a tu agente: «especifica las devoluciones». Laru comprueba
   que cada pieza sea asertiva y que lo que nombra exista.
2. **Tu agente la construye.** Le pides «desarrolla las devoluciones». Lee la pieza, recibe el contexto exacto del
   código que toca y tus instrucciones, y escribe el código en el repositorio para que la cumpla.
3. **Laru la prueba.** Levanta el entorno con sus datos y juega el flujo: queda el vídeo y la traza de cada servicio.
   Si falla, el estudio dice dónde. La Spec dice en qué punto está: sin empezar, en construcción o hecha.
   Está hecha cuando el flujo de cada criterio pasó después de su último cambio y ninguna de las piezas que cambia
   está desactualizada.
4. **Queda viva.** La pieza se verifica contra el código. Si mañana alguien cambia ese código, Laru la marca como
   desactualizada y te enseña qué cambió, como un pull request.

## 1. Documentar

### Documentación viva, con un estándar

La documentación es el origen de todo lo demás: dice qué debe ser el aplicativo, y desde ella se desarrolla.
El aplicativo, sus módulos, flujos, escenarios, ADR, modelos de datos, guías y arquitectura son
**piezas** con un estándar que dice qué va en cada una, sin poner techo a cuánto. Cada pieza:
- tiene una nota que mide que sea **asertiva**, no corta: avisa de un endpoint que el código no tiene,
  de las frases vagas («probablemente», «etc.», «TODO») y de una sección que repite el resumen;
- se valida en CI con `laru check`;
- admite **cualquier diagrama** de las 27 clases, en cualquier sección. Cada tipo de pieza sugiere los suyos,
  con cómo se dibuja cada uno, y un diagrama sube la nota.

Los diagramas son del motor propio de Laru: interactivos, con movimiento y en perspectiva, y se editan en su lienzo o como texto (Mermaid).

La ficha de cada pieza abre con su resumen: sus cifras y «Lo que falta». Su pestaña **«Código»** muestra, como un
pull request, qué cambió en el código anclado de cada pieza.

El agente escribe el contrato de cada endpoint al escanear, y `laru check` señala los que ningún contrato documenta.
Una pieza que sobra se elimina desde su cabecera o con `laru docs delete`; antes, Laru avisa de qué piezas la nombran.

<img src="docs/images/es/documentacion.png" alt="La documentación: el árbol del aplicativo con sus módulos y flujos, y la ficha del aplicativo con sus cifras y lo que falta">

### Qué falta por documentar

Cada sección de Laru tiene su documentación: el aplicativo, sus proyectos, sus servicios, almacenes y sistemas
externos, sus clientes (los fronts), sus módulos con sus contratos, modelos de datos, glosarios, planes de pruebas,
escenarios y flujos, y las piezas del aplicativo (arquitectura, ADR, convenciones, guías, stack,
versionamiento, infraestructura y secretos).

`laru docs todo` (para el agente, `knowledge_todo`) lista lo que aún falta en cada una, en el orden de escribirlo. Lo
que el mapa lee del código y no tiene pieza también sale: un proyecto, un servicio o un sistema externo sin documentar.
Cuando pides a tu agente documentar el aplicativo, no lo da por terminado mientras la lista tenga algo, y lo que solo
sabes tú, como el plan, te lo pregunta.

## 2. Desarrollar

### Desarrollar desde la documentación, con tu agente de IA

Abre `claude` (o Codex) en el workspace y ya sabe dónde está todo. Cuando le pides una feature, empieza por su
documentación (su Spec, el módulo, el contrato, los pasos del flujo), construye el código para que la cumpla, la prueba con su
flujo y verifica que la documentación sigue diciendo lo que el código hace:
- **Servidor MCP:** `.mcp.json` lo declara, con herramientas para el mapa, la documentación, los entornos, los runs y las sesiones en vivo, la seguridad, y las pruebas, los quality gates y la entrega del proyecto (cobertura, mutación, gates, cambios de contrato, trazabilidad, notas de versión, Specs y pull requests, CI, vulnerabilidades, SBOM, pruebas de carga, DORA).
- **Guías del workspace:** `CLAUDE.md` y `AGENTS.md` explican cómo se documenta y cómo se prueba. Se reescriben
  con cada versión de Laru, así una actualización le llega al agente en la siguiente sesión.
- **Empieza sabiendo dónde está:** cada sesión arranca con la aplicación y sus módulos, el estado de cada entorno,
  los flujos con su último resultado, tu working agreement y cómo se hace cada cosa con Laru (un agente sin hooks
  lo pide con `laru start`). También se puede abrir en la carpeta de Laru: trabaja sobre el último workspace que abriste.
- **Contexto:** `laru context <pieza>` da al agente lo justo antes de tocar algo. El de un servicio dice cada
  endpoint en un renglón, con quién lo llama y qué flujos lo recorren; el de un endpoint, qué hizo en los runs.
  Avisa cuando tu copia del repo no coincide con lo que leyó el mapa. `laru ask "¿quién escribe la tabla files?"`
  responde sobre el mapa y la documentación.
- **Tu working agreement:** para qué usas el workspace, tus ramas, las ramas donde no se edita código, lo que nunca
  se hace y lo que pide confirmación. Es de cada persona y no entra en git; el agente la lee siempre.
- **Hooks para Claude Code que hacen cumplir, sin frenarlo:** preguntan al servicio de Laru, que tiene la documentación
  en memoria, y responden en unos 45 ms aunque el workspace sea grande. Antes de editar, el agente recibe las convenciones del archivo;
  después, se bloquea si las rompe. No puede escribir `docs/` a mano, ni editar en una rama protegida, ni lanzar
  un comando que tu working agreement prohíbe; uno que pide confirmación se detiene a preguntarte. Al terminar,
  se le pide revisar la documentación del código que tocó.
- **Docker, siempre por Laru:** el agente no usa `docker` desde su terminal (el hook lo impide); Laru lo hace por él: `laru up`, `laru logs`, `laru exec <servicio> -- <orden>`, `laru db query`.
- **Tus instrucciones, en el momento que tocan:** lo que escribes en «Cómo se trabaja» (cómo quieres que haga un PR, un commit, las pruebas…) le llega al agente con cada petición que habla de ello y antes de cada entrega; cualquier agente las lee con `laru rules`.
- **El estándar, también para el agente:** `knowledge_shape` le da qué va en cada pieza, los diagramas sugeridos
  y el catálogo entero, con cómo se dibuja cada uno. `knowledge_write` le avisa de lo que no se puede comprobar
  y rechaza un diagrama que no se dibuja o una pieza por debajo de la nota que exige tu política.
- **Cada tarea con su procedimiento:** la guía del agente dice paso a paso, con sus herramientas y con cuándo
  ha terminado, cómo se documenta, cómo se escribe o se arregla un flujo, cómo se cambia código y cómo se levanta
  o se investiga un entorno con sus datos. Cuando pides una de esas tareas, el agente recibe su procedimiento
  con tu petición, una vez por sesión.

### El mapa del sistema, leído del código

Antes de tocar el código, tú y tu agente ven qué hay. Laru lee cada proyecto en su lenguaje (Java con Spring o Quarkus, Node, Python con FastAPI, Flask o Django, Go, .NET, Ruby on Rails, PHP con Laravel o Symfony, Rust, Angular, React y más)
y construye el mapa:
- servicios y endpoints, con los prefijos de sus routers y grupos aunque se monten en otro fichero;
- llamadas HTTP y eventos;
- almacenes y externos.

Cada línea del mapa dice de dónde sale: si está en el código, si se observó en una prueba o si se dedujo.
Cada servicio, almacén y externo lleva el logo de su tecnología, como en Docker Desktop.

El mapa vive en «Mapa y estado», la casa de Laru. Al elegir una pieza, su ficha se abre debajo del mismo dibujo, con
sus cifras y lo que le falta.

La ficha de un servicio da el contrato de cada endpoint: para qué sirve, qué recibe y qué responde.
Y el de cada evento que publica o consume: para qué es, qué lleva y por qué clave va, con lo que dice su código.
También explica el resto: qué comprueba cada prueba, para qué es cada librería y cada variable, y con quién habla.
Las pruebas del propio proyecto, en cualquier lenguaje (JUnit con Maven o Gradle, Vitest, Jest, pytest, go test, dotnet test, RSpec, PHPUnit, cargo test), dicen si pasan, caso por caso, y se ejecutan desde allí con su herramienta.
Aparte, en «Datos reales», está lo que vieron los runs y en qué se aparta del contrato.

<img src="docs/images/es/mapa.png" alt="La ficha del servicio backend bajo el mapa: endpoints, flujos que pasan, cobertura, librerías vulnerables, pruebas y lo que falta">

## 3. Probar lo que desarrollaste

### Entornos con datos, para explorar

Para probar lo que desarrollas, `laru up` levanta el sistema entero, construye solo lo que cambió y espera a que esté
listo. Desde la interfaz exploras:
- **Bases de datos:** Postgres, MySQL, MongoDB y Redis, con consultas, filtros y edición que enseña el `UPDATE` antes de aplicarlo.
- **Colas:** Kafka y RabbitMQ, con temas, mensajes recientes y publicación.
- **Almacenamiento:** S3 y MinIO.
- **Correo y mensajes:** el correo (SMTP), los SMS y la API de cualquier proveedor de correo, SMS, WhatsApp o
  notificaciones se atrapan en local, para leerlos y abrir sus enlaces. Un mock propio publica en `http://laru-mailbox/messages`.
- **Mocks:** cada uno muestra lo que respondió, con cuántas llamadas y qué estados, y las peticiones que le llegan en vivo.
- **Variables y secretos:** cada clave dice qué nivel gana y quién la lee; los secretos van cifrados en disco.

Para volver a un estado, `laru snapshot` lo guarda y `laru reset` lo restaura en segundos.

<img src="docs/images/es/datos.png" alt="El explorador de bases de datos con lo que dejó un run: los esquemas y sus tablas, las filas y quién escribe en cada una">

### Pruebas grabadas, con la traza de todo el sistema

Un flujo es la prueba de que el aplicativo hace lo que su documentación dice: sus «Pasos» se escriben en la pieza y
un spec de Playwright los juega de extremo a extremo. Cada run guarda:
- el vídeo;
- los pasos;
- la traza de todo el sistema: cada petición HTTP con su cuerpo, cada consulta SQL con las filas que devolvió,
  cada mensaje de Kafka, los eventos del servidor y los logs de cada servicio;
- con `otel: true` en el `envs/<env>.yaml`, los spans de OpenTelemetry que mandan los servicios a un Collector que
  Laru añade al entorno: por servicio, con su duración y sus errores. Instrumentar el código es cosa del proyecto, y un
  exportador gRPC lo dice con `OTEL_EXPORTER_OTLP_PROTOCOL=grpc`;
- los datos que dejó al terminar: las tablas, las colecciones, las claves, las colas, los ficheros, los correos
  y las variables. Se ven en las mismas pantallas que en vivo, aunque el entorno esté apagado;
- la accesibilidad y el rendimiento web de cada paso: lo que axe-core encuentra en la página que el paso cargó o cambió,
  y sus Web Vitals (LCP, CLS, INP). Lo que pasa del presupuesto del workspace (`policies` en `laru.yaml`) es un hallazgo.

La historia grabada se mueve como una persona: un cursor se desliza hasta lo que toca cada acción y lo que rellena
se escribe tecla a tecla, así que el vídeo se sigue a velocidad normal. Los casos y la preparación de datos van a
velocidad de máquina, y `storyPaceMs: 0` lo apaga.

Cada flujo elige el tamaño de su pantalla (`screen: 1920x1080` o `390x844` para un móvil en su `flow.md`).
Con `device: ios` o `device: android`, Maestro lo juega en un simulador de iOS o un emulador de Android de tu máquina, con su vídeo, sus pasos y la traza de lo que pidió el teléfono.
Sus «Variantes» juegan la misma historia entera otra vez, con otros datos o desde otro escenario, cada una con su vídeo y su resultado.
`laru test --affected` corre solo los flujos que toca tu cambio. Si un flujo se comporta distinto del comportamiento aprobado, Laru te lo dice.
Lo mismo con lo que se ve (regresión visual): al aprobar el comportamiento, las capturas de cada paso quedan junto a él como referencia, y Laru marca el paso cuya pantalla cambia más del 0,5 % de sus píxeles (`policies.visual`), con la diferencia en rojo.

Todo lo que prueba el aplicativo está en «Pruebas». Su resumen dibuja sobre el mapa lo que prueba cada pieza (sus
flujos, sus pruebas y su cobertura) y cuenta lo que cumple, lo que tiene problemas y lo que está pendiente. Su menú
lleva a los quality gates, los desacuerdos entre la documentación, el código y las pruebas, los flujos, la
trazabilidad, las pantallas (la accesibilidad y el rendimiento de cada paso), las pruebas de código, la cobertura,
la mutación, los contratos y la carga con sus SLO.

<img src="docs/images/es/pruebas.png" alt="Pruebas: lo que se prueba de cada pieza sobre el mapa, y lo que cumple, tiene problemas o está pendiente">

### El estudio: un run como en un editor de vídeo

Todo a la vez, sin hacer scroll:
- el vídeo de la prueba;
- el **mapa**, que enciende lo que pasa a medida que avanza el flujo;
- el **Recorrido**: los pasos del flujo con lo que esperan y cómo fueron y, dentro de cada uno, cada petición en orden, bajo la acción que la provocó, con su camino por los servicios y lo que llevó y recibió;
- una línea de tiempo con una pista por servicio.

Para moverte: `Espacio` reproduce, `←` `→` pasan de mensaje en mensaje y `P` recorre paso a paso.
Empieza a 1×; 0,25×, 0,5× y 2× están a un clic.
La imagen de arriba del todo es el estudio.

### En vivo

Usas el aplicativo tú mismo, dentro de Laru, en tu navegador o en un teléfono (un simulador de iOS o un emulador de Android), mientras Laru lee la traza del sistema entero.
Marcas lo que vas haciendo con `M`, y cada acción aparece con todo lo que provocó.

Al terminar, la sesión se guarda como un run y se convierte en el borrador de un flujo o de un escenario.

<img src="docs/images/es/en-vivo.png" alt="Una sesión en vivo guardada: la petición GraphQL de un ataque, con su cuerpo, su respuesta y las marcas de la sesión">

### Una aplicación que ya corre, por su URL

Si el aplicativo no se levanta en Laru (el tuyo en `localhost`, un QA desplegado o un sitio público), créale un entorno
con su dirección: «Nuevo entorno por URL» en Entornos o `laru env init qa --url https://qa.miapp.com`.
Laru no lo levanta ni lo cambia: lo abre en su navegador, y lo que ve ese navegador es la traza.
Queda cada petición de la página, con su cuerpo y su respuesta, y lo que la página dice en su consola.
Se graba en vivo, se convierte en flujo y sus pruebas corren contra esa dirección. Lo que pasa detrás, en sus servicios y sus bases, no se ve.

### La nube, en local

Si el aplicativo usa servicios gestionados de una nube, el entorno los levanta dentro con `emulators: [aws]` en `envs/<env>.yaml`
(LocalStack: S3, SQS, SNS, DynamoDB, Kinesis y Secrets Manager), `gcp` (los emuladores de Pub/Sub y Firestore) o `azure` (Azurite).
Un entorno conjunto levanta uno de cada nube que pidan él o sus proyectos, compartido por todos los que la piden; un proyecto que ya corre el suyo (o el de otro, por `share`) lo conserva.
Los servicios que usan su SDK, en cualquier lenguaje, apuntan a ellos con una región y unas credenciales que ninguna cuenta real tiene
(S3 va por ruta, así que el cliente necesita `forcePathStyle`, y `laru up` avisa de los SDK antiguos que no leen `AWS_ENDPOINT_URL`);
`laru env init` lo ofrece cuando el código o el Terraform los usa. Un proyecto que se despliega en Kubernetes tiene también su entorno:
`laru env init k8s --from-k8s api:deploy/k8s` corre sus Deployments con sus imágenes, puertos y ConfigMaps (o los de su chart de Helm),
y el valor de cada Secret sale del vault.

### Seguridad: el aplicativo, atacado como lo haría alguien

«Seguridad» tiene su propio apartado. Su resumen dibuja el aplicativo como lo ve un atacante: una columna por zona de
confianza, cada pieza con su riesgo y por qué, y en rojo el camino de Internet a tus datos sensibles. Encima,
«Qué arreglar primero». Todo se lee también con `laru security` y, para el agente, con `security_context`.

- **El diseño, declarado y comprobado:** cada pieza en su zona de confianza, cada columna con su clase (personal,
  financiera, secreta…), quién puede llamar a cada operación y cada amenaza con su evidencia. Una amenaza solo cuenta
  como mitigada mientras su evidencia pasa.
- **Pruebas contra la app en marcha,** solo en el entorno de un flujo o en uno declarado desechable: autorización
  (`laru security authz`), inyección dirigida por las trazas (`inject`), sesiones y tokens (`session`), fuzzing desde
  los contratos (`fuzz`), OWASP ZAP dentro de la red del entorno (`zap`) y caos que tumba una pieza para ver si los
  flujos aguantan (`chaos`).
- **Los datos en ejecución:** los valores sensibles de cada flujo seguidos hasta donde no deben estar (un log, una URL,
  un externo), los campos que la API manda y ninguna pantalla usa, y los secretos guardados sin un hash lento.
- **Infraestructura y cadena de suministro:** Trivy sobre Dockerfiles, Kubernetes, Helm y Terraform, lo que cada pieza
  publica hacia fuera, qué librerías vulnerables usa de verdad tu código, y licencias, lockfiles y nombres parecidos a
  paquetes conocidos, sin preguntar a ningún registro.
- **Reproducir:** cada vulnerabilidad encontrada se convierte con un clic en un caso de abuso (`laru security replay`):
  un flujo que repite el ataque por el API, como quien lo hizo, y que pasa cuando la app lo rechaza. Viven en
  `docs/security/`, aparte de los flujos de los módulos.
- **Tu agente, experto en seguridad:** el impacto de cada cambio dice qué superficie de ataque toca; en modo equipo
  rojo ataca un entorno desechable con tiempo límite y deja cada ataque que funciona como un caso de abuso; y el hook
  le avisa antes de editar autenticación, criptografía o configuración de seguridad.
- **El nivel:** el nivel OWASP ASVS que alcanza el aplicativo, por capítulos, y los riesgos aceptados con motivo,
  responsable y fecha de caducidad.

<img src="docs/images/es/seguridad.png" alt="Seguridad: el riesgo del aplicativo, qué arreglar primero y el mapa por zonas de confianza">

## 4. Mantener viva la documentación

### Mapa y estado, de un vistazo

La casa de Laru es el aplicativo vivo. Arriba, dónde está tu desarrollo: qué entornos están en marcha, el último run,
qué tocan tus cambios y seis cifras (flujos, cobertura, pruebas de código, vulnerabilidades, amenazas y entornos).
Debajo, la arquitectura entera: cada servicio es una tarjeta con su cobertura, sus vulnerabilidades, sus pruebas y sus
flujos, y cada conexión dice qué lleva y el tráfico que vieron los runs. Las capas «Calidad» y «Seguridad» recolorean
el mismo dibujo, y cada desacuerdo entre la documentación, el código y lo que vieron las pruebas tiene su sitio.

Las pantallas se actualizan solas cuando un agente, un editor o la CLI cambia algo del workspace, sin recargar.
Lo que importa llega como aviso: un run que falló, Docker que dejó de responder o una limpieza que liberó espacio.

<img src="docs/images/es/estado.png" alt="Mapa y estado: seis cifras y la arquitectura, cada servicio como una tarjeta con su cobertura, sus vulnerabilidades, sus pruebas y sus flujos">

### Infraestructura, dibujada desde su código

«Infraestructura» tiene su propio apartado. Su resumen dibuja el despliegue, también en perspectiva, desde el compose,
el Terraform o los manifiestos de Kubernetes, y su menú lleva a los entornos de producción, la topología, la red, la
configuración, los pipelines, las imágenes, las versiones, los SLO, los runbooks y el coste.

- El diagrama de despliegue sale del Terraform de los repos: cada nube con su región, sus redes y clústeres, y dentro lo que corre, lo que guarda datos y lo que lleva mensajes.
- También de sus manifiestos de Kubernetes y sus charts de Helm: un marco por namespace, con sus workloads y los Ingress delante. El Terraform es parte del mapa: un almacén o un tema dice qué servicio gestionado es (RDS, ElastiCache, S3, SQS, Pub/Sub, Service Bus, un tema de Kafka…), lo que declara y ningún código usa todavía aparece como pieza propia con su fichero y su línea, y cada servicio dice dónde corre (Lambda, ECS, Cloud Run, App Service o Kubernetes) con su memoria, su CPU y sus réplicas.
- Su coste al mes por recurso, cuando lo pides y con tu infracost (`laru infra cost`): infracost envía a su API de precios el tipo, el tamaño y la región de cada recurso, nunca tu código.
- Su «Entrega (CI/CD)» se escribe junto a lo que hacen los pipelines (GitHub Actions, GitLab CI, Jenkins, Azure Pipelines, Bitbucket): qué los dispara, qué hace cada job y a qué entorno despliega.
- `laru check` avisa de un entorno al que despliega un pipeline y que la pieza no nombra.
- «Ver el estado del CI» (o `laru ci status`) dice el último run de cada pipeline en GitHub o GitLab, con su rama y su enlace, leído con tu `gh` o `glab` solo cuando lo pides; «Ejecutar en local» (o `laru ci local <repo>`) lo corre en tu máquina antes del push, con `act` o `gitlab-ci-local`; nunca un job que despliega.
- Su sección «SLO» (latencia p95 y p99, tasa de errores y disponibilidad de un servicio o de una operación de un contrato) se mide con lo que vio el tap en los últimos runs, y su p95 con la última prueba de carga de sus operaciones; la pieza enseña cada objetivo frente a lo medido y `laru check` avisa del que no se cumple.

<img src="docs/images/es/infraestructura.png" alt="Infraestructura: el despliegue dibujado en perspectiva desde el compose, con su servidor, su red, sus servicios y sus volúmenes">

### Las piezas, junto a lo que dice el código

Cada pieza muestra a su lado lo que Laru lee de los repositorios, y avisa donde no coinciden:
- **Cobertura de las pruebas:** cada proyecto muestra cuánto de su código ejecutan sus pruebas, según el informe que deja su build (JaCoCo, lcov, Cobertura, `go test`, Clover o SimpleCov), con sus ficheros menos cubiertos. «Medir la cobertura» (o `laru tests coverage <repo>`) corre todas sus pruebas con cobertura en Java, JavaScript, Python, Go, .NET, Ruby, PHP y Rust, con la herramienta de cada uno y sin tocar su build. «Pruebas › Cobertura» la reúne proyecto a proyecto. «Lo que cambiaste» (o `laru tests diff-coverage <repo>`) dice qué parte de tus líneas cambiadas ejecutan las pruebas, frente al mínimo del workspace.
- **Contrato:** «Verificar contra el entorno» (o `laru test contracts [entorno]`) envía cada operación a su servicio en un entorno levantado, con la ruta y el cuerpo de su columna «Ejemplo», y comprueba que el estado, el tipo de contenido y los campos de la respuesta son los que declara el contrato. Lo que falla es un hallazgo `contract-broken`, y lo enviado cuenta como el nivel de contrato de los planes de pruebas.
- **Mutation testing de lo cambiado:** «Mutar lo cambiado», en la misma pestaña (o `laru tests mutation <repo>`), muta los ficheros de código que cambiaste desde la referencia con la herramienta de cada ecosistema (Stryker, PIT para Maven y Gradle, Stryker.NET, mutmut, Infection, cargo-mutants, gremlins o go-mutesting, mutant) y dice cuántos mutantes matan tus pruebas y cuáles sobreviven, con su fichero, su línea y su mutador, frente al mínimo `mutacion` del workspace si lo tiene.
- **Plan de pruebas:** cada fila de su alcance se contrasta con las pruebas reales del código de su objetivo, en cualquier lenguaje, con sus flujos y con la cobertura frente a su mínimo; `laru check` avisa de lo que pide y nada prueba.
- **Pruebas de carga:** la «Carga» de un plan de pruebas dice, por fila, una operación de un servicio o un flujo, sus usuarios virtuales o sus peticiones por segundo, cuánto dura y sus presupuestos (p95 y errores). `laru test load <entorno>` las corre con k6 contra el entorno, solo contra sus propios servicios; la página del plan muestra lo que midió cada una y `laru check` avisa de la que se pasa.
- **Matriz de trazabilidad:** «Pruebas › Trazabilidad» (o `laru docs trace`) pone cada criterio de aceptación de las Specs y de los módulos, y cada caso de uso, junto al flujo que lo prueba, las pruebas del código que lo nombran y su último resultado, con filtros por estado; `laru check` avisa del criterio de una Spec activa que su flujo aún no prueba.
- **Spec, ticket y pull request, en los dos sentidos:** la Spec enlaza su ticket (una URL, una clave como `PROJ-123` o `#123` para un issue de GitHub o GitLab) y lee su estado cuando lo pides: el de un issue de GitHub con tu `gh`, el de GitLab con tu `glab`, y el de Jira con tu CLI de Jira ([jira-cli](https://github.com/ankitpokhrel/jira-cli), configurada con `jira init`); un ticket de Linear solo se enlaza. «Copiar la descripción del PR» (o `laru pr body [<sp:x>]`) escribe la descripción del pull request desde la Spec: su objetivo, sus cambios, sus criterios con sus flujos y últimos resultados, el impacto de los cambios actuales, su diff coverage, la evidencia y la línea `Spec: sp:x` que vuelve a ella. `laru pr open [<sp:x>] --yes` abre el PR (en GitLab, el merge request con `glab mr create`) y anota su URL en la meta `pr` de la Spec, cuya página lee su estado, su revisión y su merge (o `laru pr status`); `laru spec close <sp:x> --yes` cierra el issue, o mueve el de Jira a Done (`--status` para otro), cuando la Spec está hecha. Sin `--yes` solo dicen lo que harían. `laru spec for [<ref>]` dice qué Spec trabaja un ticket, un PR (también uno abierto a mano, por la línea `Spec:` de su descripción) o una rama (la del checkout, si no das ninguna), y `laru pr` la toma cuando no nombras ninguna.
- **Métricas DORA:** la ficha del aplicativo, en «Cómo entrega (DORA)» (o `laru dora`), da la frecuencia de despliegue, el lead time for changes, el change failure rate y el time to restore de los últimos 90 días, desde las etiquetas, los pipelines que despliegan en cada push a la rama de referencia, los fix y revert, y los postmortems cuando los hay.
- **Arquitectura:** sus «Reglas de dependencias» (qué módulo, proyecto o ruta puede depender de cuál) se comprueban contra las importaciones de cada fichero, en cualquier lenguaje y también de un proyecto a otro (en Python, una aproximación: lo que alcanza un import depende de desde dónde se ejecuta); `laru check` avisa de cada importación que rompe una, con su fichero y su línea.
- **Deuda técnica:** cada módulo muestra la de su código (su tamaño, sus ficheros más grandes, sus funciones más complejas y más largas, los bloques que se repiten y las marcas de deuda de sus comentarios), y la ficha del aplicativo, lo peor de todo él.
- **Versionamiento:** la pieza dice qué trae la siguiente versión de cada proyecto desde su última etiqueta (Specs hechas, ADR aceptados, commits por tipo) y qué número le toca; `laru docs release-notes` lo da en Markdown.
- **Contratos:** Laru compara cada contrato con su versión anterior (su fichero en la última etiqueta del workspace, y los OpenAPI de cada proyecto desde su última etiqueta) y dice qué cambio rompe a quien llama (una operación quitada o movida, un campo o un estado de respuesta quitado, un tipo cambiado, un campo o parámetro obligatorio nuevo) y cuál no; las notas de versión lo cuentan y piden una mayor, y `laru docs contract-changes` lo lista (termina con 1 ante un cambio incompatible).
- **Feature flags:** Laru lee los flags que consulta el código en todos los lenguajes (LaunchDarkly, Unleash, OpenFeature, ConfigCat, Flagsmith, GrowthBook, `@ConditionalOnProperty` de Spring, variables `FEATURE_*`/`FF_*`); cada servicio los lista en su pestaña «Feature flags», y `laru check` avisa del que falta en «Feature flags» de la pieza Versionamiento, del documentado que ya no está en el código y del que pasó su fecha de retirada.
- **Runbooks:** cada runbook se verifica contra el mapa y Laru: las piezas que enlaza, los comandos `laru` que corre, sus entornos y los servicios, variables, temas y tablas que nombra en código. Su página dice qué ya no existe, y `laru check` lo avisa (`runbook-stale`).
- **Postmortem:** la pieza de un incidente (resumen con impacto y duración, línea de tiempo, causa raíz, qué funcionó y qué no, acciones) contrasta cada acción con lo que fue de ella: `laru check` avisa de una vencida sin hacer y de una cuya Spec no está hecha.
- **Secretos:** la pieza Secretos muestra los que están escritos en el código de los repos (claves de proveedores, claves privadas, credenciales en URLs, contraseñas en la configuración), en cualquier lenguaje, sin enseñar nunca el valor.
- **Auth y modelo de amenazas:** lo que pide cada endpoint a quien llama sale de su código, en cualquier lenguaje, y se contrasta con la columna «Auth» de su contrato (`auth-mismatch`). La pieza Arquitectura tiene su modelo de amenazas STRIDE y la lista de las que sugiere el mapa (endpoints sin auth, llamadas a sistemas externos, almacenes con secretos, subidas de ficheros); `laru check` avisa de una amenaza sin mitigación.
- **Modelos de datos y migraciones:** las migraciones de cada servicio (Flyway, Liquibase, Prisma, Knex, Sequelize, TypeORM, Alembic, Django, golang-migrate, goose, dbmate, EF Core, Rails, Laravel, Doctrine, Diesel y sqlx) se listan en el orden en que se aplican, con la versión en la que dejan la base de datos y las tablas que crea o cambia cada una; `laru check` avisa de una entidad cuya tabla no crea ninguna migración.
- **Datos de prueba inventados:** `laru scenario synth <ds:x|schema.tabla>` escribe filas inventadas desde el DDL de los repos, su SQL o las migraciones de sus ORM (por el tipo y el nombre de cada columna, las mismas con la misma semilla, los padres antes que sus filas y nunca datos reales); junto al `scenario.md` como `<slug>.<almacén>.sql`, el escenario las juega al aprovisionarse.
- **Vulnerabilidades de las librerías:**
  - La pestaña «Librerías» de cada servicio marca las que tienen vulnerabilidades conocidas, con su gravedad y la versión que las corrige.
  - Se revisan en npm, Maven, PyPI, Go, NuGet, RubyGems, Packagist y crates.io; con lockfile entran también las dependencias de las dependencias.
  - Maven y Gradle no tienen lockfile: «Resolver su árbol y revisar» (o `laru deps audit --resolve`) le pide a su propia herramienta el árbol entero, que se guarda en el estado de Laru y vale hasta que cambia su build.
  - Laru descarga la base pública de OSV y la cruza en tu máquina (`laru deps audit` también lo hace).
- **Vulnerabilidades de las imágenes:** «Revisar la imagen», en la misma pestaña (o `laru images audit [entorno]`), pasa Trivy por la imagen que Laru construye para cada entorno: cuántas tiene de cada gravedad, sus críticas y altas, y el digest de la imagen revisada.
- **SBOM:** «Descargar el SBOM» en esa pestaña, o en la pestaña «Código» de un proyecto (o `laru sbom <svc:x|repo:x> --out fichero`), da el de un servicio o un proyecto en CycloneDX 1.5: sus librerías de cualquier lenguaje con la versión que resolvió su lockfile y su purl, y su imagen base.
- **SAST como convención:** una convención puede comprobarse con `semgrep: p/owasp-top-ten` (o el id de una regla, o un fichero de reglas del repo) además de `forbid:` y `require:`; si Semgrep está instalado, Laru lo corre sobre sus ficheros sin métricas, y si no, la convención dice que no se pudo comprobar.
- **DAST pasivo en los flujos:** de lo que el navegador recibió de los servicios del aplicativo en los últimos runs, Laru dice las cabeceras de seguridad que faltan (CSP, HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy), las cookies sin Secure, HttpOnly o SameSite, el CORS `*` con credenciales, la versión del servidor, los tokens en las URLs y los stack traces de los 5xx. Se lee de las trazas, sin enviar nada a la aplicación, y se ve en la ficha de cada servicio.

El agente lee todo esto en su `context`.

### Compartido con tu equipo por git

El workspace es un repositorio git más: súbelo y tu equipo trabaja sobre la misma documentación.
- **Va en git:** la documentación, los entornos, los mocks y, en `evidence/`, el último run que pasó de cada flujo, con su traza y su vídeo.
- **Los proyectos:** un proyecto con git va solo como referencia (su URL y su rama en `laru.yaml`, y el commit verificado en `laru.lock`), porque su código ya está en su repositorio. Una carpeta sin git va como copia en `projects/<nombre>/`: cada `laru map` la actualiza sin `.env`, sin lo ignorado y sin ficheros de más de 50 MB.
- **Se queda en tu máquina:** los runs fallidos o antiguos, las capturas en bruto, los datos de los entornos y los secretos sin cifrar.

Quien clona el workspace ejecuta `laru sync` para clonar los proyectos con git y `laru map` para leerlos; una carpeta la lee de su copia en `projects/`, salvo que la enlace a la suya con `laru repo link`. Al abrirlo, ve cada flujo con su último resultado y abre su estudio sin haberlo ejecutado.

Cada flujo que pasa sustituye su evidencia en `evidence/`. Para un workspace que ya tenía runs, `laru runs share` comparte el último que pasó de cada flujo.

### En tu CI, con quality gates

Las `policies` de `laru.yaml` son los quality gates del workspace:

```yaml
policies:
  documento: 80            # la nota mínima de cada documento
  hoja: 70                 # y la de cada hoja
  cobertura: 80            # el diff coverage: cuánto de las líneas cambiadas ejecutan las pruebas
  vulnerabilidades: medium # la gravedad más alta que se permite: none, low, medium o high
  secretos: true           # ningún secreto escrito en el código sin aceptar
  inestables: true         # ninguna prueba ni flujo inestable sin aceptar
  mutacion: 70             # cuántos mutantes de lo cambiado matan las pruebas
  imagenes: high           # la gravedad más alta que se permite en las imágenes de los entornos
  incompatibles: true      # ningún cambio incompatible en los contratos desde su última etiqueta
  carga: true              # ninguna fila de «Carga» por encima de su presupuesto
  slo: true                # ningún SLO incumplido
  contratos: true          # ninguna operación que incumpla su contrato contra un entorno
  dast: true               # ningún hallazgo del DAST pasivo sin aceptar
  aceptados: true          # ningún riesgo aceptado caducado ni sin responsable o fecha
  asvs: 1                  # el nivel de OWASP ASVS que se alcanza, en la parte que Laru comprueba o se declara
```

`visual`, `a11y`, `lcp`, `cls` e `inp` (el presupuesto de los flujos) también son gates. «Pruebas › Quality gates» los muestra.

- `laru gate` dice cuáles pasan, con los errores de `laru check` primero, y sale con 1 si una falla.
- `laru ci` es el job de CI en un solo comando: sincroniza, lee el código, comprueba y evalúa los gates. Con `--env <entorno>` juega además los flujos que afecta el cambio. Escribe un informe JUnit (`--junit`) y un resumen en Markdown (`--summary`).
- `laru ci init --github` (o `--gitlab`, `--jenkins`, `--azure`, `--bitbucket`) escribe el pipeline del workspace, nunca en los repos de los proyectos. Instala Node 24 y esta versión de Laru, corre `laru ci` con el entorno que nombran tus planes de prueba y después lo que pide tu documentación: las pruebas de contrato y de carga, el mutation testing y la revisión de las imágenes si una política lo pide, y los cambios incompatibles de los contratos. Termina con `laru gate`, cuyo veredicto llevan el informe de pruebas y el resumen del job: un paso cuyo resultado mide una política no corta el job, lo decide el gate. El mutation testing del pipeline muta lo que `laru.lock` aún no verificó (`laru tests mutation <repo> --since-verified`). También lo genera «Generar el pipeline», en el panel CI/CD de la pieza Infraestructura, que te lo enseña antes de escribirlo.
- Si el entorno lee secretos del vault, guarda la salida de `laru vault key export` en el secreto `LARU_VAULT_KEY` del CI (en GitLab, una variable enmascarada). Cuando un flujo falla, su evidencia enmascarada queda en el artefacto `laru-evidence`.
- Un gate sin nada que medir sale como no medido (`·`), no como pasado, y dice por qué: `cobertura` e `inestables` necesitan informes de cobertura e historial de runs, que un job de CI recién creado no tiene. Mídelos con `laru gate` en tu máquina.

## Y además

### Todos tus aplicativos en un solo sitio

Un servicio local sirve todos tus workspaces, cada uno en su dirección. También dice cuánta memoria
usan los entornos en marcha, cuántos pueden correr a la vez y **lo que pesa cada workspace** en disco, parte por parte.

<img src="docs/images/es/workspaces.png" alt="La página de workspaces: cada aplicativo con sus proyectos, sus entornos y su último run, y lo que pesa cada uno en disco">

### Limpia solo, sin perder nada que necesites

Tras cada `up`, tras cada run, al arrancar el servicio y cada 6 horas, Laru recorta lo que ya no sirve:
- **Docker:** de cada servicio conserva la imagen más nueva, así un entorno parado vuelve sin construir,
  y borra las de apps que ya no tienes y sus volúmenes. Solo toca imágenes, volúmenes y contenedores con la
  etiqueta de Laru, nunca uno en uso.
- **Caché de compilación:** Laru compila con su propio builder (`laru`), así su caché queda aparte: borra lo que
  ninguna compilación usó en 7 días y la deja en 5 GB como mucho (`buildCacheDays` y `buildCacheGB` en
  `~/.laru/config.yaml`). La caché de Docker, que comparten tus otros proyectos, no la toca nunca. Un entorno que
  ese builder no puede compilar (una imagen base que solo está en tu máquina, un registro que no alcanza) se
  compila con el de Docker, y esa caché tampoco se toca.

**Nada que no sea de Laru se borra:** ni imágenes, ni volúmenes, ni contenedores, ni redes, ni caché de otros proyectos.
- **Runs:** de cada flujo quedan sus últimos 5 runs y, siempre, el último que pasó, que no se borra nunca, ni su vídeo.
  Los anteriores se borran. El vídeo y las capturas de los demás, a los 7 días, y los más viejos si pasan de 5 GB.
- **Vídeos:** cada uno se guarda en H.264 (MP4) en cuanto se graba, unas cinco veces más ligero que como lo graba el
  navegador (2 minutos de prueba pasan de 7,5 MB a 1,4 MB) y con el texto igual de nítido; cada fotograma sigue en su
  instante, así que la traza sigue cuadrando con él. Si el nuevo no pesa menos, se queda el grabado. La calidad es
  `videoCrf` en `~/.laru/config.yaml` (26; menos es más nítido y pesa más), y `videoOptimize: false` los deja como se
  grabaron. Los de antes se reducen con «Reducir los vídeos» en Archivos locales o con `laru videos optimize`
  (`--dry-run` dice cuáles).
- **Instantáneas** del código que ningún entorno usa.

Nunca toca los flujos, el `compose.yml` de cada entorno ni los datos de tus apps. Cada limpieza que libera algo
deja un aviso. Los límites se cambian en `~/.laru/config.yaml`, y `laru prune --dry-run` dice qué borraría.

### A tu gusto

Ajustes › Tema e idioma trae las ocho variantes de [Lusitania](https://sahernandezz.web.app/lab/lusitania-vscode),
seis oscuras y dos claras, con el contraste medido en todas. Se aplica al momento y se recuerda en tu navegador.

<img src="docs/images/es/temas.png" alt="Ajustes › Tema e idioma: el idioma y una tarjeta de muestra por cada variante de Lusitania">

La interfaz habla español o inglés, en ese mismo panel, que de entrada sigue el idioma del navegador y también se
recuerda en él. Cambia los textos, las fechas y los números; la documentación de cada workspace sigue en el suyo.

## Cómo correrlo

### Requisitos

- **Sistema:** macOS, Linux o Windows. En Windows corre directamente en PowerShell o `cmd`, o dentro de WSL2 si lo prefieres (ver [En Windows](#en-windows)).
- **Node.js 24** o superior y **pnpm 10**.
- **Docker** con Docker Compose.
- **Git.**
- **Opcional:** Google Chrome, para usar el aplicativo dentro de Laru en las sesiones en vivo.

`ffmpeg` no hace falta instalarlo: `pnpm install` descarga uno para tu sistema
([ffmpeg-static](https://www.npmjs.com/package/ffmpeg-static)). Laru lo usa para sincronizar el vídeo de cada prueba con su traza,
grabar las sesiones en vivo, guardar cada vídeo en H.264 para que pese menos y unir en un solo vídeo las pantallas de
una prueba con varios usuarios.

### Instalación

```bash
git clone https://github.com/sahernandezz/laru.git
cd laru
pnpm install
pnpm build                           # la interfaz web
pnpm --dir apps/cli link --global    # deja `laru` en tu PATH, en macOS, Linux y Windows
laru doctor                          # comprueba Docker, Compose y lo demás
```

Si pnpm dice que no tiene carpeta de comandos globales, ejecuta antes `pnpm setup` y abre otra terminal.

### Primeros pasos

```bash
# 1. Un workspace para tu aplicativo, fuera de sus repositorios
laru init ~/laru/mi-app --app mi-app --docs-language es
cd ~/laru/mi-app

# 2. Sus proyectos: se clonan, o se enlaza una copia que ya tienes
laru repo add git@github.com:mi-org/api.git
laru repo add ~/code/portal

# 3. Laru lee el código y construye el mapa
laru map

# 4. Abre Laru: la app de escritorio si la tienes (--browser: la dirección para el navegador)
laru open

# 5. Un entorno para probar lo que desarrollas, a partir del compose de un proyecto
laru env init local --from api:docker-compose.yml
laru up
```

Desde ahí desarrollas. Abre tu agente en la carpeta del workspace (`claude`, o Codex) y pídeselo con tus palabras:
- **«Documenta el aplicativo»:** recorre cada sección de Laru hasta que no quede nada por documentar.
- **«Desarrolla las devoluciones»:** primero escribe su documentación, luego construye el código para que la cumpla
  y lo prueba con su flujo.
- **«Escribe el flujo de comprar el carrito»:** lo escribe y lo juega en su propio entorno hasta que pase.

Lo mismo, desde la terminal:

```bash
laru docs todo                  # lo que aún falta por documentar, sección por sección
laru test                       # jugar los flujos y guardar su evidencia
laru test --affected            # solo los que toca tu cambio
laru test load local            # las pruebas de carga de los planes, con k6, frente a sus presupuestos
laru session start --browser    # usar el aplicativo en vivo
```

`laru --help` lista todos los comandos.

### En Windows

Hay dos formas, y las dos funcionan:

- **Directamente en Windows:** instala Docker Desktop, Node 24, pnpm y Git, y usa `laru` desde PowerShell o `cmd` como en macOS o Linux.
- **Dentro de WSL2:** útil si ya trabajas en Linux o quieres Docker sin Docker Desktop. Los pasos:

1. **Instala WSL2 con Ubuntu:** en PowerShell, `wsl --install -d Ubuntu`. A partir de aquí, todo se hace en la terminal de Ubuntu.
2. **Instala Docker**, de una de estas dos formas:
   - **Docker Desktop:** activa *Settings → Resources → WSL integration* para tu distribución.
   - **Docker Engine dentro de Ubuntu,** sin Docker Desktop:
     - Instálalo siguiendo [la guía de Docker para Ubuntu](https://docs.docker.com/engine/install/ubuntu/).
     - Después de instalar Laru (paso 5), ejecuta `laru doctor --fix`. Deja Docker configurado para WSL:
       - activa systemd en `/etc/wsl.conf`, para que WSL arranque Docker solo;
       - arranca el demonio;
       - añade tu usuario al grupo `docker`.

       Enseña cada comando con `sudo` antes de ejecutarlo. Si activa systemd, ejecuta `wsl --shutdown` en PowerShell y vuelve a abrir Ubuntu.
3. **Instala Node 24 y pnpm** en Ubuntu.
4. **Guarda Laru y tus workspaces en el disco de Linux** (`~/…`), no en `/mnt/c`. Ahí git, Docker y la lectura del código van mucho más rápido.
5. **Comprueba la instalación:** `laru doctor` revisa Docker, WSL y lo demás, aunque todavía no tengas un workspace. Si algo falla, dice cómo arreglarlo, y `laru doctor --fix` arregla Docker.
6. **Abre la interfaz** en el navegador de Windows. La dirección que da `laru open --browser` (`http://127.0.0.1:4100/w/mi-app/…`) funciona tal cual, porque WSL reenvía los puertos.

### Formas de arrancarlo

Todas las formas de arrancar Laru, en macOS, Linux y Windows, están en [docs/arrancar.md](docs/arrancar.md):

- como app de escritorio, la forma predeterminada: `laru open` la abre en tu workspace cuando está instalada, y se
  construye para tu sistema con `pnpm desktop:pack` (o se arranca desde el código con `pnpm desktop`);
- en el navegador (`laru open --browser`);
- en una terminal (`laru serve`);
- con la interfaz en recarga en caliente (`pnpm dev`).

## Privacidad y seguridad

- **Nada se instala dentro de tus repositorios.** El workspace guarda la documentación y la configuración aparte.
- **El servicio solo escucha en tu máquina.** Responde únicamente a `127.0.0.1` y `localhost`. Rechaza peticiones de otras páginas y que lo incrusten en otra web.
- **Y solo a tu navegador.** La dirección que da `laru open --browser` lleva un token que deja a ese navegador una cookie; sin ella, nada responde.
  Así un contenedor de tus entornos, que llega al `127.0.0.1` de tu máquina por `host.docker.internal`, no puede leer tus secretos ni lanzar nada.
  La cookie sigue valiendo aunque el servicio se reinicie.
- **Un workspace es código que se ejecuta.** `laru up` y `laru test` corren los flujos del workspace y el compose de sus proyectos tal cual
  (volúmenes, privilegios…). Abre así solo los de gente en la que confías, como harías al clonar un repositorio y ejecutar sus pruebas.
- **Secretos:** van cifrados en disco. Lo que sale de tu máquina (la evidencia que comparte git, las grabaciones de los mocks y lo que responde el MCP) va siempre enmascarado.
  En tu propia pantalla ves lo que pasó, tal cual, salvo que actives `mask: true` en `~/.laru/config.yaml`. Los vídeos y las capturas no se pueden enmascarar.
- **Correos y SMS:** los que envía tu aplicativo en un entorno se quedan en ese entorno.
- **Pruebas de seguridad:** las que cambian datos o pueden bloquear cuentas solo corren en el entorno de un flujo o en uno
  declarado desechable, y nunca salen de las direcciones de ese entorno.
- **Vulnerabilidades:** Laru descarga la base pública de OSV y la cruza con tus librerías en tu máquina. Ningún nombre de tus librerías sale de ella.
  Trivy corre en un contenedor de Laru (fijado por su digest) y descarga solo su base pública: lee la imagen del Docker de tu máquina, nunca la busca en un registro, y nada de ella sale.

## Desarrollar Laru

Si quieres cambiar Laru, empieza por [CONTRIBUTING.md](CONTRIBUTING.md): cómo prepararlo, correrlo desde el código y probarlo.
[CONSTRAINTS.md](CONSTRAINTS.md) es el estándar de calidad, con el comando que comprueba cada regla: `pnpm check:task` antes
de dar algo por terminado. La integración continua de GitHub lo pasa en cada pull request, con gitleaks, Semgrep y osv-scanner.
Cómo está hecho por dentro está en [docs/architecture.md](docs/architecture.md), y las decisiones que le dan forma, en [docs/adr/](docs/adr/).

## Licencia

Laru se publica con la [Functional Source License 1.1, con licencia futura Apache 2.0](LICENSE.md) (FSL‑1.1‑ALv2).

- **Gratis:** puedes usarlo, leerlo, modificarlo y compartirlo para todo menos competir con él. Eso incluye usarlo en tu empresa, en tus proyectos, para aprender o para investigar.
- **Reservado:** venderlo u ofrecerlo como producto o servicio que compita con Laru.
- **Licencia futura:** cada versión pasa a Apache 2.0 a los dos años de publicarse.

¿Quieres usarlo de una forma que la licencia no cubre? Escríbeme por [GitHub](https://github.com/sahernandezz).

## Autor

Laru lo crea y lo mantiene [@sahernandezz](https://github.com/sahernandezz).
Si te sirve, una ⭐ en [el repositorio](https://github.com/sahernandezz/laru) ayuda a que más gente lo encuentre.

## Versiones

Las versiones siguen [Versionado Semántico](https://semver.org/lang/es/) y cada una tiene su etiqueta `vX.Y.Z`.
Lo que cambia en cada versión está en el [CHANGELOG](CHANGELOG.md).
