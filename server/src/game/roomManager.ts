import crypto from 'node:crypto';
import { CONFIG } from '../config.js';
import type { MovieDatabase } from '../db/movieDb.js';
import { InMemoryRoomStore, type RoomStore } from '../db/roomStore.js';
import type { XClassDatabase } from '../db/xclassDb.js';
import { GameRoom, type SnapshotCallback } from './gameEngine.js';
import {
  generateRecoveryCode,
  generateSecureRoomCode,
  generateSessionToken,
  hashToken,
  sanitizeRoomCode,
} from './sanitizer.js';
import type { PublicGameSnapshot, RoomSettings } from '../types.js';

const MAX_CAS_RETRIES = 8;

export class RoomManager {
  private rooms = new Map<string, GameRoom>();
  private cleanupTimer: NodeJS.Timeout;
  private readonly movieDb: MovieDatabase;
  private readonly xclassDb?: XClassDatabase;
  private readonly onRoomChange: SnapshotCallback;
  public readonly store: RoomStore;
  /** Single-node durable mode: authoritative live rooms cached in this process with write-through CAS. */
  public readonly useLocalCache: boolean;
  public readonly instanceId: string;
  private readonly persistChains = new Map<string, Promise<void>>();
  private readonly lastPersistedRevision = new Map<string, number>();

  constructor(
    movieDb: MovieDatabase,
    onRoomChange: SnapshotCallback,
    xclassDb?: XClassDatabase,
    store?: RoomStore,
    opts?: { singleInstance?: boolean }
  ) {
    this.movieDb = movieDb;
    this.xclassDb = xclassDb;
    this.onRoomChange = onRoomChange;
    this.store = store ?? new InMemoryRoomStore();
    const singleInstance = opts?.singleInstance ?? CONFIG.singleInstance;
    this.useLocalCache = this.store.isPersistent && singleInstance;
    this.instanceId = `inst_${crypto.randomBytes(6).toString('hex')}`;
    this.cleanupTimer = setInterval(() => this.pruneExpiredRooms(), 60_000);
    this.cleanupTimer.unref?.();
  }

  public getPersistenceInfo(): NonNullable<PublicGameSnapshot['persistence']> {
    return {
      backend: this.store.backendName,
      persistent: this.store.isPersistent,
      realtime: this.useLocalCache ? 'long-lived' : this.store.isPersistent ? 'serverless' : 'memory',
    };
  }

  private handleRoomChanged(room: GameRoom): void {
    this.onRoomChange(room);
    if (this.useLocalCache) {
      void this.schedulePersist(room);
    }
  }

  /** Serialize writes per room so revisions reach Neon in strict order. */
  private schedulePersist(room: GameRoom): Promise<void> {
    const code = room.code;
    const previous = this.persistChains.get(code) ?? Promise.resolve();
    const next = previous.then(async () => {
      const expected = this.lastPersistedRevision.get(code);
      if (expected === undefined) return;
      const state = room.toPersistedState();
      if (state.stateRevision === expected) return;
      try {
        const cas = await this.store.compareAndSwap(code, expected, state);
        if (cas.ok) {
          this.lastPersistedRevision.set(code, state.stateRevision);
        } else if (cas.current) {
          // Another writer changed the shared store. Do not overwrite it; log for investigation.
          this.lastPersistedRevision.set(code, cas.current.stateRevision);
          console.error(
            `[roomStore] CAS conflict room=${code} expected=${expected} local=${state.stateRevision} store=${cas.current.stateRevision}`
          );
        } else {
          this.lastPersistedRevision.delete(code);
        }
      } catch (err) {
        console.error(`[roomStore] persist failed room=${code}:`, err);
      }
    });
    this.persistChains.set(code, next.catch(() => {}));
    return next;
  }

  private flushPersist(room: GameRoom): Promise<void> {
    void this.schedulePersist(room);
    return this.persistChains.get(room.code) ?? Promise.resolve();
  }

