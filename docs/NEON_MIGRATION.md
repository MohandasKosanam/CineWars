# CineWars V2 — Neon PostgreSQL Migration Guide

This repository preserves both original SQLite databases (plus untouched backups in `database/backups/`) and provides a complete, reproducible Neon PostgreSQL migration + transactional multiplayer runtime store (`PostgresRoomStore`).

## 1. Provision Free Neon PostgreSQL (No Paid Plan Required)
Option A — Via **Vercel Marketplace** (recommended; automatically injects `DATABASE_URL` / `POSTGRES_URL` into your `cinewars` project):
1. Open Vercel Dashboard → `cinewars` → **Storage** → **Create Database** → **Neon** (Free tier).
2. Connect it to the `cinewars` project (Production, Preview, Development).

Option B — Direct on **neon.tech**:
1. Create a free project and copy the **pooled** connection string (`-pooler...sslmode=require`).
2. Add it as `DATABASE_URL` in Vercel (`Project Settings → Environment Variables`) and locally in `.env` (never commit `.env`).

## 2. Run Schema Migration & Seed Import (Idempotent)
Dry-run locally (no `DATABASE_URL` required):
```bash
node scripts/migrate_sqlite_to_postgres.mjs --dry-run
```

Run against Neon PostgreSQL (verifies row counts & referential integrity automatically):
```bash
DATABASE_URL="postgres://..." node scripts/migrate_sqlite_to_postgres.mjs
```

Expected source row counts:
| Table | Rows |
|---|---:|
| `celebrities` | 175 |
| `cards` | 200 |
| `movies` | 2,428 |
| `movie_languages` | 2,466 |
| `movie_titles` | 6,844 |
| `movie_credits` | 6,189 |
| `dubbing_evidence` | 57 |
| `manual_verifications` | 5 |
| `match_history` | 5 |
| `xclass_catalog_meta` | 3 |
| `xclass_challenges` | 950 |

## 3. Runtime Tables (Authoritative Multiplayer State)
Created automatically by `database/migrations/005_neon_postgres_schema.sql`:
- `game_rooms`: authoritative room/match snapshot (`state_json`, `state_revision`, `deadline_at`, `expires_at`)
- `room_players`: normalized membership, SHA-256 `token_hash` & `recovery_code_hash`, presence, XClass counters
- `room_events`: privacy-safe bounded match history (last 80 events per room)
- `room_actions`: idempotent action log (prevents duplicate draws, plays, penalties, and key charges)
- `party_history`: privacy-safe XClass audit (IDs, kind, category, outcome, revision only; zero truth answers/recordings)

## 4. Redeploy & Verify
After `DATABASE_URL` is configured on Vercel:
1. Trigger a redeploy (or push to `main`).
2. Confirm `GET https://cinewarstfi.vercel.app/api/health` reports:
   ```json
   "persistence": { "backend": "neon-postgres", "persistent": true }
   ```
3. Run a 6-player concurrent join & rejoin check against production to confirm zero `404 ROOM_NOT_FOUND` across instances.

## 5. Backups Preserved
Original SQLite backups are kept untouched at:
- `database/backups/cinema_game.sqlite3.bak` (`3,158,016` bytes)
- `database/backups/cinewars_xclass.sqlite.bak` (`430,080` bytes)
