import { Capacitor } from '@capacitor/core';

export const nativeClient = Capacitor.isNativePlatform();
const nativeOrigin = (() => {
  const setting = import.meta.env.VITE_ADVOCATE_API_ORIGIN;
  if (!nativeClient || !setting) return '';
  try {
    const url = new URL(setting);
    return url.protocol === 'https:' && !url.username && !url.password
      && url.pathname === '/' && !url.search && !url.hash ? url.origin : '';
  } catch {
    return '';
  }
})();
export const mobileApiConfigured = !nativeClient || Boolean(nativeOrigin);

function apiUrl(path: string) {
  if (!mobileApiConfigured) throw new Error('The app build is missing its HTTPS server address.');
  return nativeOrigin + '/api' + path;
}

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiBlob(path: string, signal: AbortSignal, token?: string): Promise<Blob> {
  const response = await fetch(apiUrl(path), { signal, credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined });
  if (!response.ok) throw new ApiError(response.status, 'The document could not be loaded.');
  return response.blob();
}

export async function apiRequest<T>(path: string, options: {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  token?: string;
} = {}): Promise<T> {
  const { method = 'GET', body, signal, token } = options;
  const binary = body instanceof Blob;
  const response = await fetch(apiUrl(path), {
    method,
    signal,
    credentials: 'include',
    headers: { ...(body === undefined ? {} : { 'Content-Type': binary ? 'application/octet-stream' : 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: binary ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw new ApiError(response.status, failure.error ?? `Request failed (HTTP ${response.status}).`);
  }
  if (response.status === 204 || (response.status === 202 && !response.headers.get('Content-Type')?.includes('application/json'))) {
    return undefined as T;
  }
  return response.json();
}