  private async getOrLoadRoom(code: string): Promise<GameRoom | null> {
    const cached = this.rooms.get(code);
    if (cached) return cached;
    const state = await this.store.get(code);
    if (!state) return null;
    if (Date.now() - state.lastActivityAt > CONFIG.roomIdleTtlMs) {
      await this.store.delete(code);
      return null;
    }
    const room = GameRoom.fromPersistedState(state, this.movieDb, (r) => this.handleRoomChanged(r), this.xclassDb, {
      disableLocalTimers: false,
      persistenceInfo: this.getPersistenceInfo(),
    });
    // A fresh process (or server restart) owns no old sockets. Clear stale connected flags
    // so presence decays honestly until clients reattach.
    let presenceReset = false;
    const now = Date.now();
    for (const p of room.players) {
      if (p.connected && p.connectionInstanceId !== this.instanceId) {
        p.connected = false;
        p.connectionId = null;
        p.connectionInstanceId = null;
        p.disconnectedAt = p.lastSeenAt || now;
        presenceReset = true;
      }
    }
    if (presenceReset) room.bumpRevision();
    this.rooms.set(code, room);
    this.lastPersistedRevision.set(code, state.stateRevision);
    room.armTimerFromDeadline(now);
    if (presenceReset) void this.flushPersist(room);
    return room;
  }

  public async touchRoomAsync(rawCode: unknown): Promise<void> {
    const code = sanitizeRoomCode(rawCode);
    if (!code) return;
    if (this.useLocalCache) {
      const room = this.rooms.get(code);
      if (room) room.lastActivityAt = Date.now();
    }
    try {
      await this.store.touch?.(code);
    } catch (err) {
      console.error(`[roomStore] touch failed room=${code}:`, err);
    }
  }

  private generateUniqueCode(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      const code = generateSecureRoomCode();
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('Unable to allocate unique room code.');
  }

  private hydrateRoom(state: Parameters<typeof GameRoom.fromPersistedState>[0]): GameRoom {
    const room = GameRoom.fromPersistedState(state, this.movieDb, () => {}, this.xclassDb, {
      disableLocalTimers: this.store.isPersistent && !this.useLocalCache,
      persistenceInfo: this.getPersistenceInfo(),
    });
    return room;
  }

  // --- Synchronous local helpers (kept for single-node dev & existing unit tests) ---

  public createRoom(
    playerName: unknown,
    avatar: unknown,
    settings?: Partial<RoomSettings>
  ):
    | { ok: true; room: GameRoom; playerId: string; sessionToken: string; recoveryCode: string }
    | { ok: false; error: string; code: string } {
    this.pruneExpiredRooms();
    if (this.rooms.size >= CONFIG.maxActiveRooms) {
      return { ok: false, error: 'Server room capacity reached. Please try again shortly.', code: 'SERVER_FULL' };
    }
    const code = this.generateUniqueCode();
    const room = new GameRoom(code, settings, this.movieDb, (r) => this.handleRoomChanged(r), this.xclassDb);
    room.persistenceInfo = this.getPersistenceInfo();
    const sessionToken = generateSessionToken();
    const recoveryCode = generateRecoveryCode();
    const joined = room.addPlayer(playerName, avatar, sessionToken, null, true, hashToken(recoveryCode));
    if (!joined.ok) {
      room.dispose();
      return joined;
    }
    this.rooms.set(code, room);
    return { ok: true, room, playerId: joined.player.id, sessionToken, recoveryCode };
  }

  public getRoom(rawCode: unknown): GameRoom | undefined {
    const code = sanitizeRoomCode(rawCode);
    if (!code) return undefined;
    return this.rooms.get(code);
  }

