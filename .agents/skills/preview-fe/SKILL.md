---
name: preview-fe
description: >-
  Start the local SiDANDI-Field Vite dev server on port 5173, open http://localhost:5173/field/ in Antigravity's built-in browser subagent, verify mobile (360x800) & desktop (1280x800) viewports, console errors, and Strict CSP compliance with strictly read-only navigation, and keep the dev server running for interactive Owner testing. Use when the user invokes /preview-fe or after qa-reviewer PASS on FE changes.
---

# Preview & Browser Verification FE (`/preview-fe`)

Menjalankan aplikasi `SiDANDI-Field` secara lokal dan memverifikasi tampilan, konsol browser, Strict CSP, serta tata letak responsif langsung melalui built-in browser Antigravity setelah update kode FE.

## Konteks Konfigurasi (`vite.config.ts` & `package.json`)
- **Base Path:** `/field/` (URL utama: `http://localhost:5173/field/`)
- **Dev Server:** `npm.cmd run dev` (`vite`, `port: 5173`, `strictPort: true`)
- **API Proxy:** `/api` diarahkan ke `SIDANDI_API_TARGET` (default `http://127.0.0.1:3001`)

## Alur Eksekusi Wajib (4 Langkah)

1. **Cek & Jalankan Dev Server Lokal (`localhost:5173`):**
   - Periksa apakah dev server Vite pada port `5173` sudah aktif (`manage_task` action `'list'` atau cek proses/listening port `5173`).
   - Jika belum berjalan, jalankan `npm.cmd run dev` (atau `npm.cmd run dev -- --port 5173`) di direktori `D:\DANDI2\SiDANDI-Field` sebagai daemon background process (`IsDaemon: true`), lalu tunggu singkat hingga Vite siap menerima request pada `http://localhost:5173/field/`.
   - *Catatan:* Jangan mengganti ke port lain karena `vite.config.ts` menetapkan `strictPort: true` (`5173`).

2. **Buka di Built-In Browser Antigravity (`browser` Subagent):**
   - Delegasikan langsung ke subagent **`browser`** (`Model: "flash"` sesuai kebijakan default subagent browser) untuk membuka `http://localhost:5173/field/`.
   - Hindari melakukan scraping/polling URL secara manual memakai `curl` atau script shell saat ingin memverifikasi browser; serahkan verifikasi UI & console ke subagent `browser`.

3. **Verifikasi Visual, Console, Network, & Keamanan (`STRICT READ-ONLY Navigation`):**
   Instruksikan subagent `browser` untuk memeriksa dan melaporkan:
   - **Viewport Mobile (`360x800`) & Desktop (`1280x800`):**
     - Tidak ada elemen terpotong (*clipping*), tidak ada horizontal overflow pada `document.documentElement` / body, navigasi bawah `.field-nav` rapi pada 3–5 tab, dan tombol sentuh nyaman (`>= 44x44px`).
   - **Browser Console & Network:**
     - **0 uncaught runtime error** (`pageerror` / console `error` aplikasi).
     - **0 pelanggaran Strict CSP** (tidak ada `Refused to execute inline script`, `Refused to apply inline style`, atau blocked inline handler).
     - *(Catatan jujur bila backend lokal port `3001` tidak dijalankan: kegagalan koneksi proxy `/api/*` hanya dicatat sebagai informasi bahwa backend tidak aktif saat preview, bukan pelanggaran CSP.)*
   - **Navigasi Strictly Read-Only:**
     - Lakukan inspeksi navigasi layar yang baru diubah (mis. halaman login, rute publik/shell, atau layar terproteksi bila sesi test aktif) **tanpa mengirim data tulis (`POST`/`PUT`/`PATCH`/`DELETE`)** ke API live jika proxy terhubung ke server Development.

4. **Biarkan Server Aktif & Laporkan ke Owner:**
   - **JANGAN matikan** dev server lokal setelah selesai agar Owner dapat langsung mencoba aplikasi secara interaktif di panel browser Antigravity.
   - Laporkan kepada Owner:
     - **URL Aktif:** `http://localhost:5173/field/`
     - **Ringkasan Verifikasi Browser** (hasil cek viewport `360x800` & `1280x800`, status console error, status Strict CSP, serta daftar rute/layar yang diamati sesuai `BROWSER_HOST_FACTS`).
     - **Cara Menghentikan Server Bila Diperlukan:**
       - Minta agen menghentikan background task dev server (`manage_task` `'kill'` pada task ID Vite), **atau** hentikan proses Node/Vite di terminal (`Get-Process node` / hentikan proses yang mendengarkan port `5173`).
