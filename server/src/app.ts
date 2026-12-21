import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import crypto from 'node:crypto';
import { CONFIG } from './config.js';
import { MovieDatabase } from './db/movieDb.js';
import { closePostgresPool, ensureCw009Schema, getCw009SchemaStatus, getPostgresPool } from './db/postgres.js';
import { createPresetStore } from './db/presetStore.js';
import { createRoomStoreFromEnv } from './db/roomStore.js';
import { XClassDatabase } from './db/xclassDb.js';
import { getDeckStats, getDeckWithOverrides, savePortraitOverride } from './game/deck.js';
import {
  ALL_CELEBRITY_CATEGORIES,
  ALL_SPECIAL_POWERS,
  computeDeckPreview,
  DECK_TIER_VERSION,
  DIFFICULTY_TARGET_COUNTS,
} from './game/difficultyTiers.js';
import type { GameRoom } from './game/gameEngine.js';
import { RoomManager } from './game/roomManager.js';
import { sanitizeRoomCode } from './game/sanitizer.js';
import { logEvent } from './lib/logger.js';
import { DEFAULT_XCLASS_SETTINGS, type ActionResult, type RoomSettings, type XClassSettings } from './types.js';

const INSTANCE_ID = `cw_${crypto.randomBytes(4).toString('hex')}`;
const API_VERSION = 'cw009';
const COMMIT_SHA =
  process.env.RENDER_GIT_COMMIT?.slice(0, 7) ||
  process.env.GIT_SHA?.slice(0, 7) ||
  'local';
const API_FEATURES = [
  'cw009-adaptive',
  'deck-preview',
  'presets',
  'shuffle-draw',
  'unanimous-xclass',
] as const;

// On Vercel the bundled filesystem is read-only. Copy the SQLite database to a writable
// temp path so WAL mode, migrations and match history writes work there.
function resolveSqlitePath(): string {
  if (!process.env.VERCEL) return CONFIG.sqlitePath;
  const tmpDb = path.join(os.tmpdir(), 'cinewars-cinema_game.sqlite3');
  if (!fs.existsSync(tmpDb)) {
    fs.copyFileSync(CONFIG.sqlitePath, tmpDb);
  }
  return tmpDb;
}

const movieDb = new MovieDatabase(resolveSqlitePath());
const xclassDb = new XClassDatabase(CONFIG.xclassSqlitePath);
const roomStore = createRoomStoreFromEnv();
const presetStore = createPresetStore(getPostgresPool());
// Safely apply idempotent CW-009 migration & seed 200 tier rows on startup when Neon PostgreSQL is configured
if (getPostgresPool()) {
  void ensureCw009Schema(getPostgresPool(), { movieDb })
    .then((status) => {
      logEvent('info', 'cw009_schema_ready', { instanceId: INSTANCE_ID, status });
    })
    .catch((err) => {
      logEvent('error', 'cw009_schema_migration_failed', { instanceId: INSTANCE_ID, err: String(err) });
    });
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', CONFIG.trustProxy ? 1 : false);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return true; // same-origin requests and server-to-server health checks
  if (CONFIG.clientOrigins.includes(origin)) return true;
  try {
    const u = new URL(origin);
    if (CONFIG.env !== 'production' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
    if (process.env.ALLOW_VERCEL_PREVIEWS !== '0' && u.protocol === 'https:' && u.hostname.endsWith('.vercel.app')) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

const corsOrigin = (
  origin: string | undefined,
  cb: (err: Error | null, allow?: boolean) => void
): void => {
  if (isAllowedOrigin(origin)) cb(null, true);
  else cb(new Error('Origin not allowed by CineWars CORS policy.'));
};

app.use(
  cors({
    origin: corsOrigin,
    credentials: true,
  })
);

// Tight global body limit; Portrait Studio endpoint applies its own larger limit below
app.use(express.json({ limit: '64kb' }));

// Global API rate limit
const apiLimiter = rateLimit({
  windowMs: 60_000,
  max: CONFIG.apiRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many requests. Please slow down.' },
});

const createRoomLimiter = rateLimit({
  windowMs: 60_000,
  max: CONFIG.roomCreateRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many rooms created recently. Please wait a moment.' },
});

const joinRoomLimiter = rateLimit({
  windowMs: 60_000,
  max: CONFIG.roomJoinRateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many join attempts. Please wait a moment.' },
});

app.use('/api', apiLimiter);

const server = http.createServer(app);
const io = new Server(server, {
  // Same-origin path under /api so it works behind the Vercel /api/* rewrite
  path: '/api/socket.io',
  cors: {
    origin: corsOrigin,
    credentials: true,
  },
  // Long-lived WebSocket first; polling remains available as a fallback.
  transports: ['websocket', 'polling'],
  pingInterval: 20_000,
  pingTimeout: 30_000,
  connectionStateRecovery: {
    maxDisconnectionDuration: 60_000,
    skipMiddlewares: true,
  },
});

// Local socket registry (survives fresh room hydration from shared Redis store)
const roomSockets = new Map<string, Map<string, string>>();

function trackLocalSocket(roomCode: string, playerId: string, socketId: string | null): void {
  if (!socketId) {
    const m = roomSockets.get(roomCode);
    if (m) {
      m.delete(playerId);
      if (m.size === 0) roomSockets.delete(roomCode);
    }
    return;
  }
  let m = roomSockets.get(roomCode);
  if (!m) {
    m = new Map();
    roomSockets.set(roomCode, m);
  }
  m.set(playerId, socketId);
}

function getLocalSocketId(roomCode: string, playerId: string, fallback: string | null): string | null {
  return roomSockets.get(roomCode)?.get(playerId) ?? fallback;
}

// Broadcast privacy-scoped snapshot individually to every locally connected player in the room
function broadcastRoomSnapshot(room: GameRoom, excludePlayerId?: string): void {
  for (const player of room.players) {
    const sid = getLocalSocketId(room.code, player.id, player.socketId);
    if (sid && player.id !== excludePlayerId) {
      io.to(sid).emit('game:snapshot', room.getSnapshotForPlayer(player.id));
    }
  }
}

const roomManager = new RoomManager(movieDb, broadcastRoomSnapshot, xclassDb, roomStore);

// Map socket.id -> { roomCode, playerId, sessionToken, connectionId }
const socketBindings = new Map<
  string,
  { roomCode: string; playerId: string; sessionToken: string; connectionId: string }
>();

// Per-room recovery-PIN failure tracker to deter brute forcing 4-char recovery codes
const recoveryFailures = new Map<string, { count: number; lockedUntil: number }>();

function checkRecoveryLock(code: string): boolean {
  const entry = recoveryFailures.get(code);
  if (!entry) return true;
  if (Date.now() > entry.lockedUntil) {
    recoveryFailures.delete(code);
    return true;
  }
  return entry.count < 8;
}

function recordRecoveryFailure(code: string): void {
  const now = Date.now();
  const entry = recoveryFailures.get(code) ?? { count: 0, lockedUntil: now + 5 * 60_000 };
  entry.count += 1;
  entry.lockedUntil = now + (entry.count >= 8 ? 5 * 60_000 : 60_000);
  recoveryFailures.set(code, entry);
}

function extractSessionToken(req: express.Request): string | null {
  const hdr = req.headers['x-session-token'];
  if (typeof hdr === 'string' && hdr.length >= 16 && hdr.length <= 128) return hdr;
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const tok = auth.slice(7).trim();
    if (tok.length >= 16 && tok.length <= 128) return tok;
  }
  if (typeof req.body?.sessionToken === 'string' && req.body.sessionToken.length >= 16 && req.body.sessionToken.length <= 128) {
    return req.body.sessionToken;
  }
  return null;
}

// Validation schemas
const CustomDeckSchema = z
  .object({
    categories: z.array(z.enum(['actor', 'heroine', 'director', 'music', 'comedian', 'support'])).max(6).optional(),
    specialPowers: z.array(z.enum(['cut', 'interval', 'flashback', 'crossover', 'reboot', 'double', 'climax', 'twist'])).max(8).optional(),
    includeCelebrityIds: z.array(z.string().regex(/^\d{3}$/)).max(175).optional(),
    excludeCelebrityIds: z.array(z.string().regex(/^\d{3}$/)).max(175).optional(),
    includeSpecialIds: z.array(z.string().regex(/^\d{3}$/)).max(25).optional(),
  })
  .optional();

const XClassSettingsSchema = z
  .object({
    hintKeysPerPlayer: z.union([z.literal(1), z.literal(3), z.literal(5)]).optional(),
    allowedHintTypes: z.array(z.enum(['year', 'genre', 'masked_title', 'connection'])).max(4).optional(),
    keyRestorationEnabled: z.boolean().optional(),
    maxRestores: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal('unlimited')]).optional(),
    restoreCooldownTurns: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    challengeKind: z.enum(['truth', 'dare', 'both']).optional(),
    challengeSource: z.enum(['generated', 'manual', 'mixed']).optional(),
    challengeMode: z.enum(['random', 'host_selected', 'player_selected', 'mixed']).optional(),
    allowPlayerCustomPrompts: z.boolean().optional(),
    intensityFilter: z.enum(['light', 'spicy', 'all']).optional(),
    tones: z.array(z.enum(['cinema', 'funny', 'raw', 'deep'])).max(4).optional(),
    categories: z.array(z.string().max(32)).max(16).optional(),
    dareCountdownSeconds: z.union([z.literal(0), z.literal(15), z.literal(30), z.literal(60)]).optional(),
    confirmationPolicy: z.enum(['unanimous', 'majority', 'host', 'self']).optional(),
    regenerateLimit: z.number().int().min(0).max(3).optional(),
    restoreOnSkip: z.boolean().optional(),
  })
  .optional();

