/**
 * The interface's words for what the core says. The core speaks English and sends a stable key with each reason and
 * error: in Spanish this says it in Spanish (a key missing here falls back to the core's English text rather than to
 * nothing), in English it is the core's own text. Labels and what is said from data go through tr().
 */
import type { DotState } from '../components/ui.tsx';
import type { EnvSummary, FlowInfo } from '../api.ts';
import { LANG, LOCALE, tr } from './i18n.ts';
import { fromService, toSpanish } from './service-es.ts';
import { FIDELITY_WORDS, fidelityText } from './fidelity.ts';
import { fold } from './search.ts';

const nf = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });

type P = Record<string, string | number> | undefined;

const PIECE: Record<string, string> = {
  application: tr('Aplicativo'), module: tr('Módulo'), process: tr('Proceso'), project: tr('Proyecto'), repository: tr('Proyecto'), service: tr('Servicio'), datastore: tr('Almacén'), external: tr('Sistema externo'),
  agreement: tr('Working agreement'), plan: tr('Plan'), specification: tr('Spec'), decision: tr('ADR'), contract: tr('Contrato'), 'data-model': tr('Modelo de datos'), convention: tr('Convención'), guide: tr('Guía'), 'test-plan': tr('Plan de pruebas'),
  flow: tr('Flujo'), scenario: tr('Escenario'), artifact: tr('Artefacto'), architecture: tr('Arquitectura'), versioning: tr('Versionamiento'), stack: tr('Stack'), infrastructure: tr('Infraestructura'), secrets: tr('Secretos'), postmortem: tr('Postmortem'), glossary: tr('Glosario'),
};
const PIECES: Record<string, string> = {
  project: tr('Proyectos'), service: tr('Servicios'), datastore: tr('Almacenes'), external: tr('Sistemas externos'),
  agreement: tr('Working agreements'), plan: tr('Planes'), specification: tr('Specs'), decision: tr('ADRs'), contract: tr('Contratos'), 'data-model': tr('Modelos de datos'), convention: tr('Convenciones'), guide: tr('Guías'), 'test-plan': tr('Planes de pruebas'),
  flow: tr('Flujos'), scenario: tr('Escenarios'), artifact: tr('Artefactos'), architecture: tr('Arquitecturas'), versioning: tr('Versionamientos'), stack: tr('Stacks'), infrastructure: tr('Infraestructuras'), secrets: tr('Secretos'), postmortem: tr('Postmortems'), glossary: tr('Glosarios'),
};
export const pieceLabel = (t: string) => PIECE[t] ?? t;
/** What a piece lacks, said with its own: «Le falta su plan de pruebas.», «Para planificar le falta un Plan.» (a name in capitals stays: «su ADR»). */
export function lacksText(types: string[], stage?: string): string {
  // a Plan is a kind of piece, not «su plan» of anything: said by its name
  if (types.length === 1 && types[0] === 'plan') return stage ? tr('Para {stage} le falta un {piece}.', { stage, piece: pieceLabel('plan') }) : tr('Le falta un {piece}.', { piece: pieceLabel('plan') });
  const word = (t: string) => { const l = pieceLabel(t); return /^\p{Lu}\p{Ll}/u.test(l) ? l[0].toLowerCase() + l.slice(1) : l; };
  const what = new Intl.ListFormat(LOCALE, { type: 'conjunction' }).format(types.map((t) => tr('su {piece}', { piece: word(t) })));
  if (stage) return types.length > 1 ? tr('Para {stage} le faltan {what}.', { stage, what }) : tr('Para {stage} le falta {what}.', { stage, what });
  return types.length > 1 ? tr('Le faltan {what}.', { what }) : tr('Le falta {what}.', { what });
}
/** The runbooks something lacks, in one sentence: «Le falta el runbook de ds:x.», «Para operar le faltan los runbooks de ds:x y ds:y.». */
export function runbooksText(list: string, stage?: string): string {
  const ids = list.split(', '), what = new Intl.ListFormat(LOCALE, { type: 'conjunction' }).format(ids);
  if (stage) return ids.length > 1 ? tr('Para {stage} le faltan los runbooks de {what}.', { stage, what }) : tr('Para {stage} le falta el runbook de {what}.', { stage, what });
  return ids.length > 1 ? tr('Le faltan los runbooks de {what}.', { what }) : tr('Le falta el runbook de {what}.', { what });
}
export const piecesLabel = (t: string) => PIECES[t] ?? t;
export const KIND: Record<string, string> = {
  product: tr('producto'), platform: tr('plataforma'), automation: tr('automatización'), legacy: tr('heredado'), area: tr('área'), feature: tr('feature'), story: tr('user story'),
  process: tr('proceso'), subprocess: tr('subproceso'), relational: tr('relacional'), document: tr('documental'), cache: tr('caché'), queue: tr('cola'), file: tr('ficheros'), search: tr('búsqueda'),
  directory: tr('directorio'), service: tr('servicio'), saas: tr('SaaS'), partner: tr('socio'), corporate: tr('corporativo'), infra: tr('infraestructura'),
  journey: tr('recorrido'), abuse: tr('caso de abuso'),
};
/** What a front is made with, and where a mobile one runs. */
export const STACK: Record<string, string> = { next: 'Next.js', react: 'React', angular: 'Angular', vue: 'Vue', svelte: 'Svelte', solid: 'Solid', vite: 'Vite', expo: 'Expo', 'react-native': 'React Native', nativescript: 'NativeScript', flutter: 'Flutter', android: 'Android nativo', ios: 'iOS nativo' };
/** What a piece of the map is, in words: a front by what it is made with (Next.js), else its kind (`docker` is a container). */
export const kindOf = (n: { kind?: string; attrs?: Record<string, unknown> }) => STACK[String(n.attrs?.stack ?? '')] ?? KIND[n.kind ?? ''] ?? (n.kind === 'docker' ? tr('contenedor') : n.kind ?? '');
export const PLATFORM: Record<string, string> = { ios: 'iOS', android: 'Android', cross: tr('iOS y Android') };
export const STATUS: Record<string, string> = {
  draft: tr('Borrador'), active: tr('Activo'), deprecated: tr('Retirado'), proposed: tr('Propuesto'), accepted: tr('Aceptado'), superseded: tr('Sustituido'), rejected: tr('Rechazado'), implemented: tr('Implementado'),
};
/** A piece's links and references by their key in its frontmatter: a flow's, a Spec's. */
export const META: Record<string, string> = {
  needs: tr('Necesita'), realizes: tr('Realiza'), ticket: tr('Ticket'), pr: tr('Pull request'), supersedes: tr('Sustituye a'), overrides: tr('Endurece o sustituye'),
  scenario: tr('Escenario'), extends: tr('Parte de'), env: tr('Entorno'), exclusive: tr('Exclusivo'), replays: tr('Repite la vulnerabilidad'),
  device: tr('Dispositivo'), app: tr('App que instala'), screen: tr('Pantalla'), timeout: tr('Tiempo máximo'),
};
/** Where a Spec stands, from its flows and the pieces it changes. */
export const PROGRESS: Record<string, string> = { pending: tr('Sin empezar'), building: tr('En construcción'), done: tr('Hecha') };
export const STAGE: Record<string, string> = { plan: tr('Planificar'), design: tr('Diseñar'), build: tr('Construir'), test: tr('Probar'), deploy: tr('Desplegar'), operate: tr('Operar') };

const REASON: Record<string, (p: P) => string> = {
  'not-required': () => 'No se exige a esta clase.',
  'no-pieces': (p) => `Falta: ${String(p?.pieces).split(', ').map(pieceLabel).join(', ').toLowerCase()}.`,
  'milestone-overdue': (p) => `«${p?.milestone}» vencía el ${p?.date}.`,
  'milestones-ok': () => 'Ningún hito vencido.',
  'contract-missing-in-code': (p) => `${p?.op} está en el contrato y no en el código.`,
  'endpoint-without-contract': (p) => `${p?.op} está en el código y en ningún contrato.`,
  'table-missing': (p) => `La tabla ${p?.table} está declarada y no aparece en el código.`,
  'design-ok': (p) => (p?.count === 1 ? 'Una pieza de diseño, y coincide con el código.' : `${p?.count} piezas de diseño, y coinciden con el código.`),
  'no-anchors': () => 'Sin código anclado.',
  'anchors-empty': () => 'Las anclas no encuentran ficheros.',
  'convention-fails': (p) => `«${p?.title}»: ${p?.count} incumplimientos.`,
  'convention-unchecked': (p) => `«${p?.title}»: no se pudo comprobar ${p?.rule} (${String(p?.reason).replace(/^semgrep is not installed: .*/, 'semgrep no está instalado: instálalo con pip install semgrep o brew install semgrep')}).`,
  'build-ok': (p) => `${p?.files ? `${p.files} ficheros anclados` : 'Código en su sitio'}${p?.conventions ? `, ${p.conventions} convenciones aplican` : ''}.`,
  'no-runs': () => 'Los flujos aún no se han ejecutado.',
  'flow-no-spec': (p) => `${p?.flow} no tiene su archivo spec.`,
  'flow-not-run': (p) => `${p?.flow} no se ha ejecutado.`,
  'flow-failed': (p) => `${p?.flow} falló en el run ${p?.run}.`,
  'no-criteria': () => 'Sin criterios de aceptación.',
  'criterion-no-flow': (p) => `«${p?.criterion}» no nombra el flujo que lo prueba.`,
  'flow-missing': (p) => `${p?.flow} no está escrito.`,
  'flow-passed-before': (p) => `${p?.flow} pasó antes de su último cambio o del de la Spec: vuelve a ejecutarlo.`,
  'piece-missing': (p) => `${p?.piece} no está escrita.`,
  'piece-stale': (p) => `${p?.piece} está desactualizada: su código cambió; revísala y verifícala.`,
  'spec-done': (p) => (p?.count === 1 ? 'Su criterio lo prueba un flujo que pasó.' : `Sus ${p?.count} criterios los prueban flujos que pasaron.`),
  'flows-green': (p) => (p?.count === 1 ? 'Su flujo pasó en su último run.' : `${p?.count} flujos pasaron en su último run.`),
  phase: (p) => `Llega en la fase ${p?.phase}.`,
  'no-envs': () => 'Ningún entorno se ha levantado todavía: laru env init y laru up.',
  'not-in-env': (p) => `${p?.name} no está en ningún entorno.`,
  'env-not-ready': (p) => `${p?.envs} no ha llegado a estar listo.`,
  'env-ready': (p) => `Listo en ${p?.env} el ${p?.at} UTC.`,
  'operate-guide-missing': (p) => runbooksText(String(p?.list)),
  'operate-guides-ok': (p) => (p?.count === 1 ? 'Tiene su runbook.' : `${p?.count} runbooks.`),
};
export const reasonText = (r: { key: string; params?: P; text: string }) => (LANG === 'en' ? r.text : REASON[r.key]?.(r.params) ?? r.text);

