import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const DATABASE_URL =
  process.env.DATABASE_URL?.trim() ||
  process.env.POSTGRES_URL?.trim() ||
  process.env.NEON_DATABASE_URL?.trim() ||
  '';

if (!DATABASE_URL) {
  console.error('[migration-006] ERROR: DATABASE_URL is not set. Aborting without changes.');
  process.exit(1);
}

const migrationSql = fs.readFileSync(
  path.join(rootDir, 'database', 'migrations', '006_cw009_adaptive_xclass.sql'),
  'utf-8'
);

// Dynamic import of compiled tier definitions if present, else compute minimal seed directly from cards.json
const cards = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'cards.json'), 'utf-8'));
const sqlite = new DatabaseSync(path.join(rootDir, 'database', 'cinema_game.sqlite3'), { readOnly: true });

const degRows = sqlite.prepare(`
  SELECT cd.card_id, COUNT(DISTINCT c2.celebrity_id) AS d
  FROM cards cd
  LEFT JOIN movie_credits c1 ON c1.celebrity_id = cd.celebrity_id
  LEFT JOIN movies m ON m.movie_id = c1.movie_id AND m.eligibility IN ('telugu_original','telugu_dub_approved')
  LEFT JOIN movie_credits c2 ON c2.movie_id = m.movie_id AND c2.celebrity_id != cd.celebrity_id
  WHERE cd.card_type = 'celebrity'
  GROUP BY cd.card_id
`).all();
const degMap = new Map(degRows.map((r) => [r.card_id, Number(r.d)]));
sqlite.close();

const { getCardMinTier, DECK_TIER_VERSION } = await import(
  path.join(rootDir, 'server', 'dist', 'game', 'difficultyTiers.js')
);

const urlObj = new URL(DATABASE_URL);
const isLocal = /localhost|127\.0\.0\.1/i.test(DATABASE_URL);
if (!isLocal && ['require', 'prefer', 'verify-ca'].includes(urlObj.searchParams.get('sslmode') ?? '')) {
  urlObj.searchParams.set('sslmode', 'verify-full');
}

const pool = new pg.Pool({
  connectionString: urlObj.toString(),
  ssl: isLocal ? undefined : { rejectUnauthorized: true },
});

const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query(migrationSql);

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

  for (const card of cards) {
    const minTier = getCardMinTier(card.id);
    await client.query(
      `INSERT INTO deck_tier_cards (version, card_id, min_tier, category, roster, verified_degree)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (version, card_id) DO UPDATE SET
         min_tier = EXCLUDED.min_tier,
         category = EXCLUDED.category,
         roster = EXCLUDED.roster,
         verified_degree = EXCLUDED.verified_degree`,
      [
        DECK_TIER_VERSION,
        card.id,
        minTier,
        card.category,
        card.roster ?? null,
        degMap.get(card.id) ?? 0,
      ]
    );
  }

  const check = await client.query(
    `SELECT
       COUNT(*) FILTER (WHERE min_tier = 'easy') AS easy_only,
       COUNT(*) FILTER (WHERE min_tier IN ('easy','moderate')) AS moderate_total,
       COUNT(*) FILTER (WHERE min_tier IN ('easy','moderate','normal')) AS normal_total,
       COUNT(*) AS difficult_total
     FROM deck_tier_cards WHERE version = $1`,
    [DECK_TIER_VERSION]
  );
  await client.query('COMMIT');
  console.log('[migration-006] Applied successfully:', check.rows[0]);
} catch (err) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('[migration-006] FAILED:', err);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
