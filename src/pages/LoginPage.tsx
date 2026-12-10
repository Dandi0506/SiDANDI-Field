import { useState, type FormEvent } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { mapLoginErrorToMessage } from '../auth/loginErrors.ts';
import { getTrustedDeviceToken, saveTrustedDeviceToken } from '../auth/trustedDevice.ts';
import { applyFieldTheme, readSavedTheme, type FieldTheme } from '../lib/theme.ts';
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
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [trustDevice, setTrustDevice] = useState(false);
  const [challenge, setChallenge] = useState<FieldLogin2faRequiredResult | null>(null);
  const [requires2faSetupNotice, setRequires2faSetupNotice] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [theme, setTheme] = useState<FieldTheme>(() => readSavedTheme());

  function handleToggleTheme(): void {
    const next: FieldTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    applyFieldTheme(next);
  }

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
            onClick={onAuthenticated}
          >
            Lanjutkan
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="auth-layout">
      <svg
        className="auth-ornament"
        viewBox="0 0 640 860"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        {/* Garis koordinat & skala peta lapangan di tepi */}
        <path d="M22 28V832M618 28V832" stroke="currentColor" strokeWidth="1" opacity="0.11" />
        <path d="M16 120H28M16 320H28M16 520H28M16 720H28" stroke="currentColor" strokeWidth="1" opacity="0.16" />
        <path d="M612 120H624M612 320H624M612 520H624M612 720H624" stroke="currentColor" strokeWidth="1" opacity="0.16" />

        {/* ATAS: Filosofi Biometrik (Kiri) & Jembatan Konstruksi (Kanan) */}
        <g opacity="0.95">
          {/* Garis kontur topografi halus */}
          <path d="M22 152C118 118 196 176 292 142C368 116 426 62 518 46" stroke="currentColor" strokeWidth="1" opacity="0.13" />

          {/* Jembatan Rangka Baja (Steel Truss Bridge) di kanan atas */}
          <path d="M364 182H618" stroke="currentColor" strokeWidth="1.2" opacity="0.22" />
          <path d="M388 134H594" stroke="currentColor" strokeWidth="1.1" opacity="0.2" />
          <path d="M414 96H568" stroke="currentColor" strokeWidth="1" opacity="0.18" />
          <path
            d="M388 134L414 96L440 134L466 96L492 134L518 96L544 134L568 96L594 134"
            stroke="var(--color-brand-accent)"
            strokeWidth="1.15"
            opacity="0.36"
          />
          <path d="M414 96V182M492 96V182M568 96V182" stroke="currentColor" strokeWidth="1.1" opacity="0.19" />
          <path d="M402 182H426M480 182H504M556 182H580" stroke="currentColor" strokeWidth="1.4" opacity="0.24" />
          <circle cx="414" cy="96" r="2.4" fill="var(--color-brand-accent)" opacity="0.54" />
          <circle cx="466" cy="96" r="2.2" fill="var(--color-brand-accent)" opacity="0.48" />
          <circle cx="518" cy="96" r="2.4" fill="var(--color-brand-accent)" opacity="0.54" />
          <circle cx="568" cy="96" r="2.2" fill="var(--color-brand-accent)" opacity="0.48" />
          {/* Garis dimensi bentang jembatan */}
          <path d="M388 76H594M388 71V81M594 71V81" stroke="currentColor" strokeWidth="1" opacity="0.15" />

          {/* Sudut bingkai verifikasi wajah / biometrik di kiri atas */}
          <path d="M68 92V76H84M148 76H164V92M164 156V172H148M84 172H68V156" stroke="var(--color-brand-accent)" strokeWidth="1.2" opacity="0.34" />
          <circle cx="116" cy="114" r="14" stroke="currentColor" strokeWidth="1" opacity="0.18" />
          <path d="M92 152C95 138 104 132 116 132C128 132 137 138 140 152" stroke="currentColor" strokeWidth="1" opacity="0.18" />
          <path d="M76 124H156" stroke="var(--color-brand-accent)" strokeWidth="1" strokeDasharray="3 3" opacity="0.28" />
        </g>

        {/* BAWAH: Filosofi Survei Lapangan (Kiri) & Infrastruktur Jalan Raya (Kanan) */}
        <g opacity="0.95">
          {/* Garis kontur tanah / elevasi lapangan */}
          <path d="M22 778H618" stroke="currentColor" strokeWidth="1.1" opacity="0.18" />
          <path d="M22 742C128 712 222 758 344 726C446 700 526 728 618 706" stroke="currentColor" strokeWidth="1" opacity="0.14" />

          {/* Tripod Theodolite / Total Station (Surveyor Konstruksi) di kiri bawah */}
          <path d="M126 680L92 778M126 680L126 778M126 680L160 778" stroke="currentColor" strokeWidth="1.15" opacity="0.22" />
          <rect x="110" y="654" width="32" height="24" rx="4" stroke="var(--color-brand-accent)" strokeWidth="1.2" opacity="0.4" />
          <circle cx="126" cy="666" r="5" stroke="var(--color-brand-accent)" strokeWidth="1.1" opacity="0.46" />
          {/* Garis bidik laser/elevasi survei */}
          <path d="M142 666H348" stroke="var(--color-brand-accent)" strokeWidth="1" strokeDasharray="4 4" opacity="0.28" />
          <circle cx="348" cy="666" r="3" fill="var(--color-brand-accent)" opacity="0.5" />
          <path d="M348 646V778" stroke="currentColor" strokeWidth="1" opacity="0.16" />
          <path d="M342 666H354M342 694H354M342 722H354M342 750H354" stroke="currentColor" strokeWidth="1" opacity="0.2" />

          {/* Perspektif Jalan Raya / Koridor Jalan Berkelok & Marka Putus-Putus di kanan bawah */}
          <path d="M406 778C434 736 472 706 514 662" stroke="currentColor" strokeWidth="1.2" opacity="0.24" />
          <path d="M598 778C568 732 552 702 534 662" stroke="currentColor" strokeWidth="1.2" opacity="0.24" />
          {/* Bahu jalan luar tipis */}
          <path d="M388 778C420 734 462 702 508 662" stroke="currentColor" strokeWidth="1" strokeDasharray="3 4" opacity="0.13" />
          <path d="M614 778C582 730 562 700 540 662" stroke="currentColor" strokeWidth="1" strokeDasharray="3 4" opacity="0.13" />
          {/* Garis marka tengah jalan putus-putus */}
          <path d="M502 778C508 742 516 704 524 662" stroke="var(--color-brand-accent)" strokeWidth="1.35" strokeDasharray="7 7" opacity="0.44" />
          {/* Horizon & patok STA kilometer jalan */}
          <path d="M474 662H574" stroke="currentColor" strokeWidth="1" opacity="0.16" />
          <circle cx="524" cy="662" r="2.5" fill="var(--color-brand-accent)" opacity="0.52" />
        </g>
      </svg>

      <section className="card auth-card" aria-labelledby="field-login-heading">
        <div className="auth-brand">
          <img src="/field/icons/logo-mark.svg" alt="Logo SiDANDI" className="auth-brand__logo" />
          <div className="auth-brand__meta">
            <div className="auth-brand__name-row">
              <p className="auth-brand__name">SiDANDI</p>
              <span className="auth-brand__badge">Field</span>
            </div>
            <p className="auth-brand__sub">Absensi &amp; Aktivitas Lapangan</p>
          </div>
          <button
            type="button"
            className="auth-theme-btn"
            onClick={handleToggleTheme}
            aria-label={theme === 'dark' ? 'Beralih ke tema terang' : 'Beralih ke tema gelap'}
            title={theme === 'dark' ? 'Tema Terang' : 'Tema Gelap'}
          >
            {theme === 'dark' ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            )}
          </button>
        </div>

        <div className="auth-card__header">
          <h1 id="field-login-heading" className="auth-card__title">
            {is2faStep ? 'Verifikasi Keamanan' : 'Masuk'}
          </h1>
          <p className="card__desc">
            {is2faStep
              ? challenge.message
              : 'Gunakan akun SiDANDI yang diberikan admin Anda.'}
          </p>
        </div>

        {!isOnline ? (
          <div className="banner banner--warn" role="status">
            Koneksi internet diperlukan untuk masuk.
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
                <div className="form-field__head">
                  <label className="form-label" htmlFor="field-password">
                    Password
                  </label>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                  >
                    {showPassword ? 'Sembunyikan' : 'Tampilkan'}
                  </button>
                </div>
                <input
                  id="field-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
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
                {submitting ? 'Memeriksa akun…' : 'Masuk'}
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