const ISSUE: Record<string, (p: P) => string> = {
  required: () => 'Falta: es obligatoria y baja la nota del documento.',
  'test-plan-level-missing': (p) => `${p?.target}: el plan pide pruebas de ${({ unit: 'unidad', integration: 'integración', contract: 'contrato', e2e: 'punta a punta (e2e)' } as Record<string, string>)[String(p?.level)] ?? p?.level} y ${p?.level === 'e2e' ? 'ningún flujo lo prueba' : 'su código no tiene'}.`,
  'test-plan-below-minimum': (p) => `${p?.target}: sus pruebas ejecutan el ${p?.got} % de su código, por debajo del mínimo del plan (${p?.want} %).`,
  'load-over-budget': (p) => (p?.metric === 'p95' ? `${p?.target}: bajo carga su p95 es de ${p?.got} ms, por encima del presupuesto de ${p?.want} ms.` : `${p?.target}: bajo carga falla el ${p?.got} % de las peticiones, por encima del máximo de ${p?.want} %.`),
  'criterion-unproven': (p) => `«${p?.criterion}» no está probado: ${[({ 'flow-failed': `${p?.flow} falló en el run ${p?.run}`, 'flow-not-run': `${p?.flow} no se ha ejecutado`, 'flow-passed-before': `${p?.flow} pasó antes de su último cambio o del de la Spec: vuelve a ejecutarlo` } as Record<string, string>)[String(p?.why)], p?.tests ? `fallan ${p.tests}` : ''].filter(Boolean).join('; ')}.`,
  'convention-unchecked': (p) => `No se pudo comprobar «${p?.rule}»: ${String(p?.reason).replace(/^semgrep is not installed: .*/, 'semgrep no está instalado; instálalo con pip install semgrep o brew install semgrep y vuelve a comprobar')}. No cuenta como cumplida.`,
  'runbook-stale': (p) => `Nombra lo que ya no existe: ${p?.list}. Ponlo al día con lo que tienen ahora el mapa y Laru.`,
  'off-map': (p) => `El mapa no tiene ${p?.id}, así que ninguna pantalla muestra esta pieza: decláralo en laru.yaml (${p?.entry}) y corre laru map.`,
  'moved-on-map': (p) => `El mapa lo lee ahora como ${pieceLabel(String(p?.type)).toLowerCase()}, ${p?.to}: escríbelo de nuevo con ese tipo y ese id, y borra ${p?.id}. Hasta entonces documenta ${p?.to}.`,
  'postmortem-action-overdue': (p) => `«${p?.action}» vencía el ${p?.due} y no está hecha${p?.spec ? ` (${p.spec}: ${p.state === 'missing' ? 'sin escribir' : PROGRESS[String(p.state)]?.toLowerCase()})` : ''}.`,
  'postmortem-no-regression': () => 'Ningún flujo repite lo que pasó: escribe un flujo de regresión (un caso de abuso si fue un ataque) y nómbralo en «Regresión».',
  'postmortem-regression-unlinked': (p) => `Ninguna amenaza nombra ${p?.flow}: añádelo a la «Evidencia» de la amenaza que prueba en el modelo de amenazas.`,
  'postmortem-action-spec': (p) => `«${p?.action}»: ${p?.spec} ${p?.state === 'missing' ? 'no está escrita' : `está ${PROGRESS[String(p?.state)]?.toLowerCase()}, no hecha`}.`,
  'pipeline-env-undocumented': (p) => `Un pipeline despliega a ${p?.env} y esta pieza no lo nombra entre sus entornos.`,
  'flag-undocumented': (p) => `${p?.services} lee el feature flag ${p?.flag} y ninguna pieza Versionamiento lo documenta: añádelo a «Feature flags» con para qué es, su responsable y cuándo quitarlo.`,
  'flag-gone': (p) => `El feature flag ${p?.flag} está en «Feature flags» y ya no lo lee ningún código: quita su fila.`,
  'flag-overdue': (p) => `El feature flag ${p?.flag} debía quitarse antes del ${p?.date} y ${p?.services} aún lo lee.`,
  'auth-mismatch': (p) => `${p?.op}: el contrato dice auth ${p?.said} y su código pide ${p?.code} (${p?.via}). Ponlos de acuerdo, en el código o en el contrato.`,
  // said in the row it is about: the threat beside it needs no quoting
  'threat-unmitigated': () => 'Sin mitigación: di cómo se mitiga, o márcala aceptada si el riesgo se asume a propósito.',
  'slo-breached': (p) => `${p?.target}: ${({ p95: 'su latencia p95', p99: 'su latencia p99', errors: 'su tasa de errores', availability: 'su disponibilidad' } as Record<string, string>)[String(p?.aspect)] ?? p?.aspect} es ${p?.got}${p?.aspect === 'p95' || p?.aspect === 'p99' ? ' ms' : ' %'} ${p?.load ? `en la prueba de carga de ${p.load}` : 'en los últimos runs'}, y su SLO pide ${p?.aspect === 'availability' ? 'al menos' : 'como mucho'} ${p?.want}${p?.aspect === 'p95' || p?.aspect === 'p99' ? ' ms' : ' %'}.`,
  'entity-no-migration': (p) => `${p?.entity}: ninguna migración crea su tabla ${p?.table}.`,
  // the rule's row says why: here, what imports what and which rule it breaks
  'architecture-rule': (p) => `\`${p?.file}\` importa \`${p?.target}\`, y ${p?.kind === 'forbidden' ? `\`${p?.from}\` no puede depender de \`${p?.to}\`` : `\`${p?.from}\` solo puede depender de \`${p?.to}\``}.`,
  'architecture-rule-unresolved': (p) => `«${p?.value}» no nombra ningún fichero del código: un módulo, un proyecto, \`repo:ruta/**\` o un glob de rutas.`,
  'diagram-missing': () => 'Dibújalo: un bloque ```mermaid.',
  'diagram-unknown': () => 'Este diagrama no es de ninguna clase que Laru conozca: flowchart, secuencia, C4, ER, estado…',
  'legacy-status': (p) => `Es un estado del estándar anterior; ahora: ${p?.options}. \`laru docs migrate\` lo cambia.`,
  'duplicate-number': (p) => `${p?.number} ya es de otro ADR.`,
  'bad-number': () => 'DEC- y al menos cuatro cifras: DEC-0001.',
  'too-long': (p) => `Como mucho ${p?.max} caracteres${p?.length ? ` (lleva ${p.length})` : ''}.`,
  vague: (p) => `Dilo en concreto, o compruébalo y quita la duda: ${String(p?.words ?? '').split(', ').map((w) => `«${w}»`).join(', ')}.`,
  'repeats-summary': () => 'Repite el título o el resumen: di lo que ellos no dicen.',
  'unknown-endpoint': (p) => `Dice \`${p?.endpoint}\`, pero el código no tiene ese endpoint.`,
  'service-endpoints-uncovered': (p) => `${p?.service} aún tiene ${p?.count} endpoints en ningún contrato: ${p?.endpoints}. Escribe cada uno como una operación, aquí o en el contrato al que pertenezca.`,
  'bad-enum': (p) => `Uno de: ${p?.options}.`,
  'bad-date': () => 'Una fecha AAAA-MM-DD.',
  'unknown-ref': (p) => `«${p?.id}» no existe${p?.suggestion ? `; ¿quisiste decir ${p.suggestion}?` : '.'}`,
  'ref-wrong-type': (p) => `Se espera un id que empiece por ${p?.prefixes}.`,
  'wrong-parent': (p) => `No puede ir dentro de una pieza de tipo ${pieceLabel(String(p?.parent)).toLowerCase()}; vive en ${String(p?.allowed).split(', ').map(pieceLabel).join(' o ').toLowerCase()}.`,
  'anchor-required': () => 'Ánclalo al código del que habla: `repo:ruta/**`.',
  'anchor-format': () => 'Formato `<repo>:<ruta o glob>[#Símbolo]`.',
  'anchor-empty': () => 'No encuentra ningún fichero en la rama de referencia.',
  'unknown-repo': (p) => `No hay ningún repo «${p?.repo}» en este workspace.`,
  'id-prefix': (p) => `El id empieza por \`${p?.prefix}:\`.`,
  immutable: (p) => `Un ADR aceptado conserva lo que decidió: para cambiarlo, reábrelo (ponlo en Propuesto, guarda el cambio y vuelve a aceptarlo) o, si cambió la decisión, escribe otro con «supersedes» ${p?.id ?? ''}: cuando lo aceptes, este pasa a sustituido. Sí cambian su estado de cumplimiento, sus anclas, sus relaciones y su dueño, y una sección que quedó vacía se puede llenar.`,
  'extractable-inventory': () => 'Esto enumera endpoints: se extraen del código, una copia escrita se queda vieja.',
  'broken-link': (p) => `[[${p?.id}]] no existe.`,
  unmeasured: (p) => { const g = GAP[String(p?.gap)]?.(p ?? {}); return g ? `Laru no pudo saber ${g.what.charAt(0).toLowerCase()}${g.what.slice(1)}. ${g.why}${p?.command ? ` \`${p.command}\` lo resuelve.` : ''}` : 'Laru no pudo medirlo.'; },
};
/** The rules of the diagram standard, in Spanish; one outside this list shows the engine's own text. */
const DIAGRAM_RULE: Record<string, string> = {
  title: 'Ponle título: `title` en la primera línea o en el frontmatter.', size: 'Tiene demasiados elementos para leerse: pártelo.', labels: 'Cada flecha dice qué pasa por ella.',
  semicolon: 'Sin punto y coma fuera de una etiqueta entre comillas: usa una coma.', dialect: 'Escríbelo en el dialecto de su clase.', swimlanes: 'Necesita calles: un `subgraph` por rol y cada paso dentro de uno.',
  direction: 'Di su dirección: `flowchart TD` o `LR`.', decisions: 'Cada salida de una decisión lleva etiqueta: `-->|Sí|`.', end: 'El proceso termina: pon al menos un nodo final.',
  boundary: 'Lo propio va dentro de un `Container_Boundary` o `System_Boundary`.', technology: 'Cada `Container` declara su tecnología.', data: 'Las bases son `ContainerDb` y las colas `ContainerQueue`.',
  icons: 'Los servicios gestionados llevan su icono: `id@{ icon: "logos:…" }`.', 'derived-diagram-authored': 'Esta clase se calcula desde el catálogo: escribirla a mano la deja desfasada.',
};
export const issueText = (i: { key: string; params?: P; message: string }) => LANG === 'en' ? i.message :
  ISSUE[i.key]?.(i.params) ?? (i.key.startsWith('diagram-') ? DIAGRAM_RULE[i.key.slice(8)] : undefined) ?? i.message;

// ---------- what Laru could not measure ----------
/** Why Laru could not measure a build, by its code. */
export const COVERAGE_SKIPPED: Record<string, string> = {
  'vitest-no-coverage': tr('Vitest mide la cobertura con @vitest/coverage-v8 (o -istanbul) y el proyecto no lo tiene: añádelo a sus devDependencies.'),
  'python-no-coverage': tr('pytest mide la cobertura con pytest-cov (o coverage) y el proyecto no declara ninguno: añade pytest-cov a sus dependencias de desarrollo.'),
  'dotnet-no-coverlet': tr('dotnet test mide la cobertura con el paquete coverlet.collector y ningún proyecto de pruebas lo tiene: añádelo al proyecto de pruebas.'),
  'ruby-no-simplecov': tr('Ruby mide la cobertura con SimpleCov y el Gemfile no lo tiene: añade gem «simplecov» a su grupo de pruebas.'),
  'php-no-phpunit': tr('PHP mide la cobertura con PHPUnit y composer.json no lo pide.'),
  'rust-no-llvm-cov': tr('Rust mide la cobertura con cargo-llvm-cov y esta máquina no lo tiene: cargo install cargo-llvm-cov.'),
};
/** Why Laru could not mutate a build, by its code. */
export const MUTATION_SKIPPED: Record<string, string> = {
  'stryker-missing': tr('Stryker muta JavaScript y TypeScript y el proyecto no tiene @stryker-mutator/core: añádelo, con el runner de sus pruebas, a sus devDependencies.'),
  'pit-junit5': tr('PIT corre las pruebas de JUnit 5 con pitest-junit5-plugin, una dependencia del plugin pitest-maven: añade los dos al pom.'),
  'dotnet-no-stryker': tr('Stryker.NET muta el código .NET y ni las herramientas del proyecto (.config/dotnet-tools.json) ni esta máquina tienen dotnet-stryker: dotnet tool install dotnet-stryker.'),
  'python-no-mutmut': tr('Python muta con mutmut y el proyecto no lo declara: añade mutmut a sus dependencias de desarrollo.'),
  'php-no-infection': tr('PHP muta con Infection y composer.json no pide infection/infection.'),
  'rust-no-mutants': tr('Rust muta con cargo-mutants y esta máquina no lo tiene: cargo install cargo-mutants.'),
  'go-no-mutation': tr('Go muta con gremlins o go-mutesting y esta máquina no tiene ninguno: go install github.com/go-gremlins/gremlins/cmd/gremlins@latest.'),
  'ruby-no-mutant': tr('Ruby muta con mutant y el Gemfile no lo tiene: añade gem «mutant» y su integración (mutant-rspec o mutant-minitest).'),
  'ruby-mutant-config': tr('mutant lee su integración, sus requires y su uso de .mutant.yml y el proyecto no lo tiene: añádelo.'),
};
/** Why a gate was not measured here, by the reason laru gate gives it. */
export function unmeasuredText(key = ''): string {
  switch (key) {
    case 'no-report': return tr('No hay informe de cobertura: las pruebas de los proyectos no han corrido aquí.');
    case 'no-changed-lines': return tr('Nada ha cambiado desde la referencia: no hay líneas nuevas que medir.');
    case 'no-mutation': return tr('Las pruebas de mutación no han corrido aquí.');
    case 'no-image': return tr('Ninguna imagen de un entorno revisada aquí: Trivy revisa las de un entorno levantado.');
    case 'no-history': return tr('Ningún flujo ni prueba ha corrido aquí las 3 veces que dicen si cambia de resultado.');
    case 'no-visual': return tr('Ningún flujo con capturas aprobadas ha corrido aquí desde que se aprobaron.');
    case 'no-axe': return tr('Ninguna página de un flujo pasó por axe-core aquí.');
    case 'no-vital': return tr('Ninguna página de un flujo midió aquí esta métrica.');
    case 'no-tag': return tr('Ningún contrato tiene una versión anterior con la que compararlo: etiqueta una versión del proyecto y se compara con ella.');
    case 'no-contract': return tr('No hay contratos que comparar: ninguna pieza de contrato ni ningún fichero OpenAPI de un proyecto en su última etiqueta.');
    case 'no-load-rows': return tr('Ningún plan de pruebas tiene filas de «Carga».');
    case 'no-load-run': return tr('Ninguna fila de «Carga» ha corrido aquí.');
    case 'no-slo-rows': return tr('Ninguna pieza de infraestructura tiene filas de «SLO».');
    case 'no-slo-requests': return tr('Ninguna petición de los últimos runs llegó a lo que miden los SLO.');
    case 'no-contract-run': return tr('Ningún contrato se ha probado aquí contra un entorno.');
    case 'no-flow-run': return tr('Ningún flujo ha corrido aquí: el DAST pasivo lee lo que recibió el navegador.');
    default: return tr('Nada que medir aquí todavía.');
  }
}

type GapParams = Record<string, string | number | undefined>;
/** A build as its project's page names it: its folder, without the project («shop-api», not «shop:shop-api»). */
export const buildName = (b: unknown) => String(b ?? '').replace(/^[^:]+:/, '');
/** Each quality gate in words, after «La quality gate». */
export const GATE_NAME: Record<string, string> = {
  a11y: tr('de accesibilidad'), lcp: tr('del LCP'), cls: tr('del CLS'), inp: tr('del INP'), visual: tr('de regresión visual'), carga: tr('de carga'), imagenes: tr('de las imágenes'),
  mutacion: tr('de mutación'), contratos: tr('de contratos'), incompatibles: tr('de cambios incompatibles'), cobertura: tr('de cobertura'), slo: tr('de los SLO'), dast: tr('del DAST'),
  inestables: tr('de pruebas inestables'), secretos: tr('de secretos'), vulnerabilidades: tr('de vulnerabilidades'), check: tr('de la documentación'), asvs: tr('de OWASP ASVS'), aceptados: tr('de riesgos aceptados'),
};
const libs = (p: GapParams) => (p.n === 1 ? tr('La versión de 1 librería ({libraries})', { libraries: p.libraries }) : tr('La versión de {n} librerías ({libraries})', { n: p.n, libraries: p.libraries }));
/** What each kind of gap says, in Spanish: what Laru could not work out, and why. */
const GAP: Record<string, (p: GapParams) => { what: string; why: string }> = {
  'old-map': (p) => ({ what: tr('El mapa de {repo}', { repo: p.repo }), why: tr('Lo leyó una versión anterior de Laru: le falta lo que esta sabe leer.') }),
  'no-audit': () => ({ what: tr('Las vulnerabilidades conocidas de las librerías'), why: tr('Aquí no se ha revisado ninguna todavía.') }),
  'stale-audit': (p) => ({ what: tr('Las vulnerabilidades conocidas de sus librerías'), why: tr('Su lockfile o su build cambiaron después de la última revisión ({at}).', { at: String(p.at ?? '').slice(0, 16).replace('T', ' ') }) }),
  versions: (p) => ({ what: libs(p), why: p.tree ? tr('El árbol que resolvió su build no las tiene.') : tr('Su build las fija con un BOM o un padre, y aquí no se ha resuelto su árbol.') }),
  'tree-failed': (p) => ({ what: libs(p), why: tr('{tool} no pudo resolver su árbol (terminó con {code}): {said}', { tool: p.tool, code: p.code, said: p.said }) }),
  lockfile: (p) => ({ what: libs(p), why: tr('Su build les da un rango y ningún lockfile lo resuelve, en {dir}.', { dir: p.dir }) }),
  'no-coverage': (p) => ({ what: tr('Cuánto de su código ejecutan sus pruebas ({repo})', { repo: p.repo }), why: tr('No hay informe de cobertura: sus pruebas no han corrido aquí con cobertura.') }),
  'coverage-tool': (p) => ({ what: tr('La cobertura de {build}', { build: buildName(p.build) }), why: COVERAGE_SKIPPED[String(p.lacks)] ?? '' }),
  'mutation-tool': (p) => ({ what: tr('La puntuación de mutación de {build}', { build: buildName(p.build) }), why: MUTATION_SKIPPED[String(p.lacks)] ?? '' }),
  gate: (p) => ({ what: tr('La quality gate {name}', { name: GATE_NAME[String(p.gate)] ?? p.gate }), why: unmeasuredText(String(p.unmeasured)) }),
};
/** A gap in the person's language: what Laru could not work out and why (the service's own English when it has no Spanish). */
export function gapText(g: { key: string; what: string; why: string; params: GapParams }): { what: string; why: string } {
  const es = LANG === 'en' ? undefined : GAP[g.key]?.(g.params);
  return { what: es?.what || g.what.charAt(0).toUpperCase() + g.what.slice(1), why: es?.why || g.why };
}

// ---------- environments, vault and doctor ----------
export const ENV_STATE: Record<string, string> = { ready: tr('Listo'), starting: tr('Arrancando'), failed: tr('Con fallos'), stopped: tr('Parado'), absent: tr('Sin levantar'), unknown: tr('Docker no responde') };
/** An env's state as a dot, beside its word. */
export const STATE_DOT: Record<string, DotState> = { ready: 'ok', starting: 'run', failed: 'err', stopped: 'idle', absent: 'idle', unknown: 'idle' };
/** An env's dot and word: an operation under way first; an env by URL answers or not, since Laru neither starts nor stops it. */
export function envState(e: EnvSummary): [DotState, string] {
  if (e.op && !e.op.done) return ['run', e.op.kind === 'up' ? tr('Levantando') : tr('Destruyendo')];
  if (e.url) return e.state === 'ready' ? ['ok', tr('Responde')] : ['err', tr('No responde')];
  return [STATE_DOT[e.state] ?? 'idle', ENV_STATE[e.state] ?? e.state];
}
export const HEALTH: Record<string, string> = {
  healthy: tr('Sano'), running: tr('En marcha'), starting: tr('Arrancando'), waiting: tr('Esperando'), unhealthy: tr('No responde'), exited: tr('Se detuvo'),
  oom: tr('Sin memoria'), done: tr('Terminado'), host: tr('En tu máquina'), absent: tr('Sin contenedor'),
};
export const BUILT: Record<string, string> = { cached: tr('En caché'), built: tr('Construido'), image: tr('Imagen') };
export const MODE: Record<string, string> = { container: tr('Contenedor'), host: tr('En tu máquina'), job: tr('Tarea'), tap: tr('Interceptor') };
export const PHASE: Record<string, string> = {
  snapshot: tr('Instantánea del código'), import: tr('Lectura del compose'), values: tr('Variables'), render: tr('Composición'), pull: tr('Imágenes'), build: tr('Construcción'), ready: tr('Arranque y salud'),
};
const PHASE_NOTE: Record<string, string> = { 'compose.yml changed': tr('compose.yml cambió'), 'compose.yml unchanged': tr('compose.yml sin cambios'), 'nothing to pull': tr('Nada que descargar'), 'all images cached': tr('Todo en caché') };
export const phaseNote = (n?: string) => (n ? PHASE_NOTE[n] ?? n : '');
export const LEVEL: Record<string, string> = { app: tr('Aplicativo'), env: tr('Entorno'), service: tr('Servicio'), flows: tr('Flujos'), personal: tr('Personal') };
export const plural = (n: number, one: string, many: string) => `${nf.format(n)} ${n === 1 ? one : many}`;
/** A day as a person reads it: «27 de noviembre de 2026». */
export const date = (iso: string | number) => new Date(iso).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric', ...(typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? { timeZone: 'UTC' } : {}) });
/** Covered out of total, in percent with one decimal; nothing when there is nothing to cover. */
/** A number with one decimal at most, as the interface's language writes it: 13,8 in Spanish, 13.8 in English. */
export const dec = (n: number) => nf.format(n);
/** A share in percent, written so: «13,8». */
export const pct = (c?: { covered: number; total: number }) => (c?.total ? dec(Math.round((c.covered / c.total) * 1000) / 10) : undefined);

/** A vault check, by its stable code; the runtime's English `message` is never read. */
export function varIssueText(i: { code: string; key: string; service?: string; at: string; message: string }, env: string): { title: string; text: string } {
  const k = i.key;
  switch (i.code) {
    case 'missing-var': return { title: tr('Falta {k}.', { k }), text: tr('{service} la necesita ({at}) y ningún nivel del vault le da valor.', { service: i.service, at: i.at }) };
    case 'blank-override': return { title: tr('{k} llega en blanco.', { k }), text: tr('{at} se la pasa a {service} como `{k}: ${{k}}`, y el vault la deja vacía: tapa el valor por defecto del código.', { at: i.at, service: i.service, k }) };
    case 'plain-secret': return { title: tr('{k} está en claro.', { k }), text: tr('{at} la guarda sin cifrar y se versiona: vuelve a guardarla como secreto.', { at: i.at }) };
    case 'getenv': return { title: tr('{k} se lee sin valor por defecto.', { k }), text: tr('{service} la lee en {at}, y ni el compose ni el vault la definen.', { service: i.service, at: i.at }) };
    case 'unused-var': return { title: tr('{k} no la lee nadie.', { k }), text: tr('Está en {at}, pero nada en {env} la lee.', { at: i.at, env }) };
    // The runtime checks the type by the key's name, with this same rule.
    case 'type': return /(^|_)(URL|URI|ENDPOINT)(_|$)/i.test(k)
      ? { title: tr('{k} no es una URL.', { k }), text: tr('{at} le da un valor que no es una URL, y su nombre pide una.', { at: i.at }) }
      : { title: tr('{k} no es un número.', { k }), text: tr('{at} le da un valor que no es un número, y su nombre pide uno.', { at: i.at }) };
    default: return { title: `${k}.`, text: i.message };
  }
}
/** Only these two leave a service without its value; the rest are worth a look, not a red row. */
export const BLOCKS = new Set(['missing-var', 'blank-override']);

/** The import's warnings: two known shapes, else the runtime's own words. */
export function importWarning(w: string): string {
  if (LANG === 'en') return w;
  const short = w.match(/^(\w+): shorter than 6 characters/);
  if (short) return `${short[1]} tiene menos de 6 caracteres: las trazas no pueden enmascararla.`;
  const word = w.match(/^(\w+): the value is a plain word/);
  if (word) return `${word[1]} es una palabra corriente: al enmascararla se ocultará esa palabra en cualquier parte de las trazas.`;
  return w;
}

/** Why an up stopped: a Spanish title, and the detail in the runtime's words when there is no shape to read. */
export function upError(message: string, env: string, service?: string): { title: string; detail?: string; vars?: boolean } {
  const sick = service ? message.match(new RegExp(`^${service.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is (\\w+)(?: \\(probe: (.*)\\)| with code (\\d+))?$`, 's')) : null;
  if (sick) return { title: tr('{service} no arrancó: {toLowerCase}{p2}.', { service, toLowerCase: (HEALTH[sick[1]] ?? sick[1]).toLowerCase(), p2: sick[3] ? tr(', con código {p0}', { p0: sick[3] }) : '' }), detail: sick[2] && tr('Sonda: {p0}', { p0: sick[2] }) };
  const slow = message.match(/^not ready after (\d+) s: (.*)$/s);
  if (slow) return { title: tr('{env} no estuvo listo en {p1} s.', { env, p1: slow[1] }), detail: slow[2].split(', ').map((x) => { const [s, h] = x.split(' '); return `${s}: ${(HEALTH[h] ?? h).toLowerCase()}`; }).join('\n') };
  const missing = message.match(/^(\d+) values? (?:are|is) missing:\n/);
  if (missing) return { title: Number(missing[1]) === 1 ? tr('Falta un valor para arrancar.') : tr('Faltan {p0} valores para arrancar.', { p0: missing[1] }), vars: true };
  return { title: service ? tr('{service} no arrancó.', { service }) : tr('No se pudo levantar {env}.', { env }), detail: fromService(message) };
}

/**
 * The two reasons of RabbitMQ's explorer that lib/service-es.ts cannot list, as the runtime builds them away from where it
 * throws them: a quorum queue a peek would push past its delivery limit, and an exchange that is gone.
 */
export function rabbitText(msg: string): string {
  if (LANG === 'en') return msg;
  const x = /^(.+) is a quorum queue with a delivery limit of (\d+): .* RabbitMQ (?:drops it|dead-letters it to (.+))\. Read it with a consumer of your own$/s.exec(msg);
  if (x) return `No se lee desde aquí: ${x[1]} es una cola quorum con un límite de ${x[2]} entregas. Leer y devolver un mensaje cuenta como una entrega más, y pasado el límite RabbitMQ ${x[3] ? `lo manda ${x[3] === 'the default exchange' ? 'al intercambio por defecto' : `a ${x[3]}`} como mensaje muerto` : 'lo descarta'}. Léela con un consumidor propio.`;
  const gone = /^no exchange (.*)$/s.exec(msg);
  if (gone) return `No existe el intercambio ${gone[1]}.`;
  return msg;
}

/** Text in parts: a `{ code }` part is a value from the broker, shown as code, so a mask in it reads boxed as everywhere else. */
export type Said = Array<string | { code: string }>;
/** RabbitMQ's default exchange: its empty name, or amq.default, as the management API and a publish take it. */
export const isDefaultExchange = (x: string) => !x || x === 'amq.default';

/**
 * Where a message goes, said before it is sent, from the broker's own route (`queues` keyed by binding, masked; none
 * when an exchange on the way does not route by key; `alternate` when no binding matched and the exchange's alternate
 * exchange takes it; `via` the exchanges a matching binding passes it on to). Only a message that reaches a queue is
 * read by its consumers.
 */
export function routeText(exchange: string, key: string, r: { type: string; queues?: Array<{ queue: string; key: string }>; partial?: true; alternate?: string; via?: string[] }): Said {
  const read = tr(' Lo leerán sus consumidores como si lo hubiera publicado un servicio. No se puede retirar.');
  const unknown = tr('desde aquí no se sabe qué colas lo recibirán.');
  const others = tr('desde aquí no se sabe qué otras colas lo recibirán.');
  const none = isDefaultExchange(exchange) ? tr('Ninguna cola se llama {p0}', { p0: key || tr('(vacía)') }) : tr('Ningún enlace de {exchange} coincide con la clave {p1}', { exchange, p1: key || tr('(vacía)') });
  const list = (qs: Array<{ queue: string; key: string }>): Said =>
    [qs.length === 1 ? tr('Lo recibirá la cola ') : tr('Lo recibirán las colas '), ...qs.flatMap((q, i): Said => [i ? `, ${q.queue}` : q.queue, ...(q.key ? [' (', { code: q.key }, ')'] : [])])];
  const to = (qs: Array<{ queue: string; key: string }>): Said => [...list(qs), '.', read];
  // queues absent, or partial: an exchange on the way routes by what the keys cannot tell
  const qs = r.queues ?? [], unsure = Boolean(r.partial) || !r.queues;
  if (r.alternate !== undefined) {
    const ae = tr('{none}: RabbitMQ lo pasa a su intercambio alternativo, {p1}', { none, p1: r.alternate || tr('(por defecto)') });
    if (unsure) return qs.length ? [`${ae}. `, ...list(qs), tr(', y {others}', { others }), read] : [tr('{ae}, y {unknown}{read}', { ae, unknown, read })];
    return qs.length ? [`${ae}. `, ...to(qs)] : [tr('{ae}, que tampoco lo entrega a ninguna cola: RabbitMQ lo aceptará y lo descartará.', { ae })];
  }
  // Bindings took it to other exchanges: the alternate exchange is not used, whatever happens there. A fanout's
  // bindings take everything, so no key is said to match.
  const n = r.via?.length ?? 0, dest = `${n === 1 ? tr('al intercambio') : tr('a los intercambios')} ${r.via?.join(', ')}`;
  const via = !n ? '' : r.type === 'fanout' ? tr('{exchange} es fanout: sus enlaces lo llevan, sin mirar la clave, {dest}', { exchange, dest })
    : n === 1 ? tr('Un enlace de {exchange} coincide con la clave {p1} y lo lleva {dest}', { exchange, p1: key || tr('(vacía)'), dest })
    : tr('Los enlaces de {exchange} que coinciden con la clave {p1} lo llevan {dest}', { exchange, p1: key || tr('(vacía)'), dest });
  if (unsure) {
    if (qs.length) return [...list(qs), via ? tr('. Además, {toLowerCase}{slice}, y {others}', { toLowerCase: via[0].toLowerCase(), slice: via.slice(1), others }) : tr(', y {others}', { others }), read];
    return [via ? tr('{via}, y {unknown}{read}', { via, unknown, read }) : tr('{exchange} es un intercambio {type}: no enruta por la clave, y {unknown}{read}', { exchange, type: r.type, unknown, read })];
  }
  if (!qs.length) return [via ? tr('{via}, donde nada lo toma: RabbitMQ lo aceptará y lo descartará.', { via }) : tr('{none}: RabbitMQ lo aceptará y lo descartará.', { none })];
  if (isDefaultExchange(exchange)) return [tr('Llegará a la cola {queue}.{read}', { queue: qs[0].queue, read })];
  return to(qs);
}

/** What a Redis value read leaves out, said under it; `shown`: how many elements (entries of a stream) it shows. */
export function redisNote(v: { type: string; size?: number; cut?: true; capped?: true }, shown: number): string {
  if (v.type === 'string') return tr('Solo los primeros 64 KB.');
  return [
    v.size !== undefined && shown < v.size ? tr('Se ven {format}: {p1}.', { format: nf.format(shown), p1: v.type === 'list' ? tr('los primeros') : v.type === 'zset' ? tr('los de menor puntuación') : v.type === 'stream' ? tr('las primeras por id') : tr('al azar') }) : '',
    v.cut ? tr('Lo que pasa de 8 KB se ve cortado.') : '',
    v.capped ? tr('Las entradas con más de 100 campos muestran solo los primeros 100.') : '',
  ].filter(Boolean).join(' ');
}

/**
 * What a binding matches when its key alone does not say it, by its exchange's type: fanout ignores the key, headers
 * route by the message's headers, and an empty key on any other matches only the empty routing key. Null: the key says it.
 */
export function bindingMatch(type: string | undefined, key: string): { label: string; hint: string } | null {
  if (type === 'fanout') return { label: tr('cualquiera'), hint: tr('Un intercambio fanout entrega todo lo que recibe, sin mirar la clave') };
  if (type === 'headers') return { label: tr('por cabeceras'), hint: tr('Un intercambio headers enruta por las cabeceras del mensaje, no por la clave') };
  return key ? null : { label: tr('(vacía)'), hint: tr('Solo le llegan los mensajes publicados con la clave vacía') };
}

/** 850 ms, 2,4 s, 1 min 32 s, 1 min */
export const secs = (ms = 0) => (ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${nf.format(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min${Math.round((ms % 60_000) / 1000) ? ` ${Math.round((ms % 60_000) / 1000)} s` : ''}`);
const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });
/** hace 5 min, ayer, hace 3 días */
export function ago(iso: string, now = Date.now()): string {
  const s = (Date.parse(iso) - now) / 1000;
  const [n, unit]: [number, Intl.RelativeTimeFormatUnit] = Math.abs(s) < 60 ? [s, 'second'] : Math.abs(s) < 3600 ? [s / 60, 'minute'] : Math.abs(s) < 86400 ? [s / 3600, 'hour'] : [s / 86400, 'day'];
  return Math.abs(s) < 45 ? tr('ahora') : rtf.format(Math.round(n), unit);
}
export const RUN_STATUS: Record<string, string> = { queued: tr('En cola'), running: tr('En curso'), passed: tr('Correcto'), failed: tr('Falló'), error: tr('Error de infraestructura'), cancelled: tr('Cancelado'), interrupted: tr('Interrumpido'), cached: tr('En caché'), skipped: tr('Omitido'), todo: tr('Sin escribir') };
export const RUN_DOT: Record<string, DotState> = { passed: 'ok', cached: 'ok', failed: 'err', error: 'err', running: 'run', queued: 'queue', cancelled: 'idle', interrupted: 'idle', skipped: 'idle' };
/** A flow's last result that says something about the code, in a few words. */
export function lastText(last: { status: string; failure?: { step: number; variant?: string }; variants: Array<{ status: string }> } | null): string {
  if (!last) return tr('Sin ejecutar');
  if (last.status !== 'failed') return tr('Correcto');
  if (last.failure) return last.failure.variant ? tr('Falló «{variant}» en el paso {step}', { variant: last.failure.variant, step: last.failure.step }) : tr('Falló en el paso {step}', { step: last.failure.step });
  return last.variants.some((v) => v.status === 'failed') ? tr('Falló una variante') : tr('Falló');
}
/** Laru's own lines about waiting for a lock and moving what another env holds, as the env page shows them. */
export function laruLine(line: string): string {
  if (LANG === 'en') return line;
  const wait = line.match(/^waiting for (.+) to finish$/);
  if (wait) return `esperando a que termine ${wait[1]}`;
  const mv = line.match(/^(.+) moves from (\S+) to (\S+): (.+) holds it$/);
  if (!mv) return line;
  const [, what, from, to, by] = mv;
  const name = what === 'the subnet' ? 'la subred' : what === 'the entrance' ? 'la entrada' : what.endsWith("'s subnet") ? `la subred de ${what.slice(0, -9)}` : `el puerto de ${what}`;
  return `${name} pasa de ${from} a ${to}: la usa ${by === 'another program' ? 'otro programa' : by.replace(/^network /, 'la red ')}`;
}
export const RUN_PHASE: Record<string, string> = { queued: tr('En cola'), build: tr('Construir'), up: tr('Levantar'), tests: tr('Pruebas'), evidence: tr('Evidencia'), destroy: tr('Destruir'), done: tr('Terminado') };

