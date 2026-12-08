import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { generateSecureUuidV4 } from '../auth/deviceId.ts';
import {
  classifyOfflineSyncOutcome,
  deriveTodayAttendanceSummary,
  filterPendingOfflineQueue,
  formatDerivedWarningLabel,
  formatGpsStatusLabel,
  formatReviewStatusLabel,
  formatTimeInProjectTz,
  formatVerificationFlagLabel,
  groupAttendanceHistoryByDate,
} from '../domain/attendanceState.ts';
import {
  formatOfflineQueueErrorGuidance,
  mapFieldErrorToUx,
} from '../domain/fieldErrors.ts';
import {
  fetchAttendances,
  submitAttendance,
  syncAttendanceBatch,
  uploadAttendancePhoto,
} from '../services/attendanceService.ts';
import { verifyAndExtractFaceFromVideo } from '../services/biometricFaceEngine.ts';
import { fetchBiometricStatus } from '../services/biometricService.ts';
import {
  enqueueOfflineAttendance,
  isIndexedDbSupported,
  listOfflineAttendances,
  removeOfflineAttendance,
  updateOfflineAttendanceStatus,
} from '../storage/indexedDb.ts';
import type {
  AttendanceRecord,
  BiometricStatusSnapshot,
  GpsStatus,
  OfflineAttendanceQueueItem,
} from '../types/attendance.ts';
import type { FieldAssignment } from '../types/field.ts';
import { StatusBadge } from './StatusBadge.tsx';

export interface AttendanceSectionProps {
  readonly assignment: FieldAssignment | null;
  readonly employeeId: number | null;
  readonly isOnline: boolean;
  readonly onNavigateProfile?: () => void;
}

interface GpsReading {
  readonly status: GpsStatus;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly accuracyM: number | null;
  readonly note: string;
}

const INITIAL_GPS: GpsReading = {
  status: 'unavailable',
  lat: null,
  lng: null,
  accuracyM: null,
  note: 'Lokasi GPS belum diambil (opsional / pendukung).',
};

const BYPASS_PRESETS = [
  'Kamera perangkat tidak tersedia / bermasalah',
  'Kondisi pencahayaan / lapangan tidak memungkinkan foto',
  'Sinyal lemah — absen cepat tanpa foto',
] as const;

type ProofMode = 'biometric' | 'photo' | 'bypass';

