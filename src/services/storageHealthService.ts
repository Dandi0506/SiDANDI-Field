import {
  deleteMetadata,
  FIELD_DB_NAME,
  FIELD_DB_SCHEMA_VERSION,
  FIELD_DB_STORES,
  getMetadata,
  isIndexedDbSupported,
  putMetadata,
} from '@/storage/indexedDb';
import type { StorageHealthReport } from '@/types/storage';

const PROBE_KEY = '__phase0_health_probe__';

export async function checkIndexedDbHealth(): Promise<StorageHealthReport> {
  if (!isIndexedDbSupported()) {
    return {
      status: 'unavailable',
      dbName: FIELD_DB_NAME,
      schemaVersion: FIELD_DB_SCHEMA_VERSION,
      stores: [...FIELD_DB_STORES],
      usageBytes: null,
      quotaBytes: null,
      errorMessage: 'IndexedDB tidak tersedia pada browser ini.',
    };
  }

  try {
    const probeValue = `ok:${Date.now()}`;
    await putMetadata(PROBE_KEY, probeValue);
    const readBack = await getMetadata(PROBE_KEY);
    await deleteMetadata(PROBE_KEY);

    if (readBack?.value !== probeValue) {
      throw new Error('Verifikasi baca/tulis IndexedDB tidak cocok.');
    }

    let usageBytes: number | null = null;
    let quotaBytes: number | null = null;
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      usageBytes = typeof estimate.usage === 'number' ? estimate.usage : null;
      quotaBytes = typeof estimate.quota === 'number' ? estimate.quota : null;
    }

    return {
      status: 'ready',
      dbName: FIELD_DB_NAME,
      schemaVersion: FIELD_DB_SCHEMA_VERSION,
      stores: [...FIELD_DB_STORES],
      usageBytes,
      quotaBytes,
      errorMessage: null,
    };
  } catch (err: unknown) {
    return {
      status: 'error',
      dbName: FIELD_DB_NAME,
      schemaVersion: FIELD_DB_SCHEMA_VERSION,
      stores: [...FIELD_DB_STORES],
      usageBytes: null,
      quotaBytes: null,
      errorMessage: err instanceof Error ? err.message : 'Gagal memeriksa IndexedDB.',
    };
  }
}