const CHECK: Record<string, string> = { docker: tr('Docker'), compose: tr('Docker Compose'), resources: tr('Recursos de Docker'), 'vault key': tr('Clave del vault') };
export const checkName = (n: string) => CHECK[n] ?? n.replace(/^env /, tr('Entorno ')).replace(/^held (\S+)(?: run (\d+))?$/, (_m, e: string, r?: string) => tr('En uso: {e}{p1}', { e, p1: r ? tr(', run {r}', { r }) : '' }));
const STORE: Record<string, string> = { keychain: tr('En el llavero del sistema'), 'secret-tool': tr('En secret-tool'), file: tr('En un fichero sin cifrar (vault.key): mejor en un llavero') };
export function checkNote(note: string): string {
  if (LANG === 'en') return note;
  const res = note.match(/^(\d+) CPUs, ([\d.]+) GiB( \(.*\))?$/);
  if (res) return `${res[1]} CPU, ${res[2].replace('.', ',')} GiB${res[3] ? '; una app como vaultflow necesita unos 6' : ''}`;
  const env = note.match(/^subnet (\S+), entrance :(.+)$/);
  if (env) return `Subred ${env[1]}, entrada :${env[2]}`;
  const held = note.match(/^(this workspace|workspace (\S+)): subnets (.*), ports (.*)$/);
  if (held) return `${held[2] ? `Workspace ${held[2]}` : 'Este workspace'}: ${held[3] === '-' ? 'sin subred' : `subred ${held[3]}`}, ${held[4] === '-' ? 'sin puertos' : `puertos ${held[4]}`}`;
  return note
    .replace(/^engine /, 'Motor ')
    .replace(/^in (keychain|secret-tool|file)$/, (_m, s: string) => STORE[s])
    .replace(/^none yet \(the first secret creates it\)$/, 'Todavía no hay: la crea el primer secreto')
    .replace(/^not running$/, 'Docker no está en marcha')
    .replace(/^docker compose is missing$/, 'Falta docker compose');
}