  public joinRoom(
    rawCode: unknown,
    playerName: unknown,
    avatar: unknown
  ):
    | { ok: true; room: GameRoom; playerId: string; sessionToken: string; recoveryCode: string }
    | { ok: false; error: string; code: string } {
    const code = sanitizeRoomCode(rawCode);
    if (!code) {
      return { ok: false, error: 'Please enter a valid 6-digit room code.', code: 'INVALID_CODE' };
    }
    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, error: 'Room not found or has expired.', code: 'ROOM_NOT_FOUND' };
    }
    if (Date.now() - room.lastActivityAt > CONFIG.roomIdleTtlMs) {
      room.dispose();
      this.rooms.delete(code);
      return { ok: false, error: 'Room has expired.', code: 'ROOM_EXPIRED' };
    }

    const sessionToken = generateSessionToken();
    const recoveryCode = generateRecoveryCode();
    const joined = room.addPlayer(playerName, avatar, sessionToken, null, false, hashToken(recoveryCode));
    if (!joined.ok) return joined;
    return { ok: true, room, playerId: joined.player.id, sessionToken, recoveryCode };
  }

  public getPublicRoomInfo(rawCode: unknown) {
    const code = sanitizeRoomCode(rawCode);
    if (!code) return { exists: false as const, error: 'Invalid 6-digit room code.' };
    const room = this.rooms.get(code);
    if (!room) return { exists: false as const, error: 'Room not found or expired.' };
    return {
      exists: true as const,
      roomCode: room.code,
      phase: room.phase,
      playerCount: room.players.length,
      maxPlayers: room.settings.maxPlayers,
      settings: room.settings,
      stateRevision: room.stateRevision,
      persistence: this.getPersistenceInfo(),
    };
  }

  // --- Distributed, Atomic CAS Store-Backed Methods (safe across Vercel instances & restarts!) ---

  public async createRoomAsync(
    playerName: unknown,
    avatar: unknown,
    settings?: Partial<RoomSettings>
  ): Promise<
    | { ok: true; room: GameRoom; playerId: string; sessionToken: string; recoveryCode: string }
    | { ok: false; error: string; code: string }
  > {
    if (!this.store.isPersistent) {
      return this.createRoom(playerName, avatar, settings);
    }
    if (this.rooms.size >= CONFIG.maxActiveRooms) {
      return { ok: false, error: 'Server room capacity reached. Please try again shortly.', code: 'SERVER_FULL' };
    }
    for (let attempt = 0; attempt < 25; attempt++) {
      const code = generateSecureRoomCode();
      if (this.useLocalCache && this.rooms.has(code)) continue;
      const room = new GameRoom(
        code,
        settings,
        this.movieDb,
        this.useLocalCache ? (r) => this.handleRoomChanged(r) : () => {},
        this.xclassDb
      );
      room.disableLocalTimers = !this.useLocalCache;
      room.persistenceInfo = this.getPersistenceInfo();
      const sessionToken = generateSessionToken();
      const recoveryCode = generateRecoveryCode();
      const joined = room.addPlayer(playerName, avatar, sessionToken, null, true, hashToken(recoveryCode));
      if (!joined.ok) {
        room.dispose();
        return joined;
      }
      const created = await this.store.create(room.toPersistedState());
      if (created) {
        if (this.useLocalCache) {
          this.rooms.set(code, room);
          this.lastPersistedRevision.set(code, room.stateRevision);
        } else {
          room.dispose();
        }
        return { ok: true, room, playerId: joined.player.id, sessionToken, recoveryCode };
      }
      room.dispose();
    }
    return { ok: false, error: 'Unable to allocate unique room code. Please retry.', code: 'CODE_COLLISION' };
  }

  public async getPublicRoomInfoAsync(rawCode: unknown) {
    if (!this.store.isPersistent) {
      return this.getPublicRoomInfo(rawCode);
    }
    const code = sanitizeRoomCode(rawCode);
    if (!code) return { exists: false as const, error: 'Invalid 6-digit room code.' };
    if (this.useLocalCache) {
      const room = await this.getOrLoadRoom(code);
      if (!room) return { exists: false as const, error: 'Room not found or expired.' };
      return {
        exists: true as const,
        roomCode: room.code,
        phase: room.phase,
        playerCount: room.players.length,
        maxPlayers: room.settings.maxPlayers,
        settings: room.settings,
        stateRevision: room.stateRevision,
        persistence: this.getPersistenceInfo(),
      };
    }
    const state = await this.store.get(code);
    if (!state) return { exists: false as const, error: 'Room not found or expired.' };
    if (Date.now() - state.lastActivityAt > CONFIG.roomIdleTtlMs) {
      await this.store.delete(code);
      return { exists: false as const, error: 'Room has expired.' };
    }
    return {
      exists: true as const,
      roomCode: state.code,
      phase: state.phase,
      playerCount: state.players.length,
      maxPlayers: state.settings.maxPlayers,
      settings: state.settings,
      stateRevision: state.stateRevision,
      persistence: this.getPersistenceInfo(),
    };
  }

  public async joinRoomAsync(
    rawCode: unknown,
    playerName: unknown,
    avatar: unknown
  ): Promise<
    | { ok: true; room: GameRoom; playerId: string; sessionToken: string; recoveryCode: string }
    | { ok: false; error: string; code: string }
  > {
    if (!this.store.isPersistent) {
      return this.joinRoom(rawCode, playerName, avatar);
    }
    const code = sanitizeRoomCode(rawCode);
    if (!code) {
      return { ok: false, error: 'Please enter a valid 6-digit room code.', code: 'INVALID_CODE' };
    }
    const sessionToken = generateSessionToken();
    const recoveryCode = generateRecoveryCode();
    const outcome = await this.mutateRoomAsync(code, (room) => {
      if (Date.now() - room.lastActivityAt > CONFIG.roomIdleTtlMs) {
        return { ok: false as const, error: 'Room has expired.', code: 'ROOM_EXPIRED' };
      }
      const joined = room.addPlayer(playerName, avatar, sessionToken, null, false, hashToken(recoveryCode));
      if (!joined.ok) return joined;
      return { ok: true as const, playerId: joined.player.id };
    });
    if (!outcome.found) {
      return { ok: false, error: 'Room not found or has expired.', code: 'ROOM_NOT_FOUND' };
    }
    if (!outcome.result.ok) {
      return outcome.result;
    }
    return {
      ok: true,
      room: outcome.room,
      playerId: outcome.result.playerId,
      sessionToken,
      recoveryCode,
    };
  }

  /**
   * Authenticated room rejoin by 6-digit room code:
   * - Accepts either existing sessionToken (same browser/device)
   * - OR exact (playerName + 4-char CSPRNG recoveryCode) (cross-device recovery, rotates token)
   * Never creates duplicate seats or allows impersonating another player.
   */
  public async rejoinRoomAsync(
    rawCode: unknown,
    credentials: { sessionToken?: string; playerName?: unknown; recoveryCode?: unknown }
  ): Promise<
    | { ok: true; room: GameRoom; playerId: string; sessionToken: string; rotated: boolean }
    | { ok: false; error: string; code: string }
  > {
    const code = sanitizeRoomCode(rawCode);
    if (!code) {
      return { ok: false, error: 'Please enter a valid 6-digit room code.', code: 'INVALID_CODE' };
    }

    const doRejoin = (room: GameRoom) => {
      if (Date.now() - room.lastActivityAt > CONFIG.roomIdleTtlMs) {
        return { ok: false as const, error: 'Room has expired.', code: 'ROOM_EXPIRED' };
      }
      // 1. Existing session token (same browser/device)
      if (typeof credentials.sessionToken === 'string' && credentials.sessionToken.length >= 16) {
        const matched = room.authenticatePlayer(credentials.sessionToken);
        if (matched) {
          room.recordHeartbeat(matched.id, null);
          return {
            ok: true as const,
            playerId: matched.id,
            sessionToken: credentials.sessionToken,
            rotated: false,
          };
        }
      }
      // 2. Cross-device recovery using exact Player Name + 4-character Recovery Code
      if (credentials.recoveryCode) {
        const matched = room.authenticateByRecoveryCode(credentials.playerName, credentials.recoveryCode);
        if (matched) {
          const freshToken = generateSessionToken();
          room.rotatePlayerSession(matched.id, freshToken);
          room.recordHeartbeat(matched.id, null);
          return {
            ok: true as const,
            playerId: matched.id,
            sessionToken: freshToken,
            rotated: true,
          };
        }
      }
      return {
        ok: false as const,
        error: 'Valid session or 4-character recovery code required to rejoin this match.',
        code: 'UNAUTHORIZED',
      };
    };

    if (!this.store.isPersistent) {
      const room = this.rooms.get(code);
      if (!room) {
        return { ok: false, error: 'Room not found or has expired.', code: 'ROOM_NOT_FOUND' };
      }
      room.advanceIfExpired();
      const res = doRejoin(room);
      if (!res.ok) return res;
      this.onRoomChange(room);
      return { ok: true, room, playerId: res.playerId, sessionToken: res.sessionToken, rotated: res.rotated };
    }

    const outcome = await this.mutateRoomAsync(code, doRejoin);
    if (!outcome.found) {
      return { ok: false, error: 'Room not found or has expired.', code: 'ROOM_NOT_FOUND' };
    }
    if (!outcome.result.ok) {
      return outcome.result;
    }
    return {
      ok: true,
      room: outcome.room,
      playerId: outcome.result.playerId,
      sessionToken: outcome.result.sessionToken,
      rotated: outcome.result.rotated,
    };
  }

  /**
   * Executes a room mutation atomically using optimistic CAS against the shared store.
   * Guarantees concurrent 6-player writes across multiple serverless instances never clobber state.
   */
  public async mutateRoomAsync<T>(
    rawCode: unknown,
    mutator: (room: GameRoom) => T,
    opts?: { emitLocal?: boolean }
  ): Promise<
    | { found: false }
    | { found: true; room: GameRoom; result: T; changed: boolean }
  > {
    const code = sanitizeRoomCode(rawCode);
    if (!code) return { found: false };

    if (!this.store.isPersistent) {
      const room = this.rooms.get(code);
      if (!room) return { found: false };
      const revBefore = room.stateRevision;
      room.advanceIfExpired();
      const result = mutator(room);
      const changed = room.stateRevision !== revBefore;
      if (changed && opts?.emitLocal !== false) {
        this.onRoomChange(room);
      }
      return { found: true, room, result, changed };
    }

    if (this.useLocalCache) {
      const room = await this.getOrLoadRoom(code);
      if (!room) return { found: false };
      const revBefore = room.stateRevision;
      const expired = room.advanceIfExpired();
      const result = mutator(room);
      const changed = expired || room.stateRevision !== revBefore;
      if (changed) {
        // Ensure in-memory changes always reach durable storage before the request returns.
        if (room.stateRevision === revBefore) room.bumpRevision();
        await this.flushPersist(room);
        if (opts?.emitLocal !== false) {
          this.onRoomChange(room);
        }
      }
      return { found: true, room, result, changed };
    }

    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
      const curState = await this.store.get(code);
      if (!curState) return { found: false };
      const expectedRev = curState.stateRevision;
      const room = this.hydrateRoom(curState);
      const expired = room.advanceIfExpired();
      const result = mutator(room);
      const changed = expired || room.stateRevision !== expectedRev;

      if (!changed) {
        return { found: true, room, result, changed: false };
      }

      const persisted = room.toPersistedState();
      // Ensure revision strictly advanced whenever we commit a mutation
      if (persisted.stateRevision <= expectedRev) {
        persisted.stateRevision = expectedRev + 1;
        room.stateRevision = persisted.stateRevision;
      }

      const cas = await this.store.compareAndSwap(code, expectedRev, persisted);
      if (cas.ok) {
        if (opts?.emitLocal !== false) {
          this.onRoomChange(room);
        }
        return { found: true, room, result, changed: true };
      }
      if (!cas.current) return { found: false };
      // Brief jittered backoff before retrying CAS against contending instance
      await new Promise((r) => setTimeout(r, 12 + attempt * 15 + Math.floor(Math.random() * 18)));
    }

    throw new Error('Room state conflict persisted across retries. Please retry.');
  }

  /**
   * Lightweight revision-checked state sync.
   * Returns { unchanged: true } in 1 Redis GET when state has not changed and deadline has not expired.
   */
  public async syncRoomAsync(
    rawCode: unknown,
    sessionToken: string,
    sinceRevision?: number
  ): Promise<
    | { ok: false; code: 'ROOM_NOT_FOUND' | 'UNAUTHORIZED' | 'INVALID_CODE'; error: string }
    | { ok: true; unchanged: true; revision: number; serverTime: number }
    | { ok: true; unchanged: false; revision: number; serverTime: number; snapshot: PublicGameSnapshot; playerId: string }
  > {
    const code = sanitizeRoomCode(rawCode);
    if (!code) return { ok: false, code: 'INVALID_CODE', error: 'Invalid 6-digit room code.' };

    if (!this.store.isPersistent) {
      const room = this.rooms.get(code);
      if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found or expired.' };
      const player = room.authenticatePlayer(sessionToken);
      if (!player) return { ok: false, code: 'UNAUTHORIZED', error: 'Invalid or expired player session.' };
      if (room.advanceIfExpired()) {
        this.onRoomChange(room);
      }
      if (typeof sinceRevision === 'number' && sinceRevision === room.stateRevision) {
        return { ok: true, unchanged: true, revision: room.stateRevision, serverTime: Date.now() };
      }
      return {
        ok: true,
        unchanged: false,
        revision: room.stateRevision,
        serverTime: Date.now(),
        snapshot: room.getSnapshotForPlayer(player.id),
        playerId: player.id,
      };
    }

    if (this.useLocalCache) {
      const room = await this.getOrLoadRoom(code);
      if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found or expired.' };
      const player = room.authenticatePlayer(sessionToken);
      if (!player) return { ok: false, code: 'UNAUTHORIZED', error: 'Invalid or expired player session.' };
      if (room.advanceIfExpired()) {
        await this.flushPersist(room);
      }
      if (typeof sinceRevision === 'number' && sinceRevision === room.stateRevision) {
        return { ok: true, unchanged: true, revision: room.stateRevision, serverTime: Date.now() };
      }
      return {
        ok: true,
        unchanged: false,
        revision: room.stateRevision,
        serverTime: Date.now(),
        snapshot: room.getSnapshotForPlayer(player.id),
        playerId: player.id,
      };
    }

    // Fast path: 1 lightweight GET for revision + deadline
    const meta = await this.store.getRevision(code);
    if (!meta) return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found or expired.' };
    const now = Date.now();
    const expired = meta.deadlineAt !== null && now >= meta.deadlineAt;
    if (!expired && typeof sinceRevision === 'number' && sinceRevision === meta.revision) {
      return { ok: true, unchanged: true, revision: meta.revision, serverTime: now };
    }

    // Deadline expired -> run durable timer advance atomically via CAS so only 1 instance fires timeout!
    if (expired) {
      const outcome = await this.mutateRoomAsync(code, (room) => {
        const player = room.authenticatePlayer(sessionToken);
        return player ? player.id : null;
      });
      if (!outcome.found) return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found or expired.' };
      if (!outcome.result) return { ok: false, code: 'UNAUTHORIZED', error: 'Invalid or expired player session.' };
      return {
        ok: true,
        unchanged: false,
        revision: outcome.room.stateRevision,
        serverTime: Date.now(),
        snapshot: outcome.room.getSnapshotForPlayer(outcome.result),
        playerId: outcome.result,
      };
    }

    const state = await this.store.get(code);
    if (!state) return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found or expired.' };
    const room = this.hydrateRoom(state);
    const player = room.authenticatePlayer(sessionToken);
    if (!player) return { ok: false, code: 'UNAUTHORIZED', error: 'Invalid or expired player session.' };
    return {
      ok: true,
      unchanged: false,
      revision: room.stateRevision,
      serverTime: Date.now(),
      snapshot: room.getSnapshotForPlayer(player.id),
      playerId: player.id,
    };
  }

  private pruneExpiredRooms(): void {
    if (this.store.isPersistent) {
      if (!this.useLocalCache) return;
      const now = Date.now();
      for (const [code, room] of this.rooms.entries()) {
        if (now - room.lastActivityAt > CONFIG.roomIdleTtlMs) {
          room.dispose();
          this.rooms.delete(code);
          this.lastPersistedRevision.delete(code);
          void this.store.delete(code).catch(() => {});
        }
      }
      return;
    }
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      const idle = now - room.lastActivityAt > CONFIG.roomIdleTtlMs;
      const allGone =
        room.players.length === 0 ||
        room.players.every((p) => !p.connected && now - p.lastSeenAt > CONFIG.roomReconnectGraceMs);
      if (idle || (allGone && now - room.lastActivityAt > CONFIG.roomReconnectGraceMs)) {
        room.dispose();
        this.rooms.delete(code);
      }
    }
  }

  public getActiveRoomCount(): number {
    return this.rooms.size;
  }

  public async getActiveRoomCountAsync(): Promise<number> {
    if (!this.store.isPersistent) return this.rooms.size;
    try {
      return (await this.store.listCodes()).length;
    } catch {
      return this.rooms.size;
    }
  }

  public dispose(): void {
    clearInterval(this.cleanupTimer);
    for (const room of this.rooms.values()) {
      room.dispose();
    }
    this.rooms.clear();
    this.lastPersistedRevision.clear();
    this.persistChains.clear();
  }
}