export function AttendanceSection({
  assignment,
  employeeId,
  isOnline,
  onNavigateProfile,
}: AttendanceSectionProps) {
  const [records, setRecords] = useState<ReadonlyArray<AttendanceRecord>>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [biometricStatus, setBiometricStatus] = useState<BiometricStatusSnapshot | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<ReadonlyArray<OfflineAttendanceQueueItem>>([]);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const [gps, setGps] = useState<GpsReading>(INITIAL_GPS);
  const [gpsLoading, setGpsLoading] = useState<boolean>(false);

  const [proofMode, setProofMode] = useState<ProofMode>('photo');
  const [bypassReason, setBypassReason] = useState<string>(BYPASS_PRESETS[0]);

  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedPhotoDataUrl, setCapturedPhotoDataUrl] = useState<string | null>(null);

  const [biometricScanning, setBiometricScanning] = useState<boolean>(false);
  const [biometricProgress, setBiometricProgress] = useState<string | null>(null);
  const [verifiedDescriptor, setVerifiedDescriptor] = useState<ReadonlyArray<number> | null>(null);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [unknownOutcomeEventId, setUnknownOutcomeEventId] = useState<string | null>(null);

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

  const loadOfflineQueue = useCallback(async () => {
    if (!assignment || !employeeId || !isIndexedDbSupported()) {
      setOfflineQueue([]);
      return;
    }
    try {
      const items = await listOfflineAttendances(employeeId, assignment.id);
      setOfflineQueue(items);
    } catch {
      setOfflineQueue([]);
    }
  }, [assignment, employeeId]);

  const refreshAttendances = useCallback(async () => {
    if (!assignment || !employeeId) {
      setRecords([]);
      setLoadError(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const items = await fetchAttendances({
        assignmentId: assignment.id,
        employeeId,
      });
      setRecords(items);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setLoadError(err.message);
      } else {
        setLoadError('Gagal memuat riwayat absensi dari server.');
      }
    } finally {
      setLoading(false);
    }
  }, [assignment, employeeId]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!assignment || !employeeId) return;
      try {
        const [items, bioSnap] = await Promise.all([
          fetchAttendances({ assignmentId: assignment.id, employeeId }),
          isOnline ? fetchBiometricStatus().catch(() => null) : Promise.resolve(null),
        ]);
        if (active) {
          setRecords(items);
          setLoadError(null);
          setBiometricStatus(bioSnap);
          if (bioSnap?.enrolled && isOnline) {
            setProofMode('biometric');
          }
        }
      } catch (err) {
        if (active) {
          setLoadError(
            err instanceof ApiClientError
              ? err.message
              : 'Gagal memuat riwayat absensi dari server.',
          );
        }
      }
      if (isIndexedDbSupported()) {
        try {
          const queued = await listOfflineAttendances(employeeId, assignment.id);
          if (active) setOfflineQueue(queued);
        } catch {
          if (active) setOfflineQueue([]);
        }
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [assignment, employeeId, isOnline]);

  const handleReadGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGps({
        status: 'unavailable',
        lat: null,
        lng: null,
        accuracyM: null,
        note: 'Perangkat tidak mendukung lokasi GPS. Absensi tetap dapat dilanjutkan.',
      });
      return;
    }

    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const accuracy = Number.isFinite(position.coords.accuracy)
          ? Math.round(position.coords.accuracy)
          : null;
        const status: GpsStatus = accuracy !== null && accuracy > 150 ? 'low_accuracy' : 'ok';
        setGps({
          status,
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyM: accuracy,
          note:
            accuracy !== null
              ? `Akurasi lokasi ±${accuracy} m.`
              : 'Koordinat lokasi diperoleh.',
        });
        setGpsLoading(false);
      },
      (geoErr) => {
        const denied = geoErr.code === geoErr.PERMISSION_DENIED;
        setGps({
          status: denied ? 'denied' : 'unavailable',
          lat: null,
          lng: null,
          accuracyM: null,
          note: denied
            ? 'Izin lokasi ditolak. Absensi tetap dapat dilanjutkan.'
            : 'Lokasi belum dapat diperoleh. Absensi tetap dapat dilanjutkan.',
        });
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  };

  const handleOpenCamera = async () => {
    setCameraError(null);
    setCapturedPhotoDataUrl(null);
    setVerifiedDescriptor(null);
    setBiometricProgress(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(
        'Kamera tidak tersedia pada browser ini. Gunakan mode Tanpa Foto bila mendesak.',
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      const denied = err instanceof Error && err.name === 'NotAllowedError';
      setCameraError(
        denied
          ? 'Izin kamera ditolak. Aktifkan izin kamera atau gunakan mode Tanpa Foto.'
          : 'Kamera gagal dibuka. Gunakan mode Tanpa Foto bila kamera bermasalah.',
      );
    }
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Kamera belum siap. Coba lagi sebentar.');
      return;
    }
    const maxWidth = 640;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setCameraError('Gagal memproses gambar kamera.');
      return;
    }
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    setCapturedPhotoDataUrl(dataUrl);
    stopCamera();
  };

  const handleScanBiometric = async () => {
    const video = videoRef.current;
    if (!video || biometricScanning) return;
    setBiometricScanning(true);
    setCameraError(null);
    setBiometricProgress('Mempersiapkan pemindaian wajah…');
    try {
      const captured = await verifyAndExtractFaceFromVideo(video, setBiometricProgress);
      setVerifiedDescriptor(captured.descriptor);
      setCapturedPhotoDataUrl(captured.photoDataUrl);
      stopCamera();
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? err.message
          : 'Gagal memverifikasi wajah. Coba ulang atau gunakan Foto Selfie.',
      );
    } finally {
      setBiometricScanning(false);
      setBiometricProgress(null);
    }
  };

  if (!assignment || !employeeId) {
    return (
      <section className="card" aria-labelledby="attendance-empty-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Absensi Lapangan</p>
            <h2 id="attendance-empty-heading" className="card__title">
              Pilih Proyek Aktif Terlebih Dahulu
            </h2>
          </div>
          <StatusBadge label="Menunggu Konteks" tone="warn" />
        </div>
        <p className="card__desc">
          Absensi lapangan hanya dapat dicatat pada penugasan proyek aktif milik akun Anda.
        </p>
      </section>
    );
  }

  const summary = deriveTodayAttendanceSummary(records, assignment);
  const historyRows = groupAttendanceHistoryByDate(records);
  const tz = assignment.project_timezone || 'Asia/Jakarta';
  const nextAction = summary.allowedNextAction;
  const nextActionLabel = nextAction === 'check_out' ? 'Check-Out' : 'Check-In';
  const effectiveOnlineMode: ProofMode = isOnline ? proofMode : 'bypass';

  const handleSubmit = async (retryEventId?: string) => {
    if (!nextAction || submitting) return;

    setSubmitError(null);
    setSubmitSuccess(null);

    const trimmedReason = bypassReason.trim();
    if (effectiveOnlineMode === 'biometric' && !verifiedDescriptor) {
      setSubmitError('Lakukan pemindaian wajah terlebih dahulu sebelum mencatat absensi.');
      return;
    }
    if (effectiveOnlineMode === 'photo' && !capturedPhotoDataUrl) {
      setSubmitError('Ambil foto selfie terlebih dahulu, atau pilih metode Tanpa Foto.');
      return;
    }
    if (effectiveOnlineMode === 'bypass' && !trimmedReason) {
      setSubmitError('Pilih alasan terlebih dahulu sebelum mencatat absensi tanpa foto.');
      return;
    }

    const clientEventId = retryEventId ?? generateSecureUuidV4();
    const clientTimestamp = new Date().toISOString();

    if (!isOnline) {
      if (!isIndexedDbSupported()) {
        setSubmitError(
          'Browser tidak mendukung penyimpanan lokal (IndexedDB) untuk antrean offline.',
        );
        return;
      }
      setSubmitting(true);
      try {
        const queued: OfflineAttendanceQueueItem = {
          clientEventId,
          assignmentId: assignment.id,
          companyId: assignment.company_id,
          employeeId,
          attendanceType: nextAction,
          clientTimestamp,
          lat: gps.lat,
          lng: gps.lng,
          accuracyM: gps.accuracyM,
          gpsStatus: gps.status,
          photoBypassReason: `Offline: ${trimmedReason}`.slice(0, 300),
          localStatus: 'pending_sync',
          lastError: null,
          createdAt: clientTimestamp,
        };
        await enqueueOfflineAttendance(queued);
        await loadOfflineQueue();
        setSubmitSuccess(
          `${nextActionLabel} disimpan ke antrean offline lokal (Menunggu Sinkronisasi saat koneksi kembali).`,
        );
      } catch {
        setSubmitError('Gagal menyimpan antrean offline di perangkat.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    setUnknownOutcomeEventId(null);
    try {
      let mediaId: string | null = null;
      if (
        (effectiveOnlineMode === 'photo' || effectiveOnlineMode === 'biometric') &&
        capturedPhotoDataUrl
      ) {
        const uploaded = await uploadAttendancePhoto({
          companyId: assignment.company_id,
          dataBase64: capturedPhotoDataUrl,
        });
        mediaId = uploaded.id;
      }

      const result = await submitAttendance({
        clientEventId,
        assignmentId: assignment.id,
        attendanceType: nextAction,
        clientTimestamp,
        lat: gps.lat,
        lng: gps.lng,
        accuracyM: gps.accuracyM,
        gpsStatus: gps.status,
        mediaId,
        ...(mediaId ? {} : { photoBypassReason: trimmedReason }),
        ...(effectiveOnlineMode === 'biometric' && verifiedDescriptor
          ? { faceDescriptor: verifiedDescriptor, livenessPassed: true }
          : {}),
      });

      setCapturedPhotoDataUrl(null);
      setVerifiedDescriptor(null);
      const distanceNote =
        result.record?.distance_from_site_m !== null &&
        result.record?.distance_from_site_m !== undefined
          ? ` • jarak ${result.record.distance_from_site_m} m`
          : '';
      const bioNote =
        result.record?.attendance_method === 'biometric' ? ' (Wajah Terverifikasi)' : '';
      setSubmitSuccess(
        result.status === 'duplicate'
          ? `${nextActionLabel} sudah tercatat sebelumnya (idempotent).`
          : `${nextActionLabel} berhasil dicatat${bioNote}${distanceNote}.`,
      );
      await refreshAttendances();
    } catch (err) {
      if (err instanceof ApiClientError && err.isNetworkError) {
        setUnknownOutcomeEventId(clientEventId);
        setSubmitError(
          'Koneksi terputus saat mengirim absensi. Periksa status server sebelum mengirim ulang dengan ID yang sama.',
        );
      } else if (err instanceof ApiClientError) {
        const ux = mapFieldErrorToUx({
          status: err.status,
          code: err.code,
          fallbackMessage: err.message,
        });
        setSubmitError(`${ux.title}: ${ux.message} ${ux.guidance}`);
      } else {
        setSubmitError('Terjadi kesalahan saat mencatat absensi.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncOfflineQueue = async () => {
    const pendingItems = filterPendingOfflineQueue(offlineQueue);
    if (!isOnline || syncing || pendingItems.length === 0) return;
    setSyncing(true);
    setSyncMessage(null);
    try {
      const results = await syncAttendanceBatch(pendingItems);
      let appliedCount = 0;
      let retryableCount = 0;
      let failedCount = 0;

      for (const r of results) {
        const disposition = classifyOfflineSyncOutcome(r);
        const formattedError = r.error
          ? r.code && r.code !== 'UNKNOWN'
            ? `${r.code}: ${r.error}`
            : r.error
          : r.code;
        if (disposition === 'remove') {
          await removeOfflineAttendance(r.clientEventId);
          appliedCount += 1;
        } else if (disposition === 'pending_sync') {
          await updateOfflineAttendanceStatus(r.clientEventId, 'pending_sync', formattedError);
          retryableCount += 1;
        } else {
          await updateOfflineAttendanceStatus(r.clientEventId, disposition, formattedError);
          failedCount += 1;
        }
      }

      await loadOfflineQueue();
      if (appliedCount > 0) {
        await refreshAttendances();
      }
      setSyncMessage(
        `Sinkronisasi selesai: ${appliedCount} diterima, ${retryableCount} menunggu ulang, ${failedCount} ditolak/konflik.`,
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        const ux = mapFieldErrorToUx({
          status: err.status,
          code: err.code,
          fallbackMessage: err.message,
        });
        setSyncMessage(`Sinkronisasi gagal (${ux.title}): ${ux.message} ${ux.guidance}`);
      } else {
        setSyncMessage('Sinkronisasi antrean offline gagal.');
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleRemoveOfflineItem = async (clientEventId: string) => {
    try {
      await removeOfflineAttendance(clientEventId);
      await loadOfflineQueue();
    } catch {
      setSyncMessage('Gagal menghapus catatan antrean offline dari perangkat.');
    }
  };

  const pendingQueue = filterPendingOfflineQueue(offlineQueue);
  const attentionQueue = offlineQueue.filter((item) => item.localStatus !== 'pending_sync');

  const statusBadge =
    summary.state === 'checked_out'
      ? { label: 'Selesai Hari Ini', tone: 'ok' as const }
      : summary.state === 'checked_in'
        ? { label: 'Sudah Check-In', tone: 'info' as const }
        : { label: 'Belum Check-In', tone: 'warn' as const };

  return (
    <div className="page-stack">
      <section className="card" aria-labelledby="attendance-overview-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Absensi ({summary.workDate || '—'})</p>
            <h2 id="attendance-overview-heading" className="card__title">
              {nextAction ? `Catat ${nextActionLabel}` : 'Absensi Hari Ini Selesai'}
            </h2>
          </div>
          <StatusBadge label={statusBadge.label} tone={statusBadge.tone} />
        </div>

        <div className="today-kpi-grid">
          <div className="today-kpi">
            <span className="today-kpi__label">Masuk</span>
            <strong className="today-kpi__value mono">
              {formatTimeInProjectTz(summary.todayCheckIn?.client_timestamp, tz)}
            </strong>
          </div>
          <div className="today-kpi">
            <span className="today-kpi__label">Pulang</span>
            <strong className="today-kpi__value mono">
              {formatTimeInProjectTz(summary.todayCheckOut?.client_timestamp, tz)}
            </strong>
          </div>
        </div>

        <div className="gps-strip">
          <div className="gps-strip__info">
            <span className="gps-strip__label">{formatGpsStatusLabel(gps.status)}</span>
            <span className="attendance__hint">{gps.note}</span>
          </div>
          <button
            type="button"
            className="btn btn--secondary"
            disabled={gpsLoading}
            onClick={handleReadGps}
          >
            {gpsLoading ? 'Mengambil…' : 'Ambil GPS'}
          </button>
        </div>

        {loadError ? (
          <div className="banner banner--warn attendance__spacer" role="alert">
            <span>{loadError}</span>
          </div>
        ) : null}

        {offlineQueue.length > 0 ? (
          <div className="attendance__queue-box" role="status">
            <div className="card__head-row">
              <strong>Antrean Offline ({offlineQueue.length})</strong>
              <StatusBadge
                label={pendingQueue.length > 0 ? 'Pending Sync' : 'Perlu Perhatian'}
                tone={pendingQueue.length > 0 ? 'warn' : 'err'}
              />
            </div>
            {attentionQueue.length > 0 ? (
              <ul className="assignment-list attendance__spacer">
                {attentionQueue.map((item) => {
                  const guidance = formatOfflineQueueErrorGuidance(item.lastError);
                  return (
                    <li key={item.clientEventId} className="assignment-item">
                      <div className="assignment-item__head">
                        <span className="assignment-item__code mono">
                          {item.attendanceType === 'check_in' ? 'Check-In' : 'Check-Out'} •{' '}
                          {formatTimeInProjectTz(item.clientTimestamp, tz)}
                        </span>
                        <StatusBadge
                          label={item.localStatus === 'sync_conflict' ? 'Konflik' : 'Ditolak'}
                          tone="err"
                        />
                      </div>
                      <p className="attendance__hint" role="alert">
                        {item.lastError || 'Gagal disinkronkan oleh server.'}
                      </p>
                      {guidance ? <p className="attendance__hint">{guidance}</p> : null}
                      <div className="card__footer">
                        <button
                          type="button"
                          className="btn btn--secondary"
                          disabled={syncing}
                          onClick={() => void handleRemoveOfflineItem(item.clientEventId)}
                        >
                          Hapus dari Antrean
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            <div className="card__footer">
              <button
                type="button"
                className="btn btn--primary btn--block"
                disabled={!isOnline || syncing || pendingQueue.length === 0}
                onClick={() => void handleSyncOfflineQueue()}
              >
                {syncing
                  ? 'Menyinkronkan…'
                  : pendingQueue.length > 0
                    ? `Sinkronkan Antrean Pending (${pendingQueue.length})`
                    : 'Tidak Ada Antrean Pending'}
              </button>
            </div>
          </div>
        ) : null}

        {syncMessage ? (
          <div className="banner banner--info attendance__spacer" role="status">
            <span>{syncMessage}</span>
          </div>
        ) : null}

        {nextAction ? (
          <div className="attendance__action-panel">
            <div
              className="attendance__mode-tabs attendance__mode-tabs--3"
              role="tablist"
              aria-label="Metode bukti absensi"
            >
              <button
                type="button"
                role="tab"
                aria-selected={effectiveOnlineMode === 'biometric'}
                className={`attendance__tab ${effectiveOnlineMode === 'biometric' ? 'attendance__tab--active' : ''}`}
                disabled={!isOnline}
                onClick={() => {
                  stopCamera();
                  setCapturedPhotoDataUrl(null);
                  setVerifiedDescriptor(null);
                  setProofMode('biometric');
                }}
              >
                Wajah Biometrik
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveOnlineMode === 'photo'}
                className={`attendance__tab ${effectiveOnlineMode === 'photo' ? 'attendance__tab--active' : ''}`}
                disabled={!isOnline}
                onClick={() => {
                  stopCamera();
                  setVerifiedDescriptor(null);
                  setProofMode('photo');
                }}
              >
                Foto Selfie
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={effectiveOnlineMode === 'bypass'}
                className={`attendance__tab ${effectiveOnlineMode === 'bypass' ? 'attendance__tab--active' : ''}`}
                onClick={() => {
                  stopCamera();
                  setVerifiedDescriptor(null);
                  setProofMode('bypass');
                }}
              >
                Tanpa Foto
              </button>
            </div>

            {effectiveOnlineMode === 'biometric' ? (
              <div className="attendance__camera-box">
                {!biometricStatus?.enrolled ? (
                  <div className="attendance__bypass-box">
                    <p className="attendance__hint">
                      Wajah Anda belum terdaftar. Daftarkan wajah sekali di Profil untuk memakai mode
                      verifikasi biometrik, atau pakai tab <b>Foto Selfie</b> sementara.
                    </p>
                    {onNavigateProfile ? (
                      <button
                        type="button"
                        className="btn btn--secondary btn--block"
                        onClick={onNavigateProfile}
                      >
                        Daftarkan Wajah di Profil →
                      </button>
                    ) : null}
                  </div>
                ) : cameraActive ? (
                  <>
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
                    {biometricProgress ? (
                      <div className="banner banner--info" role="status">
                        <span>{biometricProgress}</span>
                      </div>
                    ) : (
                      <p className="attendance__hint">
                        Arahkan wajah ke bingkai oval, lalu tekan Pindai & kedipkan mata perlahan.
                      </p>
                    )}
                    <div className="action-grid">
                      <button
                        type="button"
                        className="btn btn--primary"
                        disabled={biometricScanning}
                        onClick={() => void handleScanBiometric()}
                      >
                        {biometricScanning ? 'Memverifikasi…' : 'Pindai Wajah'}
                      </button>
                      <button
                        type="button"
                        className="btn btn--secondary"
                        disabled={biometricScanning}
                        onClick={stopCamera}
                      >
                        Tutup Kamera
                      </button>
                    </div>
                  </>
                ) : verifiedDescriptor && capturedPhotoDataUrl ? (
                  <>
                    <div className="attendance__viewport">
                      <img
                        src={capturedPhotoDataUrl}
                        alt="Wajah terverifikasi untuk absensi"
                        className="attendance__preview-img"
                      />
                    </div>
                    <div className="banner banner--info" role="status">
                      <span>Wajah aktif berhasil dipindai. Tekan tombol di bawah untuk mencatat absen.</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn--secondary btn--block"
                      onClick={() => void handleOpenCamera()}
                    >
                      Pindai Ulang Wajah
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn--secondary btn--block"
                    onClick={() => void handleOpenCamera()}
                  >
                    Buka Kamera Verifikasi Wajah
                  </button>
                )}

                {cameraError ? (
                  <div className="banner banner--warn" role="alert">
                    <span>{cameraError}</span>
                  </div>
                ) : null}
              </div>
            ) : effectiveOnlineMode === 'photo' ? (
              <div className="attendance__camera-box">
                {cameraActive ? (
                  <>
                    <div className="attendance__viewport">
                      <video
                        ref={videoRef}
                        className="attendance__video"
                        autoPlay
                        playsInline
                        muted
                      />
                    </div>
                    <div className="action-grid">
                      <button
                        type="button"
                        className="btn btn--primary"
                        onClick={handleCapturePhoto}
                      >
                        Ambil Foto
                      </button>
                      <button
                        type="button"
                        className="btn btn--secondary"
                        onClick={stopCamera}
                      >
                        Tutup Kamera
                      </button>
                    </div>
                  </>
                ) : capturedPhotoDataUrl ? (
                  <>
                    <div className="attendance__viewport">
                      <img
                        src={capturedPhotoDataUrl}
                        alt="Pratinjau foto absensi"
                        className="attendance__preview-img"
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn--secondary btn--block"
                      onClick={() => void handleOpenCamera()}
                    >
                      Ambil Ulang Foto
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn--secondary btn--block"
                    onClick={() => void handleOpenCamera()}
                  >
                    Buka Kamera Selfie
                  </button>
                )}

                {cameraError ? (
                  <div className="banner banner--warn" role="alert">
                    <span>{cameraError}</span>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="attendance__bypass-box">
                <label className="attendance__field">
                  <span className="kv-row__label">Alasan Tanpa Foto</span>
                  <select
                    className="attendance__select"
                    value={bypassReason}
                    onChange={(event) => setBypassReason(event.target.value)}
                  >
                    {BYPASS_PRESETS.map((preset) => (
                      <option key={preset} value={preset}>
                        {preset}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="attendance__hint">
                  Absensi tetap tersimpan dan dapat ditinjau oleh Supervisor proyek.
                </p>
              </div>
            )}

            {submitError ? (
              <div className="banner banner--warn" role="alert">
                <span>{submitError}</span>
              </div>
            ) : null}

            {unknownOutcomeEventId ? (
              <div className="action-grid">
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={loading}
                  onClick={() => void refreshAttendances()}
                >
                  Periksa Status Server
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={submitting}
                  onClick={() => void handleSubmit(unknownOutcomeEventId)}
                >
                  Kirim Ulang (Idempotent)
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn--primary btn--block"
                disabled={
                  submitting ||
                  biometricScanning ||
                  (effectiveOnlineMode === 'biometric' && !verifiedDescriptor)
                }
                onClick={() => void handleSubmit()}
              >
                {submitting
                  ? `Memproses ${nextActionLabel}…`
                  : isOnline
                    ? `Catat ${nextActionLabel}`
                    : `Simpan ${nextActionLabel} Offline`}
              </button>
            )}

            {submitSuccess ? (
              <div className="banner banner--info" role="status">
                <span>{submitSuccess}</span>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="banner banner--info attendance__spacer" role="status">
            <span>Check-In dan Check-Out untuk hari kerja ini sudah lengkap tercatat di server.</span>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="attendance-history-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Riwayat Proyek Aktif</p>
            <h2 id="attendance-history-heading" className="card__title">
              Riwayat Absensi
            </h2>
          </div>
          <button
            type="button"
            className="btn btn--secondary"
            disabled={loading}
            onClick={() => void refreshAttendances()}
          >
            {loading ? 'Memuat…' : 'Muat Ulang'}
          </button>
        </div>

        {loading && historyRows.length === 0 ? (
          <p className="card__desc" role="status">
            Memuat riwayat absensi dari server…
          </p>
        ) : historyRows.length === 0 ? (
          <div className="empty-state" role="status">
            <p className="empty-state__title">Belum Ada Riwayat Absensi</p>
            <p className="empty-state__desc">
              Catatan Check-In dan Check-Out Anda pada proyek aktif akan tampil di sini.
            </p>
          </div>
        ) : (
          <ul className="assignment-list">
            {historyRows.slice(0, 14).map((row) => (
              <li key={row.workDate} className="assignment-item">
                <div className="assignment-item__head">
                  <div>
                    <span className="assignment-item__code mono">{row.workDate}</span>
                    <p className="assignment-item__title">
                      Masuk {formatTimeInProjectTz(row.checkIn?.client_timestamp, tz)} • Pulang{' '}
                      {formatTimeInProjectTz(row.checkOut?.client_timestamp, tz)}
                    </p>
                  </div>
                  <StatusBadge
                    label={row.checkOut ? 'Lengkap' : 'Check-In'}
                    tone={row.checkOut ? 'ok' : 'info'}
                  />
                </div>
                {row.distanceFromSiteM !== null || row.flags.length > 0 ? (
                  <p className="attendance__hint">
                    {row.distanceFromSiteM !== null ? `Jarak: ${row.distanceFromSiteM} m` : ''}
                    {row.distanceFromSiteM !== null && row.flags.length > 0 ? ' • ' : ''}
                    {row.flags.map(formatVerificationFlagLabel).join(', ')}
                  </p>
                ) : null}
                {formatReviewStatusLabel(row.reviewStatus) ? (
                  <p className="attendance__hint">
                    Status Review: <strong>{formatReviewStatusLabel(row.reviewStatus)}</strong>
                  </p>
                ) : null}
                {row.reviewReason ? (
                  <p
                    className="attendance__hint"
                    role={row.reviewStatus === 'rejected' ? 'alert' : undefined}
                  >
                    Alasan Review: {row.reviewReason}
                    {row.reviewedBy ? ` (oleh ${row.reviewedBy})` : ''}
                  </p>
                ) : null}
                {row.derivedWarnings.length > 0 ? (
                  <p className="attendance__hint" role="alert">
                    Peringatan: {row.derivedWarnings.map(formatDerivedWarningLabel).join(', ')}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
