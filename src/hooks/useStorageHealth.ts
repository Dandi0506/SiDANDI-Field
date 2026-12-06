import { useEffect, useState } from 'react';
import { checkIndexedDbHealth } from '@/services/storageHealthService';
import {
  FIELD_DB_NAME,
  FIELD_DB_SCHEMA_VERSION,
  FIELD_DB_STORES,
} from '@/storage/indexedDb';
import type { StorageHealthReport } from '@/types/storage';

const INITIAL_STORAGE_REPORT: StorageHealthReport = {
  status: 'checking',
  dbName: FIELD_DB_NAME,
  schemaVersion: FIELD_DB_SCHEMA_VERSION,
  stores: [...FIELD_DB_STORES],
  usageBytes: null,
  quotaBytes: null,
  errorMessage: null,
};

export function useStorageHealth(): StorageHealthReport {
  const [report, setReport] = useState<StorageHealthReport>(INITIAL_STORAGE_REPORT);

  useEffect(() => {
    let active = true;
    void checkIndexedDbHealth().then((result) => {
      if (active) setReport(result);
    });
    return () => {
      active = false;
    };
  }, []);

  return report;
}
