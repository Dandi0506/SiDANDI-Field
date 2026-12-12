import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT_DIR = path.resolve(process.cwd());

function collectSrcFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSrcFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('Gate AUD-5B — Dead Phase 0 Cleanup, Doc Sync & Cross-Tab Removal', () => {
  it('removes 4 dead Phase 0 files while preserving src/types/storage.ts used by indexedDb.ts', () => {
    const removedFiles = [
      'src/pages/FoundationHomePage.tsx',
      'src/features/featureRegistry.ts',
      'src/hooks/useStorageHealth.ts',
      'src/services/storageHealthService.ts',
    ];
    for (const rel of removedFiles) {
      assert.equal(
        fs.existsSync(path.join(ROOT_DIR, rel)),
        false,
        `Dead Phase 0 file must be deleted: ${rel}`,
      );
    }

    assert.equal(
      fs.existsSync(path.join(ROOT_DIR, 'src/types/storage.ts')),
      true,
      'src/types/storage.ts is imported by src/storage/indexedDb.ts and must remain',
    );

    const srcFiles = collectSrcFiles(path.join(ROOT_DIR, 'src'));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      assert.doesNotMatch(
        content,
        /FoundationHomePage|featureRegistry|useStorageHealth|storageHealthService/,
        `Stale reference to deleted Phase 0 file in ${file}`,
      );
    }
  });

  it('broadcasts offline queue removal across tabs in FieldHomePage', () => {
    const homeSrc = fs.readFileSync(
      path.join(ROOT_DIR, 'src/pages/FieldHomePage.tsx'),
      'utf8',
    );
    assert.match(homeSrc, /broadcastOfflineQueueChanged\('removed'\)/);
  });

  it('keeps ACTIVE_GATE, ARCHITECTURE, and FE_ATTENDANCE_BLUEPRINT synchronized through Gate AUD-5B', () => {
    const activeGate = fs.readFileSync(
      path.join(ROOT_DIR, 'docs/ACTIVE_GATE.md'),
      'utf8',
    );
    assert.match(activeGate, /Gate AUD-4B/);
    assert.match(activeGate, /Gate AUD-5B/);
    assert.match(activeGate, /OOD-FIELD-SCROLL-MODEL/);
    assert.match(activeGate, /OOD-FIELD-OFFLINE-SYNC/);
    assert.match(activeGate, /OOD-FIELD-TENANT-HEADER/);

    const architecture = fs.readFileSync(
      path.join(ROOT_DIR, 'docs/ARCHITECTURE.md'),
      'utf8',
    );
    assert.match(architecture, /AdminHrPage\.tsx/);
    assert.match(architecture, /MODELS_CACHE_NAME/);
    assert.match(architecture, /OOD-FIELD-SCROLL-MODEL/);
    assert.match(architecture, /OOD-FIELD-OFFLINE-SYNC/);
    assert.doesNotMatch(architecture, /FoundationHomePage/);
    assert.doesNotMatch(architecture, /featureRegistry/);

    const blueprint = fs.readFileSync(
      path.join(ROOT_DIR, 'docs/FE_ATTENDANCE_BLUEPRINT.md'),
      'utf8',
    );
    assert.match(blueprint, /AdminHrPage\.tsx/);
    assert.match(blueprint, /TwoFactorSetupGate\.tsx/);
    assert.match(blueprint, /syncCoordinator\.ts/);
    assert.doesNotMatch(blueprint, /FoundationHomePage/);
  });
});
