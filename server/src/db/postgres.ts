import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let sharedPool: Pool | null = null;
let cw009SchemaApplied = false;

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

export async function ensureCw009Schema(pool?: Pool | null): Promise<boolean> {
  const target = pool ?? getPostgresPool();
  if (!target || cw009SchemaApplied) return cw009SchemaApplied;
  const migrationPath = path.resolve(__dirname, '../../../database/migrations/006_cw009_adaptive_xclass.sql');
  if (!fs.existsSync(migrationPath)) return false;
  const sql = fs.readFileSync(migrationPath, 'utf-8');
  await target.query(sql);
  cw009SchemaApplied = true;
  return true;
}

export async function closePostgresPool(): Promise<void> {
  if (sharedPool) {
    const p = sharedPool;
    sharedPool = null;
    cw009SchemaApplied = false;
    await p.end();
  }
}
