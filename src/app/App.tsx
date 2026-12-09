import { useEffect, useState, useSyncExternalStore } from 'react';
import { FIELD_NAV_ITEMS, resolveFieldNavItems } from './navItems.ts';
import {
  FIELD_ROUTES,
  fieldRouter,
  resolveRouteGuard,
} from './router.ts';
import {
  retryBootstrapSession,
  useAuthBootstrap,
} from '../auth/useAuthSession.ts';
import { tokenStore } from '../auth/tokenStore.ts';
import { MobileNavShell } from '../components/MobileNavShell.tsx';
import { useFieldContext } from '../hooks/useFieldContext.ts';
import { useOnlineStatus } from '../hooks/useOnlineStatus.ts';
import { usePwaInstall } from '../hooks/usePwaInstall.ts';
import { useServiceWorker } from '../hooks/useServiceWorker.ts';
import { FieldHomePage } from '../pages/FieldHomePage.tsx';
import { CheckInPage } from '../pages/CheckInPage.tsx';
import { LoginPage } from '../pages/LoginPage.tsx';
import { NotFoundPage } from '../pages/NotFoundPage.tsx';
import { ProfilePage } from '../pages/ProfilePage.tsx';
import { ProjectsPage } from '../pages/ProjectsPage.tsx';
import { SupervisorReviewPage } from '../pages/SupervisorReviewPage.tsx';
import { TeamEntryPage } from '../pages/TeamEntryPage.tsx';
import { fieldContextStore } from '../services/fieldContextStore.ts';

export function App() {
  const isOnline = useOnlineStatus();
  const { swState, applyUpdate } = useServiceWorker();
  const { installStatus, promptInstall } = usePwaInstall();

  const authSnapshot = useAuthBootstrap();
  const fieldContext = useFieldContext(authSnapshot.status);
  const route = useSyncExternalStore(
    fieldRouter.subscribe,
    fieldRouter.getSnapshot,
    fieldRouter.getSnapshot,
  );
  const [retrying, setRetrying] = useState(false);

  const decision = resolveRouteGuard(route, authSnapshot.status);

  useEffect(() => {
    if (decision.action === 'redirect') {
      fieldRouter.navigate(decision.to, { replace: true });
    }
  }, [decision]);

  const handleInstall = () => {
    void promptInstall();
  };

  const handleNavigate = (to: string) => {
    fieldRouter.navigate(to);
  };

  const handleRetryBootstrap = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await retryBootstrapSession();
    } finally {
      setRetrying(false);
    }
  };

  const handleRefreshContext = () => {
    void fieldContextStore.refresh();
  };

  const handleSelectAssignment = (assignmentId: string) => {
    fieldContextStore.selectAssignment(assignmentId);
  };

  if (decision.action === 'loading' || decision.action === 'redirect') {
    return (
      <main className="state-screen" aria-busy="true" aria-label="Memuat SiDANDI Field">
        <section className="card state-card" role="status">
          <div className="auth-brand">
            <img src="/field/icons/logo-mark.svg" alt="" className="auth-brand__logo" />
            <div>
              <p className="auth-brand__name">SiDANDI Field</p>
              <p className="auth-brand__sub">Menyiapkan sesi Anda…</p>
            </div>
          </div>
          <div className="skeleton-col" aria-hidden="true">
            <div className="skeleton skeleton--title" />
            <div className="skeleton skeleton--subtitle" />
          </div>
        </section>
      </main>
    );
  }

  if (decision.action === 'network-error') {
    return (
      <main className="state-screen">
        <section className="card state-card" role="alert">
          <h1 className="auth-card__title">Belum dapat terhubung</h1>
          <p className="card__desc">
            {authSnapshot.lastError ||
              'Koneksi sedang terganggu. Sesi masuk Anda tetap aman tersimpan.'}
          </p>
          <button
            type="button"
            className="btn btn--primary btn--block"
            disabled={retrying}
            onClick={() => void handleRetryBootstrap()}
          >
            {retrying ? 'Mencoba Ulang…' : 'Coba Lagi'}
          </button>
        </section>
      </main>
    );
  }

  if (decision.route.id === 'login') {
    return (
      <LoginPage
        isOnline={isOnline}
        onAuthenticated={() => {
          fieldRouter.navigate(FIELD_ROUTES.home, { replace: true });
        }}
      />
    );
  }

  if (authSnapshot.requires2faSetup) {
    return (
      <main className="auth-layout">
        <section className="card auth-card" aria-labelledby="field-2fa-setup-heading" role="status">
          <div className="auth-card__header">
            <h1 id="field-2fa-setup-heading" className="auth-card__title">
              Aktifkan Verifikasi 2 Langkah
            </h1>
            <p className="card__desc">
              Demi keamanan akun, aktifkan Verifikasi 2 Langkah di portal SiDANDI (Profil &rarr;
              Keamanan) sebelum sesi berikutnya.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--primary btn--block"
            onClick={() => tokenStore.dismissRequires2faSetup()}
          >
            Lanjutkan
          </button>
        </section>
      </main>
    );
  }

  let screenContent = (
    <NotFoundPage path={decision.route.path} onNavigate={handleNavigate} />
  );
  if (decision.route.id === 'home') {
    screenContent = (
      <FieldHomePage
        fieldContext={fieldContext}
        isOnline={isOnline}
        onNavigate={handleNavigate}
        onRefresh={handleRefreshContext}
      />
    );
  } else if (decision.route.id === 'check-in') {
    screenContent = (
      <CheckInPage
        fieldContext={fieldContext}
        isOnline={isOnline}
        onNavigate={handleNavigate}
      />
    );
  } else if (decision.route.id === 'projects') {
    screenContent = (
      <ProjectsPage
        fieldContext={fieldContext}
        onSelectAssignment={handleSelectAssignment}
        onRefresh={handleRefreshContext}
        onNavigate={handleNavigate}
      />
    );
  } else if (decision.route.id === 'team-entry') {
    screenContent = (
      <TeamEntryPage
        fieldContext={fieldContext}
        isOnline={isOnline}
        onNavigate={handleNavigate}
      />
    );
  } else if (decision.route.id === 'review') {
    screenContent = (
      <SupervisorReviewPage
        fieldContext={fieldContext}
        isOnline={isOnline}
        onNavigate={handleNavigate}
      />
    );
  } else if (decision.route.id === 'profile') {
    screenContent = (
      <ProfilePage
        authSnapshot={authSnapshot}
        fieldContext={fieldContext}
        isOnline={isOnline}
        onLoggedOut={() => {
          fieldContextStore.reset();
          fieldRouter.navigate(FIELD_ROUTES.login, { replace: true });
        }}
      />
    );
  }

  const navItems = fieldContext.identity
    ? resolveFieldNavItems(fieldContext.identity)
    : FIELD_NAV_ITEMS;

  return (
    <MobileNavShell
      activeRoute={decision.route.id}
      navItems={navItems}
      isOnline={isOnline}
      swState={swState}
      installStatus={installStatus}
      onApplySwUpdate={applyUpdate}
      onInstallPwa={handleInstall}
      onNavigate={handleNavigate}
    >
      {screenContent}
    </MobileNavShell>
  );
}
