import type { IconName } from '../ui/icon-paths';
import { canAny } from '../lib/permissions';
import type { GrantedRole, Permission } from '../lib/permissions';

export type Area = 'studio' | 'console';
export interface NavItem {
  to: string;
  icon: IconName;
  label: string;
  /** Any one of these permissions makes the item visible. The route itself enforces the same rule. */
  anyOf: readonly Permission[];
  end?: boolean;
}

export const CONSOLE_PERMISSIONS: readonly Permission[] = [
  'staff.manage',
  'audit.read',
  'flags.manage',
];

const STUDIO_PERMISSIONS: readonly Permission[] = ['content.read', 'billing.read'];

export const NAV: Record<Area, NavItem[]> = {
  studio: [
    { to: '/studio', icon: 'grid', label: 'Overview', anyOf: ['content.read'], end: true },
    { to: '/studio/authoring', icon: 'pen', label: 'Authoring', anyOf: ['content.edit'] },
    { to: '/studio/review', icon: 'eye', label: 'Review', anyOf: ['content.review'] },
    { to: '/studio/releases', icon: 'rocket', label: 'Releases', anyOf: ['content.read'] },
    {
      to: '/studio/pricing',
      icon: 'toggle',
      label: 'Subject access & pricing',
      anyOf: ['billing.read'],
    },
  ],
  console: [
    { to: '/console', icon: 'grid', label: 'Overview', anyOf: CONSOLE_PERMISSIONS, end: true },
    { to: '/console/staff', icon: 'users', label: 'Staff and roles', anyOf: ['staff.manage'] },
    { to: '/console/audit', icon: 'log', label: 'Audit log', anyOf: ['audit.read'] },
    { to: '/console/flags', icon: 'toggle', label: 'Feature flags', anyOf: ['flags.manage'] },
    { to: '/console/content', icon: 'rocket', label: 'Content releases', anyOf: ['content.read'] },
  ],
};

export const AREA_LABEL: Record<Area, string> = { studio: 'Studio', console: 'Console' };
export const AREA_HOME: Record<Area, string> = { studio: '/studio', console: '/console' };

export const areaOf = (pathname: string): Area =>
  pathname === '/console' || pathname.startsWith('/console/') ? 'console' : 'studio';

/** Items of an area the person may enter, filtered by permission. An area they cannot enter shows nothing. */
export const visibleItems = (area: Area, assignments: readonly GrantedRole[]) =>
  canEnter(area, assignments) ? NAV[area].filter((i) => canAny(assignments, i.anyOf)) : [];

export const canEnter = (area: Area, assignments: readonly GrantedRole[]) =>
  canAny(assignments, area === 'studio' ? STUDIO_PERMISSIONS : CONSOLE_PERMISSIONS);

/** Where a person lands: the first area they may use, or null when their roles open neither. */
export function landingPath(assignments: readonly GrantedRole[]): string | null {
  const area = (['studio', 'console'] as const).find((a) => canEnter(a, assignments));
  if (area === 'studio' && !canAny(assignments, ['content.read'])) return '/studio/pricing';
  return area ? AREA_HOME[area] : null;
}
