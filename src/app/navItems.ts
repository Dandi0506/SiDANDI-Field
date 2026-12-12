import { FIELD_ROUTES, type FieldRouteId } from './router.ts';
import type { FieldUserIdentity } from '../types/field.ts';

export interface NavItem {
  readonly id: Extract<
    FieldRouteId,
    'home' | 'check-in' | 'projects' | 'team-entry' | 'review' | 'admin' | 'profile'
  >;
  readonly label: string;
  readonly shortLabel?: string;
  readonly href: string;
}

export const FIELD_NAV_ITEMS: readonly NavItem[] = [
  { id: 'home', label: 'Beranda', href: FIELD_ROUTES.home },
  { id: 'check-in', label: 'Absen', href: FIELD_ROUTES.checkIn },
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

export function canAccessAdminPanel(
  identity: FieldUserIdentity | null | undefined,
): boolean {
  return Boolean(identity && identity.isOfficeAdmin);
}

/**
 * - Ordinary employees: 4 base tabs (`Beranda`, `Absen`, `Proyek`, `Profil`)
 * - Operator/Admin (non-Supervisor): + `Catat Tim`, and + `Admin HR` if `isOfficeAdmin`
 * - Supervisor: + `Catat Tim`, `Review Tim`, and + `Admin HR` if `isOfficeAdmin`
 */
export function resolveFieldNavItems(
  identity?: FieldUserIdentity | null,
): readonly NavItem[] {
  const items: NavItem[] = [
    { id: 'home', label: 'Beranda', href: FIELD_ROUTES.home },
    { id: 'check-in', label: 'Absen', href: FIELD_ROUTES.checkIn },
    { id: 'projects', label: 'Proyek', href: FIELD_ROUTES.projects },
  ];

  if (canAccessTeamEntry(identity)) {
    items.push({
      id: 'team-entry',
      label: 'Catat Tim',
      shortLabel: 'Catat',
      href: FIELD_ROUTES.teamEntry,
    });
  }
  if (canAccessSupervisorReview(identity)) {
    items.push({
      id: 'review',
      label: 'Review Tim',
      shortLabel: 'Review',
      href: FIELD_ROUTES.review,
    });
  }
  if (canAccessAdminPanel(identity)) {
    items.push({
      id: 'admin',
      label: 'Admin HR',
      shortLabel: 'Admin',
      href: FIELD_ROUTES.admin,
    });
  }

  items.push({ id: 'profile', label: 'Profil', href: FIELD_ROUTES.profile });
  return items;
}
