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
import { CONFIG } from './config.js';
import { MovieDatabase } from './db/movieDb.js';
import { XClassDatabase } from './db/xclassDb.js';
import { getDeckStats, getDeckWithOverrides, savePortraitOverride } from './game/deck.js';
import type { GameRoom } from './game/gameEngine.js';
import { RoomManager } from './game/roomManager.js';
import { sanitizeRoomCode } from './game/sanitizer.js';
import { DEFAULT_XCLASS_SETTINGS, type ActionResult, type RoomSettings, type XClassSettings } from './types.js';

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

const allowedOrigins =
  CONFIG.env === 'production'
    ? [CONFIG.clientOrigin]
    : [CONFIG.clientOrigin, 'http://localhost:5173', 'http://localhost:3001', 'http://127.0.0.1:5173', 'http://127.0.0.1:3001'];

app.use(
  cors({
    origin: allowedOrigins,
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
    origin: allowedOrigins,
    credentials: true,
  },
  pingInterval: 15_000,
  pingTimeout: 20_000,
});

// Broadcast privacy-scoped snapshot individually to every connected player in the room
function broadcastRoomSnapshot(room: GameRoom, excludePlayerId?: string): void {
  for (const player of room.players) {
    if (player.socketId && player.id !== excludePlayerId) {
      io.to(player.socketId).emit('game:snapshot', room.getSnapshotForPlayer(player.id));
    }
  }
}

const roomManager = new RoomManager(movieDb, broadcastRoomSnapshot, xclassDb);

// Map socket.id -> { roomCode, playerId }
const socketBindings = new Map<string, { roomCode: string; playerId: string }>();

// Validation schemas
const XClassSettingsSchema = z
  .object({
    hintKeysPerPlayer: z.union([z.literal(1), z.literal(3), z.literal(5)]).optional(),
    allowedHintTypes: z.array(z.enum(['year', 'genre', 'masked_title', 'connection'])).max(4).optional(),
    keyRestorationEnabled: z.boolean().optional(),
    maxRestores: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal('unlimited')]).optional(),
    restoreCooldownTurns: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    challengeKind: z.enum(['truth', 'dare', 'both']).optional(),
    challengeSource: z.enum(['generated', 'manual', 'mixed']).optional(),
    tones: z.array(z.enum(['cinema', 'funny', 'raw', 'deep'])).max(4).optional(),
    categories: z.array(z.string().max(32)).max(16).optional(),
    dareCountdownSeconds: z.union([z.literal(0), z.literal(15), z.literal(30), z.literal(60)]).optional(),
    confirmationPolicy: z.enum(['majority', 'host', 'self']).optional(),
    regenerateLimit: z.number().int().min(0).max(3).optional(),
    restoreOnSkip: z.boolean().optional(),
  })
  .optional();

const RoomSettingsSchema = z
  .object({
    maxPlayers: z.number().int().min(2).max(6).optional(),
    startingHandSize: z.union([z.literal(5), z.literal(7), z.literal(10)]).optional(),
    turnTimerSeconds: z.union([z.literal(30), z.literal(45), z.literal(60), z.literal(90)]).optional(),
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

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'CineWars Authoritative Server',
    version: '2.0.0',
    activeRooms: roomManager.getActiveRoomCount(),
    serverTime: Date.now(),
  });
});

app.get('/api/stats', (_req, res) => {
  res.json({
    ok: true,
    deck: getDeckStats(),
    database: movieDb.getDatabaseStats(),
    xclass: xclassDb.getStats(),
    activeRooms: roomManager.getActiveRoomCount(),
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

app.post('/api/rooms', createRoomLimiter, (req, res) => {
  const parsed = CreateRoomSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: 'Invalid room creation details.' });
    return;
  }
  const result = roomManager.createRoom(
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
    snapshot: result.room.getSnapshotForPlayer(result.playerId),
  });
});

app.get('/api/rooms/:code', joinRoomLimiter, (req, res) => {
  const info = roomManager.getPublicRoomInfo(req.params.code);
  if (!info.exists) {
    res.status(404).json({ ok: false, code: 'ROOM_NOT_FOUND', error: info.error });
    return;
  }
  res.json({ ok: true, ...info });
});

