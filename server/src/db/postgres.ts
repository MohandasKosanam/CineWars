import { Pool } from 'pg';

let sharedPool: Pool | null = null;

export function getPostgresUrlFromEnv(): string {
  return (
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.NEON_DATABASE_URL?.trim() ||
    ''
  );
}

function normalizePostgresUrl(rawUrl: string): { url: string; isLocal: boolean } {
  const isLocal = /localhost|127\.0\.0\.1/i.test(rawUrl);
  if (isLocal) return { url: rawUrl, isLocal };
  try {
    const parsed = new URL(rawUrl);
    // Avoid pg-connection-string future sslmode=require semantics warning while enforcing full TLS verification.
    const mode = parsed.searchParams.get('sslmode');
    if (mode === 'require' || mode === 'prefer' || mode === 'verify-ca') {
      parsed.searchParams.set('sslmode', 'verify-full');
    }
    return { url: parsed.toString(), isLocal };
  } catch {
    return { url: rawUrl, isLocal };
  }
}

/**
 * Shared connection-pooled pg.Pool tuned for Neon PostgreSQL + Render persistent backend.
 * Uses strict TLS (verify-full) for remote hosts and keeps pool size small.
 */
export function getPostgresPool(): Pool | null {
  const rawUrl = getPostgresUrlFromEnv();
  if (!rawUrl) return null;
  if (!sharedPool) {
    const { url, isLocal } = normalizePostgresUrl(rawUrl);
    sharedPool = new Pool({
      connectionString: url,
      max: process.env.VERCEL ? 4 : 8,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 8_000,
      ssl: isLocal ? undefined : { rejectUnauthorized: true },
    });
  }
  return sharedPool;
}

export async function closePostgresPool(): Promise<void> {
  if (sharedPool) {
    const p = sharedPool;
    sharedPool = null;
    await p.end();
  }
}