// ---------- findings, impact, mocks ----------
export const FINDING: Record<string, string> = {
  'undeclared-call': tr('Llamada sin declarar'), 'dead-declaration': tr('Declaración muerta'), 'contract-drift': tr('Fuera de contrato'), 'untested-endpoint': tr('Endpoint sin probar'),
  'stale-fact': tr('Hecho desfasado'), 'convention-violated': tr('Convención incumplida'), 'missing-var': tr('Variable que falta'), 'unused-var': tr('Variable sin uso'),
  'contract-broken': tr('Contrato incumplido'), 'secret-in-code': tr('Secreto en el código'), 'test-unstable': tr('Prueba inestable'), 'table-multi-writer': tr('Tabla con varios escritores'), 'flow-unstable': tr('Flujo inestable'), 'flow-env-missing': tr('Flujo sin entorno'), 'scenario-broken': tr('Escenario roto'), 'behavior-drift': tr('Comportamiento cambiado'), 'visual-drift': tr('Regresión visual'),
  'zone-exposed': tr('Expuesto fuera de su zona'), 'zone-skip': tr('Se salta una zona'), 'threat-evidence-failing': tr('Amenaza con la evidencia en rojo'), 'security-adr-unchecked': tr('Decisión de seguridad sin regla'), 'canary-leak': tr('Dato sensible fuera de su sitio'), 'authz-open': tr('Deja pasar a quien no debe'), 'abuse-unlinked': tr('Caso de abuso sin amenaza'), injection: tr('Inyección'), 'session-weak': tr('Sesión débil'), fuzz: tr('Entrada inválida mal llevada'), zap: tr('DAST activo (ZAP)'), chaos: tr('Caos'), 'excess-data-exposure': tr('Datos de más en la respuesta'), 'secret-stored-plain': tr('Secreto guardado sin hash'), 'iac-misconfig': tr('Configuración de infraestructura'), 'supply-chain': tr('Cadena de suministro'),
  'a11y-violation': tr('Accesibilidad incumplida'), 'web-vital-over-budget': tr('Web Vital sobre el presupuesto'), 'fidelity-gap': tr('Distinto de producción'), 'deviation-fixed': tr('Desviación ya corregida'),
  'dast-csp': tr('Sin Content-Security-Policy'), 'dast-hsts': tr('Sin HSTS'), 'dast-nosniff': tr('Sin X-Content-Type-Options'), 'dast-frame': tr('Se puede enmarcar (clickjacking)'), 'dast-referrer': tr('Sin Referrer-Policy'),
  'dast-cookie': tr('Cookie sin sus atributos'), 'dast-cors': tr('CORS abierto con credenciales'), 'dast-version': tr('Versión del servidor a la vista'), 'dast-url-secret': tr('Secreto en la URL'), 'dast-stacktrace': tr('Stack trace en la respuesta'),
};
export const SEVERITY: Record<string, { cls: 'high' | 'mid' | 'low'; label: string }> = { error: { cls: 'high', label: tr('Alta') }, warning: { cls: 'mid', label: tr('Media') }, info: { cls: 'low', label: tr('Baja') } };

/**
 * A finding in Spanish, read from its type and the parts its key carries (`type:subject:detail`). The core writes
 * `message` in English for the CLI; a shape this does not know falls back to it rather than to nothing.
 */
