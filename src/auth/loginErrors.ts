import { ApiClientError } from '../api/httpClient.ts';
import { DeviceIdUnavailableError } from './deviceId.ts';

export const HTTPS_REQUIRED_MESSAGE =
  'Koneksi aman (HTTPS) diperlukan agar perangkat Anda dapat dikenali dengan aman. Pastikan alamat situs diawali https:// lalu coba lagi.';

export function mapLoginErrorToMessage(err: unknown): string {
  if (err instanceof DeviceIdUnavailableError) {
    return HTTPS_REQUIRED_MESSAGE;
  }
  if (err instanceof ApiClientError) {
    if (err.isNetworkError) {
      return 'Tidak dapat terhubung ke server SiDANDI. Periksa koneksi internet Anda lalu coba lagi.';
    }
    return err.message;
  }
  return 'Terjadi kesalahan saat masuk. Silakan coba lagi.';
}
