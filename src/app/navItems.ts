import { FIELD_ROUTES, type FieldRouteId } from './router.ts';

export interface NavItem {
  readonly id: Extract<FieldRouteId, 'home' | 'projects' | 'profile'>;
  readonly label: string;
  readonly href: string;
}

export const FIELD_NAV_ITEMS: readonly NavItem[] = [
  { id: 'home', label: 'Beranda', href: FIELD_ROUTES.home },
  { id: 'projects', label: 'Proyek', href: FIELD_ROUTES.projects },
  { id: 'profile', label: 'Profil', href: FIELD_ROUTES.profile },
] as const;