const RoomSettingsSchema = z
  .object({
    maxPlayers: z.number().int().min(2).max(6).optional(),
    startingHandSize: z.union([z.literal(5), z.literal(7), z.literal(10)]).optional(),
    turnTimerSeconds: z.union([z.literal(30), z.literal(45), z.literal(60), z.literal(90)]).optional(),
    difficulty: z.enum(['easy', 'moderate', 'normal', 'difficult', 'custom', 'balanced', 'hard']).optional(),
    industryMode: z.enum(['telugu_only', 'telugu_tamil']).optional(),
    specialFrequency: z.enum(['off', 'low', 'standard', 'high']).optional(),
    customDeck: CustomDeckSchema,
    shuffleCooldownSeconds: z.number().int().min(5).max(180).optional(),
    challengeWindowSeconds: z.union([z.literal(10), z.literal(15), z.literal(20)]).optional(),
    gameMode: z.enum(['classic', 'quick']).optional(),
    gameLevel: z.enum(['classic', 'xclass']).optional(),
    xclass: XClassSettingsSchema,
    allowManualVerification: z.boolean().optional(),
  })
  .optional();

const CreateRoomSchema = z.object({
  playerName: z.string().min(1).max(32),
  avatar: z.string().max(32).optional(),
  settings: RoomSettingsSchema,
});

const JoinRoomSchema = z.object({
  roomCode: z.string().min(6).max(12),
  playerName: z.string().min(1).max(32),
  avatar: z.string().max(32).optional(),
});

// --- REST Endpoints ---

app.get('/api/health', async (_req, res) => {
  const activeRooms = await roomManager.getActiveRoomCountAsync();
  res.json({
    ok: true,
    service: 'CineWars Authoritative Server',
    version: '2.3.0',
    apiVersion: API_VERSION,
    commitSha: COMMIT_SHA,
    features: API_FEATURES,
    instanceId: INSTANCE_ID,
    singleInstance: CONFIG.singleInstance,
    persistence: roomManager.getPersistenceInfo(),
    cw009Schema: getPostgresPool() ? getCw009SchemaStatus() : null,
    activeRooms,
    serverTime: Date.now(),
  });
});

