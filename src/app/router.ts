import type { AuthBoundaryStatus } from '../types/runtime.ts';

export const FIELD_BASE_PATH = '/field/';

export const FIELD_ROUTES = {
  login: '/field/login',
  home: '/field/',
  checkIn: '/field/check-in',
  projects: '/field/projects',
  teamEntry: '/field/team-entry',
  review: '/field/review',
  admin: '/field/admin',
  profile: '/field/profile',
} as const;

export type FieldRouteId =
  | 'login'
  | 'home'
  | 'check-in'
  | 'projects'
  | 'team-entry'
  | 'review'
  | 'admin'
  | 'profile'
  | 'not-found';

export interface FieldRouteMatch {
  readonly id: FieldRouteId;
  readonly path: string;
  readonly isProtected: boolean;
}

export type RouteGuardDecision =
  | { readonly action: 'loading' }
  | { readonly action: 'network-error' }
  | { readonly action: 'redirect'; readonly to: string }
  | { readonly action: 'render'; readonly route: FieldRouteMatch };

export interface RouterWindowLike {
  readonly location: { readonly pathname: string };
  readonly history: {
    pushState(data: unknown, unused: string, url?: string | URL | null): void;
    replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  };
  addEventListener(type: 'popstate', listener: () => void): void;
  removeEventListener(type: 'popstate', listener: () => void): void;
}

/**
 * Normalizes a candidate path strictly inside the `/field` namespace.
 * Returns `null` if the path escapes `/field` or is an external/protocol URL.
 */
export function normalizeFieldPath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (
    !trimmed ||
    trimmed.startsWith('//') ||
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ||
    trimmed.includes('://') ||
    trimmed.includes('\\')
  ) {
    return null;
  }

  const withoutQueryOrHash = trimmed.split(/[?#]/)[0] ?? '';
  const collapsed = withoutQueryOrHash.replace(/\/{2,}/g, '/');

  // Reject path traversal segments
  const segments = collapsed.split('/').filter(Boolean);
  if (segments.some((seg) => seg === '.' || seg === '..')) {
    return null;
  }

  if (segments[0] !== 'field') {
    return null;
  }

  if (segments.length === 1) {
    return FIELD_ROUTES.home;
  }

  return `/${segments.join('/')}`;
}

export function resolveFieldRoute(rawPath: string): FieldRouteMatch {
  const normalized = normalizeFieldPath(rawPath);
  if (!normalized) {
    return {
      id: 'not-found',
      path: rawPath,
      isProtected: true,
    };
  }

  switch (normalized) {
    case FIELD_ROUTES.login:
      return { id: 'login', path: FIELD_ROUTES.login, isProtected: false };
    case FIELD_ROUTES.home:
      return { id: 'home', path: FIELD_ROUTES.home, isProtected: true };
    case FIELD_ROUTES.checkIn:
      return { id: 'check-in', path: FIELD_ROUTES.checkIn, isProtected: true };
    case FIELD_ROUTES.projects:
      return { id: 'projects', path: FIELD_ROUTES.projects, isProtected: true };
    case FIELD_ROUTES.teamEntry:
      return { id: 'team-entry', path: FIELD_ROUTES.teamEntry, isProtected: true };
    case FIELD_ROUTES.review:
      return { id: 'review', path: FIELD_ROUTES.review, isProtected: true };
    case FIELD_ROUTES.admin:
      return { id: 'admin', path: FIELD_ROUTES.admin, isProtected: true };
    case FIELD_ROUTES.profile:
      return { id: 'profile', path: FIELD_ROUTES.profile, isProtected: true };
    default:
      return { id: 'not-found', path: normalized, isProtected: true };
  }
}

export function resolveRouteGuard(
  route: FieldRouteMatch,
  authStatus: AuthBoundaryStatus,
): RouteGuardDecision {
  if (authStatus === 'idle' || authStatus === 'bootstrapping') {
    return { action: 'loading' };
  }

  if (authStatus === 'network-error') {
    return { action: 'network-error' };
  }

  if (authStatus === 'authenticated') {
    if (route.id === 'login') {
      return { action: 'redirect', to: FIELD_ROUTES.home };
    }
    return { action: 'render', route };
  }

  // unauthenticated / not-connected
  if (route.id !== 'login') {
    return { action: 'redirect', to: FIELD_ROUTES.login };
  }
  return { action: 'render', route };
}

type Listener = () => void;

export interface FieldRouter {
  readonly getSnapshot: () => FieldRouteMatch;
  readonly subscribe: (listener: Listener) => () => void;
  readonly navigate: (to: string, options?: { readonly replace?: boolean }) => boolean;
  readonly syncFromLocation: () => void;
  readonly destroy: () => void;
}

export function createFieldRouter(
  win: RouterWindowLike | null = typeof window !== 'undefined' ? window : null,
): FieldRouter {
  const listeners = new Set<Listener>();

  const readCurrentRoute = (): FieldRouteMatch => {
    const pathname = win?.location.pathname ?? FIELD_ROUTES.home;
    const normalized = normalizeFieldPath(pathname);
    return resolveFieldRoute(normalized ?? pathname);
  };

  let snapshot: FieldRouteMatch = readCurrentRoute();

  // Normalize trailing slash on initial load without reload (e.g. /field -> /field/, /field/login/ -> /field/login)
  if (win) {
    const currentRaw = win.location.pathname;
    const normalized = normalizeFieldPath(currentRaw);
    if (normalized && normalized !== currentRaw) {
      win.history.replaceState(null, '', normalized);
    }
  }

  const emitIfChanged = (next: FieldRouteMatch): void => {
    if (
      next.id === snapshot.id &&
      next.path === snapshot.path &&
      next.isProtected === snapshot.isProtected
    ) {
      return;
    }
    snapshot = next;
    for (const listener of listeners) {
      listener();
    }
  };

  const handlePopState = (): void => {
    emitIfChanged(readCurrentRoute());
  };

  if (win) {
    win.addEventListener('popstate', handlePopState);
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: Listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    navigate: (to: string, options?: { readonly replace?: boolean }) => {
      const normalized = normalizeFieldPath(to);
      if (!normalized) {
        return false;
      }

      if (win && win.location.pathname !== normalized) {
        if (options?.replace) {
          win.history.replaceState(null, '', normalized);
        } else {
          win.history.pushState(null, '', normalized);
        }
      }

      emitIfChanged(resolveFieldRoute(normalized));
      return true;
    },
    syncFromLocation: () => {
      emitIfChanged(readCurrentRoute());
    },
    destroy: () => {
      if (win) {
        win.removeEventListener('popstate', handlePopState);
      }
      listeners.clear();
    },
  };
}

export const fieldRouter = createFieldRouter();
