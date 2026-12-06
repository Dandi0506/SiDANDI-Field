import { tokenStore } from '@/auth/tokenStore';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

export interface ApiRequestOptions {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/**
 * Same-origin HTTP boundary for future SiDANDI backend integration (Phase 2A+).
 *
 * - Always sends cookies via `credentials: 'include'` (D-1 Refresh Cookie).
 * - Attaches in-memory Bearer token when available (never from localStorage).
 * - Uses `cache: 'no-store'` so browser & Service Worker never cache API data.
 * - Does not hardcode or assume any unapproved API endpoints in Phase 0.
 */
export async function apiRequest<TResponse>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<TResponse> {
  if (!path.startsWith('/')) {
    throw new ApiClientError('API path must be a relative same-origin path.', 0, 'INVALID_PATH');
  }

  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');

  const accessToken = tokenStore.getAccessToken();
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const init: RequestInit = {
    method: options.method ?? 'GET',
    credentials: 'include',
    cache: 'no-store',
    headers,
  };

  if (options.signal !== undefined) {
    init.signal = options.signal;
  }

  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    init.body = JSON.stringify(options.body);
  }

  const response = await fetch(path, init);
  if (!response.ok) {
    throw new ApiClientError(
      `HTTP ${response.status} ${response.statusText}`.trim(),
      response.status,
    );
  }

  if (response.status === 204) {
    return undefined as TResponse;
  }

  return (await response.json()) as TResponse;
}
