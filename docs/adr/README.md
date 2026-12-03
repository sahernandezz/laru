# Decisiones de arquitectura

Las decisiones que dan forma al código de Laru, con su contexto, las alternativas que se descartaron y lo que
implican. El mapa de paquetes y procesos está en [docs/architecture.md](../architecture.md); el estándar de calidad,
en [CONSTRAINTS.md](../../CONSTRAINTS.md).

| Nº | Decisión | Estado | Fecha |
|---|---|---|---|
| [0001](0001-typescript-sin-build.md) | TypeScript sin paso de build | aceptada | 2026-10-26 |
| [0002](0002-packages-montado-solo-lectura.md) | El tap y el runner montan `packages/` en solo lectura | aceptada | 2026-10-26 |
| [0003](0003-web-solo-tipos.md) | La web solo importa tipos del servidor | aceptada | 2026-10-26 |
| [0004](0004-traduccion.md) | Cómo se traduce | aceptada | 2026-11-16 |
| [0005](0005-estandar-de-calidad.md) | El estándar de calidad, con trinquetes | aceptada | 2026-11-27 |
| [0006](0006-ide-desde-la-documentacion.md) | Laru es un IDE de alto nivel: se desarrolla desde la documentación viva | aceptada | 2026-11-28 |
| [0007](0007-especificacion-la-pieza-del-cambio.md) | La especificación es la pieza del cambio | aceptada; su nombre lo cambia la 0008 | 2026-11-29 |
| [0008](0008-nombres-de-la-industria.md) | Las piezas se llaman como en la industria | aceptada | 2026-11-29 |
| [0009](0009-vulnerabilidades-en-la-maquina.md) | Las vulnerabilidades se cruzan en tu máquina | aceptada | 2026-11-29 |

## Cómo se añade una

- Un fichero `NNNN-titulo-corto.md` con el siguiente número, y su fila en esta tabla.
- Lleva estado y fecha, y cuatro secciones: Contexto, Decisión, Alternativas y Consecuencias.
- Estados: «propuesta», «aceptada» o «sustituida por NNNN».
- Una decisión aceptada no se reescribe. Si cambia, una nueva la sustituye, y la antigua cambia solo su estado.
- Cada afirmación nombra el fichero o el commit donde se comprueba.
