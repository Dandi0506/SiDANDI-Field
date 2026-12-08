import { useState, type FormEvent } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { mapLoginErrorToMessage } from '../auth/loginErrors.ts';
import { getTrustedDeviceToken, saveTrustedDeviceToken } from '../auth/trustedDevice.ts';
import {
  type FieldLogin2faRequiredResult,
  type FieldLoginCredentials,
  type FieldLoginResult,
  loginField,
} from '../services/authService.ts';

export interface LoginPageProps {
  readonly isOnline: boolean;
  readonly onAuthenticated: () => void;
  readonly submitLogin?: (credentials: FieldLoginCredentials) => Promise<FieldLoginResult>;
}

export function LoginPage({
  isOnline,
  onAuthenticated,
  submitLogin = loginField,
}: LoginPageProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [trustDevice, setTrustDevice] = useState(false);
  const [challenge, setChallenge] = useState<FieldLogin2faRequiredResult | null>(null);
  const [requires2faSetupNotice, setRequires2faSetupNotice] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const is2faStep = challenge !== null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitting) return;

    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setErrorMessage('Username dan password wajib diisi.');
      return;
    }

    if (is2faStep && !totpCode.trim()) {
      setErrorMessage('Masukkan kode 6 digit dari aplikasi Authenticator Anda.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const storedDeviceToken = !is2faStep ? getTrustedDeviceToken(cleanUser) : null;
      const result = await submitLogin({
        username: cleanUser,
        password,
        ...(storedDeviceToken ? { deviceToken: storedDeviceToken } : {}),
        ...(is2faStep
          ? {
              totpCode: totpCode.trim(),
              ...(challenge.allowTrustDevice ? { trustDevice } : {}),
            }
          : {}),
      });

      if (result.status === 'require_2fa') {
        setChallenge(result);
        setTotpCode('');
        setTrustDevice(false);
        return;
      }

      if (result.deviceToken) {
        saveTrustedDeviceToken(cleanUser, result.deviceToken);
      }

      // Clear sensitive inputs immediately after successful login
      setPassword('');
      setTotpCode('');
      setChallenge(null);
      if (result.requires2faSetup) {
        setRequires2faSetupNotice(true);
        return;
      }
      onAuthenticated();
    } catch (err: unknown) {
      setErrorMessage(mapLoginErrorToMessage(err));
      if (!is2faStep && err instanceof ApiClientError && err.status === 401) {
        setPassword('');
      }
      if (is2faStep) {
        setTotpCode('');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleBackToCredentials(): void {
    if (submitting) return;
    setChallenge(null);
    setTotpCode('');
    setTrustDevice(false);
    setErrorMessage(null);
  }

  if (requires2faSetupNotice) {
    return (
      <main className="auth-layout">
        <section className="card auth-card" aria-labelledby="field-2fa-setup-heading">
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
              onClick={onAuthenticated}
            >
              Lanjutkan ke Beranda
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-layout">
      <section className="card auth-card" aria-labelledby="field-login-heading">
        <div className="auth-card__header">
          <p className="auth-card__eyebrow">SiDANDI Field</p>
          <h1 id="field-login-heading" className="auth-card__title">
            {is2faStep ? 'Verifikasi 2 Langkah (2FA)' : 'Masuk Personel Lapangan'}
          </h1>
          <p className="card__desc">
            {is2faStep
              ? challenge.message
              : 'Gunakan akun SiDANDI Anda untuk mengakses operasional lapangan.'}
          </p>
        </div>

        {!isOnline ? (
          <div className="banner banner--warn" role="status">
            Perangkat sedang offline. Koneksi internet diperlukan untuk masuk.
          </div>
        ) : null}

        {errorMessage ? (
          <div className="alert alert--err" role="alert">
            {errorMessage}
          </div>
        ) : null}

        <form className="auth-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
          {!is2faStep ? (
            <>
              <div className="form-field">
                <label className="form-label" htmlFor="field-username">
                  Username
                </label>
                <input
                  id="field-username"
                  name="username"
                  type="text"
                  className="form-input"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  disabled={submitting}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Masukkan username"
                />
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="field-password">
                  Password
                </label>
                <input
                  id="field-password"
                  name="password"
                  type="password"
                  className="form-input"
                  autoComplete="current-password"
                  required
                  disabled={submitting}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan password"
                />
              </div>

              <button
                type="submit"
                className="btn btn--primary btn--block"
                disabled={submitting}
              >
                {submitting ? 'Memproses…' : 'Masuk'}
              </button>
            </>
          ) : (
            <>
              <div className="form-field">
                <label className="form-label" htmlFor="field-totp">
                  Kode Authenticator (6 digit)
                </label>
                <input
                  id="field-totp"
                  name="totpCode"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={8}
                  autoComplete="one-time-code"
                  className="form-input mono"
                  required
                  disabled={submitting}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="000000"
                />
              </div>

              {challenge.allowTrustDevice ? (
                <label className="form-checkbox">
                  <input
                    type="checkbox"
                    checked={trustDevice}
                    disabled={submitting}
                    onChange={(e) => setTrustDevice(e.target.checked)}
                  />
                  <span>Percayai perangkat ini selama {challenge.trustDays} hari</span>
                </label>
              ) : null}

              <div className="auth-form__actions">
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={submitting}
                  onClick={handleBackToCredentials}
                >
                  Kembali
                </button>
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={submitting}
                >
                  {submitting ? 'Memverifikasi…' : 'Verifikasi'}
                </button>
              </div>
            </>
          )}
        </form>
      </section>
    </main>
  );
}
