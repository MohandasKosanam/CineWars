/**
 * Privacy-safe structured operational logger (CW-007 / CW-008).
 * Never log DATABASE_URL, session tokens, recovery codes, hidden hands, or truth answers.
 */
const REDACTED_KEYS = new Set([
  'token',
  'sessionToken',
  'tokenHash',
  'recoveryCode',
  'recoveryCodeHash',
  'databaseUrl',
  'DATABASE_URL',
  'password',
  'secret',
  'authorization',
  'hand',
  'selfHand',
  'prompt',
]);

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> {
  if (!meta) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (REDACTED_KEYS.has(k) || v === undefined) continue;
    out[k] = v;
  }
  return out;
}

export function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta?: Record<string, unknown>
): void {
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...sanitizeMeta(meta),
  });
  if (level === 'error') console.error(payload);
  else if (level === 'warn') console.warn(payload);
  else console.log(payload);
}
