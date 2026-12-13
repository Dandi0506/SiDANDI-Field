import { useState, type FormEvent } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { startTwoFactorSetup, verifyTwoFactorSetup } from '../services/authService.ts';
import { StatusBadge } from './StatusBadge.tsx';

export interface TwoFactorSetupGateProps {
  readonly username: string | null;
  readonly isOnline: boolean;
  readonly onSetupCompleted: () => void;
  readonly onLogout: () => Promise<void> | void;
  readonly requestSetup?: typeof startTwoFactorSetup;
  readonly submitVerify?: typeof verifyTwoFactorSetup;
}

export function TwoFactorSetupGate({
  username,
  isOnline,
  onSetupCompleted,
  onLogout,
  requestSetup = startTwoFactorSetup,
  submitVerify = verifyTwoFactorSetup,
}: TwoFactorSetupGateProps) {
  const [setupSecret, setSetupSecret] = useState<string | null>(null);
  const [otpauthUri, setOtpauthUri] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [loadingSetup, setLoadingSetup] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [copied, setCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleStartSetup = async () => {
    if (loadingSetup || !isOnline) return;
    setLoadingSetup(true);
    setErrorMessage(null);
    setCopied(false);
    try {
      const res = await requestSetup();
      setSetupSecret(res.secret);
      setOtpauthUri(res.otpauthUri);
      setCode('');
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Gagal memulai pengaturan Verifikasi 2 Langkah.');
      }
    } finally {
      setLoadingSetup(false);
    }
  };

  const handleCopySecret = async () => {
    if (!setupSecret || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(setupSecret);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const handleVerifySubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (verifying || !isOnline) return;
    const cleanCode = code.replace(/\s+/g, '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setErrorMessage('Masukkan 6 digit kode dari aplikasi Authenticator Anda.');
      return;
    }
    setVerifying(true);
    setErrorMessage(null);
    try {
      await submitVerify(cleanCode);
      onSetupCompleted();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Gagal memverifikasi kode 6 digit. Coba lagi.');
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleLogoutClick = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <main className="auth-layout">
      <section className="card auth-card" aria-labelledby="twofa-gate-heading">
        <div className="auth-card__header">
          <div className="auth-brand__name-row">
            <StatusBadge label="Wajib 2FA" tone="warn" />
            {username ? <span className="card__meta">{username}</span> : null}
          </div>
          <h1 id="twofa-gate-heading" className="auth-card__title">
            Aktifkan Verifikasi 2 Langkah
          </h1>
          <p className="card__desc">
            Kebijakan keamanan mewajibkan akun Anda mengaktifkan Verifikasi 2 Langkah (TOTP) sebelum
            membuka fitur absensi lapangan.
          </p>
        </div>

        {!isOnline ? (
          <div className="alert alert--warn" role="status">
            Perangkat sedang offline. Hubungkan ke internet untuk mengaktifkan 2FA.
          </div>
        ) : null}

        {errorMessage ? (
          <div className="alert alert--err" role="alert">
            {errorMessage}
          </div>
        ) : null}

        {!setupSecret ? (
          <div className="auth-form">
            <button
              type="button"
              className="btn btn--primary btn--block"
              disabled={!isOnline || loadingSetup}
              onClick={() => void handleStartSetup()}
            >
              {loadingSetup ? 'Menyiapkan kunci 2FA…' : 'Mulai Pengaturan 2FA'}
            </button>
          </div>
        ) : (
          <form className="auth-form" onSubmit={(e) => void handleVerifySubmit(e)}>
            <div className="twofa-secret-box">
              <p className="card__desc">
                1. Buka aplikasi Authenticator (Google Authenticator / Authy) lalu masukkan kunci
                rahasia di bawah ini secara manual atau buka tautan aplikasi autentikator:
              </p>
              <div className="twofa-secret-row">
                <code className="twofa-secret-code">{setupSecret}</code>
                <button
                  type="button"
                  className="btn btn--secondary btn--compact"
                  onClick={() => void handleCopySecret()}
                >
                  {copied ? 'Tersalin' : 'Salin Kunci'}
                </button>
              </div>
              {otpauthUri ? (
                <a className="btn btn--secondary btn--compact twofa-otp-link" href={otpauthUri}>
                  Buka di Aplikasi Authenticator
                </a>
              ) : null}
            </div>

            <div className="form-field">
              <label htmlFor="twofa-verify-code" className="form-label">
                2. Masukkan Kode Verifikasi 6 Digit
              </label>
              <input
                id="twofa-verify-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                className="form-input"
                placeholder="Contoh: 123456"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={verifying || !isOnline}
              />
            </div>

            <div className="auth-form__actions">
              <button
                type="button"
                className="btn btn--secondary"
                disabled={loadingSetup || verifying || !isOnline}
                onClick={() => void handleStartSetup()}
              >
                Buat Ulang Kunci
              </button>
              <button
                type="submit"
                className="btn btn--primary"
                disabled={verifying || !isOnline}
              >
                {verifying ? 'Memverifikasi…' : 'Aktifkan & Masuk'}
              </button>
            </div>
          </form>
        )}

        <div className="twofa-gate__footer">
          <button
            type="button"
            className="btn btn--secondary btn--block"
            disabled={loggingOut}
            onClick={() => void handleLogoutClick()}
          >
            {loggingOut ? 'Keluar…' : 'Keluar Akun'}
          </button>
        </div>
      </section>
    </main>
  );
}
