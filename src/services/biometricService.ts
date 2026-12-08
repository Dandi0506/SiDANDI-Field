import { apiRequest } from '../api/httpClient.ts';
import type { BiometricStatusSnapshot } from '../types/attendance.ts';

export const BIOMETRIC_STATUS_PATH = '/api/v1/field/biometric/status';
export const BIOMETRIC_ENROLL_PATH = '/api/v1/field/biometric/enroll';
export const BIOMETRIC_RESET_PATH = '/api/v1/field/biometric/reset';

export interface EnrollBiometricFaceResult {
  readonly ok: true;
  readonly enrolled: true;
  readonly employeeId: number;
  readonly modelVersion: string;
  readonly enrolledBy: string;
  readonly enrolledAt: string;
}

export async function fetchBiometricStatus(): Promise<BiometricStatusSnapshot> {
  return apiRequest<BiometricStatusSnapshot>(BIOMETRIC_STATUS_PATH, {
    method: 'GET',
  });
}

export async function enrollBiometricFace(input: {
  readonly descriptor: ReadonlyArray<number>;
  readonly livenessPassed: boolean;
  readonly consentAccepted: boolean;
  readonly modelVersion?: string;
}): Promise<EnrollBiometricFaceResult> {
  return apiRequest<EnrollBiometricFaceResult>(BIOMETRIC_ENROLL_PATH, {
    method: 'POST',
    body: {
      descriptor: Array.from(input.descriptor),
      livenessPassed: input.livenessPassed,
      consentAccepted: input.consentAccepted,
      modelVersion: input.modelVersion ?? 'face-api-128d-v1',
    },
  });
}

export async function resetBiometricFace(employeeId?: number): Promise<{
  readonly ok: true;
  readonly revoked: true;
  readonly employeeId: number;
}> {
  const qs =
    typeof employeeId === 'number' && employeeId > 0
      ? `?employeeId=${encodeURIComponent(String(employeeId))}`
      : '';
  return apiRequest(`${BIOMETRIC_RESET_PATH}${qs}`, {
    method: 'DELETE',
  });
}
