export const FIELD_APP_INFO = {
  name: 'SiDANDI Field',
  version: '0.1.0',
  phase: 'Kehadiran & Operasional Lapangan',
  basePath: '/field/',
} as const;

export const SUPPORTED_PROJECT_TIMEZONES = [
  'Asia/Jakarta',
  'Asia/Makassar',
  'Asia/Jayapura',
] as const;

export type SupportedProjectTimezone = (typeof SUPPORTED_PROJECT_TIMEZONES)[number];
