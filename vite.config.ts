import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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

      const precacheRelPaths = allFiles
        .filter((rel) => rel !== 'sw.js' && !rel.endsWith('.map'))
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
  plugins: [react(), pwaPrecachePlugin(BASE_PATH)],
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
