-- CineWars Runtime & Review Tables (PostgreSQL Migration 002)
-- Run AFTER importing database/postgresql_seed.sql into an empty PostgreSQL database.

CREATE TABLE IF NOT EXISTS manual_verifications (
  id BIGSERIAL PRIMARY KEY,
  room_code TEXT NOT NULL,
  match_id TEXT NOT NULL,
  card_a_id TEXT NOT NULL REFERENCES cards(card_id),
  card_b_id TEXT NOT NULL REFERENCES cards(card_id),
  submitted_title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  db_status TEXT NOT NULL,
  resolution TEXT NOT NULL CHECK (resolution IN ('accepted', 'rejected', 'inconclusive')),
  votes_accept INTEGER NOT NULL DEFAULT 0,
  votes_reject INTEGER NOT NULL DEFAULT 0,
  submitted_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_manual_verif_title ON manual_verifications(normalized_title);
CREATE INDEX IF NOT EXISTS idx_manual_verif_created ON manual_verifications(created_at);
