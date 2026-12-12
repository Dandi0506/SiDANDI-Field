import type { ReactNode } from 'react';
import { FIELD_NAV_ITEMS, type NavItem } from '../app/navItems.ts';
import type { FieldRouteId } from '../app/router.ts';
import type { PwaInstallStatus, ServiceWorkerState } from '../types/pwa.ts';
import { AppHeader } from './AppHeader.tsx';
import { NavRouteIcon } from './FieldIcons.tsx';
import { InstallPromptBanner } from './InstallPromptBanner.tsx';
import { OfflineBanner } from './OfflineBanner.tsx';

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
  const isFixedViewportRoute = activeRoute === 'check-in';

  return (
    <div className={isFixedViewportRoute ? 'field-shell field-shell--fixed' : 'field-shell'}>
      <AppHeader isOnline={isOnline} />

      <div className="field-shell__body">
        <nav className="field-nav" aria-label="Navigasi utama SiDANDI Field">
          {navItems.map((item) => {
            const isActive = activeRoute === item.id;
            return (
              <a
                key={item.id}
                href={item.href}
                className={isActive ? 'field-nav__item field-nav__item--active' : 'field-nav__item'}
                aria-label={item.shortLabel ? item.label : undefined}
                aria-current={isActive ? 'page' : undefined}
                onClick={(event) => {
                  event.preventDefault();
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
          })}
        </nav>

        <main
          className={
            isFixedViewportRoute
              ? 'field-shell__main field-shell__main--fixed'
              : 'field-shell__main'
          }
        >
          <OfflineBanner isOnline={isOnline} />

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
