import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const IS_VERCEL = Boolean(process.env.VERCEL);
// In the bundled CJS Vercel function __dirname is defined; in local ESM it is not.
const currentDir =
  typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url));
// Locally the project root is two levels up from server/src or server/dist.
// On Vercel the function runs from its own root directory.
export const PROJECT_ROOT = IS_VERCEL ? process.cwd() : path.resolve(currentDir, '../..');

const vercelOrigin = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;

dotenv.config({ path: path.join(PROJECT_ROOT, '.env') });

export const CONFIG = {
  env: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 3001),
  clientOrigin: process.env.CLIENT_ORIGIN ?? (vercelOrigin ? `https://${vercelOrigin}` : 'http://localhost:5173'),
  sqlitePath: path.resolve(PROJECT_ROOT, process.env.SQLITE_PATH ?? './database/cinema_game.sqlite3'),
  xclassSqlitePath: path.resolve(PROJECT_ROOT, process.env.XCLASS_SQLITE_PATH ?? './database/cinewars_xclass.sqlite'),
  migrationsPath: path.join(PROJECT_ROOT, 'database/migrations/001_runtime_tables_sqlite.sql'),
  cardsPath: path.join(PROJECT_ROOT, 'data/cards.json'),
  overridesPath: path.join(PROJECT_ROOT, 'data/portrait_overrides.json'),
  datasetStatsPath: path.join(PROJECT_ROOT, 'data/dataset_statistics.json'),
  clientDistPath: path.join(PROJECT_ROOT, 'client/dist'),
  clientPublicAssetsPath: path.join(PROJECT_ROOT, 'client/public/assets'),
  roomIdleTtlMs: Number(process.env.ROOM_IDLE_TTL_MS ?? 2 * 60 * 60 * 1000),
  roomReconnectGraceMs: Number(process.env.ROOM_RECONNECT_GRACE_MS ?? 5 * 60 * 1000),
  maxActiveRooms: Number(process.env.MAX_ACTIVE_ROOMS ?? 500),
  trustProxy: process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true' || IS_VERCEL,
  apiRateLimitMax: Number(process.env.API_RATE_LIMIT_MAX ?? 120),
  roomCreateRateLimitMax: Number(process.env.ROOM_CREATE_RATE_LIMIT_MAX ?? 20),
  roomJoinRateLimitMax: Number(process.env.ROOM_JOIN_RATE_LIMIT_MAX ?? 30),
  challengeWindowMs: 15_000,
  manualVoteWindowMs: 22_000,
  directorsCutWindowMs: 25_000,
  rebootWindowMs: 25_000,
} as const;
