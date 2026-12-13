import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ApiClientError } from '../src/api/httpClient.ts';
import { deriveTodayAttendanceSummary } from '../src/domain/attendanceState.ts';
import {
  executeIdempotentAttendanceSubmit,
  syncAttendanceBatch,
} from '../src/services/attendanceService.ts';
import {
  FIELD_DB_SCHEMA_VERSION,
  OFFLINE_ATTENDANCE_USERNAME_INDEX,
  enqueueOfflineAttendance,
  listOfflineAttendances,
  removeOfflineAttendance,
} from '../src/storage/indexedDb.ts';
import type { OfflineAttendanceQueueItem } from '../src/types/attendance.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function makeOfflineItem(overrides: Partial<OfflineAttendanceQueueItem> = {}): OfflineAttendanceQueueItem {
  return {
    clientEventId: overrides.clientEventId ?? 'evt-1',
    username: overrides.username ?? 'worker_a',
    assignmentId: overrides.assignmentId ?? 'assign-1',
    companyId: overrides.companyId ?? 'nkp',
    employeeId: overrides.employeeId ?? 10,
    attendanceType: overrides.attendanceType ?? 'check_in',
    clientTimestamp: overrides.clientTimestamp ?? '2026-12-13T08:00:00.000Z',
    lat: -6.2,
    lng: 106.8,
    accuracyM: 12,
    gpsStatus: 'ok',
    photoBypassReason: 'Offline: area tambang',
    localStatus: overrides.localStatus ?? 'pending_sync',
    lastError: overrides.lastError ?? null,
    createdAt: overrides.createdAt ?? '2026-12-13T08:00:00.000Z',
  };
}

