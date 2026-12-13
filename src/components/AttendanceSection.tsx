import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '../api/httpClient.ts';
import { generateSecureUuidV4 } from '../auth/deviceId.ts';
import { tokenStore } from '../auth/tokenStore.ts';
import {
  type PendingAttendanceRetrySnapshot,
  classifyOfflineSyncOutcome,
  deriveTodayAttendanceSummary,
  evaluateOfflineDuplicateGuard,
  filterPendingOfflineQueue,
  formatDerivedWarningLabel,
  formatReadableDateId,
  formatReviewStatusLabel,
  formatTimeInProjectTz,
  formatTimezoneLabel,
  formatVerificationFlagLabel,
  groupAttendanceHistoryByDate,
} from '../domain/attendanceState.ts';
import {
  formatOfflineQueueErrorGuidance,
  mapFieldErrorToUx,
} from '../domain/fieldErrors.ts';
import {
  executeIdempotentAttendanceSubmit,
  fetchAttendances,
  syncAttendanceBatch,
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
import {
  OfflineSyncLockBusyError,
  broadcastOfflineQueueChanged,
  subscribeOfflineQueueChanged,
  withOfflineSyncLock,
} from '../offline/syncCoordinator.ts';
import type {
  AttendanceRecord,
  BiometricStatusSnapshot,
  GpsStatus,
  OfflineAttendanceQueueItem,
} from '../types/attendance.ts';
import type { FieldAssignment } from '../types/field.ts';
import { IconCamera, IconFaceScan, IconPin } from './FieldIcons.tsx';
import { AttendanceBodySkeleton } from './FieldSkeletons.tsx';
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
  note: 'Lokasi belum aktif',
};

