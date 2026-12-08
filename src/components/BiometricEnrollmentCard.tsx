import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { verifyAndExtractFaceFromVideo } from '../services/biometricFaceEngine.ts';
import {
  enrollBiometricFace,
  fetchBiometricStatus,
  resetBiometricFace,
} from '../services/biometricService.ts';
import type { BiometricStatusSnapshot } from '../types/attendance.ts';
import { StatusBadge } from './StatusBadge.tsx';

export interface BiometricEnrollmentCardProps {
  readonly isOnline: boolean;
  readonly hasEmployee: boolean;
}

export function BiometricEnrollmentCard({
  isOnline,
  hasEmployee,
}: BiometricEnrollmentCardProps) {
  const [status, setStatus] = useState<BiometricStatusSnapshot | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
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
      setStatus(snap);
    } catch (err) {
      setStatusError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal memuat status pendaftaran wajah.',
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
        if (active) setStatus(snap);
      })
      .catch(() => {
        // Offline / transient network errors are handled via action state
      });
    return () => {
      active = false;
    };
  }, [hasEmployee, isOnline]);

  const handleOpenCamera = async () => {
    setActionError(null);
    setActionSuccess(null);
    if (!consentChecked && !status?.enrolled) {
      setActionError('Centang persetujuan pendaftaran wajah terlebih dahulu.');
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setActionError('Browser atau perangkat ini tidak mendukung akses kamera.');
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
        'Izin kamera ditolak atau tidak tersedia. Aktifkan izin kamera browser untuk mendaftarkan wajah.',
      );
    }
  };

  const handleScanAndEnroll = async () => {
    if (!videoRef.current || scanning) return;
    setScanning(true);
    setActionError(null);
    setActionSuccess(null);
    setProgressMsg('Mempersiapkan pemindaian wajah…');
    try {
      const captured = await verifyAndExtractFaceFromVideo(videoRef.current, setProgressMsg);
      setProgressMsg('Menyimpan template wajah ke server…');
      await enrollBiometricFace({
        descriptor: captured.descriptor,
        livenessPassed: captured.livenessPassed,
        consentAccepted: true,
      });
      stopCamera();
      setActionSuccess('Wajah berhasil didaftarkan! Anda kini dapat absen dengan Verifikasi Wajah.');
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
      setActionSuccess('Data wajah terdaftar telah dihapus. Anda dapat mendaftarkan ulang kapan saja.');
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

  return (
    <section className="card" aria-labelledby="biometric-enroll-heading">
      <div className="card__head-row">
        <div>
          <p className="card__eyebrow">Verifikasi Wajah Biometrik</p>
          <h2 id="biometric-enroll-heading" className="card__title">
            Data Wajah Absensi
          </h2>
        </div>
        <StatusBadge
          label={
            loadingStatus
              ? 'Memeriksa…'
              : status?.enrolled
                ? 'Terdaftar'
                : 'Belum Terdaftar'
          }
          tone={status?.enrolled ? 'ok' : 'warn'}
        />
      </div>

      <p className="card__desc">
        {status?.enrolled
          ? 'Wajah Anda aktif digunakan untuk verifikasi otomatis saat Check-In dan Check-Out di halaman Absen.'
          : 'Daftarkan wajah Anda sekali menggunakan kamera depan agar absensi dapat diverifikasi secara biometrik.'}
      </p>

      {status?.enrolled ? (
        <ul className="kv-list">
          <li className="kv-row">
            <span className="kv-row__label">Waktu Pendaftaran</span>
            <span className="kv-row__value mono">
              {status.enrolledAt ? status.enrolledAt.slice(0, 10) : '-'}
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Model Pengenal</span>
            <span className="kv-row__value mono">{status.modelVersion}</span>
          </li>
        </ul>
      ) : null}

      {statusError ? (
        <div className="banner banner--warn" role="alert">
          <span>{statusError}</span>
        </div>
      ) : null}

      {!isOnline ? (
        <div className="banner banner--info" role="status">
          <span>Pendaftaran atau perubahan data wajah memerlukan koneksi internet (online).</span>
        </div>
      ) : (
        <div className="biometric-panel">
          {!cameraActive && !status?.enrolled ? (
            <label className="biometric-check-row">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
              />
              <span>
                Saya menyetujui penyimpanan representasi matematis wajah (128 angka) di server
                SiDANDI untuk keperluan verifikasi absensi.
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
                  Posisikan wajah di dalam bingkai oval, lalu tekan tombol pindai dan kedipkan mata atau toleh perlahan.
                </p>
              )}
              <div className="action-grid">
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={scanning}
                  onClick={() => void handleScanAndEnroll()}
                >
                  {scanning ? 'Memindai…' : 'Scan & Daftarkan Wajah'}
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
          ) : (
            <div className={status?.enrolled ? 'action-grid' : 'card__footer'}>
              <button
                type="button"
                className="btn btn--primary btn--block"
                disabled={scanning}
                onClick={() => void handleOpenCamera()}
              >
                {status?.enrolled ? 'Perbarui Data Wajah' : 'Daftarkan Wajah Sekarang'}
              </button>
              {status?.enrolled ? (
                <button
                  type="button"
                  className="btn btn--secondary btn--block"
                  disabled={scanning}
                  onClick={() => void handleResetEnrollment()}
                >
                  Reset Wajah
                </button>
              ) : null}
            </div>
          )}

          {actionError ? (
            <div className="banner banner--warn" role="alert">
              <span>{actionError}</span>
            </div>
          ) : null}
          {actionSuccess ? (
            <div className="banner banner--info" role="status">
              <span>{actionSuccess}</span>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
