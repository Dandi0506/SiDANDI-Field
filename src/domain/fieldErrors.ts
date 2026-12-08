/**
 * 1-to-1 Backend Error Code & UX Action Mapper (`FE-1`).
 *
 * Maps every verified HTTP status / error `code` from `D:\DANDI2\SiDANDI`
 * (`attendanceContract.mjs`, `fieldAttendance.mjs`, `field.mjs`, `fieldLogic.mjs`,
 * `auth.mjs`) and `httpClient.ts` (`UNSAFE_RETRY_SKIPPED`) into clear, actionable
 * Bahasa Indonesia messages for field operations.
 */

export interface FieldErrorUx {
  readonly code: string;
  readonly title: string;
  readonly message: string;
  readonly guidance: string;
  readonly retryable: boolean;
}

export interface MapFieldErrorInput {
  readonly status?: number;
  readonly code?: string | null;
  readonly fallbackMessage?: string | null;
}

const KNOWN_ERROR_UX: Readonly<Record<string, Omit<FieldErrorUx, 'code'>>> = {
  VALIDATION_ERROR: {
    title: 'Data Tidak Valid',
    message: 'Data atau format isian tidak memenuhi syarat server.',
    guidance: 'Periksa kembali kolom isian (format waktu, UUID, atau alasan wajib), lalu coba lagi.',
    retryable: false,
  },
  UNSUPPORTED_ATTENDANCE_SOURCE: {
    title: 'Sumber Absensi Tidak Didukung',
    message: 'Jenis sumber absensi ini belum didukung oleh sistem.',
    guidance: 'Hapus item antrean ini dan catat melalui jalur online atau pencatatan tradisional Supervisor.',
    retryable: false,
  },
  IMMUTABLE_FIELD_FORBIDDEN: {
    title: 'Kolom Terkunci Tidak Bisa Diubah',
    message: 'Koreksi mencoba mengubah identitas atau metadata yang dikunci sistem.',
    guidance: 'Hanya waktu absensi (`clientTimestamp`) atau referensi sumber yang dapat dikoreksi.',
    retryable: false,
  },
  NO_EFFECTIVE_CHANGE: {
    title: 'Tidak Ada Perubahan Data',
    message: 'Nilai waktu absensi dan referensi sumber masih sama dengan data sebelumnya.',
    guidance: 'Ubah waktu atau referensi sumber terlebih dahulu sebelum menyimpan koreksi.',
    retryable: false,
  },
  SELF_SUPERVISOR_NOT_ALLOWED: {
    title: 'Penetapan Supervisor Ditolak',
    message: 'Pegawai tidak dapat ditetapkan sebagai supervisor bagi dirinya sendiri.',
    guidance: 'Pilih supervisor lain yang berbeda dari pegawai pada penugasan ini.',
    retryable: false,
  },
  UNAUTHORIZED: {
    title: 'Sesi Berakhir',
    message: 'Sesi autentikasi Anda tidak valid atau sudah berakhir.',
    guidance: 'Silakan login kembali. Catatan antrean offline lokal di perangkat tetap aman.',
    retryable: false,
  },
  UNSAFE_RETRY_SKIPPED: {
    title: 'Sesi Diperbarui — Kirim Ulang Foto',
    message: 'Token sesi baru saja diperbarui saat upload foto berlangsung.',
    guidance: 'Foto selfie Anda masih tersimpan di form. Tekan tombol kirim sekali lagi (atau simpan offline dengan alasan bila sinyal lemah).',
    retryable: true,
  },
  TENANT_ACCESS_DENIED: {
    title: 'Akses Perusahaan / Proyek Ditolak',
    message: 'Data berada di luar cakupan perusahaan atau penugasan aktif Anda.',
    guidance: 'Muat ulang konteks penugasan terbaru. Jika ini antrean offline usang, hapus item dari antrean.',
    retryable: false,
  },
  FORBIDDEN: {
    title: 'Tidak Memiliki Wewenang',
    message: 'Peran akun Anda tidak berwenang menjalankan tindakan ini.',
    guidance: 'Pastikan akun sudah dipetakan ke pegawai aktif atau serahkan ke Supervisor proyek terkait.',
    retryable: false,
  },
  SELF_APPROVAL_FORBIDDEN: {
    title: 'Self-Approval Dilarang',
    message: 'Anda tidak dapat mencatat atau menyetujui/menolak absensi milik sendiri maupun yang Anda ubah.',
    guidance: 'Minta rekan Supervisor lain yang berwenang di proyek ini untuk memprosesnya.',
    retryable: false,
  },
  OFFLINE_REVIEW_SUPERVISOR_ONLY: {
    title: 'Khusus Supervisor Proyek',
    message: 'Review absensi offline hanya boleh dilakukan oleh Supervisor proyek terkait.',
    guidance: 'Serahkan persetujuan catatan offline ini kepada Supervisor proyek bersangkutan.',
    retryable: false,
  },
  REOPEN_ADMIN_ONLY: {
    title: 'Khusus Admin / HR Tenant',
    message: 'Hanya Admin/HR terverifikasi yang dapat membuka kembali review absensi (`review_reopen`).',
    guidance: 'Hubungi Admin/HR perusahaan jika catatan yang sudah final perlu dibuka kembali.',
    retryable: false,
  },
  ADMIN_CORRECTION_REQUIRES_REOPEN: {
    title: 'Wajib Reopen Terlebih Dahulu',
    message: 'Admin/HR hanya dapat mengoreksi di dalam siklus `review_reopen` yang aktif.',
    guidance: 'Jika status sudah `approved`/`rejected`, lakukan Reopen terlebih dahulu. Untuk `recorded_by_authority`, koordinasikan dengan Supervisor proyek.',
    retryable: false,
  },
  NOT_FOUND: {
    title: 'Data Tidak Ditemukan',
    message: 'Data atau media yang diminta tidak ditemukan di server.',
    guidance: 'Muat ulang halaman untuk memperbarui daftar data terbaru.',
    retryable: false,
  },
  METHOD_NOT_ALLOWED: {
    title: 'Metode Request Tidak Diizinkan',
    message: 'Endpoint server menolak metode permintaan yang dikirim.',
    guidance: 'Muat ulang aplikasi untuk memastikan versi terbaru aktif.',
    retryable: false,
  },
  DUPLICATE_ATTENDANCE: {
    title: 'Absensi Sudah Tercatat',
    message: 'Check-In atau Check-Out untuk tanggal kerja dan penugasan ini sudah tercatat di server.',
    guidance: 'Periksa riwayat absensi Anda. Jika berasal dari antrean offline, hapus item duplikat ini dari antrean.',
    retryable: false,
  },
  IDEMPOTENCY_CONFLICT: {
    title: 'Konflik ID Pengiriman',
    message: 'ID event pengiriman sudah dipakai atau bertabrakan di server.',
    guidance: 'Hapus item konflik ini dari antrean offline agar tidak gagal berulang, lalu cek riwayat absensi.',
    retryable: false,
  },
  IDEMPOTENCY_KEY_PAYLOAD_MISMATCH: {
    title: 'Payload Berubah pada ID Sama',
    message: 'ID event sudah tercatat di server sebelumnya dengan isi data berbeda.',
    guidance: 'Hapus item konflik ini dari antrean lokal dan periksa riwayat di server.',
    retryable: false,
  },
  MEDIA_ALREADY_USED: {
    title: 'Foto Sudah Digunakan',
    message: 'Foto selfie ini sudah terpasang pada catatan absensi lain.',
    guidance: 'Ambil ulang foto selfie baru atau pilih alasan bypass foto jika mendesak.',
    retryable: false,
  },
  INVALID_REVIEW_STATE: {
    title: 'Status Sudah Berubah',
    message: 'Catatan absensi ini tidak lagi berada pada status `pending` untuk direview.',
    guidance: 'Muat ulang daftar review untuk melihat status terbaru.',
    retryable: false,
  },
  INVALID_REOPEN_STATE: {
    title: 'Tidak Dapat Di-Reopen',
    message: 'Hanya catatan berstatus `approved` atau `rejected` yang dapat dibuka kembali.',
    guidance: 'Muat ulang data absensi untuk melihat status terbarunya.',
    retryable: false,
  },
  UNSUPPORTED_CORRECTION_STATE: {
    title: 'Status Tidak Mendukung Koreksi',
    message: 'Status atau sumber absensi saat ini tidak mengizinkan koreksi maupun resubmit.',
    guidance: 'Pastikan item masih memenuhi syarat (mis. proposal Operator berstatus ditolak) dan muat ulang data.',
    retryable: false,
  },
  STALE_REVISION_CONFLICT: {
    title: 'Konflik Versi Revisi',
    message: 'Data di server telah diubah oleh pengguna lain sejak terakhir Anda memuat.',
    guidance: 'Muat ulang data terbaru terlebih dahulu sebelum mengulang koreksi.',
    retryable: false,
  },
  TIMESHEET_LOCKED: {
    title: 'Timesheet Terkunci',
    message: 'Timesheet tidak berada pada status `draft` atau `rejected`.',
    guidance: 'Muat ulang status timesheet sebelum melakukan perubahan.',
    retryable: false,
  },
  PAYLOAD_TOO_LARGE: {
    title: 'Ukuran Foto Terlalu Besar',
    message: 'Ukuran foto melebihi batas maksimal 1 MB.',
    guidance: 'Ambil ulang foto dengan pencahayaan wajar atau gunakan alasan bypass jika kamera bermasalah.',
    retryable: false,
  },
  FUTURE_TIMESTAMP_NOT_ALLOWED: {
    title: 'Jam Perangkat Terlalu Maju',
    message: 'Waktu pencatatan melebihi batas toleransi waktu server (> 5 menit).',
    guidance: 'Atur jam perangkat ke waktu otomatis (NTP), hapus item ditolak ini, dan hubungi Supervisor bila perlu pencatatan manual.',
    retryable: false,
  },
  ASSIGNMENT_DATE_OUT_OF_RANGE: {
    title: 'Tanggal Di Luar Masa Penugasan',
    message: 'Tanggal absensi berada di luar rentang aktif `start_date..end_date` penugasan proyek.',
    guidance: 'Hapus item ini dari antrean lokal dan hubungi Operator/Supervisor atau Admin untuk perpanjangan penugasan.',
    retryable: false,
  },
  ASSIGNMENT_INACTIVE: {
    title: 'Penugasan Proyek Tidak Aktif',
    message: 'Penugasan proyek sudah berakhir atau dinonaktifkan di server.',
    guidance: 'Muat ulang daftar proyek aktif Anda. Jika ada antrean lokal, hapus item yang penugasannya sudah tidak aktif.',
    retryable: false,
  },
  WORK_DATE_CHANGE_NOT_ALLOWED: {
    title: 'Pergeseran Tanggal Ditolak',
    message: 'Koreksi jam tidak boleh menggeser `work_date` check-in atau tanggal lokal check-out.',
    guidance: 'Sesuaikan jam tetap di hari lokal yang sama sesuai aturan Gate 3.2.',
    retryable: false,
  },
  INVALID_PAIRED_CHECK_IN: {
    title: 'Pasangan Check-In Tidak Valid',
    message: 'Pasangan check-in tidak valid atau selisih check-in ke check-out melebihi 18 jam.',
    guidance: 'Periksa urutan jam check-in dan check-out (maksimal 18 jam). Hapus antrean gagal jika sudah kedaluwarsa dan koordinasikan dengan Supervisor.',
    retryable: false,
  },
  NO_OPEN_CHECK_IN: {
    title: 'Belum Ada Check-In Terbuka',
    message: 'Check-out ditolak karena tidak ditemukan check-in terbuka dalam jendela 18 jam.',
    guidance: 'Pastikan check-in hari ini sudah tercatat di server; jika item check-in gagal sebelumnya, hapus check-out ini dari antrean dan hubungi Supervisor.',
    retryable: false,
  },
  SERVICE_UNAVAILABLE: {
    title: 'Server Database Sedang Tidak Tersedia',
    message: 'Layanan database server sementara tidak tersedia (503).',
    guidance: 'Anda dapat tetap memeriksa antrean lokal atau mencatat secara offline dan sinkronkan ulang nanti.',
    retryable: true,
  },
  TRANSIENT_DB_ERROR: {
    title: 'Server Sibuk Sementara',
    message: 'Terjadi konflik konkurensi sementara di database.',
    guidance: 'Antrean pending akan dipertahankan untuk dicoba ulang. Untuk aksi review/reopen/koreksi, tekan tombol ulang secara manual.',
    retryable: true,
  },
  MEDIA_STORAGE_UNAVAILABLE: {
    title: 'Penyimpanan Foto Tidak Tersedia',
    message: 'Layanan penyimpanan foto sementara tidak dapat diakses.',
    guidance: 'Coba upload ulang beberapa saat lagi atau gunakan alasan bypass foto jika mendesak.',
    retryable: true,
  },
  BIOMETRIC_NOT_ENROLLED: {
    title: 'Wajah Belum Terdaftar',
    message: 'Wajah Anda belum terdaftar untuk verifikasi biometrik.',
    guidance: 'Daftarkan wajah Anda di menu Profil (Pendaftaran Wajah), atau pilih mode Foto Bukti Digital.',
    retryable: false,
  },
  BIOMETRIC_MISMATCH: {
    title: 'Wajah Tidak Cocok',
    message: 'Wajah pada kamera tidak cocok dengan data wajah terdaftar.',
    guidance: 'Pastikan pencahayaan cukup, lepas masker/kacamata gelap, lalu coba ulang atau gunakan Foto Bukti Digital.',
    retryable: false,
  },
};