// Readiness check distinguishing movie catalog, XClass catalog, and primary DB connectivity
app.get('/api/ready', async (_req, res) => {
  const persistence = roomManager.getPersistenceInfo();
  let movieOk = false;
  let xclassOk = false;
  try {
    movieOk = movieDb.getDatabaseStats().movies > 0;
  } catch (err) {
    logEvent('error', 'ready_movie_db_failed', { instanceId: INSTANCE_ID, err: String(err) });
  }
  try {
    xclassOk = xclassDb.getStats().total >= 950;
  } catch (err) {
    logEvent('error', 'ready_xclass_db_failed', { instanceId: INSTANCE_ID, err: String(err) });
  }

  const requirePersistent =
    process.env.REQUIRE_PERSISTENT_STORE === '1' ||
    process.env.VERCEL_ENV === 'production' ||
    (CONFIG.env === 'production' && process.env.ALLOW_IN_MEMORY_FALLBACK !== '1');

  let dbCheck: { ok: boolean; latencyMs?: number; backend: string; persistent: boolean; reason?: string } = {
    ok: !requirePersistent || persistence.persistent,
    backend: persistence.backend,
    persistent: persistence.persistent,
    ...(!persistence.persistent && requirePersistent ? { reason: 'PERSISTENT_STORE_REQUIRED' } : {}),
  };
  const pool = getPostgresPool();
  if (pool) {
    const t0 = Date.now();
    try {
      await pool.query('SELECT 1');
      dbCheck = { ok: true, latencyMs: Date.now() - t0, backend: 'neon-postgres', persistent: true };
    } catch (err) {
      logEvent('error', 'ready_postgres_failed', { instanceId: INSTANCE_ID, err: err instanceof Error ? err.message : 'ping failed' });
      dbCheck = {
        ok: false,
        latencyMs: Date.now() - t0,
        backend: 'neon-postgres',
        persistent: true,
        reason: 'POSTGRES_UNREACHABLE',
      };
    }
  } else if (requirePersistent && !persistence.persistent) {
    logEvent('error', 'persistent_store_missing', { instanceId: INSTANCE_ID, backend: persistence.backend });
  }

  const ready = movieOk && xclassOk && dbCheck.ok;
  res.status(ready ? 200 : 503).json({
    ok: ready,
    version: '2.3.0',
    apiVersion: API_VERSION,
    commitSha: COMMIT_SHA,
    features: API_FEATURES,
    instanceId: INSTANCE_ID,
    singleInstance: CONFIG.singleInstance,
    checks: {
      movieDb: movieOk,
      xclassDb: xclassOk,
      roomStore: dbCheck,
      ...(pool ? { cw009Schema: getCw009SchemaStatus() } : {}),
    },
    serverTime: Date.now(),
  });
});

app.get('/api/stats', async (_req, res) => {
  const activeRooms = await roomManager.getActiveRoomCountAsync();
  res.json({
    ok: true,
    deck: getDeckStats(),
    database: movieDb.getDatabaseStats(),
    xclass: xclassDb.getStats(),
    persistence: roomManager.getPersistenceInfo(),
    activeRooms,
  });
});

app.get('/api/xclass/meta', (_req, res) => {
  res.json({
    ok: true,
    stats: xclassDb.getStats(),
    categories: xclassDb.getCategories(),
    defaults: DEFAULT_XCLASS_SETTINGS,
  });
});

// CW-009: Adaptive difficulty metadata & live deck composition preview
app.get('/api/deck/tiers', (_req, res) => {
  res.json({
    ok: true,
    version: DECK_TIER_VERSION,
    targets: DIFFICULTY_TARGET_COUNTS,
    categories: ALL_CELEBRITY_CATEGORIES,
    powers: ALL_SPECIAL_POWERS,
  });
});

app.post('/api/deck/preview', (req, res) => {
  const parsed = RoomSettingsSchema.safeParse(req.body?.settings ?? req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: 'Invalid deck preview parameters.' });
    return;
  }
  const s = parsed.data ?? {};
  const playerCount =
    typeof req.body?.playerCount === 'number' && req.body.playerCount >= 2 && req.body.playerCount <= 6
      ? Math.floor(req.body.playerCount)
      : undefined;
  const preview = computeDeckPreview(
    {
      difficulty: (s.difficulty ?? 'normal') as RoomSettings['difficulty'],
      industryMode: s.industryMode ?? 'telugu_tamil',
      specialFrequency: s.specialFrequency ?? 'standard',
      customDeck: s.customDeck,
      maxPlayers: s.maxPlayers ?? 6,
      startingHandSize: s.startingHandSize ?? 7,
      gameMode: s.gameMode ?? 'classic',
    },
    movieDb,
    { playerCount }
  );
  res.json({ ok: true, preview });
});

// CW-009: Persistent Room Presets (scoped by client-supplied ownerKey header/query)
function getPresetOwnerKey(req: express.Request): string {
  const hdr = req.headers['x-preset-owner'];
  if (typeof hdr === 'string' && hdr.trim().length >= 8) return hdr.trim().slice(0, 64);
  const q = req.query?.ownerKey;
  if (typeof q === 'string' && q.trim().length >= 8) return q.trim().slice(0, 64);
  return 'default';
}

const SavePresetSchema = z.object({
  id: z.string().max(48).optional(),
  name: z.string().min(1).max(60),
  description: z.string().max(140).optional(),
  isDefault: z.boolean().optional(),
  settings: RoomSettingsSchema,
});

app.get('/api/presets', async (req, res) => {
  try {
    const presets = await presetStore.list(getPresetOwnerKey(req));
    res.json({ ok: true, presets });
  } catch {
    res.status(503).json({ ok: false, error: 'Unable to load presets right now.' });
  }
});

app.post('/api/presets', async (req, res) => {
  try {
    const parsed = SavePresetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid preset details.' });
      return;
    }
    const preset = await presetStore.save(getPresetOwnerKey(req), {
      id: parsed.data.id,
      name: parsed.data.name,
      description: parsed.data.description,
      isDefault: parsed.data.isDefault,
      settings: (parsed.data.settings ?? {}) as Partial<RoomSettings>,
    });
    res.status(200).json({ ok: true, preset });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Unable to save preset.' });
  }
});

