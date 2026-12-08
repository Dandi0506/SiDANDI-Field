import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { generateSecureUuidV4 } from '../auth/deviceId.ts';
import {
  INITIAL_BIOMETRIC_EXTENSION_SLOT,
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
import {
  enqueueOfflineAttendance,
  isIndexedDbSupported,
  listOfflineAttendances,
  removeOfflineAttendance,
  updateOfflineAttendanceStatus,
} from '../storage/indexedDb.ts';
import type {
  AttendanceRecord,
  GpsStatus,
  OfflineAttendanceQueueItem,
} from '../types/attendance.ts';
import type { FieldAssignment } from '../types/field.ts';
import { StatusBadge } from './StatusBadge.tsx';

export interface AttendanceSectionProps {
  readonly assignment: FieldAssignment | null;
  readonly employeeId: number | null;
  readonly isOnline: boolean;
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
  note: 'Lokasi belum diambil (bersifat pendukung / advisory).',
};

const BYPASS_PRESETS = [
  'Kamera perangkat tidak tersedia / bermasalah',
  'Kondisi pencahayaan / lapangan tidak memungkinkan foto',
  'Jalur non-foto sementara (menunggu dukungan digital non-biometrik backend)',
] as const;

type ProofMode = 'photo' | 'bypass';

export function AttendanceSection({
  assignment,
  employeeId,
  isOnline,
}: AttendanceSectionProps) {
  const [records, setRecords] = useState<ReadonlyArray<AttendanceRecord>>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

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

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [unknownOutcomeEventId, setUnknownOutcomeEventId] = useState<string | null>(null);

  // Reserved extension point for future Face Recognition Biometric integration (Gates 1-5)
  const biometricSlot = INITIAL_BIOMETRIC_EXTENSION_SLOT;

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
        const items = await fetchAttendances({
          assignmentId: assignment.id,
          employeeId,
        });
        if (active) {
          setRecords(items);
          setLoadError(null);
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
  }, [assignment, employeeId]);

  const handleReadGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGps({
        status: 'unavailable',
        lat: null,
        lng: null,
        accuracyM: null,
        note: 'Perangkat/browser tidak mendukung geolocation. Absensi tetap dapat dilanjutkan.',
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
              ? `Akurasi ±${accuracy} m (sinyal pendukung, tidak memblokir absensi).`
              : 'Koordinat diperoleh (sinyal pendukung).',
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
            ? 'Izin lokasi ditolak. Absensi tetap dapat dilanjutkan tanpa GPS.'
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
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(
        'Kamera tidak tersedia pada browser ini. Anda dapat langsung menggunakan jalur Tanpa Foto (Bypass Alasan).',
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
          ? 'Izin kamera ditolak. Anda dapat menggunakan jalur Tanpa Foto (Bypass Alasan).'
          : 'Kamera gagal dibuka. Anda dapat menggunakan jalur Tanpa Foto (Bypass Alasan).',
      );
    }
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Stream kamera belum siap. Coba lagi sebentar.');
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

  const handleSubmit = async (retryEventId?: string) => {
    if (!nextAction || submitting) return;

    setSubmitError(null);
    setSubmitSuccess(null);

    const trimmedReason = bypassReason.trim();
    if (isOnline && proofMode === 'photo' && !capturedPhotoDataUrl) {
      setSubmitError('Ambil foto selfie terlebih dahulu, atau pilih jalur Tanpa Foto (Bypass Alasan).');
      return;
    }
    if ((proofMode === 'bypass' || !isOnline) && !trimmedReason) {
      setSubmitError('Isi alasan terlebih dahulu sebelum mencatat absensi tanpa foto.');
      return;
    }

    const clientEventId = retryEventId ?? generateSecureUuidV4();
    const clientTimestamp = new Date().toISOString();

    if (!isOnline) {
      if (!isIndexedDbSupported()) {
        setSubmitError(
          'Browser tidak mendukung IndexedDB untuk antrean offline. Gunakan jalur absensi tradisional melalui Supervisor.',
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
          `${nextActionLabel} disimpan ke antrean offline lokal (status: Menunggu Sinkronisasi — belum terverifikasi server).`,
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
      if (proofMode === 'photo' && capturedPhotoDataUrl) {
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
      });

      setCapturedPhotoDataUrl(null);
      const distanceNote =
        result.record?.distance_from_site_m !== null &&
        result.record?.distance_from_site_m !== undefined
          ? ` (jarak lokasi: ${result.record.distance_from_site_m} m)`
          : '';
      setSubmitSuccess(
        result.status === 'duplicate'
          ? `${nextActionLabel} sudah tercatat sebelumnya (idempotent, tidak ada duplikasi).`
          : `${nextActionLabel} berhasil dicatat oleh server${distanceNote}.`,
      );
      await refreshAttendances();
    } catch (err) {
      if (err instanceof ApiClientError && err.isNetworkError) {
        setUnknownOutcomeEventId(clientEventId);
        setSubmitError(
          'Koneksi terputus saat mengirim absensi. Hasil di server belum diketahui — periksa status absensi terlebih dahulu sebelum mengirim ulang dengan ID yang sama.',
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
          retryableCount += 1;
          await updateOfflineAttendanceStatus(
            r.clientEventId,
            'pending_sync',
            formattedError,
          );
        } else {
          failedCount += 1;
          await updateOfflineAttendanceStatus(
            r.clientEventId,
            disposition,
            formattedError,
          );
        }
      }

      await loadOfflineQueue();
      await refreshAttendances();
      if (failedCount === 0 && retryableCount === 0) {
        setSyncMessage(`Sinkronisasi selesai: ${appliedCount} catatan diterima server.`);
      } else {
        const notes: string[] = [`${appliedCount} diterima`];
        if (retryableCount > 0) notes.push(`${retryableCount} menunggu coba ulang`);
        if (failedCount > 0) notes.push(`${failedCount} perlu perhatian`);
        setSyncMessage(`Sinkronisasi parsial: ${notes.join(', ')}.`);
      }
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
            <p className="card__eyebrow">Absensi Lapangan ({summary.workDate || '—'})</p>
            <h2 id="attendance-overview-heading" className="card__title">
              Status Absensi Hari Ini
            </h2>
          </div>
          <StatusBadge label={statusBadge.label} tone={statusBadge.tone} />
        </div>

        <ul className="kv-list">
          <li className="kv-row">
            <span className="kv-row__label">Check-In</span>
            <span className="kv-row__value mono">
              {formatTimeInProjectTz(summary.todayCheckIn?.client_timestamp, tz)}
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Check-Out</span>
            <span className="kv-row__value mono">
              {formatTimeInProjectTz(summary.todayCheckOut?.client_timestamp, tz)}
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Status Koneksi</span>
            <span className="kv-row__value">{isOnline ? 'Online' : 'Offline'}</span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Antrean Offline Lokal</span>
            <span className="kv-row__value mono">
              {offlineQueue.length > 0
                ? `${pendingQueue.length} pending, ${attentionQueue.length} perlu perhatian`
                : '0 (tersinkron)'}
            </span>
          </li>
          <li className="kv-row">
            <span className="kv-row__label">Lokasi GPS (Advisory)</span>
            <span className="kv-row__value">{formatGpsStatusLabel(gps.status)}</span>
          </li>
        </ul>

        <p className="attendance__hint">{gps.note}</p>

        <div className="action-grid">
          <button
            type="button"
            className="btn btn--secondary"
            disabled={gpsLoading}
            onClick={handleReadGps}
          >
            {gpsLoading ? 'Mengambil GPS…' : 'Perbarui Lokasi GPS'}
          </button>
          <button
            type="button"
            className="btn btn--secondary"
            disabled={loading}
            onClick={() => void refreshAttendances()}
          >
            {loading ? 'Memuat…' : 'Muat Ulang Status'}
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
            <p className="card__desc">
              {pendingQueue.length > 0
                ? 'Catatan pending belum berstatus terverifikasi server hingga sinkronisasi berhasil.'
                : 'Semua catatan tersisa gagal disinkronkan (konflik/ditolak) dan tidak dikirim ulang otomatis.'}
            </p>
            {attentionQueue.length > 0 ? (
              <ul className="assignment-list attendance__spacer">
                {attentionQueue.map((item) => {
                  const guidance = formatOfflineQueueErrorGuidance(item.lastError);
                  return (
                    <li key={item.clientEventId} className="assignment-item">
                      <div className="assignment-item__head">
                        <div>
                          <span className="assignment-item__code mono">
                            {item.attendanceType === 'check_in' ? 'Check-In' : 'Check-Out'} •{' '}
                            {formatTimeInProjectTz(item.clientTimestamp, tz)}
                          </span>
                        </div>
                        <StatusBadge
                          label={item.localStatus === 'sync_conflict' ? 'Konflik' : 'Ditolak'}
                          tone="err"
                        />
                      </div>
                      <p className="attendance__hint" role="alert">
                        {item.lastError || 'Gagal disinkronkan oleh server.'}
                      </p>
                      {guidance ? (
                        <p className="attendance__hint">{guidance}</p>
                      ) : null}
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
            <div className="attendance__mode-tabs" role="tablist" aria-label="Metode bukti absensi">
              <button
                type="button"
                role="tab"
                aria-selected={proofMode === 'photo'}
                className={`attendance__tab ${proofMode === 'photo' ? 'attendance__tab--active' : ''}`}
                disabled={!isOnline}
                onClick={() => setProofMode('photo')}
              >
                Foto Selfie
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={proofMode === 'bypass'}
                className={`attendance__tab ${proofMode === 'bypass' ? 'attendance__tab--active' : ''}`}
                onClick={() => {
                  stopCamera();
                  setProofMode('bypass');
                }}
              >
                Tanpa Foto (Alasan)
              </button>
            </div>

            {isOnline && proofMode === 'photo' ? (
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
                    Buka Kamera Depan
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
                  <span className="kv-row__label">Alasan Tanpa Foto (Kontrak API Saat Ini)</span>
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
                  Jalur ini tidak diberi label verifikasi biometrik. Jika perangkat tidak memungkinkan
                  pencatatan digital, gunakan jalur absensi tradisional melalui Supervisor.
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
                disabled={submitting}
                onClick={() => void handleSubmit()}
              >
                {submitting
                  ? `Memproses ${nextActionLabel}…`
                  : isOnline
                    ? `Catat ${nextActionLabel}`
                    : `Simpan ${nextActionLabel} Offline (Pending)`}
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

        <p className="attendance__hint">
          Verifikasi Wajah Biometrik: <strong>{biometricSlot.enrollmentState === 'not_implemented' ? 'Belum diaktifkan' : biometricSlot.enrollmentState}</strong> (slot siap diperluas pada fase berikutnya).
        </p>
      </section>

      <section className="card" aria-labelledby="attendance-history-heading">
        <div className="card__head-row">
          <div>
            <p className="card__eyebrow">Riwayat Proyek Aktif</p>
            <h2 id="attendance-history-heading" className="card__title">
              Riwayat Absensi
            </h2>
          </div>
          <StatusBadge label={`${historyRows.length} hari`} tone="info" />
        </div>

        {loading && historyRows.length === 0 ? (
          <p className="card__desc" role="status">
            Memuat riwayat absensi dari server…
          </p>
        ) : historyRows.length === 0 ? (
          <div className="empty-state" role="status">
            <p className="empty-state__title">Belum Ada Riwayat Absensi</p>
            <p className="empty-state__desc">
              Catatan Check-In dan Check-Out Anda pada proyek aktif akan tampil di sini setelah dikonfirmasi server.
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
