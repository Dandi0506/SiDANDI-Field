import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { formatReadableDateId } from '../domain/attendanceState.ts';
import { verifyAndExtractFaceFromVideo } from '../services/biometricFaceEngine.ts';
import {
  enrollBiometricFace,
  fetchBiometricStatus,
  resetBiometricFace,
} from '../services/biometricService.ts';
import type { BiometricStatusSnapshot } from '../types/attendance.ts';
import { IconFaceScan } from './FieldIcons.tsx';

export interface BiometricEnrollmentCardProps {
  readonly isOnline: boolean;
  readonly hasEmployee: boolean;
}

// Cache ringan per-sesi agar pindah tab ke Profil tidak flicker "Belum terdaftar" -> "Terdaftar"
let cachedBiometricStatus: BiometricStatusSnapshot | null = null;

export function BiometricEnrollmentCard({
  isOnline,
  hasEmployee,
}: BiometricEnrollmentCardProps) {
  const [status, setStatus] = useState<BiometricStatusSnapshot | null>(() => cachedBiometricStatus);
  const [loadingStatus, setLoadingStatus] = useState<boolean>(
    () => Boolean(hasEmployee && isOnline && cachedBiometricStatus === null),
  );
  const [statusError, setStatusError] = useState<string | null>(null);

  const [consentChecked, setConsentChecked] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
        streamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [cameraActive]);

  const reloadStatus = useCallback(async () => {
    if (!hasEmployee || !isOnline) return;
    setLoadingStatus(true);
    setStatusError(null);
    try {
      const snap = await fetchBiometricStatus();
      cachedBiometricStatus = snap;
      setStatus(snap);
    } catch (err) {
      setStatusError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal memuat status verifikasi wajah.',
      );
    } finally {
      setLoadingStatus(false);
    }
  }, [hasEmployee, isOnline]);

  useEffect(() => {
    if (!hasEmployee || !isOnline) return;
    let active = true;
    fetchBiometricStatus()
      .then((snap) => {
        if (!active) return;
        cachedBiometricStatus = snap;
        setStatus(snap);
      })
      .catch(() => {
        // Offline / transient network errors are handled via action state
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, [hasEmployee, isOnline]);

  const handleOpenCamera = async () => {
    setActionError(null);
    setActionSuccess(null);
    if (!consentChecked && !status?.enrolled) {
      setActionError('Centang kotak persetujuan terlebih dahulu.');
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setActionError('Perangkat ini tidak mendukung akses kamera dari browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
    } catch {
      setActionError(
        'Izin kamera belum aktif. Izinkan akses kamera pada browser untuk mendaftarkan wajah.',
      );
    }
  };

  const handleScanAndEnroll = async () => {
    if (!videoRef.current || scanning) return;
    setScanning(true);
    setActionError(null);
    setActionSuccess(null);
    setProgressMsg('Menyiapkan pemindaian wajah…');
    try {
      const captured = await verifyAndExtractFaceFromVideo(videoRef.current, setProgressMsg);
      setProgressMsg('Menyimpan pola wajah dengan aman…');
      await enrollBiometricFace({
        descriptor: captured.descriptor,
        livenessPassed: captured.livenessPassed,
        consentAccepted: true,
      });
      stopCamera();
      setActionSuccess('Wajah terdaftar! Anda sekarang bisa absen dengan pindai wajah.');
      await reloadStatus();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Gagal mendaftarkan wajah. Silakan coba lagi.',
      );
    } finally {
      setScanning(false);
      setProgressMsg(null);
    }
  };

  const handleResetEnrollment = async () => {
    if (scanning) return;
    setScanning(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await resetBiometricFace();
      stopCamera();
      setConsentChecked(false);
      setActionSuccess('Data wajah dihapus. Anda bisa mendaftarkan ulang kapan saja.');
      await reloadStatus();
    } catch (err) {
      setActionError(
        err instanceof ApiClientError ? err.message : 'Gagal menghapus data wajah.',
      );
    } finally {
      setScanning(false);
    }
  };

  if (!hasEmployee) {
    return null;
  }

  const isInitialPending = hasEmployee && isOnline && loadingStatus && status === null;

  return (
    <section className="card card--compact" aria-labelledby="biometric-enroll-heading">
      <div className="section-head">
        <h2 id="biometric-enroll-heading" className="card__title">
          Verifikasi Wajah
        </h2>
        <span className="inline-status">
          <span
            className={
              isInitialPending
                ? 'status-dot'
                : status?.enrolled
                  ? 'status-dot status-dot--ok'
                  : 'status-dot status-dot--warn'
            }
            aria-hidden="true"
          />
          {isInitialPending
            ? 'Memeriksa…'
            : status?.enrolled
              ? `Terdaftar (${status.enrolledAt ? formatReadableDateId(status.enrolledAt.slice(0, 10)) : 'Aktif'})`
              : 'Belum terdaftar'}
        </span>
      </div>

      <p className="card__desc">
        {isInitialPending
          ? 'Memuat status verifikasi wajah Anda…'
          : status?.enrolled
            ? 'Aktif untuk verifikasi otomatis saat Absen Masuk maupun Absen Pulang.'
            : 'Daftarkan wajah sekali agar absen lebih cepat tanpa unggah selfie manual.'}
      </p>

      {statusError ? (
        <div className="banner banner--warn attendance__spacer" role="alert">
          <span>{statusError}</span>
        </div>
      ) : null}

      {!isOnline ? (
        <p className="card__eyebrow">
          Pendaftaran wajah hanya dapat dilakukan saat terhubung ke internet.
        </p>
      ) : isInitialPending ? null : (
        <div className="biometric-panel">
          {!cameraActive && !status?.enrolled ? (
            <label className="biometric-check-row">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
              />
              <span>
                Setuju penyimpanan pola wajah secara aman untuk verifikasi kehadiran.
              </span>
            </label>
          ) : null}

          {cameraActive ? (
            <div className="attendance__camera-box">
              <div className="attendance__viewport">
                <video
                  ref={videoRef}
                  className="attendance__video"
                  autoPlay
                  playsInline
                  muted
                />
                <div className="attendance__face-guide" aria-hidden="true" />
              </div>
              {progressMsg ? (
                <div className="banner banner--info" role="status">
                  <span>{progressMsg}</span>
                </div>
              ) : (
                <p className="attendance__hint">
                  Posisikan wajah di bingkai, tekan Pindai, lalu kedipkan mata sedikit.
                </p>
              )}
              <div className="action-grid">
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={scanning}
                  onClick={() => void handleScanAndEnroll()}
                >
                  {scanning ? 'Memindai…' : 'Pindai & Simpan'}
                </button>
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={scanning}
                  onClick={stopCamera}
                >
                  Batal
                </button>
              </div>
            </div>
          ) : status?.enrolled ? (
            <div className="action-grid">
              <button
                type="button"
                className="btn btn--secondary"
                disabled={scanning}
                onClick={() => void handleOpenCamera()}
              >
                Perbarui Wajah
              </button>
              <button
                type="button"
                className="btn btn--secondary"
                disabled={scanning}
                onClick={() => void handleResetEnrollment()}
              >
                Hapus Wajah
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn--primary btn--block"
              disabled={scanning}
              onClick={() => void handleOpenCamera()}
            >
              <IconFaceScan size={16} />
              Daftarkan Wajah Sekarang
            </button>
          )}

          {actionError ? (
            <div className="banner banner--warn" role="alert">
              <span>{actionError}</span>
            </div>
          ) : null}
          {actionSuccess ? (
            <div className="banner banner--ok" role="status">
              <span>{actionSuccess}</span>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