app.delete('/api/presets/:id', async (req, res) => {
  try {
    const removed = await presetStore.remove(getPresetOwnerKey(req), String(req.params.id ?? ''));
    if (!removed) {
      res.status(404).json({ ok: false, error: 'Preset not found.' });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false, error: 'Unable to delete preset right now.' });
  }
});

app.get('/api/cards', (_req, res) => {
  res.json({
    ok: true,
    cards: getDeckWithOverrides(),
    stats: getDeckStats(),
  });
});

// Portrait override update endpoint (developer Portrait Studio)
const PortraitOverrideSchema = z.object({
  focusX: z.number().min(0).max(100).optional(),
  focusY: z.number().min(0).max(100).optional(),
  zoom: z.number().min(0.8).max(2.2).optional(),
  portraitDataUrl: z.string().max(4_000_000).optional(),
});

app.post('/api/cards/:id/portrait', express.json({ limit: '5mb' }), (req, res) => {
  if (CONFIG.env === 'production') {
    res.status(403).json({ ok: false, error: 'Portrait studio writes are disabled in production.' });
    return;
  }
  const cardId = String(req.params.id ?? '').padStart(3, '0');
  if (!/^\d{3}$/.test(cardId)) {
    res.status(400).json({ ok: false, error: 'Invalid card ID.' });
    return;
  }
  const parsed = PortraitOverrideSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: 'Invalid override parameters.' });
    return;
  }

  let savedPortraitPath: string | undefined;
  if (parsed.data.portraitDataUrl) {
    const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(
      parsed.data.portraitDataUrl
    );
    if (!match) {
      res.status(400).json({ ok: false, error: 'Portrait must be a valid JPEG, PNG, or WebP image.' });
      return;
    }
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buf = Buffer.from(match[2], 'base64');
    // Verify image magic bytes to prevent non-image uploads disguised with image data URL prefix
    const isJpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng =
      buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const isWebp =
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!((ext === 'jpg' && isJpeg) || (ext === 'png' && isPng) || (ext === 'webp' && isWebp))) {
      res.status(400).json({ ok: false, error: 'Uploaded file signature does not match declared image type.' });
      return;
    }
    const filename = `${cardId}.${ext}`;
    const targetDir = path.join(CONFIG.clientPublicAssetsPath, 'portraits');
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, filename), buf);
    savedPortraitPath = `/assets/portraits/${filename}`;
  }

  const updated = savePortraitOverride(cardId, {
    ...(savedPortraitPath ? { portrait: savedPortraitPath } : {}),
    focusX: parsed.data.focusX,
    focusY: parsed.data.focusY,
    zoom: parsed.data.zoom,
  });

  if (!updated) {
    res.status(404).json({ ok: false, error: 'Celebrity card not found.' });
    return;
  }
  res.json({ ok: true, card: updated });
});

app.post('/api/rooms', createRoomLimiter, async (req, res) => {
  try {
    const parsed = CreateRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid room creation details.' });
      return;
    }
    const result = await roomManager.createRoomAsync(
      parsed.data.playerName,
      parsed.data.avatar,
      parsed.data.settings as Partial<RoomSettings>
    );
    if (!result.ok) {
      const status = result.code === 'SERVER_FULL' ? 503 : 400;
      res.status(status).json(result);
      return;
    }
    res.status(201).json({
      ok: true,
      roomCode: result.room.code,
      playerId: result.playerId,
      sessionToken: result.sessionToken,
      recoveryCode: result.recoveryCode,
      snapshot: result.room.getSnapshotForPlayer(result.playerId),
    });
  } catch {
    res.status(503).json({ ok: false, code: 'STORE_UNAVAILABLE', error: 'Temporary server error creating room. Please retry.' });
  }
});

app.get('/api/rooms/:code', joinRoomLimiter, async (req, res) => {
  try {
    const info = await roomManager.getPublicRoomInfoAsync(req.params.code);
    if (!info.exists) {
      res.status(404).json({ ok: false, code: 'ROOM_NOT_FOUND', error: info.error });
      return;
    }
    res.json({ ok: true, ...info });
  } catch {
    res.status(503).json({ ok: false, code: 'STORE_UNAVAILABLE', error: 'Unable to check room right now. Please retry.' });
  }
});

app.post('/api/rooms/:code/join', joinRoomLimiter, async (req, res) => {
  try {
    const parsed = JoinRoomSchema.safeParse({
      roomCode: req.params.code,
      playerName: req.body?.playerName,
      avatar: req.body?.avatar,
    });
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: 'Invalid room code or player name.' });
      return;
    }
    // If client supplied an existing sessionToken for this room, try authenticated rejoin transparently first!
    const existingToken = extractSessionToken(req);
    if (existingToken) {
      const rejoin = await roomManager.rejoinRoomAsync(parsed.data.roomCode, { sessionToken: existingToken });
      if (rejoin.ok) {
        res.status(200).json({
          ok: true,
          rejoined: true,
          roomCode: rejoin.room.code,
          playerId: rejoin.playerId,
          sessionToken: rejoin.sessionToken,
          snapshot: rejoin.room.getSnapshotForPlayer(rejoin.playerId),
        });
        return;
      }
    }
    const result = await roomManager.joinRoomAsync(
      parsed.data.roomCode,
      parsed.data.playerName,
      parsed.data.avatar
    );
    if (!result.ok) {
      const status =
        result.code === 'ROOM_NOT_FOUND' || result.code === 'ROOM_EXPIRED'
          ? 404
          : result.code === 'ROOM_FULL' || result.code === 'MATCH_STARTED'
            ? 409
            : 400;
      res.status(status).json(result);
      return;
    }
    res.status(200).json({
      ok: true,
      rejoined: false,
      roomCode: result.room.code,
      playerId: result.playerId,
      sessionToken: result.sessionToken,
      recoveryCode: result.recoveryCode,
      snapshot: result.room.getSnapshotForPlayer(result.playerId),
    });
  } catch {
    res.status(503).json({ ok: false, code: 'STORE_UNAVAILABLE', error: 'Temporary connection error joining room. Please retry.' });
  }
});