function installInMemoryIndexedDb(): () => void {
  const original = (globalThis as Record<string, unknown>).indexedDB;
  const stores = new Map<string, Map<string, unknown>>();
  const indexes = new Map<string, Set<string>>();

  const makeReq = <T>(getValue: () => T): IDBRequest<T> => {
    const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      req.result = getValue();
      if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
    });
    return req as unknown as IDBRequest<T>;
  };

  const fakeIdb = {
    open() {
      const req: Record<string, unknown> = {
        result: null,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      const db = {
        objectStoreNames: {
          contains: (name: string) => stores.has(name),
        },
        createObjectStore(name: string) {
          if (!stores.has(name)) stores.set(name, new Map());
          if (!indexes.has(name)) indexes.set(name, new Set());
          return {
            indexNames: { contains: (idx: string) => indexes.get(name)?.has(idx) ?? false },
            createIndex: (idx: string) => {
              indexes.get(name)?.add(idx);
            },
          };
        },
        transaction(storeName: string) {
          const map = stores.get(storeName) ?? new Map<string, unknown>();
          stores.set(storeName, map);
          const tx: Record<string, unknown> = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore() {
              return {
                indexNames: { contains: (idx: string) => indexes.get(storeName)?.has(idx) ?? false },
                createIndex: (idx: string) => {
                  indexes.get(storeName)?.add(idx);
                },
                put(val: Record<string, unknown>) {
                  const key = String(val.clientEventId ?? val.key ?? '');
                  map.set(key, val);
                  return makeReq(() => key);
                },
                get(key: string) {
                  return makeReq(() => map.get(key));
                },
                getAll() {
                  return makeReq(() => Array.from(map.values()));
                },
                delete(key: string) {
                  map.delete(key);
                  return makeReq(() => undefined);
                },
              };
            },
          };
          setTimeout(() => {
            if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
          }, 0);
          return tx;
        },
        close() {},
      };
      req.result = db;
      req.transaction = db.transaction('offline_attendance_queue');
      queueMicrotask(() => {
        if (typeof req.onupgradeneeded === 'function') (req.onupgradeneeded as () => void)();
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  (globalThis as Record<string, unknown>).indexedDB = fakeIdb;
  return () => {
    if (original === undefined) {
      delete (globalThis as Record<string, unknown>).indexedDB;
    } else {
      (globalThis as Record<string, unknown>).indexedDB = original;
    }
  };
}

describe('Gate AUDIT-4 — SiDANDI-Field Offline Resilience, Biometric Perf & UX', () => {
  it('[HIGH-FLD-03] IndexedDB v3 mengisolasi list & delete antrean offline per username di perangkat bersama', async () => {
    assert.equal(FIELD_DB_SCHEMA_VERSION, 3);
    assert.equal(OFFLINE_ATTENDANCE_USERNAME_INDEX, 'by_username');

    const restore = installInMemoryIndexedDb();
    try {
      await enqueueOfflineAttendance(makeOfflineItem({ clientEventId: 'evt-a', username: 'Worker_A', employeeId: 10 }));
      await enqueueOfflineAttendance(makeOfflineItem({ clientEventId: 'evt-b', username: 'worker_b', employeeId: 20 }));

      const listA = await listOfflineAttendances(undefined, undefined, 'worker_a');
      assert.equal(listA.length, 1);
      assert.equal(listA[0]?.clientEventId, 'evt-a');

      const listB = await listOfflineAttendances(undefined, undefined, 'worker_b');
      assert.equal(listB.length, 1);
      assert.equal(listB[0]?.clientEventId, 'evt-b');

      // Fail-closed: username kosong / whitespace tidak boleh melihat atau menghapus item siapa pun
      assert.equal((await listOfflineAttendances(undefined, undefined, '')).length, 0);
      assert.equal((await listOfflineAttendances(undefined, undefined, '   ')).length, 0);
      assert.equal((await listOfflineAttendances()).length, 0);
      await removeOfflineAttendance('evt-a', '');
      await removeOfflineAttendance('evt-a');
      assert.equal((await listOfflineAttendances(undefined, undefined, 'worker_a')).length, 1);

      // User B TIDAK bisa menghapus item milik User A
      await removeOfflineAttendance('evt-a', 'worker_b');
      const listAAfterB = await listOfflineAttendances(undefined, undefined, 'worker_a');
      assert.equal(listAAfterB.length, 1);

      // User A dapat menghapus item miliknya sendiri
      await removeOfflineAttendance('evt-a', 'worker_a');
      const listAAfterSelf = await listOfflineAttendances(undefined, undefined, 'worker_a');
      assert.equal(listAAfterSelf.length, 0);
    } finally {
      restore();
    }
  });

  it('[HIGH-FLD-04] deriveTodayAttendanceSummary mendukung offline check_in -> check_out (<= 18 jam)', () => {
    const assignment = { id: 'assign-1', project_timezone: 'Asia/Jakarta' };
    const now = new Date('2026-12-13T15:00:00.000Z');

    // 1) Setelah offline check_in, allowedNextAction menjadi check_out
    const afterCheckIn = deriveTodayAttendanceSummary([], assignment, now, [
      makeOfflineItem({
        clientEventId: 'off-in',
        attendanceType: 'check_in',
        clientTimestamp: '2026-12-13T08:00:00.000Z',
      }),
    ]);
    assert.equal(afterCheckIn.state, 'checked_in');
    assert.equal(afterCheckIn.allowedNextAction, 'check_out');

    // 2) Setelah offline check_out juga masuk antrean, state menjadi checked_out (null)
    const afterCheckOut = deriveTodayAttendanceSummary([], assignment, now, [
      makeOfflineItem({
        clientEventId: 'off-in',
        attendanceType: 'check_in',
        clientTimestamp: '2026-12-13T08:00:00.000Z',
      }),
      makeOfflineItem({
        clientEventId: 'off-out',
        attendanceType: 'check_out',
        clientTimestamp: '2026-12-13T14:30:00.000Z',
      }),
    ]);
    assert.equal(afterCheckOut.state, 'checked_out');
    assert.equal(afterCheckOut.allowedNextAction, null);
  });

  it('[MED-FLD-01] syncAttendanceBatch melakukan chunking >50 item (55 item -> 2 batch: 50 + 5)', async () => {
    const originalFetch = globalThis.fetch;
    const chunkSizes: number[] = [];
    globalThis.fetch = (async (_input, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { events: Array<{ clientEventId: string }> };
      chunkSizes.push(parsed.events.length);
      return new Response(
        JSON.stringify({
          ok: true,
          results: parsed.events.map((e) => ({
            clientEventId: e.clientEventId,
            kind: 'attendance',
            ok: true,
            status: 'applied',
            httpStatus: 200,
            retryable: false,
            code: 'APPLIED',
            targetEntityId: `att-${e.clientEventId}`,
          })),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const items = Array.from({ length: 55 }, (_, i) =>
        makeOfflineItem({ clientEventId: `evt-${i + 1}` }),
      );
      const results = await syncAttendanceBatch(items);
      assert.deepEqual(chunkSizes, [50, 5]);
      assert.equal(results.length, 55);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('[MED-FLD-03] executeIdempotentAttendanceSubmit mempertahankan retrySnapshot pada 503 & UNSAFE_RETRY_SKIPPED', async () => {
    for (const err of [
      new ApiClientError('Server sibuk', 503, 'SERVICE_UNAVAILABLE'),
      new ApiClientError('Token kadaluarsa', 401, 'UNSAFE_RETRY_SKIPPED'),
    ]) {
      const outcome = await executeIdempotentAttendanceSubmit({
        existingRetry: null,
        assignmentId: 'assign-1',
        companyId: 'nkp',
        attendanceType: 'check_in',
        gps: { lat: -6.2, lng: 106.8, accuracyM: 10, status: 'ok' },
        proofMode: 'bypass',
        capturedPhotoDataUrl: null,
        verifiedDescriptor: null,
        bypassReason: 'Kamera rusak',
        generateEventId: () => 'fixed-evt-uuid',
        nowIso: () => '2026-12-13T08:00:00.000Z',
        submit: async () => {
          throw err;
        },
      });
      assert.equal(outcome.ok, false);
      if (!outcome.ok) {
        assert.ok(outcome.retrySnapshot, `retrySnapshot must be preserved for ${err.code}`);
        assert.equal(outcome.retrySnapshot.clientEventId, 'fixed-evt-uuid');
      }
    }
  });

  it('[HIGH-FLD-06 & HIGH-FLD-07] vite.config.ts mengecualikan face-api dari precache & biometricFaceEngine pisah detector vs ResNet', () => {
    const viteCfg = readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
    assert.match(viteCfg, /!\/face-api\/i\.test\(rel\)/);

    const bioSrc = readFileSync(path.join(ROOT, 'src/services/biometricFaceEngine.ts'), 'utf8');
    assert.match(bioSrc, /detectLandmarksOnly/);
    assert.match(bioSrc, /detectWithDescriptor/);
    // Pastikan loop while hanya memanggil detectLandmarksOnly, bukan detectWithDescriptor
    const whileBlock = bioSrc.slice(bioSrc.indexOf('while (Date.now() < deadline)'), bioSrc.indexOf('if (!livenessDetected)'));
    assert.ok(whileBlock.includes('detectLandmarksOnly()'));
    assert.equal(whileBlock.includes('detectWithDescriptor'), false);
  });
});
