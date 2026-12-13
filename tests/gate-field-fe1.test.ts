import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { verifyAndExtractFaceFromVideo } from '../src/services/biometricFaceEngine.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

describe('Gate FIELD-FE-1 — PWA Head, Camera Lifecycle & Biometric Guard', () => {
  it('[HIGH-01] index.html & dist/index.html bebas /field/field/ dan mengarah tepat ke /field/manifest.webmanifest & /field/icons/...', () => {
    const srcHtml = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.doesNotMatch(srcHtml, /%BASE_URL%/);
    assert.match(srcHtml, /href="\/manifest\.webmanifest"/);
    assert.match(srcHtml, /href="\/icons\/favicon\.svg"/);
    assert.match(srcHtml, /href="\/icons\/apple-touch-icon\.png"/);

    const distHtmlPath = path.join(ROOT, 'dist/index.html');
    if (existsSync(distHtmlPath)) {
      const distHtml = readFileSync(distHtmlPath, 'utf8');
      assert.doesNotMatch(distHtml, /\/field\/field\//);
      assert.match(distHtml, /href="\/field\/manifest\.webmanifest"/);
      assert.match(distHtml, /href="\/field\/icons\/favicon\.svg"/);
      assert.match(distHtml, /href="\/field\/icons\/apple-touch-icon\.png"/);
    }
  });

  it('[MED-06] verifyAndExtractFaceFromVideo langsung berhenti pada AbortSignal tanpa memuat ResNet', async () => {
    const controller = new AbortController();
    controller.abort();
    const fakeVideo = { videoWidth: 640, videoHeight: 480 } as unknown as HTMLVideoElement;
    await assert.rejects(
      () => verifyAndExtractFaceFromVideo(fakeVideo, undefined, controller.signal),
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
  });

  it('[HIGH-03 & MED-04] AttendanceSection & BiometricEnrollmentCard mencegah stream leak, double-open, memanggil video.play(), dan menangani track.onended', () => {
    for (const rel of [
      'src/components/AttendanceSection.tsx',
      'src/components/BiometricEnrollmentCard.tsx',
    ]) {
      const src = readFileSync(path.join(ROOT, rel), 'utf8');
      assert.match(src, /mountedRef/, `${rel} wajib memiliki mountedRef`);
      assert.match(src, /openingCamera/, `${rel} wajib memiliki openingCamera guard`);
      assert.match(src, /if \(!mountedRef\.current\)[\s\S]*?track\.stop\(\)/, `${rel} wajib stop track jika unmount saat getUserMedia pending`);
      assert.match(src, /track\.onended\s*=/, `${rel} wajib memasang listener track.onended`);
      assert.match(src, /videoRef\.current\.play\(\)\.catch/, `${rel} wajib memanggil video.play() eksplisit`);
      assert.match(src, /scanAbortRef\.current\?\.abort\(\)/, `${rel} wajib membatalkan scan via AbortController`);
    }
  });

  it('[HIGH-04] AttendanceSection mereset cameraError/submitError saat pindah tab dan hanya auto-pilih biometric 1x via hasInitializedProofModeRef', () => {
    const src = readFileSync(path.join(ROOT, 'src/components/AttendanceSection.tsx'), 'utf8');
    assert.match(src, /hasInitializedProofModeRef/);
    assert.match(src, /if \(!hasInitializedProofModeRef\.current\)/);
    const resetMatches = src.match(/setCameraError\(null\);\s*setSubmitError\(null\);/g) || [];
    assert.ok(resetMatches.length >= 3, 'ketiga tab verifikasi (dan navigasi keyboard) wajib mereset cameraError & submitError');
  });

  it('[MED-05 & LOW-02] BiometricEnrollmentCard membedakan state error 503 + tombol Coba Lagi dari Belum terdaftar & .status-dot memiliki warna default', () => {
    const cardSrc = readFileSync(path.join(ROOT, 'src/components/BiometricEnrollmentCard.tsx'), 'utf8');
    assert.match(cardSrc, /isInitialError/);
    assert.match(cardSrc, /Gagal memuat/);
    assert.match(cardSrc, /reloadStatus\(\)/);
    assert.match(cardSrc, /Coba Lagi/);

    const globalCss = readFileSync(path.join(ROOT, 'src/styles/global.css'), 'utf8');
    assert.match(globalCss, /\.status-dot\s*\{[\s\S]*background-color:\s*var\(--color-text-muted\)/);
  });
});
