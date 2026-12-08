import { FIELD_ROUTES, type FieldRouteId } from './router.ts';
import type { FieldUserIdentity } from '../types/field.ts';

export interface NavItem {
  readonly id: Extract<FieldRouteId, 'home' | 'projects' | 'team-entry' | 'profile'>;
  readonly label: string;
  readonly href: string;
}

export const FIELD_NAV_ITEMS: readonly NavItem[] = [
  { id: 'home', label: 'Beranda', href: FIELD_ROUTES.home },
  { id: 'projects', label: 'Proyek', href: FIELD_ROUTES.projects },
  { id: 'profile', label: 'Profil', href: FIELD_ROUTES.profile },
] as const;

export function canAccessTeamEntry(
  identity: FieldUserIdentity | null | undefined,
): boolean {
  return Boolean(
    identity &&
      (identity.isFieldOperator || identity.isSupervisor || identity.isOfficeAdmin),
  );
}

/**
 * Implements `OOD-FE-3 = Opsi A LOCKED`: ordinary field employees keep 3 tabs,
 * while Operators/Supervisors/Admins get the conditional `Catat Tim` tab.
 */
export function resolveFieldNavItems(
  identity?: FieldUserIdentity | null,
): readonly NavItem[] {
  if (!canAccessTeamEntry(identity)) {
    return FIELD_NAV_ITEMS;
  }
  return [
    { id: 'home', label: 'Beranda', href: FIELD_ROUTES.home },
    { id: 'projects', label: 'Proyek', href: FIELD_ROUTES.projects },
    { id: 'team-entry', label: 'Catat Tim', href: FIELD_ROUTES.teamEntry },
    { id: 'profile', label: 'Profil', href: FIELD_ROUTES.profile },
  ];
}
