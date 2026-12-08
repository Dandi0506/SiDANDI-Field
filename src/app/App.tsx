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
      <main className="state-screen" aria-busy="true">
        <section className="card state-card" role="status">
          <p className="card__eyebrow">SiDANDI Field</p>
          <h1 className="auth-card__title">Memeriksa Sesi…</h1>
          <p className="card__desc">
            Menghubungkan status autentikasi perangkat dengan server SiDANDI.
          </p>
        </section>
      </main>
    );
  }

  if (decision.action === 'network-error') {
    return (
      <main className="state-screen">
        <section className="card state-card" role="alert">
          <p className="card__eyebrow">Koneksi Bermasalah</p>
          <h1 className="auth-card__title">Server Tidak Dapat Dijangkau</h1>
          <p className="card__desc">
            {authSnapshot.lastError ||
              'Tidak dapat memverifikasi sesi saat ini. Sesi Anda tidak dihapus.'}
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
            <p className="auth-card__eyebrow">Keamanan Akun (2FA)</p>
            <h1 id="field-2fa-setup-heading" className="auth-card__title">
              Pengaturan 2FA Wajib Diaktifkan
            </h1>
            <p className="card__desc">
              Kebijakan peran akun Anda mewajibkan verifikasi 2 langkah (2FA). Silakan aktifkan 2FA
              melalui aplikasi SiDANDI Web (Profil → Keamanan 2FA) sebelum sesi berikutnya.
            </p>
          </div>
          <div className="card__footer">
            <button
              type="button"
              className="btn btn--primary btn--block"
              onClick={() => tokenStore.dismissRequires2faSetup()}
            >
              Lanjutkan ke Beranda
            </button>
          </div>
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
