/** The parts of «Infraestructura» (how the application is deployed) in the order of its menu, and the words of what its Summary lists. */
import { Activity, Box, CloudCog, Coins, Gauge, Layers, LifeBuoy, Network, Rocket, Server, Tag, type LucideIcon } from 'lucide-react';
import type { FeatureWords } from '../components/FeatureList.tsx';
import { tr } from './i18n.ts';

export const INFRA_PARTS: Array<{ key: string; label: string; icon: LucideIcon; group: string }> = [
  { key: 'summary', label: tr('Resumen'), icon: Gauge, group: tr('Infraestructura') },
  { key: 'envs', label: tr('Entornos de producción'), icon: Server, group: tr('Dónde corre') },
  { key: 'topology', label: tr('Topología'), icon: CloudCog, group: tr('Dónde corre') },
  { key: 'network', label: tr('Red'), icon: Network, group: tr('Dónde corre') },
  { key: 'config', label: tr('Configuración'), icon: Box, group: tr('Dónde corre') },
  { key: 'delivery', label: tr('Pipelines'), icon: Rocket, group: tr('Cómo llega un cambio') },
  { key: 'images', label: tr('Imágenes'), icon: Layers, group: tr('Cómo llega un cambio') },
  { key: 'releases', label: tr('Versiones'), icon: Tag, group: tr('Cómo llega un cambio') },
  { key: 'slo', label: tr('SLO y observabilidad'), icon: Activity, group: tr('Operación') },
  { key: 'runbooks', label: tr('Runbooks y continuidad'), icon: LifeBuoy, group: tr('Operación') },
  { key: 'cost', label: tr('Coste'), icon: Coins, group: tr('Operación') },
];

/** Each part of the deployment (core's deployfeatures.ts). */
export const INFRA_FEATURES: Record<string, FeatureWords> = {
  envs: { name: tr('Entornos de producción'), what: tr('Los que nombra la documentación, frente a los que despliegan los pipelines'), todo: tr('ninguno escrito'), part: 'envs' },
  topology: { name: tr('Topología'), what: tr('Cómo se reparten las piezas, dibujado'), todo: tr('sin dibujar: ni Terraform, ni Kubernetes, ni la pieza Infraestructura'), part: 'topology' },
  network: { name: tr('Red y exposición'), what: tr('Qué se publica hacia fuera sin deber'), todo: tr('red sin escribir'), part: 'network' },
  config: { name: tr('Configuración'), what: tr('Dockerfiles, compose, Kubernetes, Helm y Terraform'), part: 'config' },
  pipelines: { name: tr('Pipelines que despliegan'), what: tr('Cada entorno, con el pipeline que lo despliega'), todo: tr('ningún pipeline despliega'), part: 'delivery' },
  tested: { name: tr('Pruebas antes de desplegar'), what: tr('Si cada pipeline que despliega ejecuta pruebas'), todo: tr('ningún pipeline despliega'), part: 'delivery' },
  images: { name: tr('Imágenes'), what: tr('Sin vulnerabilidades altas ni críticas (Trivy)'), part: 'images' },
  releases: { name: tr('Versiones etiquetadas'), what: tr('Cada proyecto, con sus entregas en git'), todo: tr('proyectos sin ninguna etiqueta'), none: tr('ningún proyecto con git'), part: 'releases' },
  slo: { name: tr('SLO'), what: tr('Lo que prometen los servicios, con lo que vieron los runs'), todo: tr('sin medir'), none: tr('ninguno escrito'), part: 'slo' },
  runbooks: { name: tr('Runbooks al día'), what: tr('Lo que nombran existe en el mapa y en Laru'), todo: tr('ninguno escrito'), part: 'runbooks' },
};
export const INFRA_FEATURE_GROUP: Record<string, string> = { where: tr('Dónde corre'), delivery: tr('Cómo llega un cambio'), operation: tr('Operación') };
