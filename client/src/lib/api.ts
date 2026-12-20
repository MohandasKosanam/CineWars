/**
 * Optional persistent backend base URL (for example https://cinewars-api.onrender.com).
 * When empty, requests stay same-origin (local Node server or Vercel function).
 * The Vercel frontend can point at a long-lived Node backend with VITE_API_BASE_URL.
 */
export const API_BASE = String(import.meta.env.VITE_API_BASE_URL ?? '')
  .trim()
  .replace(/\/+$/, '');

export function apiUrl(path: string): string {
  if (!API_BASE) return path;
  if (path.startsWith('/api')) return `${API_BASE}${path}`;
  return path;
}

/**
 * Route relative /api fetch calls to the configured backend. Keeps every existing
 * fetch('/api/...') call working without touching each page.
 */
export function installApiBaseFetch(): void {
  if (!API_BASE || typeof window === 'undefined') return;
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
      if (path.startsWith('/api')) return originalFetch(`${API_BASE}${path}`, init);
    }
    return originalFetch(input, init);
  }) as typeof fetch;
}