/** A trust zone as a sentence says it, mid-sentence. */
const ZONE_WORD: Record<string, string> = { internet: 'internet', perimeter: tr('perímetro'), internal: tr('interna'), data: tr('datos') };
/** A trust zone as a heading says it. */
export const ZONE: Record<string, string> = { internet: tr('Internet'), perimeter: tr('Perímetro'), internal: tr('Interna'), data: tr('Datos') };
export function findingText(f: { key: string; type: string; subject: string; message: string }): string {
  if (LANG === 'en') return f.message;
  const detail = f.key.startsWith(`${f.type}:${f.subject}:`) ? f.key.slice(f.type.length + f.subject.length + 2) : '';
  const m = f.message;
  const bare = (id: string) => id.replace(/^(svc|var|flow):/, '');
  let x: RegExpMatchArray | null;
  switch (f.type) {
    case 'test-unstable': return (x = m.match(/^(.+?): (.+) changed result (\d+) times in its last (\d+) runs of the same code \((.*)\)$/)) ? `${x[1]}: «${x[2]}» cambió de resultado ${x[3]} veces en sus últimas ${x[4]} ejecuciones sin que cambiara su código (${x[5]}).` : m;
    case 'secret-in-code': return (x = m.match(/^(.+?):(\d+) holds a secret \([\w-]+\)/)) ? `${x[1].split(/[/:]/).pop()}:${x[2]} tiene un secreto escrito: llévalo al vault o al entorno, y rótalo si alguna vez salió de esta máquina.` : m;
    case 'a11y-violation': {
      const IMPACT: Record<string, string> = { minor: 'menor', moderate: 'moderado', serious: 'grave', critical: 'crítico' };
      return (x = m.match(/^(\S+), step (\d+) «(.*)»: (\S+) \((\w+)\), (.*); (\d+) element\(s\), first (.+?)(?:; also in steps (.+))?$/))
      ? `${bare(x[1])}, paso ${x[2]} «${x[3]}»: incumple ${x[4]} (${IMPACT[x[5]] ?? x[5]}), ${x[6]}; ${x[7] === '1' ? '1 elemento' : `${x[7]} elementos`}, el primero ${x[8]}${x[9] ? `; también en los pasos ${x[9]}` : ''}.` : m;
    }
    case 'web-vital-over-budget': return (x = m.match(/^(\S+), step (\d+) «(.*)»: (\w+) (.+?), over the budget of (.+?) \((policies\.\w+)\)(?:; also in steps (.+))?$/))
      ? `${bare(x[1])}, paso ${x[2]} «${x[3]}»: ${x[4]} de ${x[5]}, por encima del presupuesto de ${x[6]} (${x[7]})${x[8] ? `; también en los pasos ${x[8]}` : ''}.` : m;
    case 'dast-csp': case 'dast-frame': case 'dast-referrer': case 'dast-hsts': case 'dast-nosniff': {
      const LACKS: Record<string, string> = { 'dast-csp': '`Content-Security-Policy`', 'dast-frame': '`X-Frame-Options` ni `frame-ancestors` en su CSP: otro sitio puede enmarcarla (clickjacking)', 'dast-referrer': '`Referrer-Policy`', 'dast-hsts': '`Strict-Transport-Security`', 'dast-nosniff': '`X-Content-Type-Options: nosniff`' };
      return (x = m.match(/^(\S+) answers (.+?) (\(an HTML page\) )?(over HTTPS )?without /)) ? `${bare(x[1])} responde ${x[2]}${x[3] ? ' (una página HTML)' : ''}${x[4] ? ' por HTTPS' : ''} sin ${LACKS[f.type]}.` : m;
    }
    case 'dast-cookie': return (x = m.match(/^(\S+) sets the cookie (\S+) without (\w+) \((.+)\)$/)) ? `${bare(x[1])} pone la cookie ${x[2]} sin ${x[3]} (${x[4]}).` : m;
    case 'dast-cors': return (x = m.match(/^(\S+) answers (.+?) with Access-Control/)) ? `${bare(x[1])} responde ${x[2]} con Access-Control-Allow-Origin: * y Access-Control-Allow-Credentials: true.` : m;
    case 'dast-version': return (x = m.match(/^(\S+) says what it runs in (\S+): (.+) \((.+)\)$/)) ? `${bare(x[1])} dice lo que corre en \`${x[2]}: ${x[3]}\` (${x[4]}).` : m;
    case 'dast-url-secret': return (x = m.match(/^(.+) to (\S+) carries (\S+) in its URL$/)) ? `${x[1]} a ${bare(x[2])} lleva ${x[3]} en su URL: queda en el historial, en los logs y en el Referer.` : m;
    case 'dast-stacktrace': return (x = m.match(/^(\S+) answered (.+) (\d{3}) with a stack trace \((.+)\) in its body$/)) ? `${bare(x[1])} respondió ${x[2]} con un ${x[3]} y un stack trace (${x[4]}) en su cuerpo.` : m;
    case 'fidelity-gap': {
      // `env: name (kind) runs local; production: prod (source)`, the aspect in the key: `kind:name:aspect`; said with no parentheses of its own
      const aspect = detail.split(':')[2], KIND_ES: Record<string, string> = { service: 'el servicio', external: 'el sistema externo', datastore: 'el almacén', resources: 'los recursos de', security: 'la seguridad de' };
      // «Modo (real, contrato, imitado…)» is the column's heading: here, its word
      const word = (w: string) => { const t = w.replace(/\s*\(.*\)$/, ''); return /^[A-ZÁÉÍÓÚ][a-záéíóúñ]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t; };
      const end = (t: string) => t.trim().replace(/\.$/, '');
      // the local value without the aspect the sentence names already: «memoria sin límite» is «sin límite», «x · perfil docker» is «docker · x»
      const own = (v: string) => (aspect === 'profile' ? v.replace(/^(.+) · perfil (.+)$/, '$2 · $1') : aspect === 'memory' || aspect === 'cpus' ? v.replace(/^(?:memoria|cpus) /i, '') : v);
      return (x = m.match(/^(\S+): (.+) \((\w+)\) runs (.*); production: (.*) \(([^()]*)\)$/))
        ? `En ${x[1]}, ${aspect ? `${word(FIDELITY_WORDS[aspect] ?? aspect)} de ${x[2]}` : `${KIND_ES[x[3]] ?? x[3]} ${x[2]}`}: ${end(own(fidelityText(x[4])))}. ${x[5] === 'null' ? 'En producción, nada lo dice.' : `En producción: ${end(fidelityText(x[5]))}. Lo dice ${x[6]}.`}` : m;
    }
    case 'zone-exposed': return (x = m.match(/^(.+) sits in the (\w+) zone( \(proposed\))? but publishes (.+) on the host/)) ? `${x[1]} está en la zona ${ZONE_WORD[x[2]] ?? x[2]}${x[3] ? ' (propuesta)' : ''} pero publica ${x[4]} en el anfitrión: quien llega a la máquina llega a él, saltándose las demás zonas.` : m;
    case 'zone-skip': return (x = m.match(/^(.+) \((\w+)\) reaches (.+) \((\w+)\) directly/)) ? `${x[1]} (${ZONE_WORD[x[2]] ?? x[2]}) llega directo a ${x[3]} (${ZONE_WORD[x[4]] ?? x[4]}), saltándose las zonas de en medio: si cae, lo que usa para llegar abre ${x[3]}.` : m;
    case 'threat-evidence-failing': return (x = m.match(/^the threat on (.+) \((\w+)\) is marked mitigated but its evidence fails: (.+)$/)) ? `La amenaza sobre ${x[1]} (${x[2]}) figura como mitigada pero su evidencia falla (${x[3]}): cuenta como abierta hasta que vuelva a verde.` : m;
    case 'security-adr-unchecked': return (x = m.match(/^(.+) decides something about security(?:, and (.+) name it)?, but no convention/)) ? `«${x[1]}» decide algo de seguridad${x[2] ? ` y ${x[2]} la nombra` : ''}, pero ninguna convención con regla la mantiene: escribe una (su «check»: forbid:, require: o semgrep:) para que el código no se aparte de ella.` : m;
    case 'secret-stored-plain':
      return (x = m.match(/^(\S+) keeps (\d+) of (\d+) values as given \(on (\S+)\)/)) ? `${x[1]} guarda ${x[2]} de ${x[3]} valores tal cual (en ${x[4]}): guarda un hash lento (bcrypt, argon2, scrypt o PBKDF2), nunca el secreto.`
        : (x = m.match(/^(\S+) keeps (\d+) of (\d+) values as a fast digest \(MD5\/SHA, no salt; on (\S+)\)/)) ? `${x[1]} guarda ${x[2]} de ${x[3]} valores con un resumen rápido (MD5/SHA, sin sal; en ${x[4]}): se rompe sin conexión en minutos; usa bcrypt, argon2, scrypt o PBKDF2.` : m;
    case 'supply-chain': return supplyText(m);
    case 'excess-data-exposure': {
      const CLS: Record<string, string> = { personal: 'personal', financial: 'financiero', secret: 'secreto' };
      return (x = m.match(/^(.+) sends (\S+) \((personal|financial|secret)\) to the page, and no flow saw it on screen nor did the page keep or send it back \((.+)\): leave it out of the answer, or play a flow whose screen shows it$/))
        ? `${x[1]} envía ${x[2]} (${CLS[x[3]]}) a la página y ningún flujo lo vio en pantalla ni la página lo guardó o lo reenvió (${x[4]}): que la respuesta no lo lleve, o juega un flujo cuya pantalla lo muestre.` : m;
    }
    case 'chaos': return (x = m.match(/^with (\S+) down, (\d+) of (\d+) flows that use it fail: (.+) \(run (\S+) on (\S+)\); the threat: ([\s\S]*)$/))
      ? `Al tumbar ${x[1]}, ${x[2] === '1' ? 'falla' : 'fallan'} ${x[2]} de ${x[3]} ${x[3] === '1' ? 'flujo que la usa' : 'flujos que la usan'}: ${x[4].replace(/ at «/g, ' en «')} (run ${x[5]} en ${x[6]}). La amenaza: ${x[7]}` : m;
    case 'zap': {
      const RISK: Record<string, string> = { High: 'alto', Medium: 'medio' };
      return (x = m.match(/^ZAP: (.+) \((High|Medium) risk(?:, (CWE-\d+))?\), (\d+) places?(?:, first (.+?)(?: in (\S+))?(?: with «([\s\S]*)»)?)? on (\S+): ([\s\S]*)$/))
        ? `ZAP: ${x[1]} (riesgo ${RISK[x[2]]}${x[3] ? `, ${x[3]}` : ''}), en ${x[4]} ${x[4] === '1' ? 'sitio' : 'sitios'}${x[5] ? `, el primero ${x[5]}${x[6] ? ` en ${x[6]}` : ''}${x[7] ? ` con «${x[7]}»` : ''}` : ''}, en ${x[8]}.${x[9] ? ` ZAP propone: «${x[9]}»` : ''}` : m;
    }
    case 'fuzz': {
      const SAID: Record<string, string> = { 'fails with a server error': 'falla con un error del servidor', 'shows its insides': 'enseña sus tripas', 'takes it as good': 'lo da por bueno' };
      const WHAT: Record<string, string> = { 'a number where it takes text': 'un número donde va texto', 'a text of 10 000 characters': 'un texto de 10 000 caracteres', 'quotes, brackets and a NUL byte': 'comillas, corchetes y un byte NUL', 'a text where it takes a number': 'texto donde va un número', 'a number past 64 bits': 'un número de más de 64 bits', 'a negative number': 'un número negativo', 'a text where it takes true or false': 'texto donde va verdadero o falso', 'a field it does not declare': 'un campo que no declara' };
      return (x = m.match(/^(.+?): with (.+) in (\S+), it (fails with a server error|shows its insides|takes it as good) \((\d+) on (\S+)\): ([\s\S]*)$/)) ? `${x[1]}: con ${WHAT[x[2]] ?? x[2]} en ${x[3]}, ${SAID[x[4]]} (${x[5]} en ${x[6]}): ${x[7]}` : m;
    }
    case 'session-weak': {
      const env = /\(on (\S+)\)$/.exec(m)?.[1] ?? '', d = m.replace(/^[\w-]+: /, '');
      const SAY: Record<string, (d: string) => string | undefined> = {
        'alg-none': () => 'acepta un token con alg «none» y sin firma: cualquiera puede hacerse pasar por cualquiera',
        'bad-signature': () => 'acepta un token firmado con otra clave: no comprueba la firma',
        'key-in-code': (t) => ((x = /written in (\S+?):? /.exec(t)) ? `los tokens de sesión se firman con la clave escrita en ${x[1]}: quien tenga el código puede falsificar uno para cualquier cuenta` : undefined),
        expired: () => 'acepta un token que caducó hace una hora',
        logout: () => 'el token sigue valiendo después de cerrar sesión',
        'brute-login': (t) => ((x = /^(\d+) wrong passwords in a row for (\S+) at (.+?) were answered alike \((\d+)\)/.exec(t)) ? `${x[1]} contraseñas erróneas seguidas para ${x[2]} en ${x[3]} se respondieron igual (${x[4]}), sin límite ni bloqueo: se pueden adivinar` : undefined),
        'brute-code': (t) => ((x = /^(\d+) wrong codes in a row at (.+?) were answered alike \((\d+)\)/.exec(t)) ? `${x[1]} códigos erróneos seguidos en ${x[2]} se respondieron igual (${x[3]}), sin límite ni bloqueo: un código se puede adivinar` : undefined),
      };
      // handed without its key (as «Nivel ASVS» does), the check is the message's first word: «brute-login: …»
      const said = SAY[detail || (/^([\w-]+): /.exec(m)?.[1] ?? '')]?.(d);
      return said ? `${said[0].toUpperCase()}${said.slice(1)} (en ${env}).` : m;
    }
    case 'injection': {
      const WHAT: Record<string, string> = { 'SQL injection': 'inyección SQL', 'server-side request forgery': 'falsificación de peticiones del servidor (SSRF)', 'template injection': 'inyección de plantillas' };
      return (x = m.match(/^(.+?): its (\S+) takes (SQL injection|server-side request forgery|template injection): sending «(.+)» on (\S+), (.*)$/)) ? `${x[1]}: su ${x[2]} admite ${WHAT[x[3]]}: con «${x[4]}» en ${x[5]}, ${x[6]}` : m;
    }
    case 'abuse-unlinked': return (x = m.match(/^(\S+) is an abuse case that no threat's «Evidence» names(, and its last run failed)?/)) ? `${x[1]} es un caso de abuso que ninguna amenaza nombra en su «Evidencia»${x[2] ? ', y su último run falló: el ataque puede funcionar' : ''}: añádelo a la «Evidencia» de la amenaza que intenta, en el modelo de amenazas de la Arquitectura.` : m;
    case 'authz-open': return (x = m.match(/^(.+?) \((ctr:\S+)\) lets in (a caller with no session|.+?), which its «Auth» leaves out: (.+) answered (\d+) on (\S+)$/)) ? `${x[1]} (${x[2]}) deja pasar ${x[3] === 'a caller with no session' ? 'a quien no tiene sesión' : `a ${x[3].replace(' (role ', ' (rol ')}`}, aunque su «Auth» no lo incluye: ${x[4]} respondió ${x[5]} en ${x[6]}.` : m;
    case 'canary-leak': {
      const PLACE: Record<string, string> = { 'the log of': 'el log de', 'a URL to': 'una URL a', 'a call to the external': 'una llamada al externo', 'a response of': 'una respuesta de', 'a query to': 'una consulta a' };
      return (x = m.match(/^the (\w+) \((\w+)\) that flow:(\S+) sends in (.+?) turns up in (the log of|a URL to|a call to the external|a response of|a query to) (\S+) \((.+?)\)(, as it was typed)?/)) ? `${x[1]} (${({ personal: 'personal', financial: 'financiero', secret: 'secreto' } as Record<string, string>)[x[2]] ?? x[2]}), que el flujo ${x[3]} envía en ${x[4]}, aparece en ${PLACE[x[5]]} ${x[6]} (${x[7]})${x[8] ? ' tal como se escribió: se guarda o se compara sin hash' : ''}.` : m;
    }
    case 'undeclared-call': return `${bare(f.subject)} llama a ${bare(detail)} en los runs, y nada en el código lo dice.`;
    case 'dead-declaration': return `${bare(f.subject)} declara una llamada a ${bare(detail)} que ningún run ha hecho.`;
    case 'untested-endpoint': return `Ningún flujo recorre ${m.replace(/^no flow reaches /, '')}.`;
    case 'stale-fact': return `${f.subject}: el código al que está anclado cambió desde que se verificó.`;
    case 'convention-violated': return (x = m.match(/^(.+) breaks (\S+) \((.*)\)$/)) ? `${x[1]} incumple ${x[2]}: ${x[3]}.` : m;
    case 'table-multi-writer': return (x = m.match(/^(.+?) is written by (.+?)(?:; its owner is (.+))?$/)) ? `${x[1]} la escriben ${x[2]}${x[3] ? `; su dueño es ${x[3]}` : ''}.` : m;
    case 'flow-unstable': return (x = m.match(/changed result (\d+) times in its last (\d+) runs \((.*)\)$/)) ? `${bare(f.subject)} cambió de resultado ${x[1]} veces en sus últimos ${x[2]} runs (${x[3].split(' ').map((st) => (RUN_STATUS[st] ?? st).toLowerCase()).join(', ')}).` : m;
    case 'behavior-drift': {
      const KIND: Record<string, string> = { missing: 'ya no hace', new: 'ahora hace', cause: 'cambió la causa de' };
      return (x = m.match(/^(\S+): (\d+) hop\(s\) differ from the behavior approved in run (\S+), in run (\S+); first, step «(.+)»: (missing|new|cause) (.+)$/)) ? `${bare(x[1])}: ${x[2]} ${x[2] === '1' ? 'salto distinto' : 'saltos distintos'} del comportamiento aprobado en el run ${x[3]}, en el run ${x[4]}; el primero, en «${x[5]}»: ${KIND[x[6]]} ${x[7]}.` : m;
    }
    case 'visual-drift': return (x = m.match(/^(\S+): (\d+) step\(s\) look different from the screenshots approved in run (\S+), in run (\S+); first, step «(.+)»: (another screen size|([\d.]+)% of its pixels)$/)) ? `${bare(x[1])}: ${x[2]} ${x[2] === '1' ? 'paso se ve distinto' : 'pasos se ven distintos'} de las capturas aprobadas en el run ${x[3]}, en el run ${x[4]}; el primero, «${x[5]}»: ${x[7] ? `el ${Number(x[7]).toLocaleString(LOCALE)} % de sus píxeles` : 'otro tamaño de pantalla'}.` : m;
    case 'scenario-broken':
      if ((x = m.match(/^(\S+) has no setup to play: (.+)$/))) return `${x[1]} no tiene preparación que jugar: falta ${x[2]}.`;
      if ((x = m.match(/^(\S+) failed its setup on (\S+): (.*)$/))) return `La preparación de ${x[1]} falló en ${x[2]}: ${x[3]}`;
      return m;
    case 'missing-var': return `Falta ${bare(f.subject)}: ${detail || 'un servicio'} la necesita y ningún nivel del vault le da valor.`;
    case 'unused-var': return (x = m.match(/: set at (\w+), but nothing in (\S+) reads it$/)) ? `${bare(f.subject)} tiene valor en ${(LEVEL[x[1]] ?? x[1]).toLowerCase()}, y nada en ${x[2]} la lee.` : `${bare(f.subject)} tiene valor y nadie la lee.`;
    case 'contract-broken': return (x = m.match(/^(\S+ \S+) on (\S+) breaks (\S+): ([\s\S]*)$/)) ? `${x[1]} en ${x[2]} no cumple ${x[3]}: ${x[4].split('; ').map((p) => toSpanish(p, 1)).join('; ')}.` : m;
    case 'contract-drift':
      if ((x = m.match(/^(\S+ \S+) reached (\S+) and none of its contracts declares it$/))) return `${x[1]} llegó a ${x[2]}, y ninguno de sus contratos lo declara.`;
      if ((x = m.match(/^(\S+ \S+) answered (\d+), which (\S+) does not list among its errors$/))) return `${x[1]} respondió ${x[2]}, y ${x[3]} no lo lista entre sus errores.`;
      if ((x = m.match(/^(\S+)→(\S+) (.+?): (.*)$/))) return `${x[1]} → ${x[2]} ${x[3]} se sale del contrato: ${x[4]}`;
      return m;
    default: return m;
  }
}

/** A finding's text beside a chip that already says its operation: «Llegó a backend, y ninguno de sus contratos lo declara.» */
const VULN_SEV: Record<string, [string, string]> = { MALICIOUS: ['maliciosa', 'maliciosas'], CRITICAL: ['crítica', 'críticas'], HIGH: ['alta', 'altas'], MEDIUM: ['media', 'medias'], LOW: ['baja', 'bajas'], UNKNOWN: ['sin gravedad', 'sin gravedad'] };
/**
 * What fails a quality gate, in Spanish: a finding (`… (dast-csp:svc:portal)`) as the findings say it, a library with its
 * vulnerabilities counted by severity and the version that fixes them all (each id is on its service's libraries), and
 * the rest as the service says it.
 */
export function gateFailureText(line: string): string {
  const key = / \(((?:dast|secret|test|flow|a11y|web|visual|contract)-[\w-]+:[^()]+)\)$/.exec(line)?.[1];
  const message = key ? line.slice(0, -(key.length + 3)) : line;
  if (LANG === 'en') return message;
  if (key) { const [type, a, b] = key.split(':'); return findingText({ key, type, subject: b ? `${a}:${b}` : a, message }); }
  const lib = /^(\S+): (\S+) (\S+)( \(transitive\))?: ((?:\S+ [A-Z]+(?:, fixed in [^;]+)?(?:; |$))+)$/.exec(line);
  if (lib) {
    const vs = lib[5].split('; ').map((x) => /^(\S+) ([A-Z]+)(?:, fixed in (.+))?$/.exec(x)).filter((x): x is RegExpExecArray => Boolean(x));
    const counts = Object.keys(VULN_SEV).map((sev) => [sev, vs.filter((v) => v[2] === sev).length] as const).filter(([, n]) => n).map(([sev, n]) => `${n} ${VULN_SEV[sev][n === 1 ? 0 : 1]}`);
    const fixed = vs.map((v) => v[3]).filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
    return `${lib[1].replace(/^svc:/, '')}: ${lib[2]} ${lib[3]}${lib[4] ? ' (transitiva)' : ''}, ${counts.join(', ')}${fixed ? `; la ${fixed} las corrige` : ''}.`;
  }
  return fromService(line);
}

export function findingTextAfter(f: { key: string; type: string; subject: string; message: string }, op: string): string {
  const t = findingText(f);
  return t.startsWith(`${op} `) ? t.charAt(op.length + 1).toUpperCase() + t.slice(op.length + 2) : t;
}

const WHY: Array<[RegExp, (x: RegExpMatchArray) => string]> = [
  [/^env-wide change: (.+)$/, (x) => `un cambio que afecta a todo el entorno: ${x[1]}`],
  [/^needs (.+)$/, (x) => `necesita ${x[1]}, que cambió`],
  [/^step «(.+)» runs on (.+)$/, (x) => `el paso «${x[1]}» corre en ${x[2]}`],
  [/^its last run went through (.+)$/, (x) => `su último run pasó por ${x[1]}`],
  [/^(.+) consumes (.+), which it published$/, (x) => `${x[1]} consume ${x[2]}, que el flujo publica`],
  [/^its spec, flow\.md or support changed$/, () => 'cambió su spec, su flow.md o support/'],
];
/** Why impact picked a flow, in Spanish. */
export const whyText = (w: string) => { if (LANG === 'en') return w; for (const [re, f] of WHY) { const x = w.match(re); if (x) return f(x); } return w; };

export const MOCK_MODE: Record<string, { label: string; hint: string }> = {
  contract: { label: tr('Contrato'), hint: tr('Responde según el contrato del mock y valida que cada petición lo cumple.') },
  record: { label: tr('Grabar'), hint: tr('Pasa al servicio real y guarda los pares de petición y respuesta.') },
  simulate: { label: tr('Simular'), hint: tr('Responde con lo grabado; lo que no está grabado es un error visible.') },
  spy: { label: tr('Espiar'), hint: tr('Simula lo que conoce y deja pasar el resto al servicio real.') },
  script: { label: tr('Guion'), hint: tr('Respuestas guionizadas y con estado, de un fichero TS pequeño.') },
  sink: { label: tr('Buzón'), hint: tr('Recibe lo que la aplicación envía (correo por SMTP, SMS por la API de Twilio) y lo guarda: no envía nada fuera de tu máquina.') },
};

/** A participant as the interface says it: the trace names the browser, the test and your machine in Spanish (it is written so), the rest by their own name. */
export const participantName = (p: { id: string; name: string }) =>
  p.id === 'browser' ? tr('Navegador') : p.id.startsWith('browser:') ? tr('Navegador de {name}', { name: p.id.slice(8) }) : p.id === 'runner' ? tr('Prueba') : p.id === 'host' ? tr('Tu máquina') : p.name;

/** What the tap wrote on a hop it changed (in its own Spanish words: «latencia +800 ms inyectada»), said in the interface's language. */
export const faultLabel = (f: string) => f.split(', ').map((x) => {
  let m: RegExpExecArray | null;
  if ((m = /^latencia \+(\d+) ms inyectada$/.exec(x))) return tr('latencia +{ms} ms inyectada', { ms: m[1] });
  if ((m = /^estado (\d+) inyectado$/.exec(x))) return tr('estado {status} inyectado', { status: m[1] });
  if ((m = /^respuesta (\d+) en (.+) inyectada$/.exec(x))) return tr('respuesta {status} en {stage} inyectada', { status: m[1], stage: m[2] });
  if ((m = /^ancho de banda (\d+) B\/s(?: tras (\d+) B)?$/.exec(x))) return m[2] ? tr('ancho de banda {bps} B/s tras {after} B', { bps: m[1], after: m[2] }) : tr('ancho de banda {bps} B/s', { bps: m[1] });
  return x === 'abortado' ? tr('abortado') : x === 'sin respuesta' ? tr('sin respuesta') : x;
}).join(', ');

/** What a fault does, in one line: «+800 ms», «responde 503», «corta la conexión», and when. */
export function faultText(f: { code?: number; latency?: number; status?: number; abort?: boolean; timeout?: boolean; bandwidth?: number; slowAfter?: number; p?: number; path?: string; method?: string; from?: string }): string {
  const what = [
    f.latency ? `+${f.latency} ms` : '',
    f.status ? tr('responde {status}', { status: f.status }) : '',
    f.code ? tr('código {code}', { code: f.code }) : '',
    f.abort ? tr('corta la conexión') : '',
    f.timeout ? tr('no responde nunca') : '',
    f.bandwidth ? `${size(f.bandwidth)}/s${f.slowAfter ? tr(' a partir del byte {slowAfter}', { slowAfter: f.slowAfter }) : ''}` : '',
  ].filter(Boolean).join(', ') || tr('sin efecto');
  const when = [f.method, f.path ? tr('ruta ~ {path}', { path: f.path }) : '', f.from ? tr('desde {from}', { from: f.from }) : ''].filter(Boolean).join(', ');
  return `${what}${when ? tr('; solo {when}', { when }) : ''}${f.p !== undefined && f.p < 1 ? tr('; al {round} %', { round: Math.round(f.p * 100) }) : ''}`;
}

/** 594 B, 12 KB, 3,4 MB */
export const size = (b: number) => (b < 1024 ? `${b} B` : b < 2 ** 20 ? `${Math.round(b / 1024)} KB` : b < 2 ** 30 ? `${nf.format(b / 2 ** 20)} MB` : `${nf.format(b / 2 ** 30)} GB`);

// ---------- workspaces, the machine, storage ----------

const gib = (b = 0) => `${nf.format(Math.round((b / 2 ** 30) * 10) / 10)} GiB`;
/**
 * Why an up was not admitted, from the runtime's admission record: the envs that run (by app/env) and the numbers.
 * `name` is the env that was refused.
 */
export function admissionText(a: { kind: 'maxEnvs' | 'memory'; max?: number; needBytes?: number; totalBytes?: number; foreignBytes?: number; offer?: { app: string; env: string; memBytes: number }; others: Array<{ app: string; env: string; memBytes?: number }> }, name: string): string {
  const who = (o: { app: string; env: string }) => `${o.app}/${o.env.replace(/ \(run (\d+)\)$/, ', run $1').replace(/^tool$/, tr('una herramienta'))}`;
  const and = (xs: string[]) => new Intl.ListFormat(LOCALE, { type: 'conjunction' }).format(xs);
  if (a.kind === 'maxEnvs') return a.others.length === 1 ? tr('Ya corre {list} y el máximo es {max}. Cámbialo en «Esta máquina».', { list: and(a.others.map(who)), max: a.max })
    : tr('Ya corren {list} y el máximo es {max}. Cámbialo en «Esta máquina».', { list: and(a.others.map(who)), max: a.max });
  const foreign = a.foreignBytes && a.foreignBytes > 0.1 * 2 ** 30 ? tr(' y {gib} los ocupan contenedores que no son de Laru', { gib: gib(a.foreignBytes) }) : '';
  return tr('No cabe: {p0}{foreign}; {name} {p3} y Docker tiene {gib}.{p5}', { p0: a.others.length ? and(a.others.map((o) => tr('{who} usa {gib}', { who: who(o), gib: gib(o.memBytes) }))) : tr('nada de Laru ocupa memoria'), foreign, name, p3: a.needBytes ? tr('necesitó {gib} la última vez', { gib: gib(a.needBytes) }) : tr('no se ha medido todavía'), gib: gib(a.totalBytes), p5: a.offer ? tr(' Parar {app}/{env} ({gib}) lo haría caber.', { app: a.offer.app, env: a.offer.env, gib: gib(a.offer.memBytes) }) : '' });
}

/** What «Añadir workspace» says of a folder typed or picked. */
export function probeText(p: { ok: boolean; reason?: string; error?: string; app?: string; title?: string; projects?: number; registered?: boolean }): string {
  if (p.ok) return `${p.app} — «${p.title}», ${plural(p.projects ?? 0, tr('proyecto'), tr('proyectos'))}${p.registered ? tr('. Ya está en la lista') : ''}`;
  return ({ empty: '', missing: tr('No existe esa carpeta'), 'no-yaml': tr('No hay laru.yaml en esa carpeta'), invalid: tr('laru.yaml no es válido: {p0}', { p0: p.error ?? '' }) } as Record<string, string>)[p.reason ?? ''] ?? p.error ?? '';
}

/** The service's refusals when adding or creating a workspace, by the field they name. */
export function workspaceError(msg: string): { field: string; text: string } {
  const [, field = '', rest = msg] = /^(root|app|docsLanguage): (.*)$/s.exec(msg) ?? [];
  const under = /^a folder under (.+)$/.exec(rest), over = /^overlaps the workspace at (.+)$/.exec(rest), proj = /^inside a project of (.+)$/.exec(rest);
  const text = LANG === 'en' ? rest : under ? `Tiene que ser una carpeta dentro de ${under[1]}.`
    : /^there is a workspace there already/.test(rest) ? 'Ahí ya hay un workspace: ábrelo con «Abrir uno que ya existe».'
    : over ? `Se solapa con el workspace de ${over[1]}.` : proj ? `Está dentro de un proyecto de ${proj[1]}.`
    : field === 'app' ? 'Solo minúsculas, números y guiones; empieza por una letra o un número.'
    : /^no laru\.yaml here/.test(msg) ? 'No hay laru.yaml en esa carpeta.' : msg;
  return { field: field || (/laru\.yaml/.test(msg) ? 'root' : ''), text };
}

export const twinText = (app: string, id: string) => tr('Otro workspace ya usa el id {app}: este queda como {id}, y los dos compartirán ~/.laru/{app} (clones, instantáneas, clave del vault).', { app, id });

/** A flow's dot: no test or never run, its last run failed, or it passed. */
export const flowDot = (f?: FlowInfo): DotState => (!f?.exists || !f.last ? 'idle' : f.last.status === 'failed' ? 'err' : 'ok');
/** A flow's last word, as its dot and a few words. */
export const lastWord = (f: FlowInfo): [DotState, string] => {
  if (!f.exists) return ['idle', tr('Sin prueba')];
  if (f.history.at(-1)?.status === 'error') return ['err', tr('No pudo correr')];
  return [flowDot(f), lastText(f.last)];
};

/**
 * A long name cut in its middle to about `max` characters, keeping whole words of its start and its end (where
 * `servicio-…-interbancaria` and `api-publica-…-tiempo-real` tell two services apart). Short names come back whole.
 */
export function midCut(name: string, max: number): string {
  if (name.length <= max) return name;
  const words = name.match(/[^-_.\s/]+[-_.\s/]*/g) ?? [name];
  const byLetters = () => `${name.slice(0, Math.ceil((max - 1) * 0.45))}…${name.slice(-Math.floor((max - 1) * 0.55))}`;
  if (words.length < 3 || words[0].length + 1 + words.at(-1)!.length > max) return byLetters();
  let i = 1, j = words.length - 1;
  const len = () => words.slice(0, i).join('').length + 1 + words.slice(j).join('').length;
  // a word from the end, then one from the start, while each fits; a side that no longer fits stops, the other goes on
  for (let end = true, stuck = 0; i < j && stuck < 2; end = !end) {
    if (end) { j--; if (len() > max) { j++; stuck++; } } else { i++; if (len() > max) { i--; stuck++; } }
  }
  return `${words.slice(0, i).join('')}…${words.slice(j).join('')}`;
}

/** A text cut to what fits in `max` pixels of this font, with «…» where it was cut (measured, as the browser draws it). */
let pen: CanvasRenderingContext2D | null | undefined;
export function fitText(text: string, font: string, max: number, middle = true): string {
  pen ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!pen) return text;
  pen.font = font;
  if (pen.measureText(text).width <= max) return text;
  // cut in the middle, by words: the start and the end of a long name are what tell it from its neighbours
  for (let n = text.length - 1; n > 4; n--) { const cut = middle ? midCut(text, n) : `${text.slice(0, n).trimEnd()}…`; if (pen.measureText(cut).width <= max) return cut; }
  return text.slice(0, 4) + '…';
}

/**
 * A piece's name in the tree, under its parent: what its title repeats of the parent's is left out (under «Conciliación
 * bancaria», «Conciliación bancaria: subproceso 0 …» reads «subproceso 0 …»), so the part that tells siblings apart is
 * the part that shows. A title that only repeats it stays whole.
 */
export function inTree(title: string, parent: string): string {
  if (!parent || !fold(title).startsWith(fold(parent))) return title;
  const rest = title.slice(parent.length).replace(/^[\s:·,.\-–—]+/, '');
  return rest.length >= 3 ? rest.charAt(0).toUpperCase() + rest.slice(1) : title;
}

/** Laru's own checks of a compose file (core's iac.ts), said in Spanish; Trivy's Dockerfile ones are DOCKERFILE_ES. */
const IAC_ES: Record<string, (rest: string) => { title: string; message: string; resolution: string }> = {
  'LARU-DC-001': () => ({ title: 'Contenedor privilegiado', message: 'corre privilegiado: puede hacer todo lo que hace el anfitrión', resolution: 'Quita privileged: true y añade solo la capacidad que necesite (cap_add).' }),
  'LARU-DC-002': () => ({ title: 'Socket de Docker montado', message: 'monta el socket de Docker: quien lo controle arranca cualquier contenedor en el anfitrión, como root', resolution: 'No montes /var/run/docker.sock; una CI que construye imágenes puede usar un constructor sin root (BuildKit, Kaniko).' }),
  'LARU-DC-003': () => ({ title: 'Red del anfitrión', message: 'usa la red del anfitrión: llega y escucha en todo lo que el anfitrión alcanza', resolution: 'Quita network_mode: host y publica solo los puertos que sirve.' }),
  'LARU-DC-004': () => ({ title: 'Procesos del anfitrión', message: 'comparte los procesos del anfitrión: los ve y les manda señales', resolution: 'Quita pid: host.' }),
  'LARU-DC-005': (r) => ({ title: 'Todas las capacidades', message: `añade ${/^adds (.+?):/.exec(r)?.[1] ?? 'ALL'}: casi como privilegiado`, resolution: 'Añade solo la capacidad que necesite.' }),
  'LARU-DC-006': (r) => ({ title: 'Imagen sin fijar', message: `corre ${/^runs (\S+),/.exec(r)?.[1] ?? 'su imagen'} sin versión: cada pull puede traer otra`, resolution: 'Fija una versión o, mejor, su digest (imagen@sha256:…).' }),
  'LARU-K8S-001': (r) => {
    const m = /^its Service of type (\S+) takes (.+?) outside the cluster(?: on ([\d, ]+))?(?:, and (\S+) is a store)?$/.exec(r);
    return { title: m?.[4] ? 'Almacén alcanzable desde fuera del clúster' : 'Alcanzable desde fuera del clúster', message: `su Service de tipo ${m?.[1] ?? ''} saca ${m?.[2] ?? 'lo que selecciona'} del clúster${m?.[3] ? ` por ${m[3]}` : ''}${m?.[4] ? `, y ${m[4]} es un almacén` : ''}`, resolution: m?.[4] ? 'Hazlo un Service ClusterIP: lo que necesite el almacén lo alcanza dentro del clúster.' : 'Déjalo solo si es la entrada (el perímetro); si no, un Service ClusterIP con un Ingress delante de lo que sea público.' };
  },
  'LARU-DC-007': (r) => { const v = /^writes (.+) in the file/.exec(r)?.[1] ?? ''; return { title: 'Secreto escrito en el entorno', message: `escribe ${v} en el fichero: quien lee el repositorio ${v.includes(',') ? 'los tiene' : 'lo tiene'}`, resolution: 'Léelo del entorno (${NOMBRE}) o de un fichero de secretos, y rótalo.' }; },
};
/**
 * Trivy's checks of a Dockerfile (its DS family, the ones nearly any project with a Dockerfile meets), said in Spanish:
 * what it is, what was found (with the value Trivy quotes when `arg`) and how to fix it. Its Kubernetes, Terraform and
 * cloud checks, hundreds, stay as Trivy words them.
 */
const DOCKERFILE_ES: Record<string, { title: string; message: string; resolution: string; arg?: true }> = {
  'DS-0001': { title: 'Imagen sin versión en el FROM', message: 'el FROM no fija la versión de la imagen', resolution: 'Fija una versión en el FROM (imagen:1.2.3) o, mejor, su digest.', arg: true },
  'DS-0002': { title: 'La imagen corre como root', message: 'ninguna instrucción USER cambia a un usuario que no sea root', resolution: 'Añade una línea USER con un usuario que no sea root.' },
  'DS-0004': { title: 'Puerto 22 expuesto', message: 'el Dockerfile expone el puerto 22 (SSH)', resolution: 'Quita EXPOSE 22.' },
  'DS-0005': { title: 'ADD en vez de COPY', message: 'usa ADD, que además descarga y descomprime', resolution: 'Usa COPY salvo que necesites lo que solo hace ADD.' },
  'DS-0006': { title: 'COPY --from de su propia etapa', message: 'un COPY --from apunta a la etapa en la que está', resolution: 'Haz que el --from apunte a otra etapa.' },
  'DS-0007': { title: 'Varios ENTRYPOINT', message: 'hay más de un ENTRYPOINT y solo cuenta el último', resolution: 'Deja un solo ENTRYPOINT.' },
  'DS-0008': { title: 'Puerto fuera de rango', message: 'expone un puerto fuera de 0–65535', resolution: 'Expón un puerto válido.' },
  'DS-0009': { title: 'WORKDIR relativo', message: 'un WORKDIR no es una ruta absoluta', resolution: 'Usa una ruta absoluta en WORKDIR.', arg: true },
  'DS-0010': { title: 'RUN con sudo', message: 'un RUN usa sudo', resolution: 'Quita sudo y cambia de usuario con USER.' },
  'DS-0011': { title: 'COPY de varios ficheros a algo que no es una carpeta', message: 'un COPY con varias fuentes no termina su destino en /', resolution: 'Termina el destino en /.' },
  'DS-0012': { title: 'Alias repetido entre etapas', message: 'dos FROM usan el mismo alias', resolution: 'Da a cada etapa su propio alias.' },
  'DS-0013': { title: 'RUN cd para cambiar de carpeta', message: 'un RUN cambia de carpeta con cd', resolution: 'Usa WORKDIR.' },
  'DS-0014': { title: 'RUN con wget y curl', message: 'el Dockerfile usa wget y curl a la vez', resolution: 'Usa solo uno de los dos.' },
  'DS-0015': { title: 'yum sin limpiar', message: 'falta yum clean all después de instalar', resolution: 'Añade yum clean all en el mismo RUN.' },
  'DS-0016': { title: 'Varios CMD', message: 'hay más de un CMD y solo cuenta el último', resolution: 'Deja un solo CMD.' },
  'DS-0017': { title: 'update sin install en el mismo RUN', message: 'un RUN actualiza los índices de paquetes sin instalar en el mismo paso', resolution: 'Junta update e install en un solo RUN.' },
  'DS-0019': { title: 'dnf sin limpiar', message: 'falta dnf clean all después de instalar', resolution: 'Añade dnf clean all en el mismo RUN.' },
  'DS-0020': { title: 'zypper sin limpiar', message: 'falta zypper clean después de instalar', resolution: 'Añade zypper clean en el mismo RUN.' },
  'DS-0021': { title: 'apt-get sin -y', message: 'un apt-get install espera una confirmación a mano', resolution: 'Añade -y.' },
  'DS-0022': { title: 'MAINTAINER obsoleto', message: 'usa MAINTAINER, que Docker retiró', resolution: 'Usa LABEL maintainer="…".' },
  'DS-0023': { title: 'Varios HEALTHCHECK', message: 'hay más de un HEALTHCHECK y solo cuenta el último', resolution: 'Deja un solo HEALTHCHECK.' },
  'DS-0024': { title: 'apt-get dist-upgrade', message: 'un RUN hace apt-get dist-upgrade', resolution: 'Instala solo los paquetes que necesitas.' },
  'DS-0025': { title: 'apk add sin --no-cache', message: 'un apk add deja su caché en la imagen', resolution: 'Añade --no-cache.' },
  'DS-0026': { title: 'Sin HEALTHCHECK', message: 'el Dockerfile no dice cómo saber si el contenedor está sano', resolution: 'Añade una instrucción HEALTHCHECK.' },
  'DS-0029': { title: 'apt-get sin --no-install-recommends', message: 'un apt-get install trae paquetes recomendados que nadie pidió', resolution: 'Añade --no-install-recommends.' },
};
/** A failed infrastructure check as the page shows it: Laru's own in Spanish, its service first. */
export function iacText(i: { id: string; title: string; message: string; resolution?: string; by: string }): { title: string; message: string; resolution?: string } {
  if (LANG === 'en') return i;
  const ds = i.by === 'trivy' ? DOCKERFILE_ES[i.id] : undefined;
  // the value it names is the last one it quotes: «… in the 'FROM' statement for image 'node'»
  if (ds) { const arg = ds.arg ? [...i.message.matchAll(/'([^']+)'/g)].pop()?.[1] : undefined; return { title: ds.title, message: arg ? `${ds.message}: ${arg}` : ds.message, resolution: ds.resolution }; }
  const es = i.by === 'laru' ? IAC_ES[i.id] : undefined, m = /^([^:]+): (.*)$/s.exec(i.message);
  if (!es || !m) return i;
  const t = es(m[2]);
  return { title: t.title, message: `${m[1]}: ${t.message}`, resolution: t.resolution };
}

/** What the supply chain check says (core's supply.ts), in Spanish; in English as the core says it. */
export function supplyText(m: string): string {
  if (LANG === 'en') return m;
  let x: RegExpMatchArray | null;
  if ((x = m.match(/^(\S+) (\S+) is under (.+), which the (default )?policy (refuses|does not allow)$/))) return `${x[1]} ${x[2]} tiene licencia ${x[3]}, que la política${x[4] ? ' por defecto' : ''} ${x[5] === 'refuses' ? 'rechaza' : 'no permite'}.`;
  if ((x = m.match(/^(\S+) is one letter from (\S+), a well-known package: make sure it is the one meant$/))) return `${x[1]} está a una letra de ${x[2]}, un paquete muy usado: comprueba que es el que querías.`;
  if ((x = m.match(/^(.+) has a package\.json and no lockfile: /))) return `${x[1]} tiene package.json y ningún lockfile: cada instalación resuelve sus librerías de nuevo, a lo que esté publicado ese día.`;
  if ((x = m.match(/^(\S+) fetches (\d+) packages over plain http \((.*)\): /))) return `${x[1]} descarga ${x[2]} paquetes por http sin cifrar (${x[3]}): cualquiera en el camino puede cambiarlos.`;
  if ((x = m.match(/^(\S+) takes (\d+) packages from git or a folder, not the registry \((.*)\): /))) return `${x[1]} toma ${x[2]} paquetes de git o de una carpeta, no del registro (${x[3]}): ningún hash los comprueba.`;
  if ((x = m.match(/^(\S+) has (\d+) packages with no integrity hash \((.*)\): /))) return `${x[1]} tiene ${x[2]} paquetes sin hash de integridad (${x[3]}): lo que se descarga no se comprueba contra lo que se fijó.`;
  if ((x = m.match(/^(\d+) libraries with no licence on this machine \((.*)\): /))) return `${x[1]} librerías sin licencia en esta máquina (${x[2]}): instálalas (node_modules) o resuelve el árbol de Maven (laru deps audit --resolve).`;
  return m;
}

/** Each OWASP ASVS requirement Laru checks (core's asvs.ts), its title in Spanish. */
const ASVS_TITLE: Record<string, string> = {
  'V1.1.2': 'Un modelo de amenazas al día con el diseño, sus mitigaciones probadas',
  'V2.2.1': 'Defensa contra quien prueba contraseñas una tras otra',
  'V2.4.1': 'Contraseñas guardadas con un hash lento y con sal',
  'V2.10.4': 'Ningún secreto escrito en el código',
  'V3.3.1': 'Cerrar sesión termina la sesión',
  'V3.4.1': 'Cookies con Secure, HttpOnly y SameSite',
  'V3.5.3': 'Tokens firmados, con su firma y su caducidad comprobadas',
  'V4.1.1': 'El acceso se decide en el servidor: nadie obtiene lo que el contrato le niega',
  'V4.2.1': 'Un usuario no llega a los datos de otro (casos de abuso rechazados)',
  'V5.1.3': 'Cada entrada se valida',
  'V5.2.6': 'Ninguna falsificación de peticiones del lado del servidor (SSRF)',
  'V5.3.3': 'La salida se codifica contra cross-site scripting',
  'V5.3.4': 'Consultas parametrizadas: ninguna inyección SQL',
  'V7.1.1': 'Ni credenciales ni datos de pago llegan a un log',
  'V7.4.1': 'Los errores dan un mensaje genérico, nunca el código',
  'V8.3.1': 'Los datos sensibles nunca viajan en una URL',
  'V8.3.4': 'Los secretos se guardan protegidos',
  'V14.2.1': 'Ningún componente con una vulnerabilidad grave conocida',
  'V14.2.4': 'Componentes de fuentes de confianza y comprobadas',
  'V14.3.3': 'Las cabeceras no dicen qué corre ni su versión',
  'V14.4.3': 'Se envía una Content-Security-Policy',
  'V14.4.4': 'Se envía X-Content-Type-Options: nosniff',
  'V14.4.5': 'Se envía Strict-Transport-Security',
  'V14.4.6': 'Se envía una Referrer-Policy',
  'V14.4.7': 'Otra web no puede enmarcar la página',
  'V14.5.3': 'CORS permite solo los orígenes que debe',
};
/** Each ASVS chapter Laru checks, in Spanish. */
export const ASVS_CHAPTER: Record<string, string> = { V1: tr('Arquitectura'), V2: tr('Autenticación'), V3: tr('Gestión de sesiones'), V4: tr('Control de acceso'), V5: tr('Validación y codificación'), V6: tr('Criptografía almacenada'), V7: tr('Errores y logs'), V8: tr('Protección de datos'), V9: tr('Comunicaciones'), V10: tr('Código malicioso'), V11: tr('Lógica de negocio'), V12: tr('Ficheros y recursos'), V13: tr('API y servicios web'), V14: tr('Configuración') };
const ASVS_WHY: Array<[RegExp, (x: RegExpMatchArray) => string]> = [
  [/^not checked: play a flow.*$/, () => 'Sin comprobar: juega un flujo (se leen sus trazas).'],
  [/^not checked: (.+)$/, (x) => `Sin comprobar: ${x[1]}.`],
  // a kind of finding by its name in the interface («Secreto en el código»), never its key
  [/^no open (\S+)$/, (x) => `Ningún hallazgo «${FINDING[x[1]] ?? x[1]}» abierto.`],
  [/^(\d+) open (\S+): (.+)$/, (x) => (x[1] === '1' ? `1 hallazgo «${FINDING[x[2]] ?? x[2]}» abierto: ${x[3]}.` : `${x[1]} hallazgos «${FINDING[x[2]] ?? x[2]}» abiertos: ${x[3]}.`)],
  [/^no threat model written yet$/, () => 'Sin modelo de amenazas todavía.'],
  [/^(\d+) mitigated threats whose evidence fails$/, (x) => (x[1] === '1' ? '1 amenaza mitigada cuya evidencia falla.' : `${x[1]} amenazas mitigadas cuya evidencia falla.`)],
  [/^(\d+) threats modelled$/, (x) => `${x[1]} amenazas modeladas.`],
  [/^held: (.+)$/, (x) => `Resistió: ${x[1]}.`],
  [/^its checks were skipped on (\S+)$/, (x) => `Sus pruebas se saltaron en ${x[1]}.`],
  [/^(.+): slow hashes$/, (x) => `${x[1]}: hashes lentos.`],
  [/^no password column with values read$/, () => 'Ninguna columna de contraseñas con valores leídos.'],
  [/^no abuse case written yet.*$/, () => 'Ningún caso de abuso escrito todavía (un flujo de clase abuse).'],
  [/^(.+) not refused$/, (x) => `${x[1]}: la app no lo rechaza.`],
  [/^(\d+) abuse cases refused$/, (x) => `${x[1]} casos de abuso rechazados.`],
  [/^an abuse case has not run yet$/, () => 'Un caso de abuso no se ha jugado todavía.'],
  [/^ZAP raised none on (\S+)$/, (x) => `ZAP no levantó ninguno en ${x[1]}.`],
  [/^the injection tests on (\S+) found none$/, (x) => `Las pruebas de inyección en ${x[1]} no encontraron ninguna.`],
  [/^(\d+) sensitive values in a log$/, (x) => `${x[1]} valores sensibles en un log.`],
  [/^(\d+) sensitive fields followed, none in a log$/, (x) => `${x[1]} campos sensibles seguidos, ninguno en un log.`],
  [/^no flow sends a sensitive field yet$/, () => 'Ningún flujo envía un campo sensible todavía.'],
  [/^(\d+) answers show the code$/, (x) => `${x[1]} respuestas enseñan el código.`],
  [/^no stack trace in what the runs and the fuzzing saw$/, () => 'Ninguna traza de pila en lo que vieron los runs y el fuzzing.'],
  [/^(\d+) sensitive values in a URL$/, (x) => `${x[1]} valores sensibles en una URL.`],
  [/^none in the URLs the runs saw$/, () => 'Ninguno en las URL que vieron los runs.'],
  [/^(\d+) libraries with a high or critical vulnerability$/, (x) => `${x[1]} librerías con una vulnerabilidad alta o crítica.`],
  [/^no high or critical vulnerability$/, () => 'Ninguna vulnerabilidad alta ni crítica.'],
  [/^every lockfile checks what it downloads, no name close to a well-known one$/, () => 'Cada lockfile comprueba lo que descarga; ningún nombre parecido a uno muy usado.'],
  [/^(.+) \(until (\S+)\)$/, (x) => `${x[1]} (hasta ${x[2]})`],
];
/** An ASVS requirement's title and why, in Spanish; in English as the core says them. */
export function asvsText(r: { id: string; title: string; why: string; finding?: { type: string; subject: string; message: string } }): { title: string; why: string } {
  if (LANG === 'en') return r;
  const title = ASVS_TITLE[r.id] ?? (r.title === 'declared by hand' ? 'Declarado a mano' : r.title);
  if (r.finding) return { title, why: findingText({ key: '', ...r.finding }) };
  for (const [re, f] of ASVS_WHY) { const x = r.why.match(re); if (x) return { title, why: f(x) }; }
  return { title, why: r.why };
}

/* ------------------------------------------------------------ severities */

export type Severity = 'MALICIOUS' | 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';
export const SEVERITIES: Severity[] = ['MALICIOUS', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];
/** Each severity in words, one and many: «1 crítica», «3 altas». */
export const SEVERITY_WORDS: Record<Severity, [string, string]> = {
  MALICIOUS: [tr('maliciosa'), tr('maliciosas')], CRITICAL: [tr('crítica'), tr('críticas')], HIGH: [tr('alta'), tr('altas')], MEDIUM: [tr('media'), tr('medias')],
  LOW: [tr('baja@@gravedad'), tr('bajas@@gravedad')], UNKNOWN: [tr('sin gravedad'), tr('sin gravedad')],
};
export const severityCount = (s: Severity, n: number) => plural(n, SEVERITY_WORDS[s][0], SEVERITY_WORDS[s][1]);

/** A service's health in an env: its dot and its word. */
export const HEALTH_ON_MAP: Record<string, [DotState, string]> = {
  healthy: ['ok', tr('sano')], running: ['ok', tr('corriendo')], host: ['ok', tr('en tu máquina')], done: ['ok', tr('terminó')],
  starting: ['run', tr('arrancando')], waiting: ['run', tr('esperando')], unhealthy: ['err', tr('enfermo')], exited: ['err', tr('caído')], oom: ['err', tr('sin memoria')], absent: ['idle', tr('sin levantar')],
};
/** A service's name as an env and the map both say it. */
export const serviceKey = (x: string) => x.toLowerCase().replace(/^(svc|ds|ext):/, '').replace(/-real$/, '');