export function mapFieldErrorToUx(input: MapFieldErrorInput): FieldErrorUx {
  const cleanCode = (input.code ?? '').trim().toUpperCase();
  const fallback = (input.fallbackMessage ?? '').trim();

  if (cleanCode && Object.hasOwn(KNOWN_ERROR_UX, cleanCode)) {
    const entry = KNOWN_ERROR_UX[cleanCode]!;
    return {
      code: cleanCode,
      ...entry,
      message: fallback || entry.message,
    };
  }

  if (input.status === 429) {
    return {
      code: cleanCode || 'RATE_LIMITED',
      title: 'Terlalu Banyak Percobaan',
      message: fallback || 'Terlalu banyak percobaan gagal berturut-turut.',
      guidance: 'Tunggu beberapa menit sebelum mencoba login kembali.',
      retryable: false,
    };
  }

  if (input.status === 401) {
    const unauth = KNOWN_ERROR_UX['UNAUTHORIZED']!;
    return { code: cleanCode || 'UNAUTHORIZED', ...unauth, message: fallback || unauth.message };
  }

  if (input.status === 503) {
    const svc = KNOWN_ERROR_UX['SERVICE_UNAVAILABLE']!;
    return { code: cleanCode || 'SERVICE_UNAVAILABLE', ...svc, message: fallback || svc.message };
  }

  return {
    code: cleanCode || 'UNKNOWN',
    title: 'Terjadi Kesalahan',
    message: fallback || 'Permintaan tidak dapat diproses oleh server.',
    guidance: 'Periksa kembali koneksi serta data Anda, lalu coba beberapa saat lagi.',
    retryable: (input.status ?? 0) >= 500 || (input.status ?? 0) === 0,
  };
}

