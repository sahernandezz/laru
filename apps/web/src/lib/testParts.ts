/** The parts of «Pruebas» in the order of its menu, each with its icon and group, and the words of each kind of test its Summary lists. */
import { Accessibility, Braces, Bug, CircleCheck, FlaskConical, Gauge, GitBranch, ListChecks, Percent, Timer, Workflow, type LucideIcon } from 'lucide-react';
import type { FeatureWords } from '../components/FeatureList.tsx';
import { tr } from './i18n.ts';

export const TEST_PARTS: Array<{ key: string; label: string; icon: LucideIcon; group: string }> = [
  { key: 'summary', label: tr('Resumen'), icon: Gauge, group: tr('Pruebas') },
  { key: 'gates', label: tr('Quality gates'), icon: CircleCheck, group: tr('Pruebas') },
  { key: 'findings', label: tr('Desacuerdos'), icon: ListChecks, group: tr('Pruebas') },
  { key: 'flows', label: tr('Flujos'), icon: Workflow, group: tr('De punta a punta') },
  { key: 'trace', label: tr('Trazabilidad'), icon: GitBranch, group: tr('De punta a punta') },
  { key: 'screens', label: tr('Pantallas'), icon: Accessibility, group: tr('De punta a punta') },
  { key: 'code', label: tr('Pruebas de código'), icon: FlaskConical, group: tr('Del código') },
  { key: 'coverage', label: tr('Cobertura'), icon: Percent, group: tr('Del código') },
  { key: 'mutation', label: tr('Mutación'), icon: Bug, group: tr('Del código') },
  { key: 'contracts', label: tr('Contratos'), icon: Braces, group: tr('De los servicios') },
  { key: 'load', label: tr('Carga y SLO'), icon: Timer, group: tr('De los servicios') },
];

/** Each kind of test (core's testfeatures.ts). */
export const TEST_FEATURES: Record<string, FeatureWords> = {
  flows: { name: tr('Flujos'), what: tr('El último run de cada recorrido de negocio'), todo: tr('sin ejecutar'), none: tr('ninguno escrito'), part: 'flows' },
  trace: { name: tr('Trazabilidad'), what: tr('Cada criterio de aceptación, probado por un flujo'), todo: tr('criterios sin probar'), none: tr('ningún criterio escrito'), part: 'trace' },
  endpoints: { name: tr('Endpoints con flujo'), what: tr('Los que recorre algún flujo'), todo: tr('sin ningún flujo'), part: 'findings' },
  behavior: { name: tr('Comportamiento aprobado'), what: tr('Si un flujo hace algo distinto de lo que se aprobó'), todo: tr('ningún flujo con su comportamiento aprobado'), part: 'findings' },
  stability: { name: tr('Estabilidad'), what: tr('Flujos y pruebas que a veces pasan y a veces fallan'), todo: tr('faltan tres resultados de una misma prueba'), part: 'findings' },
  code: { name: tr('Pruebas de código'), what: tr('Unitarias y de integración, en su último informe'), todo: tr('sin resultado'), part: 'code' },
  coverage: { name: tr('Cobertura'), what: tr('Líneas que ejecutan sus pruebas (referencia de Laru: 80 %)'), todo: tr('sin medir'), part: 'coverage' },
  mutation: { name: tr('Mutación'), what: tr('Si sus pruebas detectan errores metidos a propósito'), todo: tr('sin medir'), part: 'mutation' },
  contracts: { name: tr('Pruebas de contrato'), what: tr('Cada operación, probada contra un entorno'), todo: tr('contratos sin probar'), none: tr('ninguno escrito'), part: 'contracts' },
  drift: { name: tr('Lo visto frente al contrato'), what: tr('Lo que los runs vieron y el contrato no dice'), todo: tr('hace falta un contrato y un run'), part: 'findings' },
  load: { name: tr('Carga'), what: tr('Cada fila de «Carga» con k6, frente a su presupuesto'), todo: tr('sin correr'), none: tr('ninguna escrita'), part: 'load' },
  slo: { name: tr('SLO'), what: tr('Lo que prometen los servicios, con lo que vieron los runs'), todo: tr('sin medir'), none: tr('ninguno escrito'), part: 'load' },
  a11y: { name: tr('Accesibilidad'), what: tr('axe-core en las páginas de cada flujo'), todo: tr('juega un flujo de pantalla'), part: 'screens' },
  vitals: { name: tr('Rendimiento web'), what: tr('LCP, CLS e INP de cada página'), todo: tr('juega un flujo de pantalla'), part: 'screens' },
  visual: { name: tr('Regresión visual'), what: tr('Cada pantalla, frente a su captura aprobada'), todo: tr('ningún flujo con capturas aprobadas comparadas'), part: 'screens' },
};
export const TEST_FEATURE_GROUP: Record<string, string> = { flows: tr('De punta a punta'), code: tr('Del código'), app: tr('De los servicios'), screens: tr('Pantallas') };
/** The findings each part lists: what the pages show, and what is about the tests themselves. */
export const SCREEN_FINDINGS = ['a11y-violation', 'web-vital-over-budget', 'visual-drift'];
export const TEST_FINDINGS = ['flow-unstable', 'test-unstable', 'contract-broken', 'contract-drift', 'undeclared-call', 'untested-endpoint', 'behavior-drift', 'flow-env-missing', 'scenario-broken', 'deviation-fixed'];
