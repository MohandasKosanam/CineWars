import { CONFIG } from '../config.js';
import type { MovieDatabase } from '../db/movieDb.js';
import type { XClassDatabase } from '../db/xclassDb.js';
import { GameRoom, type SnapshotCallback } from './gameEngine.js';
import { generateSecureRoomCode, generateSessionToken, sanitizeRoomCode } from './sanitizer.js';
import type { RoomSettings } from '../types.js';

export class RoomManager {
  private rooms = new Map<string, GameRoom>();
  private cleanupTimer: NodeJS.Timeout;
  private readonly movieDb: MovieDatabase;
  private readonly xclassDb?: XClassDatabase;
  private readonly onRoomChange: SnapshotCallback;

  constructor(movieDb: MovieDatabase, onRoomChange: SnapshotCallback, xclassDb?: XClassDatabase) {
    this.movieDb = movieDb;
    this.xclassDb = xclassDb;
    this.onRoomChange = onRoomChange;
    this.cleanupTimer = setInterval(() => this.pruneExpiredRooms(), 60_000);
    this.cleanupTimer.unref?.();
  }

  private generateUniqueCode(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      const code = generateSecureRoomCode();
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('Unable to allocate unique room code.');
  }

  public createRoom(
    playerName: unknown,
    avatar: unknown,
    settings?: Partial<RoomSettings>
  ):
    | { ok: true; room: GameRoom; playerId: string; sessionToken: string }
    | { ok: false; error: string; code: string } {
    this.pruneExpiredRooms();
    if (this.rooms.size >= CONFIG.maxActiveRooms) {
      return { ok: false, error: 'Server room capacity reached. Please try again shortly.', code: 'SERVER_FULL' };
    }
    const code = this.generateUniqueCode();
    const room = new GameRoom(code, settings, this.movieDb, this.onRoomChange, this.xclassDb);
    const sessionToken = generateSessionToken();
    const joined = room.addPlayer(playerName, avatar, sessionToken, null, true);
    if (!joined.ok) {
      room.dispose();
      return joined;
    }
    this.rooms.set(code, room);
    return { ok: true, room, playerId: joined.player.id, sessionToken };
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
    | { ok: true; room: GameRoom; playerId: string; sessionToken: string }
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
    const joined = room.addPlayer(playerName, avatar, sessionToken, null, false);
    if (!joined.ok) return joined;
    return { ok: true, room, playerId: joined.player.id, sessionToken };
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
    };
  }

  private pruneExpiredRooms(): void {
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

  public dispose(): void {
    clearInterval(this.cleanupTimer);
    for (const room of this.rooms.values()) {
      room.dispose();
    }
    this.rooms.clear();
  }
}
