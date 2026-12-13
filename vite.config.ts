import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const BASE_PATH = '/field/';
const DEFAULT_DEV_API_TARGET = 'http://127.0.0.1:3001';
const DEV_API_TARGET = (process.env.SIDANDI_API_TARGET || DEFAULT_DEV_API_TARGET).trim();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function collectFiles(rootDir: string, currentDir = rootDir): string[] {
  const entries = readdirSync(currentDir);
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      files.push(...collectFiles(rootDir, fullPath));
    } else {
      files.push(path.relative(rootDir, fullPath).split(path.sep).join('/'));
    }
  }
  return files;
}

const FACE_API_MODEL_FILES = [
  'tiny_face_detector_model-weights_manifest.json',
  'tiny_face_detector_model.bin',
  'face_landmark_68_tiny_model-weights_manifest.json',
  'face_landmark_68_tiny_model.bin',
  'face_recognition_model-weights_manifest.json',
  'face_recognition_model.bin',
] as const;

const FACE_API_MODEL_SET = new Set<string>(FACE_API_MODEL_FILES);

/**
 * Serves & bundles local TensorFlow/face-api model weights under /field/models/
 * so browser biometric verification satisfies Strict CSP (zero CDN) & offline cache.
 */
function faceApiModelsPlugin(basePath: string): Plugin {
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
  const modelsPrefix = `${normalizedBase}models/`;
  const sourceDir = path.resolve(__dirname, 'node_modules/@vladmandic/face-api/model');

  return {
    name: 'sidandi-field-face-models',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = (req.url || '').split('?')[0] ?? '';
        if (!rawUrl.startsWith(modelsPrefix)) {
          next();
          return;
        }
        const fileName = rawUrl.slice(modelsPrefix.length);
        if (!FACE_API_MODEL_SET.has(fileName)) {
          res.statusCode = 404;
          res.end('Model not found');
          return;
        }
        const filePath = path.join(sourceDir, fileName);
        if (!existsSync(filePath)) {
          res.statusCode = 404;
          res.end('Model file missing');
          return;
        }
        res.setHeader(
          'Content-Type',
          fileName.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/octet-stream',
        );
        res.setHeader('Cache-Control', 'public, max-age=3600');
        createReadStream(filePath).pipe(res);
      });
    },
    closeBundle() {
      const targetDir = path.resolve(__dirname, 'dist/models');
      mkdirSync(targetDir, { recursive: true });
      for (const fileName of FACE_API_MODEL_FILES) {
        const src = path.join(sourceDir, fileName);
        if (!existsSync(src)) {
          throw new Error(`Missing @vladmandic/face-api model file: ${src}`);
        }
        copyFileSync(src, path.join(targetDir, fileName));
      }
    },
  };
}

/**
 * Injects deterministic precache asset list and cache version into dist/sw.js
 * during production build so hashed Vite bundles are precached under /field/.
 */
function pwaPrecachePlugin(basePath: string): Plugin {
  const normalizedBase = basePath.endsWith('/') ? basePath : `${basePath}/`;
  return {
    name: 'sidandi-field-pwa-precache',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist');
      const swPath = path.join(distDir, 'sw.js');
      const allFiles = collectFiles(distDir);

      // HIGH-FLD-06: kecualikan chunk face-api (~1.3 MB) dari eager precache agar install SW cepat di 2G/3G
      const precacheRelPaths = allFiles
        .filter(
          (rel) =>
            rel !== 'sw.js' &&
            !rel.endsWith('.map') &&
            !rel.startsWith('models/') &&
            !/face-api/i.test(rel),
        )
        .sort();

      const precacheUrls = [
        normalizedBase,
        ...precacheRelPaths.map((rel) => `${normalizedBase}${rel}`),
      ];

      const hash = createHash('sha256');
      for (const rel of precacheRelPaths) {
        hash.update(rel);
        hash.update(readFileSync(path.join(distDir, rel)));
      }
      const cacheVersion = `sidandi-field-${hash.digest('hex').slice(0, 12)}`;

      const swTemplate = readFileSync(swPath, 'utf8');
      const swBuilt = swTemplate
        .replace('__SIDANDI_FIELD_CACHE_VERSION__', cacheVersion)
        .replace(
          '["__SIDANDI_FIELD_PRECACHE_PLACEHOLDER__"]',
          JSON.stringify(precacheUrls, null, 2),
        );

      writeFileSync(swPath, swBuilt, 'utf8');
    },
  };
}

export default defineConfig({
  base: BASE_PATH,
  plugins: [react(), faceApiModelsPlugin(BASE_PATH), pwaPrecachePlugin(BASE_PATH)],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    // Same-origin dev proxy to local main SiDANDI backend (override via SIDANDI_API_TARGET).
    // Preserves request headers and HttpOnly refresh cookies without hardcoding production URLs.
    proxy: {
      '/api': {
        target: DEV_API_TARGET,
        changeOrigin: false,
        secure: false,
      },
    },
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
  },
});
