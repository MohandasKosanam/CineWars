# CineWars Technical Architecture

## System Overview

CineWars uses a strict **server-authoritative multiplayer architecture** with modular separation:

- **Presentation (`client/`)**: React 19 + TypeScript + Vite + Framer Motion + custom CSS design tokens (`#08090C` / `#111216` / `#18191E` / `#F8F7F4` / `#9B9CA5` / `#2A2B31` / `#E6C77D`).
- **Self-hosted typography**: `Outfit` (geometric sans-serif wordmark & headings), `Inter` (UI), `JetBrains Mono` (tabular room codes & card IDs). Zero external font CDN requests.
- **Universal Card Back**: Uses the exact approved `Minimal CineWars Starfield Card Back.png` (`1060×1484`, exact `5:7` aspect ratio) copied verbatim to `client/public/assets/card-back.png`. Every card back is visually identical.
- **Authoritative Server (`server/`)**: Node.js + Express + Socket.IO + Zod validation + Helmet + express-rate-limit.
- **Database (`database/cinema_game.sqlite3`)**: Movie Database V2 (normalized relational SQLite via Node built-in `node:sqlite`) plus `postgresql_seed.sql` and migrations (`001_runtime_tables_sqlite.sql`, `002_runtime_tables_postgres.sql`).

## Authoritative Game State Machine

States: `lobby` → `awaiting_move` → `awaiting_movie` → (`awaiting_title_confirm`) → `challenge_window` → (`manual_verification`) → (`awaiting_directors_cut` / `awaiting_reboot`) → `finished`.

- **Hidden card privacy**: `GameRoom.getSnapshotForPlayer(playerId)` generates a strictly scoped snapshot per player containing only `selfHand` for that player and `cardCount` for opponents. Opponent hands are never sent over WebSocket or REST.
- **Idempotency**: Challenge resolution sets `pendingSubmission.challengeResolved = true` before applying penalties so duplicate requests cannot double-penalize.
- **Timers**: Absolute UTC `deadlineAt` deadlines scheduled server-side; clients synchronize via `serverTime - Date.now()` clock offset.
- **Reconnection**: REST create/join issues a random 32-byte session token whose SHA-256 hash is stored server-side. On refresh/reconnect, `session:attach` verifies the hash and immediately restores the player's exact hand, seat, turn, and timer.
- **Security**: Input sanitization (names, movie titles, room codes), Helmet headers, CORS restrictions, REST rate limiting (global, room create, room join), parameterized SQL queries, and `crypto.randomInt` CSPRNG shuffling and 6-digit room codes.

## Audio System

`client/src/lib/audio.ts` synthesizes all gameplay sound effects (shuffle, draw, play, turn notification, timer warning, special activation, challenge, victory) using the Web Audio API. Zero copyrighted movie audio is used.