// Authenticated Room Rejoin (same-device sessionToken OR cross-device playerName + 4-char recoveryCode)
app.post('/api/rooms/:code/rejoin', joinRoomLimiter, async (req, res) => {
  try {
    const code = sanitizeRoomCode(req.params.code);
    if (!code) {
      res.status(400).json({ ok: false, code: 'INVALID_CODE', error: 'Invalid 6-digit room code.' });
      return;
    }
    const sessionToken = extractSessionToken(req) ?? undefined;
    const usingRecoveryCode = Boolean(req.body?.recoveryCode);
    if (usingRecoveryCode && !checkRecoveryLock(code)) {
      res.status(429).json({
        ok: false,
        code: 'RATE_LIMITED',
        error: 'Too many failed recovery attempts for this room. Please wait a minute.',
      });
      return;
    }
    const result = await roomManager.rejoinRoomAsync(code, {
      sessionToken,
      playerName: req.body?.playerName,
      recoveryCode: req.body?.recoveryCode,
    });
    if (!result.ok) {
      if (usingRecoveryCode && result.code === 'UNAUTHORIZED') {
        recordRecoveryFailure(code);
      }
      const status =
        result.code === 'ROOM_NOT_FOUND' || result.code === 'ROOM_EXPIRED'
          ? 404
          : result.code === 'UNAUTHORIZED'
            ? 401
            : 400;
      res.status(status).json(result);
      return;
    }
    recoveryFailures.delete(code);
    res.status(200).json({
      ok: true,
      rejoined: true,
      rotated: result.rotated,
      roomCode: result.room.code,
      playerId: result.playerId,
      sessionToken: result.sessionToken,
      snapshot: result.room.getSnapshotForPlayer(result.playerId),
    });
  } catch {
    res.status(503).json({ ok: false, code: 'STORE_UNAVAILABLE', error: 'Unable to rejoin room right now. Please retry.' });
  }
});

// Lightweight revision-checked state sync endpoint (cross-instance catch-up & refresh recovery)
app.get('/api/rooms/:code/state', async (req, res) => {
  try {
    const token = extractSessionToken(req);
    if (!token) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Missing session token.' });
      return;
    }
    const sinceRaw = req.query.since;
    const since = typeof sinceRaw === 'string' && /^\d+$/.test(sinceRaw) ? Number(sinceRaw) : undefined;
    const sync = await roomManager.syncRoomAsync(req.params.code, token, since);
    if (!sync.ok) {
      const status = sync.code === 'ROOM_NOT_FOUND' ? 404 : sync.code === 'UNAUTHORIZED' ? 401 : 400;
      res.status(status).json(sync);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(sync);
  } catch {
    res.status(503).json({ ok: false, code: 'STORE_UNAVAILABLE', error: 'Temporary sync error.' });
  }
});

