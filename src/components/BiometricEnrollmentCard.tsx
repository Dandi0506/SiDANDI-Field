import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { formatReadableDateId } from '../domain/attendanceState.ts';
import { verifyAndExtractFaceFromVideo } from '../services/biometricFaceEngine.ts';
import {
  enrollBiometricFace,
  fetchBiometricStatus,
  getCachedBiometricStatus,
  resetBiometricFace,
} from '../services/biometricService.ts';
import type { BiometricStatusSnapshot } from '../types/attendance.ts';
import { IconFaceScan } from './FieldIcons.tsx';

export interface BiometricEnrollmentCardProps {
  readonly isOnline: boolean;
  readonly hasEmployee: boolean;
}

export function BiometricEnrollmentCard({
  isOnline,
  hasEmployee,
}: BiometricEnrollmentCardProps) {
  const [status, setStatus] = useState<BiometricStatusSnapshot | null>(() =>
    getCachedBiometricStatus(),
  );
  const [loadingStatus, setLoadingStatus] = useState<boolean>(
    () => Boolean(hasEmployee && isOnline && getCachedBiometricStatus() === null),
  );
  const [statusError, setStatusError] = useState<string | null>(null);

  const [consentChecked, setConsentChecked] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [openingCamera, setOpeningCamera] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef<boolean>(true);
  const scanAbortRef = useRef<AbortController | null>(null);

  const stopCamera = useCallback(() => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.onended = null;
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (mountedRef.current) {
      setCameraActive(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.onended = null;
          track.stop();
        }
        streamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      if (typeof videoRef.current.play === 'function') {
        void videoRef.current.play().catch(() => {});
      }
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
        setStatus(snap);
        setStatusError(null);
      })
      .catch((err) => {
        if (!active) return;
        setStatusError(
          err instanceof ApiClientError
            ? err.message
            : 'Gagal memuat status verifikasi wajah. Silakan coba lagi.',
        );
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, [hasEmployee, isOnline]);

  const handleOpenCamera = async () => {
    if (openingCamera) return;
    stopCamera();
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
    setOpeningCamera(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (!mountedRef.current) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }
      for (const track of stream.getTracks()) {
        track.onended = () => {
          if (streamRef.current !== stream) return;
          stopCamera();
          if (mountedRef.current) {
            setActionError('Kamera diputus oleh sistem. Ketuk buka kamera untuk mencoba lagi.');
          }
        };
      }
      streamRef.current = stream;
      setCameraActive(true);
    } catch {
      if (!mountedRef.current) return;
      setActionError(
        'Izin kamera belum aktif. Izinkan akses kamera pada browser untuk mendaftarkan wajah.',
      );
    } finally {
      if (mountedRef.current) {
        setOpeningCamera(false);
      }
    }
  };

  const handleScanAndEnroll = async () => {
    if (!videoRef.current || scanning) return;
    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;
    setScanning(true);
    setActionError(null);
    setActionSuccess(null);
    setProgressMsg('Menyiapkan pemindaian wajah…');
    try {
      const captured = await verifyAndExtractFaceFromVideo(
        videoRef.current,
        setProgressMsg,
        controller.signal,
      );
      if (!mountedRef.current || controller.signal.aborted) return;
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
      if (!mountedRef.current || (err instanceof Error && err.name === 'AbortError')) return;
      setActionError(
        err instanceof Error ? err.message : 'Gagal mendaftarkan wajah. Silakan coba lagi.',
      );
    } finally {
      if (scanAbortRef.current === controller) {
        scanAbortRef.current = null;
      }
      if (mountedRef.current) {
        setScanning(false);
        setProgressMsg(null);
      }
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
  const isInitialError = hasEmployee && isOnline && !loadingStatus && status === null && statusError !== null;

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
                : isInitialError
                  ? 'status-dot status-dot--err'
                  : status?.enrolled
                    ? 'status-dot status-dot--ok'
                    : 'status-dot status-dot--warn'
            }
            aria-hidden="true"
          />
          {isInitialPending
            ? 'Memeriksa…'
            : isInitialError
              ? 'Gagal memuat'
              : status?.enrolled
                ? `Terdaftar (${status.enrolledAt ? formatReadableDateId(status.enrolledAt.slice(0, 10)) : 'Aktif'})`
                : 'Belum terdaftar'}
        </span>
      </div>

      <p className="card__desc">
        {isInitialPending
          ? 'Memuat status verifikasi wajah Anda…'
          : isInitialError
            ? 'Status verifikasi wajah belum dapat dimuat dari server.'
            : status?.enrolled
              ? 'Aktif untuk verifikasi otomatis saat Absen Masuk maupun Absen Pulang.'
              : 'Daftarkan wajah sekali agar absen lebih cepat tanpa unggah selfie manual.'}
      </p>

      {statusError ? (
        <div className="banner banner--warn attendance__spacer" role="alert">
          <span>{statusError}</span>
          <button
            type="button"
            className="btn btn--secondary btn--compact"
            disabled={loadingStatus}
            onClick={() => void reloadStatus()}
          >
            {loadingStatus ? 'Memuat…' : 'Coba Lagi'}
          </button>
        </div>
      ) : null}

      {!isOnline ? (
        <p className="card__eyebrow">
          Pendaftaran wajah hanya dapat dilakukan saat terhubung ke internet.
        </p>
      ) : isInitialPending || isInitialError ? null : (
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
                disabled={scanning || openingCamera}
                onClick={() => void handleOpenCamera()}
              >
                {openingCamera ? 'Membuka Kamera…' : 'Perbarui Wajah'}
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
              disabled={scanning || openingCamera}
              onClick={() => void handleOpenCamera()}
            >
              <IconFaceScan size={16} />
              {openingCamera ? 'Membuka Kamera…' : 'Daftarkan Wajah Sekarang'}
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
