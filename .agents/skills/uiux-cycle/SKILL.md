---
name: uiux-cycle
description: >-
  Orchestrate a mobile-first UI/UX specification and implementation cycle for a target feature/screen (read blueprint & tokens -> uiux-designer spec -> STOP for Owner sign-off -> executor -> qa-reviewer with test/CSP/build check -> optional /preview-fe before commit & push). Use when the user invokes /uiux-cycle <nama fitur/layar>.
---

# UI/UX Design & Implementation Cycle (`/uiux-cycle`)

Menjalankan alur terstruktur untuk merancang, mengunci bersama Owner, mengimplementasikan, dan memverifikasi satu fitur atau layar target pada `D:\DANDI2\SiDANDI-Field` (contoh: `/uiux-cycle Supervisor Review Queue`).

## Argumen Input
- Nama fitur atau layar target (mis. `Supervisor Review Queue`, `Operator Traditional Proposal`, `Admin Summary Breakdown`).

## Alur Eksekusi Wajib (6 Tahap)

1. **Discovery & Konteks Teknis (Read-Only):**
   - Baca `docs/ACTIVE_GATE.md` dan `docs/FE_ATTENDANCE_BLUEPRINT.md` (termasuk RBAC, payload bersih, error table Section 5, dan keputusan `LOCKED` seperti `OOD-FE-1..3`).
   - Baca token desain dan stylesheet eksisting (`src/styles/tokens.css`, `src/styles/global.css`, `src/styles/field-shell.css`) serta komponen eksisting yang relevan di `src/components/` & `src/pages/`.

2. **Fase 1 — `uiux-designer` (Strict Read-Only):**
   - Panggil subagent menggunakan instruksi `.agents/agents/uiux-designer.md` dengan konteks fitur target dari Langkah 1.
   - Hasilkan spesifikasi lengkap meliputi:
     - Hierarki visual & struktur tata letak mobile-first (`>= 360px`, area sentuh minimal `44x44px`).
     - Breakdown komponen & class CSS eksternal (Strict CSP compliant, nol inline `style={{}}` / `<style>`).
     - State matrix lengkap untuk ke-5 state wajib: **`loading`**, **`empty`**, **`populated`**, **`offline/503`**, dan **`error/conflict`**.
     - Copywriting Bahasa Indonesia operasional untuk judul, label tombol, helper text, dan pemetaan error backend 1-to-1.
     - Perilaku layout mobile (`360px`) vs desktop (`>= 768px`).

3. **Gate Pause — Persetujuan Eksplisit Owner (`MANDATORY STOP`):**
   - Tampilkan spesifikasi hasil `uiux-designer` kepada Owner secara ringkas dan jelas.
   - **WAJIB BERHENTI** menunggu persetujuan atau catatan revisi dari Owner. Dilarang menulis atau mengubah file kode aplikasi/test sebelum Owner menyetujui spesifikasi layar.

4. **Fase 2 — Implementasi (`executor`, Hanya Setelah Persetujuan Owner):**
   - Delegasikan implementasi ke `executor` sesuai blueprint, spesifikasi UI/UX yang disetujui, kontrak payload bersih (0 field otoritatif server), pemetaan error `src/domain/fieldErrors.ts`, serta unit/state test baru.
   - Pastikan seluruh styling memakai CSS eksternal (`src/styles/*.css`) dan zero inline `style={{}}`.

5. **Fase 3 — Verifikasi Independen (`qa-reviewer`):**
   - Delegasikan audit ke subagent terpisah (`qa-reviewer` / `research` terisolasi) untuk memverifikasi:
     - Kepatuhan 1-to-1 dengan spesifikasi UI/UX, `docs/FE_ATTENDANCE_BLUEPRINT.md`, dan backend `D:\DANDI2\SiDANDI` (tanpa mengubah `D:\DANDI2\SiDANDI`).
     - `npm.cmd test`, `npm.cmd run typecheck`, `npm.cmd run lint`, dan `npm.cmd run build` hijau (0 fail, 0 skip).
     - Static guard Strict CSP lolos penuh.
     - Pengecekan visual pada viewport mobile (`360px`) dan desktop bila dev server tersedia (gunakan `browser` subagent atau catat `NOT VERIFIED` secara jujur bila dev server tidak dijalankan).

6. **Langkah Opsional Pasca `qa-reviewer` `PASS` — `/preview-fe` & Konfirmasi `commit & push`:**
   - Setelah `qa-reviewer` menyatakan **`PASS`**, jalankan alur `.agents/skills/preview-fe/SKILL.md` (`/preview-fe`) untuk membuka `http://localhost:5173/field/` dan memverifikasi visual `360x800` & `1280x800`, 0 runtime error, serta 0 pelanggaran Strict CSP — **atau tawarkan langsung ke Owner** jika sedang tidak berada dalam konteks GUI/browser — **sebelum** menawarkan `git commit & push`.
