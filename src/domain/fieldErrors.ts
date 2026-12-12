/**
 * Backend Error Code to Clear Indonesian User Guidance Mapper.
 * Every user-facing string avoids technical/code jargon.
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
    title: 'Data Belum Lengkap',
    message: 'Beberapa isian belum sesuai ketentuan.',
    guidance: 'Periksa kembali jam, tanggal, dan catatan yang Anda masukkan lalu coba lagi.',
    retryable: false,
  },
  UNSUPPORTED_ATTENDANCE_SOURCE: {
    title: 'Catatan Tidak Didukung',
    message: 'Jenis catatan absensi ini tidak dapat diproses.',
    guidance: 'Hapus catatan yang tertunda ini lalu catat ulang saat terhubung ke internet.',
    retryable: false,
  },
  IMMUTABLE_FIELD_FORBIDDEN: {
    title: 'Bagian Ini Tidak Dapat Diubah',
    message: 'Identitas pegawai dan proyek pada catatan kehadiran sudah dikunci.',
    guidance: 'Anda hanya dapat mengubah jam kehadiran atau keterangan buku hadir.',
    retryable: false,
  },
  NO_EFFECTIVE_CHANGE: {
    title: 'Belum Ada Perubahan',
    message: 'Jam kehadiran dan keterangan sumber masih sama seperti sebelumnya.',
    guidance: 'Ubah jam atau keterangan sumber terlebih dahulu sebelum menyimpan.',
    retryable: false,
  },
  SELF_SUPERVISOR_NOT_ALLOWED: {
    title: 'Supervisor Tidak Valid',
    message: 'Pegawai tidak dapat menjadi pengawas untuk dirinya sendiri.',
    guidance: 'Pilih rekan Supervisor lain untuk proyek ini.',
    retryable: false,
  },
  UNAUTHORIZED: {
    title: 'Sesi Masuk Berakhir',
    message: 'Demi keamanan, silakan masuk kembali ke akun Anda.',
    guidance: 'Catatan absensi offline yang tersimpan di perangkat ini tetap aman.',
    retryable: false,
  },
  TWO_FA_SETUP_REQUIRED: {
    title: 'Aktifkan Verifikasi 2 Langkah',
    message: 'Akun Anda diwajibkan mengaktifkan Verifikasi 2 Langkah sebelum melanjutkan.',
    guidance: 'Selesaikan aktivasi 2FA di layar pengaturan untuk membuka penuh fitur SiDANDI Field.',
    retryable: false,
  },
  UNSAFE_RETRY_SKIPPED: {
    title: 'Sesi Baru Diperbarui',
    message: 'Sesi Anda baru saja diperbarui saat pengiriman foto.',
    guidance: 'Foto Anda masih tersimpan. Tekan tombol kirim sekali lagi.',
    retryable: true,
  },
  TENANT_ACCESS_DENIED: {
    title: 'Akses Proyek Dibatasi',
    message: 'Data ini berada di luar cakupan perusahaan atau proyek aktif Anda.',
    guidance: 'Muat ulang daftar proyek terbaru Anda sebelum mencoba lagi.',
    retryable: false,
  },
  FORBIDDEN: {
    title: 'Akses Tidak Diizinkan',
    message: 'Akun Anda tidak memiliki kewenangan untuk melakukan tindakan ini.',
    guidance: 'Pastikan Anda terhubung ke data pegawai atau hubungi Supervisor proyek.',
    retryable: false,
  },
  SELF_APPROVAL_FORBIDDEN: {
    title: 'Tidak Dapat Memproses Sendiri',
    message: 'Demi keakuratan data, Anda tidak dapat menyetujui atau mengubah catatan absensi sendiri.',
    guidance: 'Minta rekan Supervisor lain yang berwenang di proyek ini untuk memprosesnya.',
    retryable: false,
  },
  OFFLINE_REVIEW_SUPERVISOR_ONLY: {
    title: 'Khusus Supervisor Proyek',
    message: 'Persetujuan absensi offline hanya dapat dilakukan oleh Supervisor proyek terkait.',
    guidance: 'Teruskan catatan ini kepada Supervisor proyek bersangkutan.',
    retryable: false,
  },
  REOPEN_ADMIN_ONLY: {
    title: 'Khusus Admin / HR',
    message: 'Hanya Admin atau HR perusahaan terkait yang dapat membuka kembali status absensi yang sudah selesai.',
    guidance: 'Hubungi Admin atau HR perusahaan jika catatan ini perlu dibuka kembali.',
    retryable: false,
  },
  ADMIN_CORRECTION_REQUIRES_REOPEN: {
    title: 'Perlu Dibuka Kembali Terlebih Dahulu',
    message: 'Admin/HR harus membuka ulang status absensi sebelum dapat melakukan perubahan.',
    guidance: 'Buka ulang status persetujuan terlebih dahulu, atau koordinasikan dengan Supervisor proyek.',
    retryable: false,
  },
  NOT_FOUND: {
    title: 'Data Tidak Ditemukan',
    message: 'Data atau foto yang dicari sudah tidak tersedia.',
    guidance: 'Muat ulang halaman untuk memperbarui daftar terbaru.',
    retryable: false,
  },
  METHOD_NOT_ALLOWED: {
    title: 'Tindakan Tidak Tersedia',
    message: 'Permintaan ini tidak dikenali oleh layanan server.',
    guidance: 'Muat ulang aplikasi untuk memastikan versi terbaru sudah aktif.',
    retryable: false,
  },
  DUPLICATE_ATTENDANCE: {
    title: 'Absensi Sudah Tercatat',
    message: 'Absen masuk atau pulang untuk hari ini sudah tercatat di sistem.',
    guidance: 'Periksa riwayat kehadiran Anda. Jika berasal dari daftar tertunda, hapus item tersebut.',
    retryable: false,
  },
  IDEMPOTENCY_CONFLICT: {
    title: 'Catatan Sudah Pernah Dikirim',
    message: 'Pengiriman absensi ini terdeteksi ganda oleh sistem.',
    guidance: 'Periksa riwayat kehadiran Anda, lalu hapus catatan tertunda yang sudah tercatat.',
    retryable: false,
  },
  IDEMPOTENCY_KEY_PAYLOAD_MISMATCH: {
    title: 'Data Pengiriman Berubah',
    message: 'Catatan yang sama pernah dikirim dengan rincian berbeda.',
    guidance: 'Hapus catatan tertunda ini dan periksa riwayat kehadiran Anda.',
    retryable: false,
  },
  MEDIA_ALREADY_USED: {
    title: 'Foto Sudah Terpakai',
    message: 'Foto ini sudah digunakan untuk absensi lain.',
    guidance: 'Ambil foto baru atau pilih opsi Tanpa Foto jika diperlukan.',
    retryable: false,
  },
  INVALID_REVIEW_STATE: {
    title: 'Status Sudah Berubah',
    message: 'Catatan absensi ini sudah diproses sebelumnya.',
    guidance: 'Muat ulang daftar untuk melihat status terbarunya.',
    retryable: false,
  },
  INVALID_REOPEN_STATE: {
    title: 'Tidak Dapat Dibuka Kembali',
    message: 'Hanya catatan yang sudah disetujui atau ditolak yang dapat dibuka kembali.',
    guidance: 'Muat ulang halaman untuk melihat status terbaru.',
    retryable: false,
  },
  UNSUPPORTED_CORRECTION_STATE: {
    title: 'Belum Dapat Diperbaiki',
    message: 'Status catatan saat ini tidak mengizinkan perbaikan langsung.',
    guidance: 'Muat ulang halaman untuk memeriksa status terbarunya.',
    retryable: false,
  },
  STALE_REVISION_CONFLICT: {
    title: 'Data Sudah Diperbarui Orang Lain',
    message: 'Catatan ini baru saja diubah oleh pengguna lain.',
    guidance: 'Muat ulang data terbaru terlebih dahulu sebelum menyimpan perubahan Anda.',
    retryable: false,
  },
  TIMESHEET_LOCKED: {
    title: 'Laporan Waktu Kerja Terkunci',
    message: 'Laporan waktu kerja untuk periode ini sudah dikunci.',
    guidance: 'Muat ulang halaman untuk melihat status terbarunya.',
    retryable: false,
  },
  PAYLOAD_TOO_LARGE: {
    title: 'Ukuran Foto Terlalu Besar',
    message: 'Ukuran foto melebihi batas 1 MB.',
    guidance: 'Ambil ulang foto atau pilih opsi Tanpa Foto jika jaringan terbatas.',
    retryable: false,
  },
  FUTURE_TIMESTAMP_NOT_ALLOWED: {
    title: 'Jam Perangkat Terlalu Maju',
    message: 'Jam di HP Anda lebih cepat lebih dari 5 menit dari waktu standar.',
    guidance: 'Aktifkan pengaturan waktu otomatis di HP Anda, hapus catatan tertunda ini, atau hubungi Supervisor.',
    retryable: false,
  },
  ASSIGNMENT_DATE_OUT_OF_RANGE: {
    title: 'Di Luar Periode Proyek',
    message: 'Tanggal absensi berada di luar rentang tanggal aktif penugasan proyek Anda.',
    guidance: 'Hapus catatan tertunda ini lalu hubungi Operator/Supervisor atau Admin untuk perpanjangan proyek.',
    retryable: false,
  },
  ASSIGNMENT_INACTIVE: {
    title: 'Penugasan Proyek Sudah Berakhir',
    message: 'Proyek ini sudah selesai atau tidak aktif lagi.',
    guidance: 'Muat ulang daftar proyek Anda atau hapus catatan tertunda yang sudah lewat masa proyek.',
    retryable: false,
  },
  WORK_DATE_CHANGE_NOT_ALLOWED: {
    title: 'Perubahan Tanggal Tidak Diizinkan',
    message: 'Perbaikan jam tidak boleh menggeser tanggal kerja ke hari lain.',
    guidance: 'Pastikan jam tetap berada di tanggal kerja yang sama.',
    retryable: false,
  },
  INVALID_PAIRED_CHECK_IN: {
    title: 'Selisih Jam Terlalu Lama',
    message: 'Jarak antara absen masuk dan pulang tidak valid atau melebihi batas 18 jam.',
    guidance: 'Periksa kembali urutan jam masuk & pulang, atau koordinasikan dengan Supervisor.',
    retryable: false,
  },
  NO_OPEN_CHECK_IN: {
    title: 'Belum Ada Absen Masuk',
    message: 'Absen pulang tidak dapat dicatat karena belum ada absen masuk dalam 18 jam terakhir.',
    guidance: 'Pastikan absen masuk Anda sudah tercatat. Jika perlu perbaikan, hubungi Supervisor proyek.',
    retryable: false,
  },
  SERVICE_UNAVAILABLE: {
    title: 'Layanan Sedang Sibuk',
    message: 'Sistem sedang tidak dapat merespons sementara.',
    guidance: 'Anda dapat menyimpan absensi secara offline dan mengirimnya kembali nanti.',
    retryable: true,
  },
  TRANSIENT_DB_ERROR: {
    title: 'Koneksi Sistem Sibuk',
    message: 'Terjadi kepadatan sementara saat menyimpan data.',
    guidance: 'Catatan tertunda tetap aman dan akan dicoba ulang. Untuk aksi persetujuan, silakan tekan ulang tombol.',
    retryable: true,
  },
  MEDIA_STORAGE_UNAVAILABLE: {
    title: 'Penyimpanan Foto Terganggu',
    message: 'Layanan penyimpanan foto sementara belum dapat diakses.',
    guidance: 'Coba unggah foto beberapa saat lagi atau pilih mode Tanpa Foto.',
    retryable: true,
  },
  BIOMETRIC_NOT_ENROLLED: {
    title: 'Wajah Belum Terdaftar',
    message: 'Anda belum mendaftarkan data wajah untuk absensi.',
    guidance: 'Daftarkan wajah Anda di menu Profil, atau pilih metode Foto Selfie.',
    retryable: false,
  },
  BIOMETRIC_MISMATCH: {
    title: 'Wajah Tidak Cocok',
    message: 'Wajah pada kamera tidak sesuai dengan wajah yang terdaftar.',
    guidance: 'Pastikan pencahayaan cukup terang, lepas masker/kacamata gelap, lalu coba ulang atau gunakan Foto Selfie.',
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
      guidance: 'Tunggu beberapa menit sebelum mencoba lagi.',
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
    title: 'Terjadi Kendala',
    message: fallback || 'Permintaan belum dapat diproses saat ini.',
    guidance: 'Periksa koneksi internet dan data Anda, lalu coba beberapa saat lagi.',
    retryable: (input.status ?? 0) >= 500 || (input.status ?? 0) === 0,
  };
}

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

  return 'Catatan tidak dapat dikirim. Hapus dari daftar tertunda lalu periksa riwayat kehadiran atau hubungi Supervisor proyek.';
}
