/** The parts of «Seguridad» in the order of its menu, each with its icon and group: the area's page and the tab's title read them. */
import { BadgeCheck, CalendarClock, Code2, Crosshair, Database, Gauge, Layers, Package, Server, ShieldAlert, Users, Workflow, type LucideIcon } from 'lucide-react';
import type { FeatureWords } from '../components/FeatureList.tsx';
import { tr } from './i18n.ts';

export const SEC_PARTS: Array<{ key: string; label: string; icon: LucideIcon; group: string }> = [
  { key: 'summary', label: tr('Resumen'), icon: Gauge, group: tr('Seguridad') },
  { key: 'flows', label: tr('Flujos de seguridad'), icon: Workflow, group: tr('Seguridad') },
  { key: 'replay', label: tr('Reproducir'), icon: Crosshair, group: tr('Seguridad') },
  { key: 'asvs', label: tr('Nivel ASVS'), icon: BadgeCheck, group: tr('Seguridad') },
  { key: 'accepted', label: tr('Riesgos aceptados'), icon: CalendarClock, group: tr('Seguridad') },
  { key: 'libs', label: tr('Librerías'), icon: Package, group: tr('Lo que traes de fuera') },
  { key: 'code', label: tr('Código y ejecución'), icon: Code2, group: tr('Tu aplicativo') },
  { key: 'infra', label: tr('Infraestructura'), icon: Server, group: tr('Tu aplicativo') },
  { key: 'zones', label: tr('Zonas de confianza'), icon: Layers, group: tr('Tu diseño') },
  { key: 'data', label: tr('Datos sensibles'), icon: Database, group: tr('Tu diseño') },
  { key: 'authz', label: tr('Autorización'), icon: Users, group: tr('Tu diseño') },
  { key: 'threats', label: tr('Amenazas'), icon: ShieldAlert, group: tr('Tu diseño') },
];

/** Each thing Laru does about security (core's secfeatures.ts): its name, what it looks at, what is missing while it has nothing to tell, and the part of «Seguridad» that has it. */
export const SEC_FEATURES: Record<string, FeatureWords> = {
  zones: { name: tr('Zonas de confianza'), what: tr('Dónde está cada pieza y qué llamadas saltan una zona'), todo: tr('piezas con la zona solo propuesta por Laru'), part: 'zones' },
  network: { name: tr('Exposición de red'), what: tr('Qué publica un puerto hacia fuera sin deber'), todo: tr('lee el código: laru map'), part: 'zones' },
  classes: { name: tr('Clasificación de datos'), what: tr('Qué columnas son personales, financieras o secretas'), todo: tr('columnas con la clase solo propuesta por Laru'), part: 'data' },
  authz: { name: tr('Matriz de autorización'), what: tr('Quién puede llamar cada operación, y si el código lo pide'), todo: tr('operaciones sin «Auth» en su contrato'), part: 'authz' },
  threats: { name: tr('Modelo de amenazas con evidencia'), what: tr('Cada amenaza mitigada, probada por su evidencia'), todo: tr('amenazas sin evidencia todavía'), none: tr('sin modelo escrito'), part: 'threats' },
  decisions: { name: tr('Decisiones de seguridad que se cumplen'), what: tr('Cada decisión, con una convención que la comprueba'), todo: tr('ninguna decisión de seguridad escrita'), part: 'threats' },
  'authz-tests': { name: tr('Pruebas de autorización'), what: tr('Cada operación, como nadie y como cada identidad'), part: 'authz' },
  abuse: { name: tr('Casos de abuso'), what: tr('Ataques jugados que la app debe rechazar'), todo: tr('casos sin jugar o amenazas que ninguno intenta'), none: tr('ninguno escrito'), part: 'replay' },
  injection: { name: tr('Inyección guiada por las trazas'), what: tr('SQL, URL salientes y plantillas'), part: 'code' },
  sessions: { name: tr('Sesiones y tokens'), what: tr('Firma, caducidad, cierre de sesión y fuerza bruta'), part: 'code' },
  fuzz: { name: tr('Fuzzing desde los contratos'), what: tr('Entradas inválidas en cada operación'), part: 'code' },
  zap: { name: tr('DAST activo (OWASP ZAP)'), what: tr('Un escáner que ataca cada entrada'), part: 'code' },
  dast: { name: tr('DAST pasivo'), what: tr('Cabeceras, cookies y errores que recibió el navegador'), todo: tr('juega un flujo: se leen sus trazas'), part: 'code' },
  chaos: { name: tr('Caos que verifica amenazas'), what: tr('Cada pieza caída mientras se juegan sus flujos'), todo: tr('amenazas de denegación sin probar'), none: tr('ninguna amenaza de denegación escrita'), part: 'threats' },
  redteam: { name: tr('Equipo rojo'), what: tr('El agente ataca la app contra el reloj'), todo: tr('ninguna ronda todavía: redteam_start por MCP'), part: 'replay' },
  canaries: { name: tr('Datos canario'), what: tr('Si un dato sensible llega a un log, una URL o un externo'), todo: tr('ningún flujo envía un campo sensible todavía'), part: 'data' },
  exposure: { name: tr('Exposición de datos de más'), what: tr('Campos que el API manda y ninguna pantalla usa'), todo: tr('juega un flujo: vigila su página'), part: 'data' },
  hashes: { name: tr('Secretos guardados'), what: tr('Contraseñas y códigos, con hash o tal cual'), part: 'data' },
  secrets: { name: tr('Secretos en el código'), what: tr('Claves y contraseñas escritas en un fichero'), todo: tr('lee el código: laru map'), part: 'code' },
  libraries: { name: tr('Librerías vulnerables'), what: tr('Contra la base de OSV, en esta máquina'), part: 'libs' },
  reach: { name: tr('Alcance de las vulnerabilidades'), what: tr('Cuáles importa el código y corren en los flujos'), part: 'libs' },
  infra: { name: tr('Configuración de infraestructura'), what: tr('Dockerfiles, compose, Kubernetes, Helm y Terraform'), part: 'infra' },
  supply: { name: tr('Cadena de suministro'), what: tr('Licencias, lockfiles y nombres que engañan'), part: 'libs' },
  review: { name: tr('Revisión de seguridad de cada cambio'), what: tr('Qué amenazas y endpoints toca un cambio, en laru impact') },
  context: { name: tr('Contexto de seguridad para el agente'), what: tr('Todo lo anterior por MCP (security_context) y laru security') },
  hooks: { name: tr('Avisos al editar'), what: tr('Al tocar autenticación, criptografía o configuración') },
  asvs: { name: tr('Nivel OWASP ASVS'), what: tr('Qué requisitos del estándar se cumplen'), todo: tr('requisitos sin evidencia'), part: 'asvs' },
  accepted: { name: tr('Riesgos aceptados'), what: tr('Cada uno con responsable y fecha'), part: 'accepted' },
};
export const SEC_FEATURE_GROUP: Record<string, string> = { design: tr('El diseño'), tests: tr('Pruebas contra la app'), data: tr('Los datos'), supply: tr('Código e infraestructura'), agent: tr('El agente'), level: tr('El nivel') };
