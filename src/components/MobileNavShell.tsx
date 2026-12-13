import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { FIELD_NAV_ITEMS, type NavItem } from '../app/navItems.ts';
import type { FieldRouteId } from '../app/router.ts';
import type { PwaInstallStatus, ServiceWorkerState } from '../types/pwa.ts';
import { AppHeader } from './AppHeader.tsx';
import { NavRouteIcon } from './FieldIcons.tsx';
import { InstallPromptBanner } from './InstallPromptBanner.tsx';
import { OfflineBanner } from './OfflineBanner.tsx';

const MANAGE_NAV_IDS = new Set<NavItem['id']>(['team-entry', 'review', 'admin']);

export interface MobileNavShellProps {
  readonly activeRoute: FieldRouteId;
  readonly navItems?: readonly NavItem[];
  readonly isOnline: boolean;
  readonly swState: ServiceWorkerState;
  readonly installStatus: PwaInstallStatus;
  readonly onApplySwUpdate: () => void;
  readonly onInstallPwa: () => void;
  readonly onNavigate: (to: string) => void;
  readonly children: ReactNode;
}

export function MobileNavShell({
  activeRoute,
  navItems = FIELD_NAV_ITEMS,
  isOnline,
  swState,
  installStatus,
  onApplySwUpdate,
  onInstallPwa,
  onNavigate,
  children,
}: MobileNavShellProps) {
  const [manageHubRoute, setManageHubRoute] = useState<FieldRouteId | null>(null);
  const manageHubOpen = manageHubRoute === activeRoute;
  const closeManageHub = () => setManageHubRoute(null);
  const toggleManageHub = () =>
    setManageHubRoute((prev) => (prev === activeRoute ? null : activeRoute));

  useEffect(() => {
    if (!manageHubOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setManageHubRoute(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [manageHubOpen]);
  const isFixedViewportRoute = activeRoute === 'check-in';
  const manageItems = navItems.filter((item) => MANAGE_NAV_IDS.has(item.id));
  const useMobileManageHub = navItems.length > 5 && manageItems.length >= 2;
  const isManageRouteActive = manageItems.some((item) => item.id === activeRoute);

  return (
    <div className={isFixedViewportRoute ? 'field-shell field-shell--fixed' : 'field-shell'}>
      <AppHeader isOnline={isOnline} />

      <div className="field-shell__body">
        <nav className="field-nav" aria-label="Navigasi utama SiDANDI Field">
          {navItems.map((item) => {
            const isActive = activeRoute === item.id;
            const hideOnMobile = useMobileManageHub && MANAGE_NAV_IDS.has(item.id);
            const cls = [
              'field-nav__item',
              isActive ? 'field-nav__item--active' : '',
              hideOnMobile ? 'field-nav__item--desktop-only' : '',
            ]
              .filter(Boolean)
              .join(' ');
            const linkEl = (
              <a
                key={item.id}
                href={item.href}
                className={cls}
                aria-label={item.shortLabel ? item.label : undefined}
                aria-current={isActive ? 'page' : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  closeManageHub();
                  onNavigate(item.href);
                }}
              >
                <span className="field-nav__icon">
                  <NavRouteIcon id={item.id} />
                </span>
                {item.shortLabel ? (
                  <>
                    <span className="field-nav__label field-nav__label--full">{item.label}</span>
                    <span className="field-nav__label field-nav__label--short" aria-hidden="true">
                      {item.shortLabel}
                    </span>
                  </>
                ) : (
                  <span className="field-nav__label">{item.label}</span>
                )}
              </a>
            );
            if (useMobileManageHub && item.id === 'projects') {
              return (
                <Fragment key="projects-and-hub">
                  {linkEl}
                  <button
                    type="button"
                    className={
                      isManageRouteActive || manageHubOpen
                        ? 'field-nav__item field-nav__item--active field-nav__item--mobile-only'
                        : 'field-nav__item field-nav__item--mobile-only'
                    }
                    aria-expanded={manageHubOpen}
                    aria-haspopup="menu"
                    onClick={toggleManageHub}
                  >
                    <span className="field-nav__icon">
                      <NavRouteIcon id={manageItems[0]?.id ?? 'team-entry'} />
                    </span>
                    <span className="field-nav__label">Kelola</span>
                  </button>
                </Fragment>
              );
            }
            return linkEl;
          })}
        </nav>

        {useMobileManageHub && manageHubOpen ? (
          <div
            className="field-nav-hub-backdrop"
            role="presentation"
            onClick={closeManageHub}
          >
            <div
              className="field-nav-hub-sheet"
              role="menu"
              aria-label="Menu Kelola Lapangan"
              onClick={(event) => event.stopPropagation()}
            >
              <p className="field-nav-hub-sheet__title">Menu Kelola</p>
              {manageItems.map((item) => {
                const isActive = activeRoute === item.id;
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    role="menuitem"
                    className={
                      isActive
                        ? 'field-nav-hub-sheet__link field-nav-hub-sheet__link--active'
                        : 'field-nav-hub-sheet__link'
                    }
                    onClick={(event) => {
                      event.preventDefault();
                      closeManageHub();
                      onNavigate(item.href);
                    }}
                  >
                    <NavRouteIcon id={item.id} />
                    <span>{item.label}</span>
                  </a>
                );
              })}
            </div>
          </div>
        ) : null}

        <main
          className={
            isFixedViewportRoute
              ? 'field-shell__main field-shell__main--fixed'
              : 'field-shell__main'
          }
        >
          {activeRoute !== 'team-entry' &&
          activeRoute !== 'review' &&
          activeRoute !== 'admin' ? (
            <OfflineBanner isOnline={isOnline} />
          ) : null}

          <InstallPromptBanner
            installStatus={installStatus}
            onInstall={onInstallPwa}
          />

          {swState.status === 'update-available' ? (
            <div className="banner banner--info" role="status">
              <span>Pembaruan aplikasi tersedia.</span>
              <button
                type="button"
                className="btn btn--primary btn--compact"
                onClick={onApplySwUpdate}
              >
                Perbarui
              </button>
            </div>
          ) : null}

          {children}
        </main>
      </div>
    </div>
  );
}
