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

/**
 * Shared connection-pooled pg.Pool tuned for Neon PostgreSQL + Vercel Fluid Compute.
 * Uses strict TLS for remote hosts and keeps pool size small to respect serverless limits.
 */
export function getPostgresPool(): Pool | null {
  const url = getPostgresUrlFromEnv();
  if (!url) return null;
  if (!sharedPool) {
    const isLocal = /localhost|127\.0\.0\.1/i.test(url);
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
