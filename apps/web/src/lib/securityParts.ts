/** The parts of «Seguridad» in the order of its menu, each with its icon and group: the area's page and the tab's title read them. */
import { BadgeCheck, CalendarClock, Code2, Database, Gauge, Layers, Package, Server, ShieldAlert, Users, type LucideIcon } from 'lucide-react';
import { tr } from './i18n.ts';

export const SEC_PARTS: Array<{ key: string; label: string; icon: LucideIcon; group: string }> = [
  { key: 'summary', label: tr('Resumen'), icon: Gauge, group: tr('Seguridad') },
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
