import { useCallback, useEffect, useState } from 'react';
import {
  filterPendingOfflineQueue,
  formatReadableDateId,
  formatTimeInProjectTz,
  formatTimezoneLabel,
  getProjectLocalDateYmd,
} from '../domain/attendanceState.ts';
import { formatOfflineQueueErrorGuidance } from '../domain/fieldErrors.ts';
import {
  isIndexedDbSupported,
  listOfflineAttendances,
  removeOfflineAttendance,
} from '../storage/indexedDb.ts';
import {
  broadcastOfflineQueueChanged,
  subscribeOfflineQueueChanged,
} from '../offline/syncCoordinator.ts';
import { tokenStore } from '../auth/tokenStore.ts';
import type { OfflineAttendanceQueueItem } from '../types/attendance.ts';
import { StatusBadge } from './StatusBadge.tsx';

export interface OfflineQueueFallbackPanelProps {
  readonly employeeId?: number | null;
  readonly assignmentId?: string | null;
  readonly username?: string | null;
  readonly isOnline: boolean;
  readonly initialItems?: ReadonlyArray<OfflineAttendanceQueueItem>;
  readonly loadQueue?: typeof listOfflineAttendances;
  readonly removeItem?: typeof removeOfflineAttendance;
}

export function OfflineQueueFallbackPanel({
  employeeId = null,
  assignmentId = null,
  username,
  isOnline,
  initialItems,
  loadQueue = listOfflineAttendances,
  removeItem = removeOfflineAttendance,
}: OfflineQueueFallbackPanelProps) {
  const activeUsername =
    (username ?? tokenStore.getSnapshot().user?.username ?? '').trim().toLowerCase();
  const [items, setItems] = useState<ReadonlyArray<OfflineAttendanceQueueItem>>(
    () => initialItems ?? [],
  );
  const [loaded, setLoaded] = useState<boolean>(
    () => initialItems !== undefined || !isIndexedDbSupported() || !activeUsername,
  );

  const reload = useCallback(async () => {
    if (!isIndexedDbSupported()) {
      return;
    }
    if (!activeUsername) {
      setItems([]);
      setLoaded(true);
      return;
    }
    try {
      const list = await loadQueue(
        employeeId ?? undefined,
        assignmentId ?? undefined,
        activeUsername,
      );
      setItems(list);
    } catch {
      setItems([]);
    } finally {
      setLoaded(true);
    }
  }, [employeeId, assignmentId, activeUsername, loadQueue]);

  useEffect(() => {
    if (initialItems !== undefined || !isIndexedDbSupported() || !activeUsername) return;
    let active = true;
    loadQueue(employeeId ?? undefined, assignmentId ?? undefined, activeUsername)
      .then((list) => {
        if (active) setItems(list);
      })
      .catch(() => {
        if (active) setItems([]);
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    const unsubscribeQueue = subscribeOfflineQueueChanged(() => {
      if (active) {
        void reload();
      }
    });
    return () => {
      active = false;
      unsubscribeQueue();
    };
  }, [initialItems, employeeId, assignmentId, activeUsername, loadQueue, reload]);

  const handleRemove = async (clientEventId: string) => {
    if (!activeUsername) return;
    await removeItem(clientEventId, activeUsername).catch(() => {});
    broadcastOfflineQueueChanged('removed');
    await reload();
  };

  const visibleItems = initialItems !== undefined ? items : activeUsername ? items : [];
  const isLoaded = initialItems !== undefined ? true : !activeUsername || loaded;
  const pendingItems = filterPendingOfflineQueue(visibleItems);
  const attentionItems = visibleItems.filter((item) => item.localStatus !== 'pending_sync');
  const tz = 'Asia/Jakarta';
  const tzLabel = formatTimezoneLabel(tz);

  return (
    <section className="card" aria-labelledby="offline-fallback-heading">
      <div className="section-head">
        <h3 id="offline-fallback-heading" className="card__title">
          Antrean Offline di Perangkat ({visibleItems.length})
        </h3>
        {visibleItems.length > 0 ? (
          <StatusBadge
            label={pendingItems.length > 0 ? `${pendingItems.length} Menunggu` : 'Perlu Dicek'}
            tone={attentionItems.length > 0 ? 'err' : 'warn'}
          />
        ) : null}
      </div>

      {!isLoaded ? (
        <p className="card__desc" role="status">
          Memeriksa antrean offline lokal…
        </p>
      ) : visibleItems.length === 0 ? (
        <p className="empty-state__desc" role="status">
          Tidak ada catatan absensi offline yang tertunda di perangkat ini.
        </p>
      ) : (
        <>
          <p className="card__desc">
            {isOnline
              ? 'Tekan Coba Lagi di atas setelah koneksi stabil, lalu kirim catatan tertunda dari menu Absen.'
              : 'Catatan tetap aman tersimpan di perangkat. Hubungkan ke internet dan tekan Coba Lagi untuk mengirim dari menu Absen.'}
          </p>
          <ul className="assignment-list">
            {visibleItems.map((item) => {
              const guidance =
                item.localStatus !== 'pending_sync'
                  ? formatOfflineQueueErrorGuidance(item.lastError)
                  : null;
              const dateYmd = getProjectLocalDateYmd(item.clientTimestamp, tz);
              return (
                <li key={item.clientEventId} className="assignment-item">
                  <div className="assignment-item__head">
                    <div>
                      <span className="assignment-item__code">
                        {item.companyId.toUpperCase()} · {item.assignmentId.slice(0, 8)}
                      </span>
                      <span className="assignment-item__name">
                        {item.attendanceType === 'check_in' ? 'Absen Masuk' : 'Absen Pulang'} ·{' '}
                        {dateYmd ? formatReadableDateId(dateYmd) : ''} ·{' '}
                        {formatTimeInProjectTz(item.clientTimestamp, tz)} {tzLabel}
                      </span>
                    </div>
                    <StatusBadge
                      label={
                        item.localStatus === 'pending_sync'
                          ? 'Menunggu'
                          : item.localStatus === 'sync_conflict'
                            ? 'Sudah Tercatat'
                            : 'Perlu Dicek'
                      }
                      tone={item.localStatus === 'pending_sync' ? 'warn' : 'err'}
                    />
                  </div>
                  {item.lastError ? (
                    <p className="attendance__hint" role="alert">
                      {item.lastError}
                    </p>
                  ) : null}
                  {guidance ? <p className="attendance__hint">{guidance}</p> : null}
                  {item.localStatus !== 'pending_sync' ? (
                    <div>
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => void handleRemove(item.clientEventId)}
                      >
                        Hapus catatan ini
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