/**
 * Extracts contextual recovery guidance (`OOD-FE-1 = Opsi A LOCKED`)
 * from `OfflineAttendanceQueueItem.lastError` stored as `"CODE: message"`,
 * bare error code, or backend error text.
 */
export function formatOfflineQueueErrorGuidance(rawError: string | null | undefined): string | null {
  const clean = (rawError ?? '').trim();
  if (!clean) return null;

  const exactCodeMatch = /^([A-Z][A-Z0-9_]{2,})(?:\s*[:-]|$)/.exec(clean);
  if (exactCodeMatch?.[1]) {
    const mapped = mapFieldErrorToUx({ code: exactCodeMatch[1], fallbackMessage: clean });
    if (mapped.code !== 'UNKNOWN') {
      return mapped.guidance;
    }
  }

  const embeddedCodeMatch = /\b([A-Z]+_[A-Z0-9_]+)\b/.exec(clean);
  if (embeddedCodeMatch?.[1] && Object.hasOwn(KNOWN_ERROR_UX, embeddedCodeMatch[1])) {
    return KNOWN_ERROR_UX[embeddedCodeMatch[1]]!.guidance;
  }

  return 'Catatan gagal disinkronkan permanen. Hapus item ini dari antrean lalu periksa riwayat absensi atau hubungi Supervisor proyek.';
}
