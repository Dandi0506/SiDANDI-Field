---
name: gate-cycle
description: >-
  Orchestrate one authorized frontend implementation sub-gate cycle on SiDANDI-Field (read ACTIVE_GATE & blueprint -> Gate Pause for Owner approval -> implement within gate scope -> run test/typecheck/lint/build -> isolated qa-reviewer -> optional /preview-fe -> update ACTIVE_GATE.md). Use when the user invokes /gate-cycle FE-<N>.
---

# Frontend Gate Cycle Orchestration (`/gate-cycle`)

Menjalankan tepat **satu siklus sub-gate** (`FE-1`..`FE-5`) pada `D:\DANDI2\SiDANDI-Field` berdasarkan `docs/ACTIVE_GATE.md` dan `docs/FE_ATTENDANCE_BLUEPRINT.md` (dengan menjaga `D:\DANDI2\SiDANDI` tetap 100% tidak disentuh).

## Alur Eksekusi Wajib

1. **Discovery & Pemeriksaan Blocker (`STRICT READ-ONLY`):**
   - Baca `docs/ACTIVE_GATE.md` dan `docs/FE_ATTENDANCE_BLUEPRINT.md` (serta kontrak backend terkait di `D:\DANDI2\SiDANDI/server/**` bila diperlukan).
   - Identifikasi sub-gate target (`next_subgate` atau argumen eksplisit seperti `/gate-cycle FE-3`) dan periksa apakah ada `open_owner_decisions` berstatus `OPEN` yang memblokir.

2. **Fase 1 — Rencana Eksekusi Read-Only:**
   - Susun daftar eksak file yang boleh dibuat/dimodifikasi, kontrak endpoint & payload bersih (0 field otoritatif server), pemetaan error via `src/domain/fieldErrors.ts`, serta target unit/contract tests baru dan `npm.cmd test`, `typecheck`, `lint`, `build`.
   - **WAJIB BERHENTI** menunggu persetujuan eksplisit Owner (`approve`) sebelum mengubah kode atau test apa pun.

3. **Fase 2 — Implementasi Sub-Gate (Hanya Setelah Otorisasi Owner):**
   - Kerjakan perubahan Strictly sesuai scope sub-gate, mematuhi Strict CSP (`src/styles/*.css`, nol inline `style={{}}` / `<style>` / `eval`), serta tidak menyentuh `D:\DANDI2\SiDANDI`.
   - Jalankan mandiri hingga hijau (`0` fail, `0` skip):
     - `npm.cmd test`
     - `npm.cmd run typecheck`
     - `npm.cmd run lint`
     - `npm.cmd run build`

4. **Fase 3 — Audit Independen (`qa-reviewer`, Sesi Terisolasi Read-Only):**
   - Delegasikan ke subagent terpisah (`qa-reviewer` / `research` terisolasi) untuk memverifikasi isolasi workspace, kesesuaian 1-to-1 dengan `FE_ATTENDANCE_BLUEPRINT.md` & backend `SiDANDI`, Strict CSP, dan menjalankan seluruh 4 perintah verifikasi hingga verdict **`PASS`**.
   - Jika `FAIL`, perbaiki temuan dan audit ulang (maksimal 2 iterasi; bila masih `FAIL`, STOP dan laporkan ke Owner).

5. **Fase 4 — Pembaruan Pointer (`docs/ACTIVE_GATE.md`), Opsional `/preview-fe`, & Tawaran `commit & push`:**
   - Setelah `qa-reviewer` menyatakan **`PASS`**:
     - Perbarui `docs/ACTIVE_GATE.md` (pindahkan sub-gate ke `completed_baseline_gates`, perbarui `next_subgate`, dan kembalikan `implementation_authorization` menunggu sub-gate berikutnya).
     - **Langkah Opsional Preview Browser (`/preview-fe`):** Jalankan alur `.agents/skills/preview-fe/SKILL.md` untuk membuka `http://localhost:5173/field/` dan memverifikasi viewport mobile (`360x800`), desktop (`1280x800`), console, serta Strict CSP — **atau tawarkan langsung ke Owner** jika sedang tidak berada dalam konteks GUI/browser.
     - Tampilkan ringkasan perubahan, hasil verifikasi, `git status --short`, dan tawarkan **`commit & push`** (dilarang commit/push otomatis tanpa instruksi Owner).
