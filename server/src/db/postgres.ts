import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { getDeckWithOverrides } from '../game/deck.js';
import { DECK_TIER_VERSION, getCardMinTier } from '../game/difficultyTiers.js';
import type { MovieDatabase } from './movieDb.js';

export interface Cw009SchemaStatus {
  applied: boolean;
  version: string;
  easyTotal: number;
  moderateTotal: number;
  normalTotal: number;
  difficultTotal: number;
  error?: string;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let sharedPool: Pool | null = null;
let cw009SchemaApplied = false;
let cw009SchemaStatus: Cw009SchemaStatus = {
  applied: false,
  version: DECK_TIER_VERSION,
  easyTotal: 0,
  moderateTotal: 0,
  normalTotal: 0,
  difficultTotal: 0,
};

export function getCw009SchemaStatus(): Cw009SchemaStatus {
  return cw009SchemaStatus;
}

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

export async function ensureCw009Schema(
  pool?: Pool | null,
  opts?: { movieDb?: MovieDatabase }
): Promise<Cw009SchemaStatus> {
  const target = pool ?? getPostgresPool();
  if (!target) return cw009SchemaStatus;
  if (cw009SchemaApplied) return cw009SchemaStatus;

  const migrationPath = path.resolve(__dirname, '../../../database/migrations/006_cw009_adaptive_xclass.sql');
  if (!fs.existsSync(migrationPath)) {
    cw009SchemaStatus = { ...cw009SchemaStatus, error: 'MIGRATION_006_FILE_MISSING' };
    return cw009SchemaStatus;
  }

  const sql = fs.readFileSync(migrationPath, 'utf-8');
  const client = await target.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);

    await client.query(
      `INSERT INTO deck_tier_versions (version, description, easy_count, moderate_count, normal_count, difficult_count)
       VALUES ($1, $2, 75, 130, 175, 200)
       ON CONFLICT (version) DO UPDATE SET
         description = EXCLUDED.description,
         easy_count = EXCLUDED.easy_count,
         moderate_count = EXCLUDED.moderate_count,
         normal_count = EXCLUDED.normal_count,
         difficult_count = EXCLUDED.difficult_count`,
      [
        DECK_TIER_VERSION,
        'CW-009 nested difficulty tiers built from verified Telugu/Tamil connection density & recognition.',
      ]
    );

    const cards = getDeckWithOverrides();
    for (const card of cards) {
      const minTier = getCardMinTier(card.id);
      const deg =
        card.type === 'celebrity' && opts?.movieDb
          ? opts.movieDb.getPlayableCardIdsFor(card.id).length
          : 0;
      await client.query(
        `INSERT INTO deck_tier_cards (version, card_id, min_tier, category, roster, verified_degree)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (version, card_id) DO UPDATE SET
           min_tier = EXCLUDED.min_tier,
           category = EXCLUDED.category,
           roster = EXCLUDED.roster,
           verified_degree = EXCLUDED.verified_degree`,
        [DECK_TIER_VERSION, card.id, minTier, card.category, card.roster ?? null, deg]
      );
    }

    const counts = await client.query<{
      easy_total: string;
      moderate_total: string;
      normal_total: string;
      difficult_total: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE min_tier = 'easy') AS easy_total,
         COUNT(*) FILTER (WHERE min_tier IN ('easy','moderate')) AS moderate_total,
         COUNT(*) FILTER (WHERE min_tier IN ('easy','moderate','normal')) AS normal_total,
         COUNT(*) AS difficult_total
       FROM deck_tier_cards WHERE version = $1`,
      [DECK_TIER_VERSION]
    );
    await client.query('COMMIT');
    const row = counts.rows[0];
    cw009SchemaApplied = true;
    cw009SchemaStatus = {
      applied: true,
      version: DECK_TIER_VERSION,
      easyTotal: Number(row?.easy_total ?? 0),
      moderateTotal: Number(row?.moderate_total ?? 0),
      normalTotal: Number(row?.normal_total ?? 0),
      difficultTotal: Number(row?.difficult_total ?? 0),
    };
    return cw009SchemaStatus;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    cw009SchemaStatus = {
      ...cw009SchemaStatus,
      applied: false,
      error: err instanceof Error ? err.message : 'MIGRATION_006_FAILED',
    };
    throw err;
  } finally {
    client.release();
  }
}

export async function closePostgresPool(): Promise<void> {
  if (sharedPool) {
    const p = sharedPool;
    sharedPool = null;
    cw009SchemaApplied = false;
    await p.end();
  }
}