const BYPASS_PRESETS = [
  'Kamera perangkat sedang bermasalah',
  'Kondisi pencahayaan atau lapangan tidak memungkinkan foto',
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
  const [initialLoaded, setInitialLoaded] = useState<boolean>(false);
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
  const [openingCamera, setOpeningCamera] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedPhotoDataUrl, setCapturedPhotoDataUrl] = useState<string | null>(null);

  const [biometricScanning, setBiometricScanning] = useState<boolean>(false);
  const [biometricProgress, setBiometricProgress] = useState<string | null>(null);
  const [verifiedDescriptor, setVerifiedDescriptor] = useState<ReadonlyArray<number> | null>(null);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);
  const [pendingRetry, setPendingRetry] = useState<PendingAttendanceRetrySnapshot | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef<boolean>(true);
  const scanAbortRef = useRef<AbortController | null>(null);
  const hasInitializedProofModeRef = useRef<boolean>(false);
  const autoGpsRequestedRef = useRef(false);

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

  const handleReadGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGps({
        status: 'unavailable',
        lat: null,
        lng: null,
        accuracyM: null,
        note: 'Lokasi tidak didukung perangkat',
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
          note: accuracy !== null ? `Lokasi ditemukan (±${accuracy} m)` : 'Lokasi ditemukan',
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
          note: denied ? 'Izin lokasi belum aktif' : 'Lokasi belum ditemukan',
        });
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  }, []);

  const activeUsername = (tokenStore.getSnapshot().user?.username ?? '').trim().toLowerCase();

  const loadOfflineQueue = useCallback(async () => {
    if (!assignment || !employeeId || !activeUsername || !isIndexedDbSupported()) {
      setOfflineQueue([]);
      return;
    }
    try {
      const items = await listOfflineAttendances(employeeId, assignment.id, activeUsername);
      setOfflineQueue(items);
    } catch {
      setOfflineQueue([]);
    }
  }, [assignment, employeeId, activeUsername]);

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
        setLoadError('Gagal memuat riwayat kehadiran.');
      }
    } finally {
      setLoading(false);
    }
  }, [assignment, employeeId]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!assignment || !employeeId) {
        if (active) setInitialLoaded(true);
        return;
      }
      if (isOnline) {
        try {
          const [items, bioSnap] = await Promise.all([
            fetchAttendances({ assignmentId: assignment.id, employeeId }),
            fetchBiometricStatus().catch(() => null),
          ]);
          if (active) {
            setRecords(items);
            setLoadError(null);
            setBiometricStatus(bioSnap);
            if (!hasInitializedProofModeRef.current) {
              hasInitializedProofModeRef.current = true;
              if (bioSnap?.enrolled) {
                setProofMode('biometric');
              }
            }
          }
        } catch (err) {
          if (active) {
            setLoadError(
              err instanceof ApiClientError ? err.message : 'Gagal memuat riwayat kehadiran.',
            );
          }
        }
      }
      if (isIndexedDbSupported() && activeUsername) {
        try {
          const queued = await listOfflineAttendances(employeeId, assignment.id, activeUsername);
          if (active) setOfflineQueue(queued);
        } catch {
          if (active) setOfflineQueue([]);
        }
      }
      if (active) {
        setInitialLoaded(true);
      }
    };
    void run();
    const unsubscribeQueue = subscribeOfflineQueueChanged(() => {
      if (active) {
        void loadOfflineQueue();
      }
    });
    return () => {
      active = false;
      unsubscribeQueue();
    };
  }, [assignment, employeeId, activeUsername, isOnline, loadOfflineQueue]);

  const handleOpenCamera = async () => {
    if (openingCamera) return;
    stopCamera();
    setCameraError(null);
    setCapturedPhotoDataUrl(null);
    setVerifiedDescriptor(null);
    setBiometricProgress(null);
    setPendingRetry(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(
        'Kamera tidak tersedia pada perangkat ini. Gunakan tab Tanpa Foto bila diperlukan.',
      );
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
            setCameraError('Kamera diputus oleh sistem. Ketuk buka kamera untuk mencoba lagi.');
          }
        };
      }
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        if (typeof videoRef.current.play === 'function') {
          void videoRef.current.play().catch(() => {});
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const denied = err instanceof Error && err.name === 'NotAllowedError';
      setCameraError(
        denied
          ? 'Izin kamera belum aktif. Izinkan akses kamera atau pilih Tanpa Foto.'
          : 'Kamera gagal dibuka. Gunakan tab Tanpa Foto bila kamera bermasalah.',
      );
    } finally {
      if (mountedRef.current) {
        setOpeningCamera(false);
      }
    }
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Kamera belum siap. Tunggu gambar tampil lalu coba lagi.');
      return;
    }
    const side = Math.min(video.videoWidth, video.videoHeight);
    const sx = Math.floor((video.videoWidth - side) / 2);
    const sy = Math.floor((video.videoHeight - side) / 2);
    const size = Math.max(1, Math.min(640, side));

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setCameraError('Gagal memproses foto dari kamera.');
      return;
    }
    // Selaraskan orientasi hasil jepretan dengan tampilan preview kamera depan (tidak terbalik setelah potret)
    ctx.translate(size, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, sx, sy, side, side, 0, 0, size, size);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    setCapturedPhotoDataUrl(dataUrl);
    stopCamera();
  };

  const handleScanBiometric = async () => {
    const video = videoRef.current;
    if (!video || biometricScanning) return;
    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;
    setBiometricScanning(true);
    setCameraError(null);
    setBiometricProgress('Menyiapkan pemindaian wajah…');
    try {
      const captured = await verifyAndExtractFaceFromVideo(
        video,
        setBiometricProgress,
        controller.signal,
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      setVerifiedDescriptor(captured.descriptor);
      setCapturedPhotoDataUrl(captured.photoDataUrl);
      stopCamera();
    } catch (err) {
      if (!mountedRef.current || (err instanceof Error && err.name === 'AbortError')) return;
      setCameraError(
        err instanceof Error
          ? err.message
          : 'Verifikasi wajah belum berhasil. Coba ulang atau gunakan Foto Selfie.',
      );
    } finally {
      if (scanAbortRef.current === controller) {
        scanAbortRef.current = null;
      }
      if (mountedRef.current) {
        setBiometricScanning(false);
        setBiometricProgress(null);
      }
    }
  };

  const summary =
    assignment && employeeId
      ? deriveTodayAttendanceSummary(records, assignment, new Date(), offlineQueue)
      : null;
  const nextAction = summary?.allowedNextAction ?? null;

  useEffect(() => {
    if (!initialLoaded || !nextAction || autoGpsRequestedRef.current) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    autoGpsRequestedRef.current = true;
    const timer = window.setTimeout(() => {
      handleReadGps();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [initialLoaded, nextAction, handleReadGps]);

  if (!assignment || !employeeId) {
    return (
      <section className="card" aria-labelledby="attendance-empty-heading">
        <h2 id="attendance-empty-heading" className="card__title">
          Pilih proyek aktif terlebih dahulu
        </h2>
        <p className="card__desc">
          Kehadiran hanya dapat dicatat pada proyek aktif tempat Anda ditugaskan.
        </p>
      </section>
    );
  }

  if (!initialLoaded) {
    return <AttendanceBodySkeleton />;
  }

  const historyRows = groupAttendanceHistoryByDate(records);
  const tz = assignment.project_timezone || 'Asia/Jakarta';
  const tzLabel = formatTimezoneLabel(tz);
  const nextActionLabel = nextAction === 'check_out' ? 'Absen Pulang' : 'Absen Masuk';
  const effectiveOnlineMode: ProofMode = isOnline ? proofMode : 'bypass';

  const duplicateOfflineGuard = evaluateOfflineDuplicateGuard({
    nextAction,
    offlineQueue,
    assignmentId: assignment.id,
  });

  const handleSubmit = async (retrySnapshot?: PendingAttendanceRetrySnapshot | null) => {
    if (!nextAction || submitting) return;

    setSubmitError(null);
    setSubmitSuccess(null);

    if (!retrySnapshot && duplicateOfflineGuard.blocked) {
      setSubmitError(duplicateOfflineGuard.reason);
      return;
    }

    const trimmedReason = bypassReason.trim();
    if (!retrySnapshot) {
      if (effectiveOnlineMode === 'biometric' && !verifiedDescriptor) {
        setSubmitError('Pindai wajah Anda terlebih dahulu sebelum mengirim absensi.');
        return;
      }
      if (effectiveOnlineMode === 'photo' && !capturedPhotoDataUrl) {
        setSubmitError('Ambil foto selfie terlebih dahulu, atau pilih Tanpa Foto.');
        return;
      }
      if (effectiveOnlineMode === 'bypass' && !trimmedReason) {
        setSubmitError('Pilih alasan terlebih dahulu.');
        return;
      }
    }

    if (!isOnline) {
      if (!isIndexedDbSupported()) {
        setSubmitError('Perangkat ini tidak mendukung penyimpanan sementara saat offline.');
        return;
      }
      const clientEventId = generateSecureUuidV4();
      if (!activeUsername) {
        setSubmitError('Sesi pengguna tidak ditemukan. Silakan masuk ulang terlebih dahulu.');
        return;
      }
      const clientTimestamp = new Date().toISOString();
      setSubmitting(true);
      try {
        const queued: OfflineAttendanceQueueItem = {
          clientEventId,
          username: activeUsername,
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
        broadcastOfflineQueueChanged('enqueued');
        await loadOfflineQueue();
        setSubmitSuccess(
          `${nextActionLabel} disimpan di perangkat. Tekan "Kirim Catatan Tertunda" di halaman ini saat sinyal kembali.`,
        );
      } catch {
        setSubmitError('Gagal menyimpan catatan sementara di perangkat.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const outcome = await executeIdempotentAttendanceSubmit({
        existingRetry: retrySnapshot ?? null,
        assignmentId: assignment.id,
        companyId: assignment.company_id,
        attendanceType: nextAction,
        gps,
        proofMode: effectiveOnlineMode,
        capturedPhotoDataUrl,
        verifiedDescriptor,
        bypassReason: trimmedReason,
      });

      if (outcome.ok) {
        const result = outcome.result;
        setPendingRetry(null);
        setCapturedPhotoDataUrl(null);
        setVerifiedDescriptor(null);
        const distanceNote =
          result.record?.distance_from_site_m !== null &&
          result.record?.distance_from_site_m !== undefined
            ? ` · ${result.record.distance_from_site_m} m dari titik proyek`
            : '';
        const bioNote =
          result.record?.attendance_method === 'biometric' ? ' · Wajah terverifikasi' : '';
        setSubmitSuccess(
          result.status === 'duplicate'
            ? `${nextActionLabel} Anda sudah tercatat sebelumnya.`
            : `${nextActionLabel} berhasil dicatat${bioNote}${distanceNote}.`,
        );
        await refreshAttendances();
        return;
      }

      const err = outcome.error;
      setPendingRetry(outcome.retrySnapshot);
      if (err instanceof ApiClientError && err.isNetworkError) {
        setSubmitError(
          'Koneksi terputus saat mengirim. Cek riwayat atau tekan Kirim Ulang.',
        );
      } else if (err instanceof ApiClientError) {
        const ux = mapFieldErrorToUx({
          status: err.status,
          code: err.code,
          fallbackMessage: err.message,
        });
        setSubmitError(`${ux.title}: ${ux.message} ${ux.guidance}`);
      } else {
        setSubmitError('Terjadi kendala saat menyimpan absensi. Silakan coba lagi.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncOfflineQueue = async () => {
    const initialPending = filterPendingOfflineQueue(offlineQueue);
    if (!isOnline || syncing || !assignment || !employeeId || initialPending.length === 0) return;
    setSyncing(true);
    setSyncMessage(null);
    try {
      await withOfflineSyncLock(async () => {
        // Re-read IndexedDB inside the cross-tab lock so another tab's recent sync is never replayed.
        const latestQueue = isIndexedDbSupported() && activeUsername
          ? await listOfflineAttendances(employeeId, assignment.id, activeUsername)
          : offlineQueue;
        const pendingItems = filterPendingOfflineQueue(latestQueue);
        if (pendingItems.length === 0) {
          await loadOfflineQueue();
          setSyncMessage('Antrean offline sudah disinkronkan dari tab lain.');
          return;
        }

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
            if (activeUsername) {
              await removeOfflineAttendance(r.clientEventId, activeUsername);
            }
            appliedCount += 1;
          } else if (disposition === 'pending_sync') {
            await updateOfflineAttendanceStatus(r.clientEventId, 'pending_sync', formattedError);
            retryableCount += 1;
          } else {
            await updateOfflineAttendanceStatus(r.clientEventId, disposition, formattedError);
            failedCount += 1;
          }
        }

        broadcastOfflineQueueChanged('synced');
        await loadOfflineQueue();
        if (appliedCount > 0) {
          await refreshAttendances();
        }
        setSyncMessage(
          `${appliedCount} terkirim, ${retryableCount} menunggu ulang, ${failedCount} perlu dicek.`,
        );
      });
    } catch (err) {
      if (err instanceof OfflineSyncLockBusyError) {
        setSyncMessage(err.message);
      } else if (err instanceof ApiClientError) {
        const ux = mapFieldErrorToUx({
          status: err.status,
          code: err.code,
          fallbackMessage: err.message,
        });
        setSyncMessage(`Belum terkirim (${ux.title}): ${ux.message}`);
      } else {
        setSyncMessage('Gagal mengirim catatan offline.');
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleRemoveOfflineItem = async (clientEventId: string) => {
    if (!activeUsername) return;
    try {
      await removeOfflineAttendance(clientEventId, activeUsername);
      broadcastOfflineQueueChanged('removed');
      await loadOfflineQueue();
    } catch {
      setSyncMessage('Gagal menghapus catatan.');
    }
  };

  const pendingQueue = filterPendingOfflineQueue(offlineQueue);
  const attentionQueue = offlineQueue.filter((item) => item.localStatus !== 'pending_sync');

  return (
    <div className="page-stack">
      <section className="card card--primary" aria-label="Status dan pencatatan hari ini">
        <div className="today-kpi-grid">
          <div className="today-kpi">
            <span className="today-kpi__label">Masuk ({tzLabel})</span>
            <strong className="today-kpi__value mono">
              {formatTimeInProjectTz(summary?.todayCheckIn?.client_timestamp, tz)}
            </strong>
          </div>
          <div className="today-kpi">
            <span className="today-kpi__label">Pulang ({tzLabel})</span>
            <strong className="today-kpi__value mono">
              {formatTimeInProjectTz(summary?.todayCheckOut?.client_timestamp, tz)}
            </strong>
          </div>
        </div>

        {nextAction ? (
          <div className="gps-strip">
            <span className="gps-strip__label">
              <IconPin size={15} />
              {gpsLoading ? 'Mencari lokasi Anda…' : gps.note}
            </span>
            <button
              type="button"
              className="link-btn"
              disabled={gpsLoading}
              onClick={handleReadGps}
            >
              {gpsLoading ? 'Mencari…' : 'Perbarui'}
            </button>
          </div>
        ) : null}

        {loadError ? (
          <div className="banner banner--warn attendance__spacer" role="alert">
            <span>{loadError}</span>
          </div>
        ) : null}

        {offlineQueue.length > 0 ? (
          <div className="attendance__queue-box" role="status">
            <div className="section-head">
              <strong>Belum Terkirim ({offlineQueue.length})</strong>
              <StatusBadge
                label={pendingQueue.length > 0 ? 'Menunggu' : 'Perlu Dicek'}
                tone={pendingQueue.length > 0 ? 'warn' : 'err'}
              />
            </div>
            {attentionQueue.length > 0 ? (
              <ul className="assignment-list">
                {attentionQueue.map((item) => {
                  const guidance = formatOfflineQueueErrorGuidance(item.lastError);
                  return (
                    <li key={item.clientEventId} className="assignment-item">
                      <div className="assignment-item__head">
                        <span className="assignment-item__code">
                          {item.attendanceType === 'check_in' ? 'Absen Masuk' : 'Absen Pulang'} ·{' '}
                          {formatTimeInProjectTz(item.clientTimestamp, tz)} {tzLabel}
                        </span>
                        <StatusBadge
                          label={
                            item.localStatus === 'sync_conflict'
                              ? 'Sudah Tercatat'
                              : 'Perlu Dicek'
                          }
                          tone="err"
                        />
                      </div>
                      <p className="attendance__hint" role="alert">
                        {item.lastError || 'Belum berhasil dikirim.'}
                      </p>
                      {guidance ? <p className="attendance__hint">{guidance}</p> : null}
                      <div>
                        <button
                          type="button"
                          className="link-btn"
                          disabled={syncing}
                          onClick={() => void handleRemoveOfflineItem(item.clientEventId)}
                        >
                          Hapus catatan ini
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
                  ? 'Mengirim…'
                  : pendingQueue.length > 0
                    ? `Kirim Catatan Tertunda (${pendingQueue.length})`
                    : 'Tidak Ada Catatan Tertunda'}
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
              aria-label="Cara verifikasi"
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const availableModes: ProofMode[] = isOnline
                  ? ['biometric', 'photo', 'bypass']
                  : ['bypass'];
                const currIdx = availableModes.indexOf(effectiveOnlineMode);
                const delta = event.key === 'ArrowRight' ? 1 : -1;
                const nextMode =
                  availableModes[(currIdx + delta + availableModes.length) % availableModes.length];
                if (!nextMode || nextMode === effectiveOnlineMode) return;
                stopCamera();
                setCameraError(null);
                setSubmitError(null);
                setVerifiedDescriptor(null);
                setPendingRetry(null);
                if (nextMode === 'biometric') setCapturedPhotoDataUrl(null);
                setProofMode(nextMode);
              }}
            >
              <button
                id="attendance-tab-biometric"
                type="button"
                role="tab"
                aria-selected={effectiveOnlineMode === 'biometric'}
                aria-controls="attendance-panel-biometric"
                className={`attendance__tab ${effectiveOnlineMode === 'biometric' ? 'attendance__tab--active' : ''}`}
                disabled={!isOnline}
                onClick={() => {
                  stopCamera();
                  setCameraError(null);
                  setSubmitError(null);
                  setCapturedPhotoDataUrl(null);
                  setVerifiedDescriptor(null);
                  setPendingRetry(null);
                  setProofMode('biometric');
                }}
              >
                <IconFaceScan size={15} />
                Wajah
              </button>
              <button
                id="attendance-tab-photo"
                type="button"
                role="tab"
                aria-selected={effectiveOnlineMode === 'photo'}
                aria-controls="attendance-panel-photo"
                className={`attendance__tab ${effectiveOnlineMode === 'photo' ? 'attendance__tab--active' : ''}`}
                disabled={!isOnline}
                onClick={() => {
                  stopCamera();
                  setCameraError(null);
                  setSubmitError(null);
                  setVerifiedDescriptor(null);
                  setPendingRetry(null);
                  setProofMode('photo');
                }}
              >
                <IconCamera size={15} />
                Foto
              </button>
              <button
                id="attendance-tab-bypass"
                type="button"
                role="tab"
                aria-selected={effectiveOnlineMode === 'bypass'}
                aria-controls="attendance-panel-bypass"
                className={`attendance__tab ${effectiveOnlineMode === 'bypass' ? 'attendance__tab--active' : ''}`}
                onClick={() => {
                  stopCamera();
                  setCameraError(null);
                  setSubmitError(null);
                  setVerifiedDescriptor(null);
                  setPendingRetry(null);
                  setProofMode('bypass');
                }}
              >
                Tanpa Foto
              </button>
            </div>

            {effectiveOnlineMode === 'biometric' ? (
              <div
                id="attendance-panel-biometric"
                role="tabpanel"
                aria-labelledby="attendance-tab-biometric"
                className="attendance__camera-box"
              >
                {!biometricStatus?.enrolled ? (
                  <div className="empty-state">
                    <p className="empty-state__title">Wajah belum didaftarkan</p>
                    <p className="empty-state__desc">
                      Aktifkan verifikasi wajah di Profil untuk absen lebih cepat, atau gunakan tab
                      Foto.
                    </p>
                    {onNavigateProfile ? (
                      <div className="card__footer">
                        <button
                          type="button"
                          className="btn btn--secondary btn--compact"
                          onClick={onNavigateProfile}
                        >
                          Daftarkan Wajah di Profil
                        </button>
                      </div>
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
                        Posisikan wajah di tengah, ketuk Pindai, lalu kedipkan mata perlahan.
                      </p>
                    )}
                    <div className="action-grid">
                      <button
                        type="button"
                        className="btn btn--primary"
                        disabled={biometricScanning}
                        onClick={() => void handleScanBiometric()}
                      >
                        {biometricScanning ? 'Memverifikasi…' : 'Pindai Sekarang'}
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
                        alt="Hasil verifikasi wajah"
                        className="attendance__preview-img"
                      />
                    </div>
                    <div className="inline-meta-row">
                      <span className="inline-status">
                        <span className="status-dot status-dot--ok" aria-hidden="true" />
                        Wajah siap dikirim
                      </span>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => void handleOpenCamera()}
                      >
                        Pindai Ulang
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    className="camera-stage"
                    disabled={openingCamera}
                    onClick={() => void handleOpenCamera()}
                  >
                    <span className="camera-stage__icon">
                      <IconFaceScan size={28} />
                    </span>
                    <span className="camera-stage__title">
                      {openingCamera ? 'Membuka Kamera…' : 'Ketuk untuk Pindai Wajah'}
                    </span>
                    <span className="camera-stage__hint">
                      Verifikasi cepat langsung dari kamera depan
                    </span>
                  </button>
                )}

                {cameraError ? (
                  <div className="banner banner--warn" role="alert">
                    <span>{cameraError}</span>
                  </div>
                ) : null}
              </div>
            ) : effectiveOnlineMode === 'photo' ? (
              <div
                id="attendance-panel-photo"
                role="tabpanel"
                aria-labelledby="attendance-tab-photo"
                className="attendance__camera-box"
              >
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
                        alt="Pratinjau foto"
                        className="attendance__preview-img"
                      />
                    </div>
                    <div className="inline-meta-row">
                      <span className="inline-status">
                        <span className="status-dot status-dot--ok" aria-hidden="true" />
                        Foto siap dikirim
                      </span>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => void handleOpenCamera()}
                      >
                        Ambil Ulang
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    className="camera-stage"
                    onClick={() => void handleOpenCamera()}
                  >
                    <span className="camera-stage__icon">
                      <IconCamera size={28} />
                    </span>
                    <span className="camera-stage__title">Ketuk untuk Ambil Foto Selfie</span>
                    <span className="camera-stage__hint">
                      Kamera depan akan dibuka untuk bukti kehadiran
                    </span>
                  </button>
                )}

                {cameraError ? (
                  <div className="banner banner--warn" role="alert">
                    <span>{cameraError}</span>
                  </div>
                ) : null}
              </div>
            ) : (
              <div
                id="attendance-panel-bypass"
                role="tabpanel"
                aria-labelledby="attendance-tab-bypass"
                className="attendance__bypass-box"
              >
                {!isOnline ? (
                  <p className="attendance__hint" role="status">
                    Saat offline, absensi disimpan tanpa foto dan akan diverifikasi Supervisor
                    setelah terkirim.
                  </p>
                ) : null}
                <label className="attendance__field">
                  <span className="form-label">Alasan</span>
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
              </div>
            )}

            {!pendingRetry && duplicateOfflineGuard.blocked && duplicateOfflineGuard.reason ? (
              <div className="banner banner--warn" role="status">
                <span>{duplicateOfflineGuard.reason}</span>
              </div>
            ) : null}

            {submitError ? (
              <div className="banner banner--warn" role="alert">
                <span>{submitError}</span>
              </div>
            ) : null}

            {pendingRetry ? (
              <div className="action-grid">
                <button
                  type="button"
                  className="btn btn--secondary"
                  disabled={loading}
                  onClick={() => void refreshAttendances()}
                >
                  Cek Riwayat
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={submitting}
                  onClick={() => void handleSubmit(pendingRetry)}
                >
                  Kirim Ulang
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn--primary btn--block"
                disabled={
                  submitting ||
                  biometricScanning ||
                  duplicateOfflineGuard.blocked ||
                  (effectiveOnlineMode === 'biometric' && !verifiedDescriptor)
                }
                onClick={() => void handleSubmit()}
              >
                {submitting
                  ? 'Menyimpan…'
                  : isOnline
                    ? nextActionLabel
                    : `Simpan ${nextActionLabel} (Offline)`}
              </button>
            )}

            {submitSuccess ? (
              <div className="banner banner--ok" role="status">
                <span>{submitSuccess}</span>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="banner banner--ok attendance__spacer" role="status">
            <span>Absen masuk dan pulang hari ini sudah lengkap.</span>
          </div>
        )}
      </section>

      <section className="card card--tail" aria-labelledby="attendance-history-heading">
        <div className="section-head">
          <h2 id="attendance-history-heading" className="card__title">
            Riwayat
          </h2>
          <button
            type="button"
            className="link-btn"
            disabled={loading}
            onClick={() => void refreshAttendances()}
          >
            {loading ? 'Memuat…' : 'Muat Ulang'}
          </button>
        </div>

        {loading && historyRows.length === 0 ? (
          <p className="card__desc" role="status">
            Memuat riwayat…
          </p>
        ) : historyRows.length === 0 ? (
          <div className="empty-state" role="status">
            <p className="empty-state__desc">
              Belum ada catatan absensi pada proyek ini.
            </p>
          </div>
        ) : (
          <div>
            {historyRows.slice(0, 14).map((row) => (
              <div key={row.workDate} className="history-row">
                <div className="history-row__main">
                  <span className="history-row__date">{formatReadableDateId(row.workDate)}</span>
                  <span className="history-row__times mono">
                    {formatTimeInProjectTz(row.checkIn?.client_timestamp, tz)} –{' '}
                    {formatTimeInProjectTz(row.checkOut?.client_timestamp, tz)}
                  </span>
                </div>
                {row.distanceFromSiteM !== null || row.flags.length > 0 || formatReviewStatusLabel(row.reviewStatus) ? (
                  <p className="attendance__hint">
                    {[
                      formatReviewStatusLabel(row.reviewStatus),
                      row.distanceFromSiteM !== null ? `${row.distanceFromSiteM} m` : '',
                      row.flags.map(formatVerificationFlagLabel).join(', '),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                ) : null}
                {row.reviewReason ? (
                  <p
                    className="attendance__hint"
                    role={row.reviewStatus === 'rejected' ? 'alert' : undefined}
                  >
                    Catatan: {row.reviewReason}
                    {row.reviewedBy ? ` (${row.reviewedBy})` : ''}
                  </p>
                ) : null}
                {row.derivedWarnings.length > 0 ? (
                  <p className="attendance__hint" role="alert">
                    {row.derivedWarnings.map(formatDerivedWarningLabel).join(', ')}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
