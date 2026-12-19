-- CineWars Runtime & Review Tables (SQLite Migration 001)
-- Safe to run repeatedly against database/cinema_game.sqlite3

CREATE TABLE IF NOT EXISTS manual_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code TEXT NOT NULL,
  match_id TEXT NOT NULL,
  card_a_id TEXT NOT NULL,
  card_b_id TEXT NOT NULL,
  submitted_title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  db_status TEXT NOT NULL,
  resolution TEXT NOT NULL CHECK (resolution IN ('accepted', 'rejected', 'inconclusive')),
  votes_accept INTEGER NOT NULL DEFAULT 0,
  votes_reject INTEGER NOT NULL DEFAULT 0,
  submitted_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS match_history (
  match_id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL,
  winner_name TEXT,
  player_count INTEGER NOT NULL,
  duration_seconds INTEGER NOT NULL,
  total_turns INTEGER NOT NULL,
  total_challenges INTEGER NOT NULL,
  special_cards_played INTEGER NOT NULL,
  completed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_manual_verif_title ON manual_verifications(normalized_title);
CREATE INDEX IF NOT EXISTS idx_manual_verif_created ON manual_verifications(created_at);
