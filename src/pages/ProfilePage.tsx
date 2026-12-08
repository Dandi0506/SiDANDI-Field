import { useState } from 'react';
import { BiometricEnrollmentCard } from '../components/BiometricEnrollmentCard.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { type FieldLogoutResult, logoutField } from '../services/authService.ts';
import type { FieldContextSnapshot } from '../services/fieldContextStore.ts';
import type { AuthBoundarySnapshot } from '../types/runtime.ts';

export interface ProfilePageProps {
  readonly authSnapshot: AuthBoundarySnapshot;
  readonly fieldContext: FieldContextSnapshot;
  readonly isOnline?: boolean;
  readonly onLoggedOut: () => void;
  readonly performLogout?: () => Promise<FieldLogoutResult>;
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

  const identity = fieldContext.identity;

  async function handleLogout(): Promise<void> {
    if (loggingOut) return;
    setLoggingOut(true);
    setNotice(null);
    try {
      const result = await performLogout();
      if (result.networkFailed) {
        setNotice(
          'Sesi lokal telah dibersihkan, namun server tidak dapat dijangkau saat keluar.',
        );
      }
      onLoggedOut();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="page-stack">
      <section className="card" aria-labelledby="profile-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Identitas Kanonik (/api/v1/field/me)</p>
            <h2 id="profile-heading" className="card__title">
              Profil Akun & Pegawai
            </h2>
          </div>
          <StatusBadge
            label={
              identity
                ? identity.employeeId !== null
                  ? 'Terpetakan'
                  : 'Belum Terpetakan'
                : authSnapshot.storageMode
            }
            tone={
              identity
                ? identity.employeeId !== null
                  ? 'ok'
                  : 'warn'
                : 'info'
            }
          />
        </div>

        <ul className="kv-list">
          <li className="kv-row">
            <span className="kv-row__label">Nama Akun</span>
            <span className="kv-row__value">
              {identity?.namaLengkap?.trim() || authSnapshot.user?.namaLengkap?.trim() || '-'}
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Username</span>
            <span className="kv-row__value mono">
              {identity?.username ?? authSnapshot.user?.username ?? '-'}
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Peran Global Akun</span>
            <span className="kv-row__value mono">
              {identity?.role ?? authSnapshot.user?.role ?? '-'}
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Nama Pegawai</span>
            <span className="kv-row__value">
              {identity?.employeeId !== null && identity?.employeeId !== undefined
                ? `${identity.employeeName ?? '-'} (#${identity.employeeId})`
                : 'Belum terpetakan'}
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Jabatan HR (Deskriptif)</span>
            <span className="kv-row__value">{identity?.employeePosition ?? '-'}</span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Penyimpanan Token</span>
            <span className="kv-row__value mono">{authSnapshot.storageMode}</span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Masa Berlaku Token Akses</span>
            <span className="kv-row__value mono">
              {authSnapshot.accessExpiresAt ?? '-'}
            </span>
          </li>
        </ul>

        {identity && identity.memberships.length > 0 ? (
          <div className="membership-section">
            <h3 className="membership-section__title">Keanggotaan Perusahaan</h3>
            <ul className="kv-list">
              {identity.memberships.map((m) => (
                <li key={m.companyId} className="kv-row">
                  <span className="kv-row__label">
                    {m.name} ({m.code})
                  </span>
                  <span className="kv-row__value mono">{m.effectiveRole}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {notice ? (
          <div className="banner banner--warn" role="status">
            {notice}
          </div>
        ) : null}

        <div className="card__footer">
          <button
            type="button"
            className="btn btn--danger btn--block"
            disabled={loggingOut}
            onClick={() => void handleLogout()}
          >
            {loggingOut ? 'Mengakhiri Sesi…' : 'Keluar dari SiDANDI Field'}
          </button>
        </div>
      </section>

      <BiometricEnrollmentCard
        isOnline={isOnline}
        hasEmployee={Boolean(identity && identity.employeeId !== null)}
      />
    </div>
  );
}
