import { tokenStore } from '@/auth/tokenStore';
import { InstallPromptBanner } from '@/components/InstallPromptBanner';
import { OfflineBanner } from '@/components/OfflineBanner';
import { StatusBadge, type BadgeTone } from '@/components/StatusBadge';
import { FIELD_APP_INFO } from '@/domain/environment';
import { PLANNED_FEATURE_SLOTS } from '@/features/featureRegistry';
import { getBasePath } from '@/lib/basePath';
import type { PwaInstallStatus, ServiceWorkerState } from '@/types/pwa';
import type { StorageHealthReport } from '@/types/storage';

interface FoundationHomePageProps {
  readonly isOnline: boolean;
  readonly swState: ServiceWorkerState;
  readonly installStatus: PwaInstallStatus;
  readonly storageReport: StorageHealthReport;
  readonly onApplySwUpdate: () => void;
  readonly onInstallPwa: () => void;
}

function getSwBadge(state: ServiceWorkerState): { label: string; tone: BadgeTone } {
  switch (state.status) {
    case 'registered':
      return { label: 'Aktif', tone: 'ok' };
    case 'update-available':
      return { label: 'Update Tersedia', tone: 'info' };
    case 'registering':
      return { label: 'Mendaftar…', tone: 'info' };
    case 'unsupported':
      return { label: 'Tidak Didukung', tone: 'warn' };
    case 'error':
      return { label: 'Error', tone: 'err' };
  }
}

function getStorageBadge(report: StorageHealthReport): { label: string; tone: BadgeTone } {
  switch (report.status) {
    case 'ready':
      return { label: 'Siap', tone: 'ok' };
    case 'checking':
      return { label: 'Memeriksa…', tone: 'info' };
    case 'unavailable':
      return { label: 'Tidak Tersedia', tone: 'warn' };
    case 'error':
      return { label: 'Error', tone: 'err' };
  }
}

export function FoundationHomePage({
  isOnline,
  swState,
  installStatus,
  storageReport,
  onApplySwUpdate,
  onInstallPwa,
}: FoundationHomePageProps) {
  const swBadge = getSwBadge(swState);
  const storageBadge = getStorageBadge(storageReport);
  const authSnapshot = tokenStore.getSnapshot();
  const basePath = getBasePath();

  return (
    <main className="app-main">
      <OfflineBanner isOnline={isOnline} />

      <InstallPromptBanner
        installStatus={installStatus}
        onInstall={onInstallPwa}
      />

      {swState.status === 'update-available' ? (
        <div className="banner banner--info" role="status">
          <span>Versi baru SiDANDI Field siap diterapkan.</span>
          <button
            type="button"
            className="btn btn--primary"
            onClick={onApplySwUpdate}
          >
            Perbarui
          </button>
        </div>
      ) : null}

      <section className="card" aria-labelledby="foundation-status-heading">
        <h2 id="foundation-status-heading" className="card__title">
          Status Fondasi PWA
        </h2>
        <p className="card__desc">
          Verifikasi runtime dasar sebelum implementasi fitur operasional
          lapangan.
        </p>

        <ul className="kv-list">
          <li className="kv-row">
            <span className="kv-row__label">Base Path</span>
            <span className="kv-row__value mono">{basePath}</span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Versi Aplikasi</span>
            <span className="kv-row__value mono">{FIELD_APP_INFO.version}</span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Service Worker</span>
            <span className="kv-row__value">
              <StatusBadge label={swBadge.label} tone={swBadge.tone} />
            </span>
          </li>
          {swState.scope ? (
            <li className="kv-row">
              <span className="kv-row__label">SW Scope</span>
              <span className="kv-row__value mono">{swState.scope}</span>
            </li>
          ) : null}
          <li className="kv-row">
            <span className="kv-row__label">IndexedDB</span>
            <span className="kv-row__value">
              <StatusBadge label={storageBadge.label} tone={storageBadge.tone} />
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Schema DB Lokal</span>
            <span className="kv-row__value mono">
              {storageReport.dbName} (v{storageReport.schemaVersion})
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Auth Boundary</span>
            <span className="kv-row__value">
              <StatusBadge
                label={authSnapshot.storageMode}
                tone="info"
              />
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Installability</span>
            <span className="kv-row__value mono">{installStatus}</span>
          </li>
        </ul>
      </section>

      <section className="card" aria-labelledby="planned-features-heading">
        <h2 id="planned-features-heading" className="card__title">
          Slot Modul Terjadwal
        </h2>
        <p className="card__desc">
          Fitur bisnis belum diaktifkan pada Phase 0. Backend autentikasi dan
          API Field akan disambungkan mulai Phase 2A+.
        </p>

        <div className="feature-list">
          {PLANNED_FEATURE_SLOTS.map((slot) => (
            <article key={slot.id} className="feature-item">
              <div className="feature-item__head">
                <h3 className="feature-item__title">{slot.label}</h3>
                <StatusBadge label={slot.phase} tone="info" />
              </div>
              <p className="feature-item__desc">{slot.description}</p>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