// Heartbeat & RTT telemetry endpoint
app.post('/api/rooms/:code/heartbeat', async (req, res) => {
  try {
    const token = extractSessionToken(req);
    if (!token) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Missing session token.' });
      return;
    }
    const rttMs = typeof req.body?.rttMs === 'number' ? req.body.rttMs : null;
    const outcome = await roomManager.mutateRoomAsync(req.params.code, (room) => {
      const player = room.authenticatePlayer(token);
      if (!player) return { ok: false as const, code: 'UNAUTHORIZED', error: 'Invalid session.' };
      room.recordHeartbeat(player.id, rttMs);
      return { ok: true as const, revision: room.stateRevision, serverTime: Date.now() };
    });
    void roomManager.touchRoomAsync(req.params.code);
    if (!outcome.found) {
      res.status(404).json({ ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found or expired.' });
      return;
    }
    if (!outcome.result.ok) {
      res.status(401).json(outcome.result);
      return;
    }
    res.status(200).json(outcome.result);
  } catch {
    res.status(503).json({ ok: false, code: 'STORE_UNAVAILABLE', error: 'Heartbeat failed.' });
  }
});

// Temporary exit (keeps seat, hand, and recovery session intact!)
app.post('/api/rooms/:code/temp-exit', async (req, res) => {
  try {
    const token = extractSessionToken(req);
    if (!token) return res.status(401).json({ ok: false, error: 'Missing session token.' });
    const outcome = await roomManager.mutateRoomAsync(req.params.code, (room) => {
      const player = room.authenticatePlayer(token);
      if (!player) return { ok: false as const, code: 'UNAUTHORIZED', error: 'Invalid session.' };
      trackLocalSocket(room.code, player.id, null);
      return room.tempExitPlayer(player.id);
    });
    if (!outcome.found) return res.status(200).json({ ok: true });
    res.status(outcome.result.ok ? 200 : 401).json(outcome.result);
  } catch {
    res.status(503).json({ ok: false, code: 'STORE_UNAVAILABLE', error: 'Temporary exit failed.' });
  }
});

// Permanent departure (confirmed leave — returns cards to deck and frees seat)
app.post('/api/rooms/:code/leave', async (req, res) => {
  try {
    const token = extractSessionToken(req);
    if (!token) return res.status(401).json({ ok: false, error: 'Missing session token.' });
    const outcome = await roomManager.mutateRoomAsync(req.params.code, (room) => {
      const player = room.authenticatePlayer(token);
      if (!player) return { ok: true as const };
      trackLocalSocket(room.code, player.id, null);
      return room.removePlayer(player.id);
    });
    if (!outcome.found) return res.status(200).json({ ok: true });
    res.status(200).json(outcome.result);
  } catch {
    res.status(503).json({ ok: false, code: 'STORE_UNAVAILABLE', error: 'Leave failed.' });
  }
});

// Authoritative stateless REST fallback for ANY gameplay action (idempotent via actionId!)
app.post('/api/rooms/:code/action', async (req, res) => {
  try {
    const token = extractSessionToken(req);
    if (!token) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Missing session token.' });
      return;
    }
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    const payload = req.body?.payload;
    const actionId = typeof req.body?.actionId === 'string' ? req.body.actionId : undefined;
    const outcome = await roomManager.mutateRoomAsync(req.params.code, (room) => {
      const player = room.authenticatePlayer(token);
      if (!player) return { ok: false as const, code: 'UNAUTHORIZED', error: 'Invalid session.', playerId: null };
      const resAction = executeGameAction(room, player.id, action, payload, actionId);
      return { ...resAction, playerId: player.id };
    });
    if (!outcome.found) {
      res.status(404).json({ ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found or expired.' });
      return;
    }
    if (!outcome.result.playerId) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Invalid or expired player session.' });
      return;
    }
    const { playerId, ...cleanRes } = outcome.result;
    res.status(200).json({
      ...cleanRes,
      revision: outcome.room.stateRevision,
      snapshot: outcome.room.getSnapshotForPlayer(playerId),
    });
  } catch {
    res.status(503).json({ ok: false, code: 'STORE_UNAVAILABLE', error: 'Temporary server error applying action. Please retry.' });
  }
});

type DispatchResult = ActionResult & {
  settingsRevision?: number;
  hint?: unknown;
  charged?: boolean;
};

// Shared idempotent dispatcher used by both Socket.IO and REST action fallback
function executeGameAction(
  room: GameRoom,
  playerId: string,
  action: string,
  rawPayload: unknown,
  actionId?: string
): DispatchResult {
  const payload = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<string, unknown>;
  switch (action) {
    case 'player:updateProfile':
      return room.updateProfile(playerId, payload.name, payload.avatar);
    case 'lobby:toggleReady':
      return room.toggleReady(playerId, typeof payload.ready === 'boolean' ? payload.ready : undefined);
    case 'lobby:updateSettings': {
      const parsed = RoomSettingsSchema.safeParse(payload);
      if (!parsed.success) return { ok: false, error: 'Invalid room settings.' };
      return room.updateSettings(playerId, (parsed.data ?? {}) as Partial<RoomSettings>);
    }
    case 'lobby:resetSettings':
      return room.resetSettingsToDefaults(playerId);
    case 'lobby:shuffleDeck':
      return room.runIdempotent(actionId, () => room.shufflePreMatch(playerId));
    case 'lobby:shuffleRedeal':
      return room.runIdempotent(actionId, () => room.shuffleRedealPreMatch(playerId));
    case 'lobby:startGame':
      return room.runIdempotent(actionId, () => room.startGame(playerId));
    case 'game:shuffleDrawPile':
      return room.runIdempotent(actionId, () => room.shuffleDrawPile(playerId));
    case 'room:tempExit':
      trackLocalSocket(room.code, playerId, null);
      return room.tempExitPlayer(playerId);
    case 'room:leave':
      trackLocalSocket(room.code, playerId, null);
      return room.removePlayer(playerId);
    case 'game:playCard':
      if (typeof payload.cardId !== 'string') return { ok: false, error: 'Invalid card ID.' };
      return room.runIdempotent(actionId, () => room.playCard(playerId, payload.cardId as string));
    case 'game:cancelSelection':
      return room.runIdempotent(actionId, () => room.cancelSelectedCard(playerId));
    case 'game:drawPass':
      return room.runIdempotent(actionId, () => room.drawCardPassTurn(playerId));
    case 'game:submitMovie': {
      const yr =
        typeof payload.year === 'number' &&
        Number.isInteger(payload.year) &&
        payload.year >= 1997 &&
        payload.year <= 2026
          ? payload.year
          : null;
      return room.runIdempotent(actionId, () => room.submitMovie(playerId, payload.title, yr));
    }
    case 'game:proceedUnconfirmed':
      return room.runIdempotent(actionId, () => room.proceedWithUnconfirmedTitle(playerId));
    case 'game:challenge':
      return room.runIdempotent(actionId, () => room.initiateChallenge(playerId));
    case 'game:manualVote':
      return room.runIdempotent(actionId, () =>
        room.castManualVote(playerId, payload.vote as 'accept' | 'reject')
      );
    case 'game:chooseDirectorsCut':
      if (typeof payload.cardId !== 'string') return { ok: false, error: 'Invalid card ID.' };
      return room.runIdempotent(actionId, () =>
        room.chooseDirectorsCut(playerId, payload.cardId as string)
      );
    case 'game:completeReboot': {
      const ids = Array.isArray(payload.cardIds)
        ? payload.cardIds.filter((id): id is string => typeof id === 'string')
        : [];
      return room.runIdempotent(actionId, () => room.completeReboot(playerId, ids));
    }
    case 'game:rematch':
      return room.runIdempotent(actionId, () => room.requestRematch(playerId));
    case 'xclass:updateSettings': {
      const parsed = XClassSettingsSchema.safeParse(payload);
      if (!parsed.success) return { ok: false, error: 'Invalid XClass settings.' };
      return room.updateXClassSettings(playerId, (parsed.data ?? {}) as Partial<XClassSettings>);
    }
    case 'xclass:requestHint':
      return room.requestHint(playerId, payload);
    case 'xclass:submitManualPrompt':
      return room.runIdempotent(actionId, () =>
        room.submitManualPartyPrompt(playerId, payload.prompt, payload.kind)
      );
    case 'xclass:respondManualOffer':
      return room.runIdempotent(actionId, () =>
        room.respondManualPartyOffer(playerId, Boolean(payload.accept))
      );
    case 'xclass:regenerateOffer':
      return room.runIdempotent(actionId, () => room.regeneratePartyOffer(playerId));
    case 'xclass:expandFilters':
      return room.runIdempotent(actionId, () => room.expandPartyFilters(playerId));
    case 'xclass:markDone':
      return room.runIdempotent(actionId, () => room.markPartyDone(playerId));
    case 'xclass:vote':
      return room.runIdempotent(actionId, () =>
        room.castPartyVote(playerId, payload.vote as 'confirm' | 'dispute')
      );
    case 'xclass:skipOffer':
      return room.runIdempotent(actionId, () => room.skipPartyOffer(playerId));
    case 'xclass:declineOffer':
      return room.runIdempotent(actionId, () => room.declinePartyOffer(playerId));
    case 'xclass:postponeOffer':
      return room.runIdempotent(actionId, () => room.postponePartyOffer(playerId));
    case 'xclass:addCustomPrompt':
      return room.runIdempotent(actionId, () =>
        room.addCustomXClassPrompt(playerId, {
          kind: payload.kind,
          category: payload.category,
          tone: payload.tone,
          prompt: payload.prompt,
        })
      );
    case 'xclass:removeCustomPrompt':
      if (typeof payload.promptId !== 'string') return { ok: false, error: 'Invalid prompt ID.' };
      return room.runIdempotent(actionId, () => room.removeCustomXClassPrompt(playerId, payload.promptId as string));
    default:
      return { ok: false, error: 'Unknown action.' };
  }
}

// --- Socket.IO Real-Time Authoritative Layer ---

function getBoundBinding(socket: Socket) {
  return socketBindings.get(socket.id) ?? null;
}

function ackResult(cb: ((res: DispatchResult) => void) | undefined, result: DispatchResult) {
  if (typeof cb === 'function') cb(result);
}

// Simple sliding-window per-socket rate limiter to prevent floods / token brute-forcing
const socketRateBuckets = new Map<string, { attach: number[]; actions: number[] }>();

function allowSocketEvent(socketId: string, kind: 'attach' | 'actions', maxPer10s: number): boolean {
  let bucket = socketRateBuckets.get(socketId);
  if (!bucket) {
    bucket = { attach: [], actions: [] };
    socketRateBuckets.set(socketId, bucket);
  }
  const now = Date.now();
  const list = bucket[kind].filter((t) => now - t < 10_000);
  if (list.length >= maxPer10s) {
    bucket[kind] = list;
    return false;
  }
  list.push(now);
  bucket[kind] = list;
  return true;
}

io.on('connection', (socket) => {
  // Attach existing authenticated session (initial connect after REST create/join OR page reload/network-switch reconnect)
  socket.on(
    'session:attach',
    async (
      payload: { roomCode?: string; sessionToken?: string },
      cb?: (res: ActionResult & { snapshot?: unknown; playerId?: string }) => void
    ) => {
      if (!allowSocketEvent(socket.id, 'attach', 16)) {
        cb?.({ ok: false, error: 'Too many attach attempts. Please wait a moment.', code: 'RATE_LIMITED' });
        return;
      }
      const code = sanitizeRoomCode(payload?.roomCode);
      const token = payload?.sessionToken;
      if (!code || typeof token !== 'string' || token.length < 16 || token.length > 128) {
        cb?.({ ok: false, error: 'Missing room code or session token.', code: 'UNAUTHORIZED' });
        return;
      }
      try {
        const connectionId = crypto.randomBytes(12).toString('hex');
        const outcome = await roomManager.mutateRoomAsync(
          code,
          (room) => {
            const player = room.authenticatePlayer(token);
            if (!player) return null;
            const prevLocalSock = getLocalSocketId(room.code, player.id, player.socketId);
            if (prevLocalSock && prevLocalSock !== socket.id) {
              socketBindings.delete(prevLocalSock);
              const oldSock = io.sockets.sockets.get(prevLocalSock);
              if (oldSock) {
                oldSock.leave(room.code);
                oldSock.emit('session:replaced', { reason: 'Connected from another window.' });
              }
            }
            const prev = socketBindings.get(socket.id);
            if (prev && (prev.roomCode !== room.code || prev.playerId !== player.id)) {
              socket.leave(prev.roomCode);
              trackLocalSocket(prev.roomCode, prev.playerId, null);
            }
            socketBindings.set(socket.id, {
              roomCode: room.code,
              playerId: player.id,
              sessionToken: token,
              connectionId,
            });
            trackLocalSocket(room.code, player.id, socket.id);
            socket.join(room.code);
            room.attachConnection(player.id, connectionId, INSTANCE_ID, { emit: false });
            return player.id;
          },
          { emitLocal: false }
        );
        if (!outcome.found) {
          logEvent('warn', 'session_attach_failed', { instanceId: INSTANCE_ID, roomCode: code, code: 'ROOM_NOT_FOUND' });
          cb?.({ ok: false, error: 'Room not found or expired.', code: 'ROOM_NOT_FOUND' });
          return;
        }
        if (!outcome.result) {
          logEvent('warn', 'session_attach_failed', { instanceId: INSTANCE_ID, roomCode: code, code: 'UNAUTHORIZED' });
          cb?.({ ok: false, error: 'Invalid or expired player session.', code: 'UNAUTHORIZED' });
          return;
        }
        logEvent('info', 'session_attached', {
          instanceId: INSTANCE_ID,
          roomCode: code,
          playerId: outcome.result,
          connectionId,
          revision: outcome.room.stateRevision,
        });
        broadcastRoomSnapshot(outcome.room, outcome.result);
        cb?.({
          ok: true,
          playerId: outcome.result,
          snapshot: outcome.room.getSnapshotForPlayer(outcome.result),
        });
      } catch {
        // Roll back a half-created binding on error.
        if (socketBindings.get(socket.id)?.connectionId === undefined) socketBindings.delete(socket.id);
        cb?.({ ok: false, error: 'Temporary reconnection error. Retrying…', code: 'STORE_UNAVAILABLE' });
      }
    }
  );

  function bindAction(eventName: string, actionName = eventName) {
    socket.on(eventName, async (arg1?: unknown, arg2?: unknown) => {
      const cb = (typeof arg1 === 'function' ? arg1 : typeof arg2 === 'function' ? arg2 : undefined) as
        | ((res: DispatchResult) => void)
        | undefined;
      const rawPayload = typeof arg1 === 'function' ? undefined : arg1;
      if (!allowSocketEvent(socket.id, 'actions', 45)) {
        ackResult(cb, { ok: false, error: 'Too many actions. Please slow down.', code: 'RATE_LIMITED' });
        return;
      }
      const binding = getBoundBinding(socket);
      if (!binding) {
        ackResult(cb, { ok: false, error: 'Not connected to a room.', code: 'NOT_CONNECTED' });
        return;
      }
      const actionId =
        rawPayload && typeof rawPayload === 'object' && typeof (rawPayload as { _actionId?: unknown })._actionId === 'string'
          ? (rawPayload as { _actionId: string })._actionId
          : undefined;
      try {
        const outcome = await roomManager.mutateRoomAsync(binding.roomCode, (room) => {
          const player = room.authenticatePlayer(binding.sessionToken);
          if (!player) return { ok: false, error: 'Session expired.', code: 'UNAUTHORIZED' } as DispatchResult;
          if (player.connectionId && player.connectionId !== binding.connectionId) {
            return { ok: false, error: 'This seat was resumed on another connection.', code: 'SESSION_REPLACED' } as DispatchResult;
          }
          return executeGameAction(room, player.id, actionName, rawPayload, actionId);
        });
        if (!outcome.found) {
          ackResult(cb, { ok: false, error: 'Room not found or expired.', code: 'ROOM_NOT_FOUND' });
          return;
        }
        if (actionName === 'room:leave' || actionName === 'room:tempExit') {
          socketBindings.delete(socket.id);
          socket.leave(binding.roomCode);
        }
        ackResult(cb, outcome.result);
      } catch {
        ackResult(cb, { ok: false, error: 'Connection interrupted. Retrying…', code: 'STORE_UNAVAILABLE' });
      }
    });
  }

  // Heartbeat with RTT monitoring (updates presence cleanly without flooding snapshots)
  socket.on(
    'player:heartbeat',
    async (
      payload: { rttMs?: number } | undefined,
      cb?: (res: { ok: boolean; serverTime: number; revision?: number; code?: string }) => void
    ) => {
      const binding = getBoundBinding(socket);
      if (!binding) {
        // Tell the client to re-attach its authenticated session instead of assuming it is healthy.
        cb?.({ ok: false, code: 'NOT_CONNECTED', serverTime: Date.now() });
        return;
      }
      try {
        let leaseOk = false;
        const outcome = await roomManager.mutateRoomAsync(binding.roomCode, (room) => {
          const player = room.authenticatePlayer(binding.sessionToken);
          if (player && player.connectionId && player.connectionId === binding.connectionId) {
            leaseOk = true;
            trackLocalSocket(room.code, player.id, socket.id);
            const rtt = typeof payload?.rttMs === 'number' && Number.isFinite(payload.rttMs) ? payload.rttMs : null;
            room.recordHeartbeat(player.id, rtt);
          }
          return room.stateRevision;
        });
        if (outcome.found) void roomManager.touchRoomAsync(binding.roomCode);
        if (!outcome.found) {
          cb?.({ ok: false, code: 'ROOM_NOT_FOUND', serverTime: Date.now() });
          return;
        }
        if (!leaseOk) {
          cb?.({ ok: false, code: 'NOT_CONNECTED', serverTime: Date.now() });
          return;
        }
        cb?.({ ok: true, serverTime: Date.now(), revision: outcome.result });
      } catch {
        cb?.({ ok: false, code: 'STORE_UNAVAILABLE', serverTime: Date.now() });
      }
    }
  );

  bindAction('player:updateProfile');
  bindAction('lobby:toggleReady');
  bindAction('lobby:updateSettings');
  bindAction('lobby:resetSettings');
  bindAction('lobby:shuffleDeck');
  bindAction('lobby:shuffleRedeal');
  bindAction('lobby:startGame');
  bindAction('game:shuffleDrawPile');
  bindAction('room:tempExit');
  bindAction('room:leave');
  bindAction('game:playCard');
  bindAction('game:cancelSelection');
  bindAction('game:drawPass');
  bindAction('game:submitMovie');
  bindAction('game:proceedUnconfirmed');
  bindAction('game:challenge');
  bindAction('game:manualVote');
  bindAction('game:chooseDirectorsCut');
  bindAction('game:completeReboot');
  bindAction('game:rematch');
  bindAction('xclass:updateSettings');
  bindAction('xclass:requestHint');
  bindAction('xclass:submitManualPrompt');
  bindAction('xclass:respondManualOffer');
  bindAction('xclass:regenerateOffer');
  bindAction('xclass:expandFilters');
  bindAction('xclass:markDone');
  bindAction('xclass:vote');
  bindAction('xclass:skipOffer');
  bindAction('xclass:declineOffer');
  bindAction('xclass:postponeOffer');
  bindAction('xclass:addCustomPrompt');
  bindAction('xclass:removeCustomPrompt');

  socket.on('disconnect', (reason) => {
    socketRateBuckets.delete(socket.id);
    const binding = socketBindings.get(socket.id);
    if (!binding) return;
    socketBindings.delete(socket.id);
    logEvent('info', 'socket_disconnected', {
      instanceId: INSTANCE_ID,
      roomCode: binding.roomCode,
      playerId: binding.playerId,
      connectionId: binding.connectionId,
      reason,
    });
    // Ignore stale socket disconnects if player already reattached on a newer socket.
    const activeLocal = roomSockets.get(binding.roomCode)?.get(binding.playerId);
    if (activeLocal !== socket.id) return;
    trackLocalSocket(binding.roomCode, binding.playerId, null);
    // Short confirmation grace absorbs tab switches/network blips. The persisted
    // connectionId lease prevents a stale disconnect from touching a newer socket.
    const confirmTimer = setTimeout(() => {
      void roomManager
        .mutateRoomAsync(binding.roomCode, (room) => {
          const player = room.authenticatePlayer(binding.sessionToken);
          if (!player) return;
          room.detachConnection(player.id, binding.connectionId);
        })
        .catch((err) => console.error('[socket] disconnect confirm failed:', err));
    }, CONFIG.disconnectConfirmMs);
    confirmTimer.unref?.();
  });
});

// Serve built client static assets in production
if (fs.existsSync(CONFIG.clientDistPath)) {
  app.use(express.static(CONFIG.clientDistPath, { maxAge: '1d' }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
    res.sendFile(path.join(CONFIG.clientDistPath, 'index.html'));
  });
} else {
  // Also serve public assets directly during standalone server checks
  app.use('/assets', express.static(CONFIG.clientPublicAssetsPath));
}

// Graceful shutdown
export function shutdown() {
  roomManager.dispose();
  movieDb.close();
  xclassDb.close();
  void closePostgresPool();
  server.close(() => process.exit(0));
}

export { app, server, io, roomManager, movieDb };
