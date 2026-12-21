-- CineWars V2 — CW-009 Adaptive Gameplay & XClass Evolution (Migration 006)
-- Versioned, additive, idempotent migration. NEVER drops or truncates existing tables.
-- Preserves all 175 celebrities, 200 frozen cards, 2,428 movies, and 950 XClass challenges.

-- ============================================================
-- 1. VERSIONED DECK DIFFICULTY TIERS (NESTED POOLS)
-- ============================================================

CREATE TABLE IF NOT EXISTS deck_tier_versions (
  version TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  easy_count INTEGER NOT NULL CHECK (easy_count = 75),
  moderate_count INTEGER NOT NULL CHECK (moderate_count = 130),
  normal_count INTEGER NOT NULL CHECK (normal_count = 175),
  difficult_count INTEGER NOT NULL CHECK (difficult_count = 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS deck_tier_cards (
  version TEXT NOT NULL REFERENCES deck_tier_versions(version) ON DELETE CASCADE,
  card_id TEXT NOT NULL REFERENCES cards(card_id) ON DELETE CASCADE,
  min_tier TEXT NOT NULL CHECK (min_tier IN ('easy', 'moderate', 'normal', 'difficult')),
  category TEXT NOT NULL,
  roster TEXT CHECK (roster IS NULL OR roster IN ('Telugu', 'Tamil')),
  verified_degree INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (version, card_id)
);

CREATE INDEX IF NOT EXISTS idx_pg_deck_tier_cards_tier
  ON deck_tier_cards (version, min_tier, category);

-- ============================================================
-- 2. SAVED, REUSABLE, EDITABLE ROOM PRESETS
-- ============================================================

CREATE TABLE IF NOT EXISTS room_presets (
  id TEXT PRIMARY KEY,
  owner_key TEXT NOT NULL,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  description TEXT NOT NULL DEFAULT '',
  settings_json JSONB NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_room_presets_owner
  ON room_presets (owner_key, updated_at DESC);

-- ============================================================
-- 3. CUSTOM XCLASS TRUTH OR DARE PROMPTS (PRIVACY-SAFE)
--    Stores moderated challenge templates ONLY — never personal answers or recordings.
-- ============================================================

CREATE TABLE IF NOT EXISTS custom_xclass_challenges (
  id TEXT PRIMARY KEY,
  room_code CHAR(6),
  created_by_id TEXT,
  created_by_name TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('truth', 'dare')),
  category TEXT NOT NULL,
  tone TEXT NOT NULL CHECK (tone IN ('cinema', 'funny', 'raw', 'deep')),
  prompt TEXT NOT NULL CHECK (char_length(prompt) BETWEEN 8 AND 280),
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('approved', 'flagged', 'removed')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_custom_xclass_room
  ON custom_xclass_challenges (room_code, active, kind)
  WHERE active = TRUE;

-- ============================================================
-- 4. HINT RESTORATION UNANIMOUS VOTE AUDIT (PRIVACY-SAFE)
--    Records vote counts/decisions & player IDs only; zero truth answers.
-- ============================================================

CREATE TABLE IF NOT EXISTS xclass_hint_restoration_log (
  id TEXT PRIMARY KEY,
  room_code CHAR(6) NOT NULL,
  match_id TEXT,
  target_player_id TEXT NOT NULL,
  offer_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('approved', 'rejected', 'postponed', 'declined', 'incomplete')),
  approvals INTEGER NOT NULL DEFAULT 0,
  rejections INTEGER NOT NULL DEFAULT 0,
  missing_votes INTEGER NOT NULL DEFAULT 0,
  restored_keys INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_hint_restore_room
  ON xclass_hint_restoration_log (room_code, created_at DESC);
