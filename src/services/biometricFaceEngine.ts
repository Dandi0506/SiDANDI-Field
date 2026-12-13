// Lazy-loaded browser face detection, lightweight landmark liveness, and 128-d descriptor extraction.
// Uses @vladmandic/face-api with locally hosted models under /field/models/ (Strict CSP safe).

import type * as faceApiModule from '@vladmandic/face-api';

const MODELS_BASE_URL = '/field/models';
const DETECTOR_SCORE_THRESHOLD = 0.5;
const DETECTOR_INPUT_SIZE = 320;
const MIN_FACE_WIDTH_PX = 80;

type FaceApiModule = typeof faceApiModule;

let modelsLoadedPromise: Promise<FaceApiModule> | null = null;

async function ensureFaceModelsLoaded(
  onProgress?: (msg: string) => void,
): Promise<FaceApiModule> {
  if (!modelsLoadedPromise) {
    modelsLoadedPromise = (async () => {
      onProgress?.('Memuat modul pengenalan wajah lokal…');
      const faceapi = await import('@vladmandic/face-api');
      onProgress?.('Memuat bobot model wajah (~6,7 MB sekali unduh)…');
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(MODELS_BASE_URL),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODELS_BASE_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODELS_BASE_URL),
      ]);
      return faceapi;
    })().catch((err) => {
      modelsLoadedPromise = null;
      throw err;
    });
  }
  return modelsLoadedPromise;
}

export interface CapturedFaceVerification {
  readonly descriptor: ReadonlyArray<number>;
  readonly livenessPassed: true;
  readonly photoDataUrl: string;
}

interface LandmarkPoint {
  readonly x: number;
  readonly y: number;
}

function getEyeAspectRatio(eye: ReadonlyArray<LandmarkPoint>): number {
  const p0 = eye[0];
  const p1 = eye[1];
  const p2 = eye[2];
  const p3 = eye[3];
  const p4 = eye[4];
  const p5 = eye[5];
  if (!p0 || !p1 || !p2 || !p3 || !p4 || !p5) return 0.3;
  const dist = (a: LandmarkPoint, b: LandmarkPoint) => Math.hypot(a.x - b.x, a.y - b.y);
  const vertA = dist(p1, p5);
  const vertB = dist(p2, p4);
  const horiz = dist(p0, p3);
  return horiz > 0 ? (vertA + vertB) / (2 * horiz) : 0.3;
}

function getNoseTip(positions: ReadonlyArray<LandmarkPoint>): LandmarkPoint | null {
  if (positions.length <= 30) return null;
  return positions[30] ?? null;
}

function captureSnapshotDataUrl(video: HTMLVideoElement): string {
  const side = Math.min(video.videoWidth, video.videoHeight);
  const sx = Math.floor((video.videoWidth - side) / 2);
  const sy = Math.floor((video.videoHeight - side) / 2);
  const size = Math.max(1, Math.min(640, side));
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Gagal membaca frame gambar dari kamera.');
  }
  ctx.translate(size, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, sx, sy, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.8);
}

function createAbortError(): Error {
  const err = new Error('Pemindaian wajah dibatalkan.');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Runs 1-face framing check + lightweight landmark motion/blink liveness check (~1–4s)
 * and extracts normalized 128-dim descriptor + JPEG visual snapshot from the live camera.
 */
export async function verifyAndExtractFaceFromVideo(
  video: HTMLVideoElement,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal,
): Promise<CapturedFaceVerification> {
  throwIfAborted(signal);
  if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
    throw new Error('Kamera belum siap. Tunggu gambar tampil lalu coba lagi.');
  }

  const faceapi = await ensureFaceModelsLoaded(onProgress);
  throwIfAborted(signal);
  const options = new faceapi.TinyFaceDetectorOptions({
    inputSize: DETECTOR_INPUT_SIZE,
    scoreThreshold: DETECTOR_SCORE_THRESHOLD,
  });

  // HIGH-FLD-07: gunakan detector + landmark ringan selama loop liveness;
  // jalankan ResNet descriptor extraction (6.3 MB) hanya SEKALI setelah liveness lulus.
  const detectLandmarksOnly = () =>
    faceapi.detectAllFaces(video, options).withFaceLandmarks(true);
  const detectWithDescriptor = () =>
    faceapi.detectAllFaces(video, options).withFaceLandmarks(true).withFaceDescriptors();

  onProgress?.('Mencari posisi wajah…');
  const firstDetections = await detectLandmarksOnly();
  throwIfAborted(signal);
  const base = firstDetections[0];
  if (!base) {
    throw new Error('Wajah belum terlihat jelas. Posisikan wajah di tengah bingkai dengan cahaya cukup.');
  }
  if (firstDetections.length > 1) {
    throw new Error('Terlihat lebih dari satu wajah. Pastikan hanya wajah Anda di depan kamera.');
  }
  if (base.detection.box.width < MIN_FACE_WIDTH_PX) {
    throw new Error('Wajah terlalu jauh dari kamera. Dekatkan ponsel sekitar 30–50 cm.');
  }

  const baseLeftEye = base.landmarks.getLeftEye();
  const baseRightEye = base.landmarks.getRightEye();
  const baseEar = (getEyeAspectRatio(baseLeftEye) + getEyeAspectRatio(baseRightEye)) / 2;
  const baseNose = getNoseTip(base.landmarks.positions);

  onProgress?.('Kedipkan mata atau gerakkan kepala sedikit…');

  let livenessDetected = false;
  const deadline = Date.now() + 4200;

  while (Date.now() < deadline) {
    throwIfAborted(signal);
    await sleepAbortable(220, signal);
    throwIfAborted(signal);
    const nextDetections = await detectLandmarksOnly();
    throwIfAborted(signal);
    const curr = nextDetections[0];
    if (nextDetections.length !== 1 || !curr) continue;
    const currLeftEye = curr.landmarks.getLeftEye();
    const currRightEye = curr.landmarks.getRightEye();
    const currEar = (getEyeAspectRatio(currLeftEye) + getEyeAspectRatio(currRightEye)) / 2;
    const currNose = getNoseTip(curr.landmarks.positions);

    const blinkDelta = Math.abs(currEar - baseEar);
    const moveDelta =
      baseNose && currNose
        ? Math.hypot(currNose.x - baseNose.x, currNose.y - baseNose.y) /
          Math.max(1, base.detection.box.width)
        : 0;

    if (blinkDelta >= 0.032 || moveDelta >= 0.028) {
      livenessDetected = true;
      break;
    }
  }

  throwIfAborted(signal);
  if (!livenessDetected) {
    throw new Error(
      'Gerakan wajah belum terbaca. Silakan kedipkan mata atau gelengkan kepala sedikit lalu coba lagi.',
    );
  }

  onProgress?.('Wajah terdeteksi. Menyelesaikan verifikasi…');
  const finalDetections = await detectWithDescriptor();
  throwIfAborted(signal);
  const verified = finalDetections[0];
  if (finalDetections.length !== 1 || !verified) {
    throw new Error(
      'Wajah bergeser saat verifikasi akhir. Posisikan wajah kembali di tengah bingkai lalu coba lagi.',
    );
  }
  const finalDescriptor: number[] = Array.from(verified.descriptor, (v) => Number(v));
  const photoDataUrl = captureSnapshotDataUrl(video);
  return {
    descriptor: finalDescriptor,
    livenessPassed: true,
    photoDataUrl,
  };
}
