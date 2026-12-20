-- CineWars V2 — Neon PostgreSQL Authoritative Schema (Migration 005)
-- Preserves 100% of frozen 200-card Master Deck V2, Movie Database V2 (2,428 movies),
-- XClass 950-prompt catalog, and authoritative multiplayer runtime state.

-- ============================================================
-- 1. FROZEN CATALOG & MOVIE DATABASE V2
-- ============================================================

CREATE TABLE IF NOT EXISTS celebrities (
  celebrity_id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  category TEXT NOT NULL,
  roster TEXT NOT NULL CHECK (roster IN ('Telugu', 'Tamil')),
  source_url TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cards (
  card_id TEXT PRIMARY KEY,
  card_type TEXT NOT NULL CHECK (card_type IN ('celebrity', 'special')),
  display_name TEXT NOT NULL,
  category TEXT NOT NULL,
  celebrity_id TEXT REFERENCES celebrities(celebrity_id),
  effect TEXT,
  CHECK (
    (card_type = 'celebrity' AND celebrity_id IS NOT NULL AND effect IS NULL) OR
    (card_type = 'special' AND celebrity_id IS NULL AND effect IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS movies (
  movie_id TEXT PRIMARY KEY,
  display_title TEXT NOT NULL,
  release_year INTEGER NOT NULL CHECK (release_year BETWEEN 1997 AND 2026),
  observed_release_date TEXT NOT NULL,
  eligibility TEXT NOT NULL CHECK (
    eligibility IN (
      'telugu_original',
      'tamil_dub_evidence_review',
      'tamil_dub_unverified',
      'telugu_dub_approved'
    )
  ),
  source_url TEXT NOT NULL,
  article_url TEXT
);

CREATE INDEX IF NOT EXISTS idx_pg_movies_eligibility
  ON movies (eligibility, release_year);

CREATE TABLE IF NOT EXISTS movie_languages (
  movie_id TEXT NOT NULL REFERENCES movies(movie_id) ON DELETE CASCADE,
  language_code TEXT NOT NULL CHECK (language_code IN ('te', 'ta')),
  PRIMARY KEY (movie_id, language_code)
);

CREATE TABLE IF NOT EXISTS movie_titles (
  movie_id TEXT NOT NULL REFERENCES movies(movie_id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  language_code TEXT NOT NULL,
  title_type TEXT NOT NULL,
  source_url TEXT NOT NULL,
  PRIMARY KEY (movie_id, title, language_code, title_type)
);

CREATE INDEX IF NOT EXISTS idx_pg_titles_normalized
  ON movie_titles (normalized_title);

CREATE TABLE IF NOT EXISTS movie_credits (
  movie_id TEXT NOT NULL REFERENCES movies(movie_id) ON DELETE CASCADE,
  celebrity_id TEXT NOT NULL REFERENCES celebrities(celebrity_id) ON DELETE CASCADE,
  credit_role TEXT NOT NULL CHECK (credit_role IN ('cast', 'director', 'composer')),
  source_url TEXT NOT NULL,
  PRIMARY KEY (movie_id, celebrity_id, credit_role)
);

CREATE INDEX IF NOT EXISTS idx_pg_credit_person
  ON movie_credits (celebrity_id, movie_id);

CREATE TABLE IF NOT EXISTS dubbing_evidence (
  movie_id TEXT PRIMARY KEY REFERENCES movies(movie_id) ON DELETE CASCADE,
  source_url TEXT NOT NULL,
  evidence_excerpt TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('source_asserted_dub_requires_review', 'approved', 'rejected'))
);

-- ============================================================
-- 2. CW-006 XCLASS CATALOG (950 DISTINCT PROMPTS)
-- ============================================================

CREATE TABLE IF NOT EXISTS xclass_catalog_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS xclass_challenges (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('truth', 'dare')),
  category TEXT NOT NULL,
  tone TEXT NOT NULL,
  family TEXT NOT NULL,
  prompt TEXT NOT NULL UNIQUE,
  celebrity_name TEXT,
  celebrity_card_id TEXT,
  language TEXT NOT NULL DEFAULT 'en-IN',
  active SMALLINT NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  CHECK ((celebrity_name IS NULL) = (celebrity_card_id IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_pg_xclass_filter
  ON xclass_challenges (kind, tone, category, active);

CREATE INDEX IF NOT EXISTS idx_pg_xclass_family
  ON xclass_challenges (family);

-- ============================================================
-- 3. PERSISTENT VERIFICATION & MATCH ANALYTICS
-- ============================================================

CREATE TABLE IF NOT EXISTS manual_verifications (
  id BIGSERIAL PRIMARY KEY,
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_manual_verif_created
  ON manual_verifications (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pg_manual_verif_title
  ON manual_verifications (normalized_title);

CREATE TABLE IF NOT EXISTS match_history (
  match_id TEXT PRIMARY KEY,
  room_code TEXT NOT NULL,
  winner_name TEXT,
  player_count INTEGER NOT NULL CHECK (player_count BETWEEN 1 AND 6),
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  total_turns INTEGER NOT NULL DEFAULT 0,
  total_challenges INTEGER NOT NULL DEFAULT 0,
  special_cards_played INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 4. AUTHORITATIVE MULTIPLAYER RUNTIME STATE
-- ============================================================

CREATE TABLE IF NOT EXISTS game_rooms (
  room_code CHAR(6) PRIMARY KEY,
  match_id TEXT,
  phase TEXT NOT NULL,
  game_level TEXT NOT NULL CHECK (game_level IN ('classic', 'xclass')),
  state_revision INTEGER NOT NULL DEFAULT 1,
  deadline_at BIGINT,
  last_activity_at BIGINT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  state_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_rooms_expires
  ON game_rooms (expires_at);

CREATE INDEX IF NOT EXISTS idx_pg_rooms_active_deadline
  ON game_rooms (phase, deadline_at)
  WHERE deadline_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS room_players (
  room_code CHAR(6) NOT NULL REFERENCES game_rooms(room_code) ON DELETE CASCADE,
  player_id TEXT NOT NULL,
  seat_index INTEGER NOT NULL,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  recovery_code_hash TEXT,
  is_host BOOLEAN NOT NULL DEFAULT FALSE,
  ready BOOLEAN NOT NULL DEFAULT FALSE,
  connected BOOLEAN NOT NULL DEFAULT FALSE,
  permanently_left BOOLEAN NOT NULL DEFAULT FALSE,
  disconnected_at BIGINT,
  last_seen_at BIGINT NOT NULL,
  last_rtt_ms INTEGER,
  card_count INTEGER NOT NULL DEFAULT 0,
  xclass_keys_remaining INTEGER,
  xclass_cooldown_turns INTEGER,
  xclass_restores_used INTEGER,
  PRIMARY KEY (room_code, player_id)
);

CREATE INDEX IF NOT EXISTS idx_pg_room_players_seat
  ON room_players (room_code, seat_index);

-- Privacy-safe bounded match events (zero truth answers, zero recordings, zero hidden hands)
CREATE TABLE IF NOT EXISTS room_events (
  id TEXT NOT NULL,
  room_code CHAR(6) NOT NULL REFERENCES game_rooms(room_code) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  message TEXT NOT NULL,
  actor_id TEXT,
  target_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_code, id)
);

CREATE INDEX IF NOT EXISTS idx_pg_room_events_seq
  ON room_events (room_code, seq DESC);

-- Idempotent action processing log (prevents double draws, double plays, duplicate penalties)
CREATE TABLE IF NOT EXISTS room_actions (
  room_code CHAR(6) NOT NULL REFERENCES game_rooms(room_code) ON DELETE CASCADE,
  action_id TEXT NOT NULL,
  ok BOOLEAN NOT NULL,
  error TEXT,
  code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_code, action_id)
);

-- Privacy-safe XClass history (IDs, kind, category, result, settings revision only; zero answers!)
CREATE TABLE IF NOT EXISTS party_history (
  id TEXT PRIMARY KEY,
  room_code CHAR(6) NOT NULL REFERENCES game_rooms(room_code) ON DELETE CASCADE,
  match_id TEXT,
  prompt_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('truth', 'dare')),
  category TEXT NOT NULL,
  is_manual BOOLEAN NOT NULL DEFAULT FALSE,
  result TEXT NOT NULL CHECK (result IN ('confirmed', 'skipped', 'disputed', 'inconclusive', 'timeout')),
  participant_id TEXT NOT NULL,
  settings_revision INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_party_history_room
  ON party_history (room_code, created_at DESC);
