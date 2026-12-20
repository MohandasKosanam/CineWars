import {
  normalizeApiBase,
  resolveApiUrl,
  validateProductionApiBase,
} from './apiConfig';

/**
 * Direct persistent backend origin (for example https://cinewars-api.onrender.com).
 * - Production builds MUST define VITE_API_BASE_URL (fails closed; never falls back to same-origin /api).
 * - Local development (import.meta.env.DEV) may omit it to use the Vite /api dev proxy.
 */
const RAW_API_BASE = import.meta.env.VITE_API_BASE_URL;
const ALLOW_HTTP_LOCAL = import.meta.env.VITE_ALLOW_INSECURE_API_BASE === '1';

export const API_BASE: string = import.meta.env.PROD
  ? validateProductionApiBase(RAW_API_BASE, { allowHttpLocal: ALLOW_HTTP_LOCAL })
  : normalizeApiBase(RAW_API_BASE);

export function apiUrl(path: string): string {
  return resolveApiUrl(path, API_BASE, import.meta.env.PROD);
}

/**
 * Route relative /api fetch calls to the configured direct backend origin.
 * Fails closed in production if API_BASE is ever absent or invalid.
 */
export function installApiBaseFetch(): void {
  if (typeof window === 'undefined') return;
  if (import.meta.env.PROD && !API_BASE) {
    throw new Error(
      'VITE_API_BASE_URL is missing in production; refusing same-origin /api fallback.'
    );
  }
  if (!API_BASE) return;

  const w = window as typeof window & { __cwApiBaseInstalled?: boolean };
  if (w.__cwApiBaseInstalled) return;
  w.__cwApiBaseInstalled = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string') {
      return originalFetch(apiUrl(input), init);
    }
    if (input instanceof URL && input.origin === window.location.origin) {
      const path = `${input.pathname}${input.search}${input.hash}`;
      return originalFetch(apiUrl(path), init);
    }
    if (typeof Request !== 'undefined' && input instanceof Request) {
      const parsed = new URL(input.url, window.location.origin);
      if (parsed.origin === window.location.origin) {
        const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
        const target = apiUrl(path);
        if (target !== path) {
          return originalFetch(new Request(target, input), init);
        }
      }
    }
    return originalFetch(input, init);
  }) as typeof fetch;
}
