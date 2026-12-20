#!/usr/bin/env node
/**
 * Reproducible, idempotent SQLite -> Neon PostgreSQL migration & verification script.
 *
 * Usage:
 *   node scripts/migrate_sqlite_to_postgres.mjs --dry-run
 *   DATABASE_URL="postgres://..." node scripts/migrate_sqlite_to_postgres.mjs
 *
 * Never modifies or deletes the original SQLite databases or backups.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOVIE_SQLITE = path.join(PROJECT_ROOT, 'database', 'cinema_game.sqlite3');
const XCLASS_SQLITE = path.join(PROJECT_ROOT, 'database', 'cinewars_xclass.sqlite');
const SCHEMA_SQL = path.join(PROJECT_ROOT, 'database', 'migrations', '005_neon_postgres_schema.sql');

const DRY_RUN = process.argv.includes('--dry-run');
const BATCH_SIZE = 250;

function readAllSqlite() {
  const movieDb = new DatabaseSync(MOVIE_SQLITE, { readOnly: true });
  const xclassDb = new DatabaseSync(XCLASS_SQLITE, { readOnly: true });
  try {
    return {
      celebrities: movieDb.prepare('SELECT celebrity_id, card_id, display_name, category, roster, source_url FROM celebrities').all(),
      cards: movieDb.prepare('SELECT card_id, card_type, display_name, category, celebrity_id, effect FROM cards').all(),
      movies: movieDb.prepare('SELECT movie_id, display_title, release_year, observed_release_date, eligibility, source_url, article_url FROM movies').all(),
      movie_languages: movieDb.prepare('SELECT movie_id, language_code FROM movie_languages').all(),
      movie_titles: movieDb.prepare('SELECT movie_id, title, normalized_title, language_code, title_type, source_url FROM movie_titles').all(),
      movie_credits: movieDb.prepare('SELECT movie_id, celebrity_id, credit_role, source_url FROM movie_credits').all(),
      dubbing_evidence: movieDb.prepare('SELECT movie_id, source_url, evidence_excerpt, status FROM dubbing_evidence').all(),
      manual_verifications: movieDb.prepare('SELECT id, room_code, match_id, card_a_id, card_b_id, submitted_title, normalized_title, db_status, resolution, votes_accept, votes_reject, submitted_by, created_at FROM manual_verifications').all(),
      match_history: movieDb.prepare('SELECT match_id, room_code, winner_name, player_count, duration_seconds, total_turns, total_challenges, special_cards_played, completed_at FROM match_history').all(),
      xclass_catalog_meta: xclassDb.prepare('SELECT key, value FROM catalog_meta').all(),
      xclass_challenges: xclassDb.prepare('SELECT id, kind, category, tone, family, prompt, celebrity_name, celebrity_card_id, language, active FROM challenge').all(),
    };
  } finally {
    movieDb.close();
    xclassDb.close();
  }
}

async function batchUpsert(client, table, cols, conflictTarget, rows, updateCols = []) {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const values = [];
    const tuples = chunk.map((row, rIdx) => {
      const placeholders = cols.map((col, cIdx) => {
        values.push(row[col] ?? null);
        return `$${rIdx * cols.length + cIdx + 1}`;
      });
      return `(${placeholders.join(',')})`;
    });
    const conflictClause =
      updateCols.length > 0
        ? `ON CONFLICT (${conflictTarget}) DO UPDATE SET ${updateCols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}`
        : `ON CONFLICT (${conflictTarget}) DO NOTHING`;
    const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES ${tuples.join(',')} ${conflictClause}`;
    await client.query(sql, values);
  }
}

async function main() {
  const schema = fs.readFileSync(SCHEMA_SQL, 'utf-8');
  const data = readAllSqlite();

  const sourceCounts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  console.log('Source SQLite row counts:', JSON.stringify(sourceCounts, null, 2));

  // Verify core invariants locally before touching Postgres
  if (sourceCounts.cards !== 200) throw new Error(`Expected 200 cards, got ${sourceCounts.cards}`);
  if (sourceCounts.celebrities !== 175) throw new Error(`Expected 175 celebrities, got ${sourceCounts.celebrities}`);
  if (sourceCounts.xclass_challenges !== 950) throw new Error(`Expected 950 XClass challenges, got ${sourceCounts.xclass_challenges}`);

  if (DRY_RUN) {
    console.log(`DRY RUN OK: schema loaded (${schema.length} bytes), all SQLite invariants verified.`);
    return;
  }

  const dbUrl =
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.NEON_DATABASE_URL?.trim() ||
    '';
  if (!dbUrl) {
    throw new Error('Missing DATABASE_URL (or POSTGRES_URL / NEON_DATABASE_URL). Run with --dry-run to validate locally.');
  }

  const { Pool } = require(path.join(PROJECT_ROOT, 'server', 'node_modules', 'pg'));
  const needsSsl = !/localhost|127\.0\.0\.1/i.test(dbUrl);
  let normalizedUrl = dbUrl;
  if (needsSsl) {
    try {
      const u = new URL(dbUrl);
      const mode = u.searchParams.get('sslmode');
      if (mode === 'require' || mode === 'prefer' || mode === 'verify-ca') {
        u.searchParams.set('sslmode', 'verify-full');
      }
      normalizedUrl = u.toString();
    } catch { /* keep raw */ }
  }
  const pool = new Pool({
    connectionString: normalizedUrl,
    max: 3,
    ssl: needsSsl ? { rejectUnauthorized: true } : undefined,
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(schema);

    await batchUpsert(client, 'celebrities', ['celebrity_id', 'card_id', 'display_name', 'category', 'roster', 'source_url'], 'celebrity_id', data.celebrities, ['card_id', 'display_name', 'category', 'roster', 'source_url']);
    await batchUpsert(client, 'cards', ['card_id', 'card_type', 'display_name', 'category', 'celebrity_id', 'effect'], 'card_id', data.cards, ['card_type', 'display_name', 'category', 'celebrity_id', 'effect']);
    await batchUpsert(client, 'movies', ['movie_id', 'display_title', 'release_year', 'observed_release_date', 'eligibility', 'source_url', 'article_url'], 'movie_id', data.movies, ['display_title', 'release_year', 'observed_release_date', 'eligibility', 'source_url', 'article_url']);
    await batchUpsert(client, 'movie_languages', ['movie_id', 'language_code'], 'movie_id, language_code', data.movie_languages);
    await batchUpsert(client, 'movie_titles', ['movie_id', 'title', 'normalized_title', 'language_code', 'title_type', 'source_url'], 'movie_id, title, language_code, title_type', data.movie_titles, ['normalized_title', 'source_url']);
    await batchUpsert(client, 'movie_credits', ['movie_id', 'celebrity_id', 'credit_role', 'source_url'], 'movie_id, celebrity_id, credit_role', data.movie_credits, ['source_url']);
    await batchUpsert(client, 'dubbing_evidence', ['movie_id', 'source_url', 'evidence_excerpt', 'status'], 'movie_id', data.dubbing_evidence, ['source_url', 'evidence_excerpt', 'status']);
    await batchUpsert(client, 'xclass_catalog_meta', ['key', 'value'], 'key', data.xclass_catalog_meta, ['value']);
    await batchUpsert(client, 'xclass_challenges', ['id', 'kind', 'category', 'tone', 'family', 'prompt', 'celebrity_name', 'celebrity_card_id', 'language', 'active'], 'id', data.xclass_challenges, ['kind', 'category', 'tone', 'family', 'prompt', 'celebrity_name', 'celebrity_card_id', 'language', 'active']);

    if (data.manual_verifications.length > 0) {
      await batchUpsert(
        client,
        'manual_verifications',
        ['id', 'room_code', 'match_id', 'card_a_id', 'card_b_id', 'submitted_title', 'normalized_title', 'db_status', 'resolution', 'votes_accept', 'votes_reject', 'submitted_by', 'created_at'],
        'id',
        data.manual_verifications
      );
      await client.query(`SELECT setval(pg_get_serial_sequence('manual_verifications', 'id'), COALESCE((SELECT MAX(id) FROM manual_verifications), 1))`);
    }
    if (data.match_history.length > 0) {
      await batchUpsert(
        client,
        'match_history',
        ['match_id', 'room_code', 'winner_name', 'player_count', 'duration_seconds', 'total_turns', 'total_challenges', 'special_cards_played', 'completed_at'],
        'match_id',
        data.match_history
      );
    }

    await client.query('COMMIT');

    // Verify destination counts match source verbatim
    const destCounts = {};
    for (const table of Object.keys(sourceCounts)) {
      const r = await client.query(`SELECT COUNT(*)::int AS cnt FROM ${table}`);
      destCounts[table] = r.rows[0].cnt;
      if (destCounts[table] < sourceCounts[table]) {
        throw new Error(`Count mismatch on ${table}: source=${sourceCounts[table]} dest=${destCounts[table]}`);
      }
    }

    // Referential integrity check
    const orphanCredits = await client.query(`
      SELECT COUNT(*)::int AS cnt FROM movie_credits mc
      LEFT JOIN movies m ON m.movie_id = mc.movie_id
      LEFT JOIN celebrities c ON c.celebrity_id = mc.celebrity_id
      WHERE m.movie_id IS NULL OR c.celebrity_id IS NULL
    `);
    const orphanCards = await client.query(`
      SELECT COUNT(*)::int AS cnt FROM cards k
      LEFT JOIN celebrities c ON c.celebrity_id = k.celebrity_id
      WHERE k.card_type = 'celebrity' AND c.celebrity_id IS NULL
    `);

    console.log('Migration verification report:', JSON.stringify({
      ok: orphanCredits.rows[0].cnt === 0 && orphanCards.rows[0].cnt === 0,
      sourceCounts,
      destCounts,
      orphanCredits: orphanCredits.rows[0].cnt,
      orphanCards: orphanCards.rows[0].cnt,
    }, null, 2));

    if (orphanCredits.rows[0].cnt !== 0 || orphanCards.rows[0].cnt !== 0) {
      throw new Error('Referential integrity check failed!');
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('MIGRATION_FAILED:', err.message);
  process.exit(1);
});
