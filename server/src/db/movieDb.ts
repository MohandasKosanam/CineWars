import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { CONFIG } from '../config.js';
import type { MovieCandidate, TitleSuggestion } from '../types.js';

export interface CreditPairTitleRow {
  movie_id: string;
  title: string;
  normalized_title: string;
  release_year: number;
  eligibility: string;
}

export class MovieDatabase {
  private db: DatabaseSync;

  constructor(dbPath: string = CONFIG.sqlitePath) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    try {
      this.db.exec('PRAGMA journal_mode = WAL;');
    } catch {
      // Another process may already be enabling WAL mode
    }
    this.applyMigrations();
  }

  private applyMigrations(): void {
    if (fs.existsSync(CONFIG.migrationsPath)) {
      const sql = fs.readFileSync(CONFIG.migrationsPath, 'utf-8');
      this.db.exec(sql);
    }
  }

  public getCelebrityIdsForCards(cardA: string, cardB: string): string[] {
    const stmt = this.db.prepare(
      `SELECT celebrity_id FROM cards WHERE card_type = 'celebrity' AND card_id IN (?, ?)`
    );
    const rows = stmt.all(cardA, cardB) as Array<{ celebrity_id: string }>;
    return rows.map((r) => r.celebrity_id);
  }

  public findMoviesByNormalizedTitle(normalizedTitle: string, year?: number | null): MovieCandidate[] {
    const hasYear = typeof year === 'number' && Number.isInteger(year);
    const stmt = this.db.prepare(
      `SELECT DISTINCT m.movie_id, m.display_title, m.release_year, m.eligibility, m.source_url
       FROM movie_titles t
       JOIN movies m USING (movie_id)
       WHERE t.normalized_title = ? AND (? IS NULL OR m.release_year = ?)`
    );
    return stmt.all(normalizedTitle, hasYear ? year : null, hasYear ? year : null) as unknown as MovieCandidate[];
  }

  public countMatchedCelebrities(movieId: string, celebA: string, celebB: string): number {
    const stmt = this.db.prepare(
      `SELECT COUNT(DISTINCT celebrity_id) AS cnt
       FROM movie_credits
       WHERE movie_id = ? AND celebrity_id IN (?, ?)`
    );
    const row = stmt.get(movieId, celebA, celebB) as { cnt: number } | undefined;
    return row ? Number(row.cnt) : 0;
  }

  public getSharedMovieTitles(celebA: string, celebB: string): CreditPairTitleRow[] {
    const stmt = this.db.prepare(
      `SELECT DISTINCT t.title, t.normalized_title, m.release_year, m.movie_id, m.eligibility
       FROM movie_titles t
       JOIN movies m USING (movie_id)
       JOIN movie_credits c USING (movie_id)
       WHERE c.celebrity_id IN (?, ?)
       GROUP BY t.title, t.normalized_title, m.release_year, m.movie_id, m.eligibility
       HAVING COUNT(DISTINCT c.celebrity_id) = 2`
    );
    return stmt.all(celebA, celebB) as unknown as CreditPairTitleRow[];
  }

  public hasPlayablePair(cardA: string, cardB: string): boolean {
    const ids = this.getCelebrityIdsForCards(cardA, cardB);
    if (ids.length !== 2) return false;
    const stmt = this.db.prepare(
      `SELECT 1 FROM movie_credits c
       JOIN movies m USING (movie_id)
       WHERE c.celebrity_id IN (?, ?)
         AND m.eligibility IN ('telugu_original', 'telugu_dub_approved')
       GROUP BY c.movie_id
       HAVING COUNT(DISTINCT c.celebrity_id) = 2
       LIMIT 1`
    );
    return Boolean(stmt.get(ids[0], ids[1]));
  }

  public getPlayableCardIdsFor(centerCardId: string): string[] {
    const stmt = this.db.prepare(
      `SELECT DISTINCT cd.card_id
       FROM cards center
       JOIN movie_credits c1 ON c1.celebrity_id = center.celebrity_id
       JOIN movies m ON m.movie_id = c1.movie_id
       JOIN movie_credits c2 ON c2.movie_id = m.movie_id AND c2.celebrity_id != center.celebrity_id
       JOIN cards cd ON cd.celebrity_id = c2.celebrity_id
       WHERE center.card_id = ?
         AND m.eligibility IN ('telugu_original', 'telugu_dub_approved')`
    );
    const rows = stmt.all(centerCardId) as Array<{ card_id: string }>;
    return rows.map((r) => r.card_id);
  }

  /**
   * CW-006 Smart Hints helper: returns verified eligible movies connecting two celebrity cards.
   * Only 'telugu_original' and 'telugu_dub_approved' are eligible — unverified dubs are never hinted.
   * Note: movies table carries no verified genre column; callers must report unavailable without charging.
   */
  public getEligibleSharedMoviesForHint(
    cardA: string,
    cardB: string
  ): Array<{ movie_id: string; display_title: string; release_year: number }> {
    const ids = this.getCelebrityIdsForCards(cardA, cardB);
    if (ids.length !== 2) return [];
    const stmt = this.db.prepare(
      `SELECT m.movie_id, m.display_title, m.release_year
       FROM movie_credits c
       JOIN movies m USING (movie_id)
       WHERE c.celebrity_id IN (?, ?)
         AND m.eligibility IN ('telugu_original', 'telugu_dub_approved')
       GROUP BY m.movie_id, m.display_title, m.release_year
       HAVING COUNT(DISTINCT c.celebrity_id) = 2
       ORDER BY m.release_year DESC, m.movie_id ASC`
    );
    return stmt.all(ids[0], ids[1]) as unknown as Array<{
      movie_id: string;
      display_title: string;
      release_year: number;
    }>;
  }

  public recordManualVerification(entry: {
    roomCode: string;
    matchId: string;
    cardAId: string;
    cardBId: string;
    submittedTitle: string;
    normalizedTitle: string;
    dbStatus: string;
    resolution: 'accepted' | 'rejected' | 'inconclusive';
    votesAccept: number;
    votesReject: number;
    submittedBy: string;
  }): void {
    const stmt = this.db.prepare(
      `INSERT INTO manual_verifications (
         room_code, match_id, card_a_id, card_b_id,
         submitted_title, normalized_title, db_status,
         resolution, votes_accept, votes_reject, submitted_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    stmt.run(
      entry.roomCode,
      entry.matchId,
      entry.cardAId,
      entry.cardBId,
      entry.submittedTitle,
      entry.normalizedTitle,
      entry.dbStatus,
      entry.resolution,
      entry.votesAccept,
      entry.votesReject,
      entry.submittedBy,
      new Date().toISOString()
    );
  }

  public recordMatchHistory(entry: {
    matchId: string;
    roomCode: string;
    winnerName: string | null;
    playerCount: number;
    durationSeconds: number;
    totalTurns: number;
    totalChallenges: number;
    specialCardsPlayed: number;
  }): void {
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO match_history (
         match_id, room_code, winner_name, player_count,
         duration_seconds, total_turns, total_challenges,
         special_cards_played, completed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    stmt.run(
      entry.matchId,
      entry.roomCode,
      entry.winnerName,
      entry.playerCount,
      entry.durationSeconds,
      entry.totalTurns,
      entry.totalChallenges,
      entry.specialCardsPlayed,
      new Date().toISOString()
    );
  }

  public getDatabaseStats() {
    const count = (table: string) => {
      const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number };
      return Number(row.cnt);
    };
    const eligRows = this.db
      .prepare(`SELECT eligibility, COUNT(*) AS cnt FROM movies GROUP BY eligibility`)
      .all() as Array<{ eligibility: string; cnt: number }>;
    const eligibility: Record<string, number> = {};
    for (const r of eligRows) eligibility[r.eligibility] = Number(r.cnt);
    return {
      celebrities: count('celebrities'),
      cards: count('cards'),
      movies: count('movies'),
      movieTitles: count('movie_titles'),
      movieCredits: count('movie_credits'),
      dubbingEvidence: count('dubbing_evidence'),
      manualVerifications: count('manual_verifications'),
      matchesCompleted: count('match_history'),
      eligibility,
      coverageYears: '1997–2026',
    };
  }

  public close(): void {
    this.db.close();
  }
}

export function sortSuggestions(items: TitleSuggestion[]): TitleSuggestion[] {
  return [...items].sort((a, b) => b.similarity - a.similarity);
}