app.post('/api/rooms/:code/join', joinRoomLimiter, (req, res) => {
  const parsed = JoinRoomSchema.safeParse({
    roomCode: req.params.code,
    playerName: req.body?.playerName,
    avatar: req.body?.avatar,
  });
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: 'Invalid room code or player name.' });
    return;
  }
  const result = roomManager.joinRoom(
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
    roomCode: result.room.code,
    playerId: result.playerId,
    sessionToken: result.sessionToken,
    snapshot: result.room.getSnapshotForPlayer(result.playerId),
  });
});

// --- Socket.IO Real-Time Authoritative Layer ---

function getBoundSession(socket: Socket): { room: GameRoom; playerId: string } | null {
  const binding = socketBindings.get(socket.id);
  if (!binding) return null;
  const room = roomManager.getRoom(binding.roomCode);
  if (!room) {
    socketBindings.delete(socket.id);
    return null;
  }
  return { room, playerId: binding.playerId };
}

function ackResult(cb: ((res: ActionResult) => void) | undefined, result: ActionResult) {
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
  // Attach existing authenticated session (initial connect after REST create/join OR page reload reconnect)
  socket.on(
    'session:attach',
    (
      payload: { roomCode?: string; sessionToken?: string },
      cb?: (res: ActionResult & { snapshot?: unknown; playerId?: string }) => void
    ) => {
      if (!allowSocketEvent(socket.id, 'attach', 12)) {
        cb?.({ ok: false, error: 'Too many attach attempts. Please wait a moment.', code: 'RATE_LIMITED' });
        return;
      }
      const code = sanitizeRoomCode(payload?.roomCode);
      const token = payload?.sessionToken;
      if (!code || typeof token !== 'string' || token.length < 16 || token.length > 128) {
        cb?.({ ok: false, error: 'Missing room code or session token.', code: 'UNAUTHORIZED' });
        return;
      }
      const room = roomManager.getRoom(code);
      if (!room) {
        cb?.({ ok: false, error: 'Room not found or expired.', code: 'ROOM_NOT_FOUND' });
        return;
      }
      const player = room.authenticatePlayer(token);
      if (!player) {
        cb?.({ ok: false, error: 'Invalid or expired player session.', code: 'UNAUTHORIZED' });
        return;
      }

      // Invalidate any stale previous socket bound to the same player so closing an old tab
      // cannot hijack actions or mark the active tab as disconnected.
      if (player.socketId && player.socketId !== socket.id) {
        const oldSocketId = player.socketId;
        socketBindings.delete(oldSocketId);
        const oldSock = io.sockets.sockets.get(oldSocketId);
        if (oldSock) {
          oldSock.leave(room.code);
          oldSock.emit('session:replaced', { reason: 'Connected from another window.' });
        }
      }

      // Detach previous binding if this socket was in another room
      const prev = socketBindings.get(socket.id);
      if (prev && prev.roomCode !== room.code) {
        socket.leave(prev.roomCode);
      }

      socketBindings.set(socket.id, { roomCode: room.code, playerId: player.id });
      socket.join(room.code);
      // Suppress self-emit so the reconnecting client strictly hydrates via the ack callback first
      room.setPlayerSocket(player.id, socket.id, { emit: false });
      broadcastRoomSnapshot(room, player.id);

      cb?.({
        ok: true,
        playerId: player.id,
        snapshot: room.getSnapshotForPlayer(player.id),
      });
    }
  );

  function guardedSession(cb?: (res: ActionResult) => void) {
    if (!allowSocketEvent(socket.id, 'actions', 35)) {
      ackResult(cb, { ok: false, error: 'Too many actions. Please slow down.', code: 'RATE_LIMITED' });
      return null;
    }
    const s = getBoundSession(socket);
    if (!s) {
      ackResult(cb, { ok: false, error: 'Not connected to a room.' });
      return null;
    }
    return s;
  }

  socket.on('player:updateProfile', (payload: { name?: string; avatar?: string }, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.updateProfile(s.playerId, payload?.name, payload?.avatar));
  });

  socket.on('lobby:toggleReady', (payload: { ready?: boolean }, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.toggleReady(s.playerId, payload?.ready));
  });

  socket.on('lobby:updateSettings', (payload: Partial<RoomSettings>, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    const parsed = RoomSettingsSchema.safeParse(payload);
    if (!parsed.success) return ackResult(cb, { ok: false, error: 'Invalid room settings.' });
    ackResult(cb, s.room.updateSettings(s.playerId, (parsed.data ?? {}) as Partial<RoomSettings>));
  });

  socket.on('lobby:startGame', (cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.startGame(s.playerId));
  });

  socket.on('room:leave', (cb) => {
    const s = getBoundSession(socket);
    if (!s) return ackResult(cb, { ok: true });
    socketBindings.delete(socket.id);
    socket.leave(s.room.code);
    ackResult(cb, s.room.removePlayer(s.playerId));
  });

  socket.on('game:playCard', (payload: { cardId?: string }, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    if (typeof payload?.cardId !== 'string') return ackResult(cb, { ok: false, error: 'Invalid card ID.' });
    ackResult(cb, s.room.playCard(s.playerId, payload.cardId));
  });

  socket.on('game:cancelSelection', (cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.cancelSelectedCard(s.playerId));
  });

  socket.on('game:drawPass', (cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.drawCardPassTurn(s.playerId));
  });

  socket.on('game:submitMovie', (payload: { title?: string; year?: number | null }, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    const yr =
      typeof payload?.year === 'number' &&
      Number.isInteger(payload.year) &&
      payload.year >= 1997 &&
      payload.year <= 2026
        ? payload.year
        : null;
    ackResult(cb, s.room.submitMovie(s.playerId, payload?.title, yr));
  });

  socket.on('game:proceedUnconfirmed', (cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.proceedWithUnconfirmedTitle(s.playerId));
  });

  socket.on('game:challenge', (cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.initiateChallenge(s.playerId));
  });

  socket.on('game:manualVote', (payload: { vote?: 'accept' | 'reject' }, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.castManualVote(s.playerId, payload?.vote as 'accept' | 'reject'));
  });

  socket.on('game:chooseDirectorsCut', (payload: { cardId?: string }, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    if (typeof payload?.cardId !== 'string') return ackResult(cb, { ok: false, error: 'Invalid card ID.' });
    ackResult(cb, s.room.chooseDirectorsCut(s.playerId, payload.cardId));
  });

  socket.on('game:completeReboot', (payload: { cardIds?: string[] }, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    const ids = Array.isArray(payload?.cardIds)
      ? payload.cardIds.filter((id): id is string => typeof id === 'string')
      : [];
    ackResult(cb, s.room.completeReboot(s.playerId, ids));
  });

  socket.on('game:rematch', (cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.requestRematch(s.playerId));
  });

  // --- CW-006 XClass Socket.IO Endpoints (server-authoritative, Classic isolated) ---
  socket.on('xclass:updateSettings', (payload: Partial<XClassSettings>, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    const parsed = XClassSettingsSchema.safeParse(payload);
    if (!parsed.success) return ackResult(cb, { ok: false, error: 'Invalid XClass settings.' });
    ackResult(cb, s.room.updateXClassSettings(s.playerId, (parsed.data ?? {}) as Partial<XClassSettings>));
  });

  socket.on(
    'xclass:requestHint',
    (
      payload: { requestId?: string; hintType?: string; cardId?: string; centerCardId?: string },
      cb
    ) => {
      const s = guardedSession(cb);
      if (!s) return;
      const res = s.room.requestHint(s.playerId, payload ?? {});
      if (typeof cb === 'function') cb(res);
    }
  );

  socket.on('xclass:submitManualPrompt', (payload: { prompt?: string; kind?: string }, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.submitManualPartyPrompt(s.playerId, payload?.prompt, payload?.kind));
  });

  socket.on('xclass:respondManualOffer', (payload: { accept?: boolean }, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.respondManualPartyOffer(s.playerId, Boolean(payload?.accept)));
  });

  socket.on('xclass:regenerateOffer', (cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.regeneratePartyOffer(s.playerId));
  });

  socket.on('xclass:expandFilters', (cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.expandPartyFilters(s.playerId));
  });

  socket.on('xclass:markDone', (cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.markPartyDone(s.playerId));
  });

  socket.on('xclass:vote', (payload: { vote?: 'confirm' | 'dispute' }, cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.castPartyVote(s.playerId, payload?.vote as 'confirm' | 'dispute'));
  });

  socket.on('xclass:skipOffer', (cb) => {
    const s = guardedSession(cb);
    if (!s) return;
    ackResult(cb, s.room.skipPartyOffer(s.playerId));
  });

  socket.on('disconnect', () => {
    socketRateBuckets.delete(socket.id);
    const binding = socketBindings.get(socket.id);
    if (!binding) return;
    socketBindings.delete(socket.id);
    const room = roomManager.getRoom(binding.roomCode);
    if (room) {
      room.setPlayerSocket(binding.playerId, null);
    }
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
  server.close(() => process.exit(0));
}

export { app, server, io, roomManager, movieDb };
