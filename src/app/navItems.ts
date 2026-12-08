import { FIELD_ROUTES, type FieldRouteId } from './router.ts';
import type { FieldUserIdentity } from '../types/field.ts';

export interface NavItem {
  readonly id: Extract<FieldRouteId, 'home' | 'projects' | 'team-entry' | 'review' | 'profile'>;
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

export function canAccessSupervisorReview(
  identity: FieldUserIdentity | null | undefined,
): boolean {
  return Boolean(identity && identity.isSupervisor);
}

/**
 * Implements `OOD-FE-3 = Opsi A LOCKED`:
 * - Ordinary employees: 3 base tabs (`Beranda`, `Proyek`, `Profil`)
 * - Operator/Admin (non-Supervisor): 4 tabs (+ `Catat Tim`)
 * - Supervisor: 5 tabs (+ `Catat Tim`, `Review Tim`)
 */
export function resolveFieldNavItems(
  identity?: FieldUserIdentity | null,
): readonly NavItem[] {
  const items: NavItem[] = [
    { id: 'home', label: 'Beranda', href: FIELD_ROUTES.home },
    { id: 'projects', label: 'Proyek', href: FIELD_ROUTES.projects },
  ];

  if (canAccessTeamEntry(identity)) {
    items.push({ id: 'team-entry', label: 'Catat Tim', href: FIELD_ROUTES.teamEntry });
  }
  if (canAccessSupervisorReview(identity)) {
    items.push({ id: 'review', label: 'Review Tim', href: FIELD_ROUTES.review });
  }

  items.push({ id: 'profile', label: 'Profil', href: FIELD_ROUTES.profile });
  return items;
}
