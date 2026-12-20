export interface ValidateApiBaseOptions {
  allowHttpLocal?: boolean;
}

export function normalizeApiBase(rawBase: string | undefined | null): string {
  return String(rawBase ?? '')
    .trim()
    .replace(/\/+$/, '');
}

export function validateProductionApiBase(
  rawBase: string | undefined | null,
  opts: ValidateApiBaseOptions = {}
): string {
  const normalized = normalizeApiBase(rawBase);
  if (!normalized) {
    throw new Error(
      'VITE_API_BASE_URL is required for production builds; refusing same-origin /api fallback.'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error(
      `VITE_API_BASE_URL must be a valid origin URL (received "${normalized}").`
    );
  }

  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');

  if (parsed.protocol !== 'https:' && !(opts.allowHttpLocal && isLocalHttp)) {
    throw new Error(
      `VITE_API_BASE_URL must use https:// in production (received "${normalized}").`
    );
  }
  if (parsed.username || parsed.password) {
    throw new Error('VITE_API_BASE_URL must not contain credentials.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('VITE_API_BASE_URL must not contain query parameters or hash fragments.');
  }
  if (parsed.pathname && parsed.pathname !== '/') {
    throw new Error(
      `VITE_API_BASE_URL must be a bare origin without a path prefix (received "${normalized}").`
    );
  }

  return parsed.origin;
}

export function resolveApiUrl(path: string, apiBase: string, isProd: boolean): string {
  const isApiPath = path === '/api' || path.startsWith('/api/') || path.startsWith('/api?');
  if (!isApiPath) return path;

  const normalized = normalizeApiBase(apiBase);
  if (normalized) return `${normalized}${path}`;
  if (isProd) {
    throw new Error(
      'VITE_API_BASE_URL is missing in production; refusing same-origin /api fallback.'
    );
  }
  return path;
}

export function resolveSocketUrl(apiBase: string, isProd: boolean): string | undefined {
  const normalized = normalizeApiBase(apiBase);
  if (normalized) return normalized;
  if (isProd) {
    throw new Error(
      'VITE_API_BASE_URL is missing in production; refusing same-origin Socket.IO fallback.'
    );
  }
  return undefined;
}
