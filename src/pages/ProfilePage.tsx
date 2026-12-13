import { useState } from 'react';
import {
  clearTrustedDeviceToken,
  getTrustedDeviceToken,
} from '../auth/trustedDevice.ts';
import { BiometricEnrollmentCard } from '../components/BiometricEnrollmentCard.tsx';
import { IconLogout, IconMoon, IconSun } from '../components/FieldIcons.tsx';
import { applyFieldTheme, readSavedTheme, type FieldTheme } from '../lib/theme.ts';
import { type FieldLogoutResult, logoutField } from '../services/authService.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';
import { formatGlobalRoleLabel } from '../types/field.ts';
import type { AuthBoundarySnapshot } from '../types/runtime.ts';

export interface ProfilePageProps {
  readonly authSnapshot: AuthBoundarySnapshot;
  readonly fieldContext: FieldContextSnapshot;
  readonly isOnline?: boolean;
  readonly onLoggedOut: () => void;
  readonly performLogout?: () => Promise<FieldLogoutResult>;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SF';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function ProfilePage({
  authSnapshot,
  fieldContext,
  isOnline = true,
  onLoggedOut,
  performLogout = logoutField,
}: ProfilePageProps) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [theme, setTheme] = useState<FieldTheme>(() => readSavedTheme());

  const identity = fieldContext.identity;
  const displayName =
    identity?.employeeName ||
    identity?.namaLengkap?.trim() ||
    authSnapshot.user?.namaLengkap?.trim() ||
    identity?.username ||
    authSnapshot.user?.username ||
    '-';
  const username = identity?.username ?? authSnapshot.user?.username ?? '-';
  const [hasTrustedDevice, setHasTrustedDevice] = useState<boolean>(() =>
    username !== '-' ? Boolean(getTrustedDeviceToken(username)) : false,
  );
  const subtitleParts = [
    identity?.employeePosition?.trim() || null,
    formatGlobalRoleLabel(identity?.role ?? authSnapshot.user?.role ?? ''),
  ].filter(Boolean);

  function handleSelectTheme(next: FieldTheme): void {
    setTheme(next);
    applyFieldTheme(next);
  }

  function handleClearTrustedDevice(): void {
    if (username === '-') return;
    clearTrustedDeviceToken(username);
    setHasTrustedDevice(false);
    setNotice('Status perangkat terpercaya dihapus. Login berikutnya akan meminta kode 2FA.');
  }

  async function handleLogout(): Promise<void> {
    if (loggingOut) return;
    setLoggingOut(true);
    setNotice(null);
    try {
      const result = await performLogout();
      if (result.networkFailed) {
        setNotice(
          'Anda telah keluar dari perangkat ini. Koneksi ke server tidak tersedia saat keluar.',
        );
      }
      onLoggedOut();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="page-stack">
      <section className="card card--primary" aria-labelledby="profile-heading">
        <div className="card__head-row">
          <div className="hero-greeting">
            <div className="profile-avatar" aria-hidden="true">
              {getInitials(displayName)}
            </div>
            <div className="hero-greeting__meta">
              <h2 id="profile-heading" className="hero-greeting__name">
                {displayName}
              </h2>
              <p className="hero-greeting__sub">
                {subtitleParts.join(' · ')}
              </p>
            </div>
          </div>
          <span className="inline-status">
            <span
              className={
                identity && identity.employeeId === null
                  ? 'status-dot status-dot--warn'
                  : 'status-dot status-dot--ok'
              }
              aria-hidden="true"
            />
            {identity
              ? identity.employeeId !== null
                ? 'Aktif'
                : 'Belum Terhubung'
              : 'Aktif'}
          </span>
        </div>

        <ul className="kv-list">
          <li className="kv-row">
            <span className="kv-row__label">Username</span>
            <span className="kv-row__value mono">{username}</span>
          </li>
          {identity && identity.memberships.length > 0
            ? identity.memberships.map((m) => (
                <li key={m.companyId} className="kv-row">
                  <span className="kv-row__label">{m.name}</span>
                  <span className="kv-row__value">
                    {formatGlobalRoleLabel(m.effectiveRole)}
                  </span>
                </li>
              ))
            : null}
          <li className="kv-row">
            <span className="kv-row__label">Tampilan</span>
            <div className="compact-segmented" role="group" aria-label="Tampilan aplikasi">
              <button
                type="button"
                className={`compact-segmented__btn ${theme === 'dark' ? 'compact-segmented__btn--active' : ''}`}
                aria-pressed={theme === 'dark'}
                onClick={() => handleSelectTheme('dark')}
              >
                <IconMoon size={14} />
                Gelap
              </button>
              <button
                type="button"
                className={`compact-segmented__btn ${theme === 'light' ? 'compact-segmented__btn--active' : ''}`}
                aria-pressed={theme === 'light'}
                onClick={() => handleSelectTheme('light')}
              >
                <IconSun size={14} />
                Terang
              </button>
            </div>
          </li>
        </ul>
      </section>

      <BiometricEnrollmentCard
        isOnline={isOnline}
        hasEmployee={Boolean(identity && identity.employeeId !== null)}
      />

      <section className="card card--compact">
        {notice ? (
          <div className="banner banner--warn attendance__spacer" role="status">
            {notice}
          </div>
        ) : null}

        {hasTrustedDevice ? (
          <button
            type="button"
            className="btn btn--secondary btn--block attendance__spacer"
            onClick={handleClearTrustedDevice}
          >
            Hapus Perangkat Terpercaya (2FA)
          </button>
        ) : null}

        <button
          type="button"
          className="btn btn--danger btn--block"
          disabled={loggingOut}
          onClick={() => void handleLogout()}
        >
          <IconLogout size={16} />
          {loggingOut ? 'Keluar…' : 'Keluar dari Akun'}
        </button>
      </section>
    </div>
  );
}
