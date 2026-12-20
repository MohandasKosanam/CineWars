import crypto from 'node:crypto';
import type { MovieDatabase } from '../db/movieDb.js';
import type { XClassDatabase } from '../db/xclassDb.js';
import { getDeckWithOverrides } from './deck.js';
import {
  generateId,
  hashToken,
  maskMovieTitle,
  safeHashEqual,
  sanitizeAvatar,
  sanitizeManualPrompt,
  sanitizeMovieTitle,
  sanitizePlayerName,
  sanitizeRecoveryCode,
  secureShuffle,
} from './sanitizer.js';
import {
  canRestoreKeys,
  createInitialXClassPlayer,
  evaluatePartyVotes,
  normalizeXClassSettings,
  resolveCelebrityPortrait,
  type InternalXClassPlayerState,
} from './xclassHelpers.js';
import { normalizeTitle, validateMovieConnection } from '../validation/movieValidator.js';
import {
  DEFAULT_XCLASS_SETTINGS,
  DIFFICULTY_TIMER_SECONDS,
  type ActionResult,
  type CardDefinition,
  type ConnectionState,
  type DifficultyPreset,
  type GameEvent,
  type GamePhase,
  type PartyHistoryEntry,
  type PartyOfferState,
  type PendingSubmission,
  type PersistedActionRecord,
  type PersistedRoomState,
  type PersistedXClassPlayerState,
  type PlayerRecord,
  type PrivateHintResult,
  type PublicGameSnapshot,
  type PublicXClassPlayerState,
  type RoomSettings,
  type SpecialPower,
  type XClassChallengeKind,
  type XClassHintType,
  type XClassSettings,
} from '../types.js';
import { CONFIG } from '../config.js';

export type SnapshotCallback = (room: GameRoom) => void;

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  maxPlayers: 6,
  startingHandSize: 7,
  turnTimerSeconds: 45,
  difficulty: 'balanced',
  challengeWindowSeconds: 15,
  gameMode: 'classic',
  gameLevel: 'classic',
  xclass: { ...DEFAULT_XCLASS_SETTINGS, allowedHintTypes: [...DEFAULT_XCLASS_SETTINGS.allowedHintTypes], tones: [], categories: [] },
  allowManualVerification: true,
};

export class GameRoom {
  public readonly code: string;
  public readonly createdAt: number;
  public lastActivityAt: number;
  public settings: RoomSettings;
  public matchId: string | null = null;
  public phase: GamePhase = 'lobby';
  public players: PlayerRecord[] = [];

  private deck: CardDefinition[] = [];
  private discardPile: CardDefinition[] = [];
  private centerCard: CardDefinition | null = null;
  private previousCenterCard: CardDefinition | null = null;
  private lastPlayedCard: CardDefinition | null = null;
  private lastMovieConnection: PublicGameSnapshot['lastMovieConnection'] = null;

  private activePlayerId: string | null = null;
  private direction: 1 | -1 = 1;
  private climaxActiveForNext = false;
  private doubleTakeRemaining = 0;

  private deadlineAt: number | null = null;
  private turnDurationMs = 45_000;
  private activeTimer: NodeJS.Timeout | null = null;
  private pendingSubmission: PendingSubmission | null = null;
  private directorsCutOptions: CardDefinition[] = [];

  private turnNumber = 0;
  private totalChallenges = 0;
  private specialCardsPlayed = 0;
  private matchStartedAt: number | null = null;
  private matchEndedAt: number | null = null;
  private winnerId: string | null = null;

  private eventSeq = 0;
  private events: GameEvent[] = [];
  private lastEffect: PublicGameSnapshot['lastEffect'] = null;
  public stateRevision = 1;
  private processedActions: PersistedActionRecord[] = [];
  public disableLocalTimers = false;
  public persistenceInfo: PublicGameSnapshot['persistence'] = { backend: 'memory', persistent: false };

  private readonly movieDb: MovieDatabase;
  private readonly xclassDb?: XClassDatabase;
  private readonly onChange: SnapshotCallback;

  // CW-006 XClass runtime state (strictly inert/null when settings.gameLevel === 'classic')
  private xclassSettingsRevision = 1;
  private xclassPlayers = new Map<string, InternalXClassPlayerState>();
  private xclassSeenPromptIds = new Set<string>();
  private xclassRecentPromptIds: string[] = [];
  private xclassRecentFamilies: string[] = [];
  private xclassRecentCelebrities: string[] = [];
  private xclassHistory: PartyHistoryEntry[] = [];
  private activePartyOffer: PartyOfferState | null = null;
  private postMatchPartyOffer: PartyOfferState | null = null;
  private pendingNextSkipCount = 0;
  private pendingPrevPlayerId: string | null = null;

  constructor(
    code: string,
    settings: Partial<RoomSettings> | undefined,
    movieDb: MovieDatabase,
    onChange: SnapshotCallback,
    xclassDb?: XClassDatabase
  ) {
    this.code = code;
    this.createdAt = Date.now();
    this.lastActivityAt = this.createdAt;
    this.settings = this.normalizeSettings(settings);
    this.movieDb = movieDb;
    this.xclassDb = xclassDb;
    this.onChange = onChange;
    this.pushEvent('room_created', `Room ${code} created.`);
  }

  private normalizeSettings(input?: Partial<RoomSettings>): RoomSettings {
    const allowedPlayers = [2, 3, 4, 5, 6];
    const allowedHands = [5, 7, 10];
    const allowedTimers = [30, 45, 60, 90];
    const allowedChallenge = [10, 15, 20];

    const maxPlayers =
      input?.maxPlayers && allowedPlayers.includes(input.maxPlayers)
        ? input.maxPlayers
        : DEFAULT_ROOM_SETTINGS.maxPlayers;
    const startingHandSize =
      input?.startingHandSize && allowedHands.includes(input.startingHandSize)
        ? input.startingHandSize
        : DEFAULT_ROOM_SETTINGS.startingHandSize;
    const requestedTimer =
      input?.turnTimerSeconds && allowedTimers.includes(input.turnTimerSeconds)
        ? input.turnTimerSeconds
        : undefined;
    const rawDifficulty = input?.difficulty;
    let difficulty: DifficultyPreset;
    let turnTimerSeconds: number;
    if (rawDifficulty === 'custom') {
      difficulty = 'custom';
      turnTimerSeconds = requestedTimer ?? DEFAULT_ROOM_SETTINGS.turnTimerSeconds;
    } else if (rawDifficulty === 'easy' || rawDifficulty === 'balanced' || rawDifficulty === 'hard') {
      const presetTimer = DIFFICULTY_TIMER_SECONDS[rawDifficulty];
      if (requestedTimer === undefined || requestedTimer === presetTimer) {
        difficulty = rawDifficulty;
        turnTimerSeconds = presetTimer;
      } else {
        // Host customized the timer after choosing a preset.
        difficulty = 'custom';
        turnTimerSeconds = requestedTimer;
      }
    } else {
      // Legacy rooms without a difficulty field: infer from the timer.
      turnTimerSeconds = requestedTimer ?? DEFAULT_ROOM_SETTINGS.turnTimerSeconds;
      difficulty =
        turnTimerSeconds === 90 ? 'easy' : turnTimerSeconds === 45 ? 'balanced' : turnTimerSeconds === 30 ? 'hard' : 'custom';
    }
    const challengeWindowSeconds =
      input?.challengeWindowSeconds && allowedChallenge.includes(input.challengeWindowSeconds)
        ? input.challengeWindowSeconds
        : DEFAULT_ROOM_SETTINGS.challengeWindowSeconds;
    const gameMode = input?.gameMode === 'quick' ? 'quick' : 'classic';
    const gameLevel = input?.gameLevel === 'xclass' ? 'xclass' : 'classic';
    const xclass = normalizeXClassSettings(input?.xclass, this.settings?.xclass ?? DEFAULT_XCLASS_SETTINGS);
    const allowManualVerification =
      typeof input?.allowManualVerification === 'boolean'
        ? input.allowManualVerification
        : DEFAULT_ROOM_SETTINGS.allowManualVerification;

    return {
      maxPlayers,
      startingHandSize,
      turnTimerSeconds,
      difficulty,
      challengeWindowSeconds,
      gameMode,
      gameLevel,
      xclass,
      allowManualVerification,
    };
  }

  private touch(): void {
    this.lastActivityAt = Date.now();
  }

  private clearTimer(): void {
    if (this.activeTimer) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
    this.deadlineAt = null;
  }

  private scheduleTimeout(durationMs: number, handler: () => void): void {
    this.clearTimer();
    this.turnDurationMs = durationMs;
    this.deadlineAt = Date.now() + durationMs;
    if (this.disableLocalTimers) return;
    this.activeTimer = setTimeout(() => {
      this.activeTimer = null;
      handler();
    }, durationMs);
  }

  public dispose(): void {
    this.clearTimer();
  }

  /**
   * Re-arm the local deadline timer from persisted state (single-node durable mode).
   * Used after hydration/restart so deadlines always fire from the authoritative deadlineAt.
   */
  public armTimerFromDeadline(now = Date.now()): void {
    if (this.activeTimer) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
    if (this.disableLocalTimers || this.deadlineAt === null) return;
    if (this.phase === 'lobby' || this.phase === 'finished') return;
    const remaining = this.deadlineAt - now;
    if (remaining <= 0) {
      this.activeTimer = setTimeout(() => {
        this.activeTimer = null;
        this.advanceIfExpired();
      }, 0);
    } else {
      this.activeTimer = setTimeout(() => {
        this.activeTimer = null;
        if (!this.advanceIfExpired()) this.armTimerFromDeadline();
      }, Math.min(remaining, 2_147_000_000));
    }
    this.activeTimer.unref?.();
  }

  private pushEvent(
    type: GameEvent['type'],
    message: string,
    extra: Partial<Omit<GameEvent, 'id' | 'seq' | 'type' | 'message' | 'timestamp'>> = {}
  ): GameEvent {
    const ev: GameEvent = {
      id: generateId('ev'),
      seq: ++this.eventSeq,
      type,
      message,
      timestamp: Date.now(),
      ...extra,
    };
    this.events.push(ev);
    if (this.events.length > 80) {
      this.events = this.events.slice(-80);
    }
    return ev;
  }

  private emit(): void {
    this.stateRevision += 1;
    this.touch();
    this.onChange(this);
  }

  public bumpRevision(): void {
    this.stateRevision += 1;
    this.touch();
  }

  /**
   * Idempotency wrapper keyed by client-generated actionId so HTTP/WS retries,
   * reconnects, or double-taps NEVER execute a mutation twice.
   */
  public runIdempotent<T extends ActionResult>(actionId: string | undefined, fn: () => T): T {
    const clean = typeof actionId === 'string' ? actionId.trim().slice(0, 64) : '';
    if (!clean) return fn();
    const existing = this.processedActions.find((r) => r.id === clean);
    if (existing) {
      return { ...existing.result, replayed: true } as T;
    }
    const res = fn();
    this.processedActions.push({ id: clean, result: { ok: res.ok, error: res.error, code: res.code }, ts: Date.now() });
    if (this.processedActions.length > 140) {
      this.processedActions = this.processedActions.slice(-140);
    }
    return res;
  }

  /**
   * Durable server-side timer evaluator safe to invoke on ANY serverless instance.
   * Returns true if a timeout transition executed.
   */
  public advanceIfExpired(now = Date.now()): boolean {
    if (this.deadlineAt === null || now < this.deadlineAt) return false;
    if (this.phase === 'lobby' || this.phase === 'finished') return false;
    const prevRev = this.stateRevision;
    if (this.phase === 'challenge_window') {
      this.resolveUnchallengedSubmission();
    } else if (this.phase === 'manual_verification') {
      this.resolveManualVerification();
    } else {
      this.handleTurnTimeout();
    }
    return this.stateRevision !== prevRev;
  }

  private findPlayer(playerId: string): PlayerRecord | undefined {
    return this.players.find((p) => p.id === playerId);
  }

  public authenticatePlayer(sessionToken: string): PlayerRecord | undefined {
    if (!sessionToken || typeof sessionToken !== 'string') return undefined;
    const h = hashToken(sessionToken);
    return this.players.find((p) => !p.permanentlyLeft && safeHashEqual(p.tokenHash, h));
  }

  public authenticateByRecoveryCode(rawName: unknown, rawRecoveryCode: unknown): PlayerRecord | undefined {
    const nameCheck = sanitizePlayerName(rawName);
    const code = sanitizeRecoveryCode(rawRecoveryCode);
    if (!nameCheck.ok || !code) return undefined;
    const expectedHash = hashToken(code);
    return this.players.find(
      (p) =>
        !p.permanentlyLeft &&
        p.name.toLowerCase() === nameCheck.value.toLowerCase() &&
        typeof p.recoveryCodeHash === 'string' &&
        safeHashEqual(p.recoveryCodeHash, expectedHash)
    );
  }

  public rotatePlayerSession(playerId: string, newSessionToken: string): boolean {
    const p = this.findPlayer(playerId);
    if (!p || p.permanentlyLeft) return false;
    p.tokenHash = hashToken(newSessionToken);
    p.lastSeenAt = Date.now();
    this.emit();
    return true;
  }

  public addPlayer(
    rawName: unknown,
    rawAvatar: unknown,
    sessionToken: string,
    socketId: string | null = null,
    isHost = false,
    recoveryCodeHash?: string
  ): { ok: true; player: PlayerRecord } | { ok: false; error: string; code: string } {
    if (this.phase !== 'lobby') {
      return { ok: false, error: 'Match has already started.', code: 'MATCH_STARTED' };
    }
    if (this.players.length >= this.settings.maxPlayers) {
      return { ok: false, error: 'Room is full.', code: 'ROOM_FULL' };
    }
    const nameCheck = sanitizePlayerName(rawName);
    if (!nameCheck.ok) {
      return { ok: false, error: nameCheck.error ?? 'Invalid name.', code: 'INVALID_NAME' };
    }

    // Ensure unique display name within the room
    const baseName = nameCheck.value;
    let uniqueName = baseName;
    let suffix = 2;
    while (this.players.some((p) => p.name.toLowerCase() === uniqueName.toLowerCase())) {
      uniqueName = `${baseName.slice(0, 17)} ${suffix++}`;
    }

    const seatIndex = this.players.length;
    const player: PlayerRecord = {
      id: generateId('pl'),
      name: uniqueName,
      avatar: sanitizeAvatar(rawAvatar),
      tokenHash: hashToken(sessionToken),
      ...(recoveryCodeHash ? { recoveryCodeHash } : {}),
      socketId,
      connected: true,
      disconnectedAt: null,
      permanentlyLeft: false,
      lastRttMs: null,
      ready: isHost,
      isHost,
      seatIndex,
      hand: [],
      joinedAt: Date.now(),
      lastSeenAt: Date.now(),
      stats: {
        cardsPlayed: 0,
        validSubmissions: 0,
        invalidSubmissions: 0,
        challengesInitiated: 0,
        challengesWon: 0,
        specialsPlayed: 0,
        penaltiesReceived: 0,
        timeouts: 0,
      },
    };
    this.players.push(player);
    this.pushEvent('player_joined', `${player.name} joined the room.`, {
      actorId: player.id,
      actorName: player.name,
    });
    this.emit();
    return { ok: true, player };
  }

  public computeConnectionState(p: PlayerRecord, now = Date.now()): ConnectionState {
    if (p.permanentlyLeft) return 'left';
    if (p.connected) {
      if (typeof p.lastRttMs === 'number' && p.lastRttMs > 700) return 'unstable';
      return 'online';
    }
    const since = p.disconnectedAt ?? p.lastSeenAt;
    // Long grace window avoids marking a mobile network handoff as offline too early.
    return now - since < CONFIG.presenceReconnectGraceMs ? 'reconnecting' : 'offline';
  }

  public recordHeartbeat(playerId: string, rttMs?: number | null): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p || p.permanentlyLeft) return { ok: false, error: 'Player not found.' };
    const now = Date.now();
    const wasDisconnected = !p.connected;
    p.lastSeenAt = now;
    p.connected = true;
    p.disconnectedAt = null;
    const prevUnstable = typeof p.lastRttMs === 'number' && p.lastRttMs > 700;
    if (typeof rttMs === 'number' && Number.isFinite(rttMs) && rttMs >= 0 && rttMs < 30_000) {
      p.lastRttMs = Math.round(rttMs);
    }
    const nowUnstable = typeof p.lastRttMs === 'number' && p.lastRttMs > 700;
    if (wasDisconnected) {
      this.pushEvent('player_reconnected', `${p.name} reconnected.`, {
        actorId: p.id,
        actorName: p.name,
      });
      this.emit();
    } else if (prevUnstable !== nowUnstable) {
      // Persist & broadcast only on real online <-> unstable transition (zero steady-state churn!)
      this.emit();
    } else {
      this.touch();
    }
    return { ok: true };
  }

  /**
   * Attach a new socket connection lease. A newer connection always takes ownership
   * of the seat; a stale socket can no longer mark the player offline.
   */
  public attachConnection(
    playerId: string,
    connectionId: string,
    instanceId?: string | null,
    opts?: { emit?: boolean }
  ): boolean {
    const p = this.findPlayer(playerId);
    if (!p || p.permanentlyLeft) return false;
    const wasDisconnected = !p.connected;
    const previousConnection = p.connectionId ?? null;
    p.connectionId = connectionId;
    p.connectionInstanceId = instanceId ?? null;
    p.socketId = null; // local socket mapping lives in the server process
    p.connected = true;
    p.lastSeenAt = Date.now();
    p.disconnectedAt = null;
    const changed = wasDisconnected || previousConnection !== connectionId;
    if (wasDisconnected) {
      this.pushEvent('player_reconnected', `${p.name} reconnected.`, {
        actorId: p.id,
        actorName: p.name,
      });
    }
    if (changed) {
      if (opts?.emit === false) this.bumpRevision();
      else this.emit();
    } else {
      this.touch();
    }
    return changed;
  }

  /**
   * Confirm a socket disconnect only if the lease still owns the connection.
   * Does NOT reassign host or resolve pending votes (temporary disconnect is not departure).
   */
  public detachConnection(playerId: string, connectionId: string): boolean {
    const p = this.findPlayer(playerId);
    if (!p || p.permanentlyLeft) return false;
    if (p.connectionId !== connectionId) return false;
    const wasConnected = p.connected;
    p.connectionId = null;
    p.connectionInstanceId = null;
    p.socketId = null;
    p.connected = false;
    p.disconnectedAt = Date.now();
    p.lastSeenAt = Date.now();
    if (wasConnected) {
      this.pushEvent('player_left', `${p.name} connection lost (seat held for rejoin).`, {
        actorId: p.id,
        actorName: p.name,
      });
      this.emit();
      return true;
    }
    return false;
  }

  /**
   * Temporary exit: marks player as disconnected/recoverable while preserving
   * exact seat, hand, XClass keys, cooldowns, and active match state.
   * Host role stays with the host until a permanent departure.
   */
  public tempExitPlayer(playerId: string): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p || p.permanentlyLeft) return { ok: true };
    p.socketId = null;
    p.connectionId = null;
    p.connectionInstanceId = null;
    p.connected = false;
    p.disconnectedAt = Date.now();
    p.lastSeenAt = Date.now();
    this.pushEvent('player_left', `${p.name} stepped out (seat held for rejoin).`, {
      actorId: p.id,
      actorName: p.name,
    });
    this.emit();
    return { ok: true };
  }

  /** Legacy direct socket helper (used by unit tests). Production sockets use attachConnection/detachConnection. */
  public setPlayerSocket(
    playerId: string,
    socketId: string | null,
    opts?: {
      emit?: boolean;
      connectionId?: string | null;
      connectionInstanceId?: string | null;
      resolveVotes?: boolean;
      reassignHost?: boolean;
    }
  ): void {
    const p = this.findPlayer(playerId);
    if (!p || p.permanentlyLeft) return;
    const wasDisconnected = !p.connected;
    p.socketId = socketId;
    p.connected = socketId !== null;
    p.lastSeenAt = Date.now();
    if (p.connected) {
      p.connectionId = opts?.connectionId ?? socketId;
      if (opts?.connectionInstanceId !== undefined) p.connectionInstanceId = opts.connectionInstanceId;
      p.disconnectedAt = null;
    } else {
      p.connectionId = null;
      p.connectionInstanceId = null;
      if (!p.disconnectedAt) {
        p.disconnectedAt = Date.now();
      }
    }
    if (p.connected && wasDisconnected) {
      this.pushEvent('player_reconnected', `${p.name} reconnected.`, {
        actorId: p.id,
        actorName: p.name,
      });
    } else if (!p.connected) {
      this.pushEvent('player_left', `${p.name} disconnected.`, {
        actorId: p.id,
        actorName: p.name,
      });
      // Reassign host if needed in lobby or post-match screen
      if (opts?.reassignHost !== false && p.isHost && (this.phase === 'lobby' || this.phase === 'finished')) {
        this.reassignHostIfNeeded(p.id);
      }
      // Re-evaluate manual verification or party confirmation if all remaining connected voters have voted
      if (opts?.resolveVotes !== false) {
        if (this.phase === 'manual_verification' && this.pendingSubmission) {
          this.tryResolveManualVerificationIfAllVoted();
          return;
        }
        if (this.phase === 'party_intermission' && this.activePartyOffer?.state === 'confirming') {
          this.tryResolvePartyVotesIfDecided(false);
          return;
        }
      }
    }
    if (opts?.emit === false) return;
    this.emit();
  }

  public removePlayer(playerId: string): ActionResult {
    const idx = this.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return { ok: false, error: 'Player not found.' };
    const [removed] = this.players.splice(idx, 1);
    this.players.forEach((p, i) => {
      p.seatIndex = i;
    });
    this.pushEvent('player_left', `${removed.name} left the room.`, {
      actorId: removed.id,
      actorName: removed.name,
    });

    if (removed.isHost && this.players.length > 0) {
      this.reassignHostIfNeeded(removed.id);
    }

    if (this.phase !== 'lobby' && this.phase !== 'finished') {
      // Return removed player's cards to deck and shuffle
      if (removed.hand.length > 0) {
        this.deck.push(...removed.hand);
        this.deck = secureShuffle(this.deck);
      }
      if (this.players.length < 2) {
        this.finishMatch(this.players[0]?.id ?? null);
        return { ok: true };
      }
      if (this.activePlayerId === removed.id) {
        // Choose next seat cleanly without skipping the player shifted into `idx`
        const nextSeat =
          this.direction === 1
            ? idx % this.players.length
            : (idx - 1 + this.players.length) % this.players.length;
        this.pendingSubmission = null;
        this.directorsCutOptions = [];
        this.doubleTakeRemaining = 0;
        const winner = this.players.find((p) => p.hand.length === 0);
        if (winner) {
          this.finishMatch(winner.id);
          return { ok: true };
        }
        const nextPlayer = this.players[nextSeat];
        this.activePlayerId = nextPlayer.id;
        this.phase = 'awaiting_move';
        this.turnNumber += 1;
        this.pushEvent('turn_started', `${nextPlayer.name}'s turn.`, {
          actorId: nextPlayer.id,
          actorName: nextPlayer.name,
        });
        this.startActiveTurnTimer();
      } else if (this.phase === 'manual_verification' && this.pendingSubmission) {
        delete this.pendingSubmission.votes[removed.id];
        this.tryResolveManualVerificationIfAllVoted();
        return { ok: true };
      } else if (this.phase === 'party_intermission' && this.activePartyOffer) {
        if (this.activePartyOffer.targetPlayerId === removed.id) {
          this.resolvePartyOffer('skipped', false);
          return { ok: true };
        }
        delete this.activePartyOffer.votes[removed.id];
        this.activePartyOffer.eligibleVoterIds = this.activePartyOffer.eligibleVoterIds.filter(
          (id) => id !== removed.id
        );
        if (this.activePartyOffer.state === 'confirming') {
          this.tryResolvePartyVotesIfDecided(false);
          return { ok: true };
        }
      }
    }
    this.emit();
    return { ok: true };
  }

  private reassignHostIfNeeded(oldHostId: string): void {
    const next =
      this.players.find((p) => p.id !== oldHostId && p.connected) ??
      this.players.find((p) => p.id !== oldHostId);
    if (next) {
      this.players.forEach((p) => {
        p.isHost = p.id === next.id;
      });
      this.pushEvent('host_changed', `${next.name} is now the host.`, {
        actorId: next.id,
        actorName: next.name,
      });
    }
  }

  public updateProfile(playerId: string, rawName: unknown, rawAvatar: unknown): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p) return { ok: false, error: 'Player not found.' };
    const nameCheck = sanitizePlayerName(rawName);
    if (!nameCheck.ok) return { ok: false, error: nameCheck.error };

    const duplicate = this.players.some(
      (other) => other.id !== p.id && other.name.toLowerCase() === nameCheck.value.toLowerCase()
    );
    if (duplicate) return { ok: false, error: 'That name is already taken in this room.' };

    p.name = nameCheck.value;
    p.avatar = sanitizeAvatar(rawAvatar);
    this.emit();
    return { ok: true };
  }

  public updateSettings(playerId: string, rawSettings: Partial<RoomSettings>): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p || !p.isHost) return { ok: false, error: 'Only the host can change room settings.' };
    if (this.phase !== 'lobby') return { ok: false, error: 'Settings can only be changed in the lobby.' };
    const patch = rawSettings ?? {};
    const merged: Partial<RoomSettings> = { ...this.settings, ...patch };
    if (
      (patch.difficulty === 'easy' || patch.difficulty === 'balanced' || patch.difficulty === 'hard') &&
      patch.turnTimerSeconds === undefined
    ) {
      // Selecting a preset sets the matching timer.
      merged.turnTimerSeconds = DIFFICULTY_TIMER_SECONDS[patch.difficulty];
    }
    if (
      patch.turnTimerSeconds !== undefined &&
      patch.difficulty === undefined &&
      this.settings.difficulty !== 'custom'
    ) {
      // Changing only the timer customizes the preset unless it equals the preset timer.
      const presetTimer = DIFFICULTY_TIMER_SECONDS[this.settings.difficulty];
      merged.difficulty = patch.turnTimerSeconds === presetTimer ? this.settings.difficulty : 'custom';
    }
    if (
      (patch.difficulty === 'easy' || patch.difficulty === 'balanced' || patch.difficulty === 'hard') &&
      patch.turnTimerSeconds !== undefined &&
      patch.turnTimerSeconds !== DIFFICULTY_TIMER_SECONDS[patch.difficulty]
    ) {
      merged.difficulty = 'custom';
    }
    const next = this.normalizeSettings(merged);
    if (next.maxPlayers < this.players.length) {
      return { ok: false, error: 'Max players cannot be less than current players in room.' };
    }
    this.settings = next;
    if (next.gameLevel === 'xclass') {
      this.xclassSettingsRevision += 1;
    }
    this.emit();
    return { ok: true };
  }

  /**
   * CW-006 Prospective host-only XClass settings update (accessible in lobby or during a match).
   * - Never changes gameLevel mid-match.
   * - Never alters active/queued challenge terms.
   * - Never replenishes spent keys or resets restoresUsed.
   */
  public updateXClassSettings(
    playerId: string,
    rawPatch: Partial<XClassSettings>
  ): ActionResult & { settingsRevision?: number } {
    const p = this.findPlayer(playerId);
    if (!p || !p.isHost) {
      return { ok: false, error: 'Only the host can change XClass settings.', code: 'FORBIDDEN' };
    }
    if (this.settings.gameLevel !== 'xclass') {
      return { ok: false, error: 'XClass mode is not enabled in this room.', code: 'CLASSIC_MODE' };
    }
    const nextXClass = normalizeXClassSettings(rawPatch, this.settings.xclass);
    this.settings = { ...this.settings, xclass: nextXClass };
    this.xclassSettingsRevision += 1;
    this.pushEvent(
      'xclass_settings_updated',
      `${p.name} updated XClass settings (rev ${this.xclassSettingsRevision}). Changes apply to future hints and challenges.`,
      { actorId: p.id, actorName: p.name }
    );
    this.emit();
    return { ok: true, settingsRevision: this.xclassSettingsRevision };
  }

  public toggleReady(playerId: string, ready?: boolean): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p) return { ok: false, error: 'Player not found.' };
    if (this.phase !== 'lobby') return { ok: false, error: 'Match already started.' };
    p.ready = typeof ready === 'boolean' ? ready : !p.ready;
    this.emit();
    return { ok: true };
  }

  public startGame(playerId: string): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p || !p.isHost) return { ok: false, error: 'Only the host can start the match.' };
    if (this.phase !== 'lobby') return { ok: false, error: 'Match already in progress.' };
    if (this.players.length < 2) {
      return { ok: false, error: 'At least 2 players are required to start.' };
    }
    const allReady = this.players.every((pl) => pl.isHost || pl.ready);
    if (!allReady) {
      return { ok: false, error: 'All players must be ready before starting.' };
    }

    this.matchId = generateId('match');
    this.matchStartedAt = Date.now();
    this.matchEndedAt = null;
    this.winnerId = null;
    this.turnNumber = 0;
    this.totalChallenges = 0;
    this.specialCardsPlayed = 0;
    this.direction = 1;
    this.climaxActiveForNext = false;
    this.doubleTakeRemaining = 0;
    this.pendingSubmission = null;
    this.directorsCutOptions = [];
    this.previousCenterCard = null;
    this.lastPlayedCard = null;
    this.lastMovieConnection = null;
    this.lastEffect = null;
    this.discardPile = [];

    // Load exact frozen 200-card Master Deck V2 and shuffle securely
    const fullDeck = secureShuffle(getDeckWithOverrides());

    // Pick initial celebrity card as center card (guaranteeing it's a celebrity card)
    const centerIdx = fullDeck.findIndex((c) => c.type === 'celebrity');
    if (centerIdx === -1) return { ok: false, error: 'Deck integrity error: no celebrity card found.' };
    const [initialCenter] = fullDeck.splice(centerIdx, 1);
    this.centerCard = initialCenter;
    this.deck = fullDeck;

    // Deal starting hands evenly
    const handSize =
      this.settings.gameMode === 'quick'
        ? Math.min(this.settings.startingHandSize, 5)
        : this.settings.startingHandSize;

    for (const pl of this.players) {
      pl.hand = [];
      pl.stats = {
        cardsPlayed: 0,
        validSubmissions: 0,
        invalidSubmissions: 0,
        challengesInitiated: 0,
        challengesWon: 0,
        specialsPlayed: 0,
        penaltiesReceived: 0,
        timeouts: 0,
      };
      this.drawCardsForPlayer(pl, handSize, false);
    }

    this.activePlayerId = this.players[0].id;
    this.phase = 'awaiting_move';
    this.turnNumber = 1;

    // Initialize XClass per-player key allocations cleanly (Classic remains completely untouched)
    this.xclassPlayers.clear();
    this.xclassSeenPromptIds.clear();
    this.xclassHistory = [];
    this.activePartyOffer = null;
    this.postMatchPartyOffer = null;
    this.pendingNextSkipCount = 0;
    this.pendingPrevPlayerId = null;
    if (this.settings.gameLevel === 'xclass') {
      for (const pl of this.players) {
        this.xclassPlayers.set(pl.id, createInitialXClassPlayer(this.settings.xclass.hintKeysPerPlayer));
      }
    }

    this.pushEvent(
      'match_started',
      `Match started${this.settings.gameLevel === 'xclass' ? ' (XClass)' : ''}. Opening center celebrity: ${initialCenter.name}.`,
      { card: initialCenter }
    );
    this.startActiveTurnTimer();
    this.emit();
    return { ok: true };
  }

  private drawCardsForPlayer(player: PlayerRecord, count: number, logEvent = true): CardDefinition[] {
    const drawn: CardDefinition[] = [];
    for (let i = 0; i < count; i++) {
      if (this.deck.length === 0) {
        this.reshuffleDiscardIntoDeck();
      }
      const next = this.deck.pop();
      if (!next) break;
      player.hand.push(next);
      drawn.push(next);
    }
    if (logEvent && drawn.length > 0) {
      this.pushEvent('card_drawn', `${player.name} drew ${drawn.length} card${drawn.length > 1 ? 's' : ''}.`, {
        actorId: player.id,
        actorName: player.name,
        penaltyCount: drawn.length,
      });
    }
    return drawn;
  }

  private reshuffleDiscardIntoDeck(): void {
    if (this.discardPile.length === 0) return;
    // Append discard onto any remaining deck cards so zero cards are ever overwritten/lost!
    this.deck = secureShuffle([...this.deck, ...this.discardPile]);
    this.discardPile = [];
    this.pushEvent('deck_reshuffled', 'Discard pile reshuffled into the draw deck.');
  }

  private getEffectiveTurnMs(): number {
    const baseSec = this.settings.turnTimerSeconds;
    const sec = this.climaxActiveForNext ? Math.max(10, Math.round(baseSec * 0.5)) : baseSec;
    return sec * 1000;
  }

  private startActiveTurnTimer(): void {
    const active = this.activePlayerId ? this.findPlayer(this.activePlayerId) : undefined;
    const durationMs = this.getEffectiveTurnMs();
    if (this.climaxActiveForNext && active) {
      this.pushEvent('climax_active', `Climax: ${active.name}'s turn timer is halved to ${Math.round(durationMs / 1000)}s.`, {
        targetId: active.id,
        targetName: active.name,
        power: 'climax',
      });
      this.climaxActiveForNext = false;
    }

    this.scheduleTimeout(durationMs, () => this.handleTurnTimeout());
  }

  private handleTurnTimeout(): void {
    if (this.phase === 'awaiting_move' || this.phase === 'awaiting_movie' || this.phase === 'awaiting_title_confirm') {
      const p = this.activePlayerId ? this.findPlayer(this.activePlayerId) : undefined;
      if (p) {
        p.stats.timeouts += 1;
        // If they had a celebrity card selected waiting for movie, return it to hand cleanly
        if (this.pendingSubmission && this.pendingSubmission.playerId === p.id) {
          this.pendingSubmission = null;
        }
        // Default documented timeout behavior: draw 1 penalty card and pass turn
        this.drawCardsForPlayer(p, 1, false);
        p.stats.penaltiesReceived += 1;
        this.pushEvent('turn_timeout', `${p.name} ran out of time and drew 1 card.`, {
          actorId: p.id,
          actorName: p.name,
          penaltyCount: 1,
        });
      }
      this.doubleTakeRemaining = 0;
      this.advanceTurn(0);
      this.emit();
      return;
    }

    if (this.phase === 'awaiting_directors_cut') {
      // Auto-pick first eligible option if active player times out
      const opt = this.directorsCutOptions[0];
      if (opt && this.activePlayerId) {
        this.chooseDirectorsCut(this.activePlayerId, opt.id);
      } else {
        this.advanceTurn(0);
        this.emit();
      }
      return;
    }

    if (this.phase === 'awaiting_reboot') {
      // Timeout completes Reboot with 0 exchanged cards
      if (this.activePlayerId) {
        this.completeReboot(this.activePlayerId, []);
      }
      return;
    }

    if (this.phase === 'party_intermission') {
      this.handlePartyTimeout();
    }
  }

  private getNextPlayerIndex(fromIndex: number, step = 1): number {
    const n = this.players.length;
    if (n === 0) return 0;
    return (((fromIndex + this.direction * step) % n) + n) % n;
  }

  private advanceTurn(skipCount = 0): void {
    this.pendingSubmission = null;
    this.directorsCutOptions = [];
    this.doubleTakeRemaining = 0;

    if (this.players.length === 0) return;

    const prevPlayer = this.activePlayerId ? this.findPlayer(this.activePlayerId) : undefined;

    // Check victory condition first — victory ALWAYS remains authoritative!
    const winner = this.players.find((p) => p.hand.length === 0);
    if (winner) {
      this.finishMatch(winner.id);
      return;
    }

    // XClass: decrement completed own-turn restoration cooldown, then launch queued party intermission
    if (this.settings.gameLevel === 'xclass' && prevPlayer) {
      const xs = this.getXClassState(prevPlayer.id);
      if (xs) {
        if (xs.partyChallengeQueued) {
          xs.partyChallengeQueued = false;
          this.pendingNextSkipCount = skipCount;
          this.pendingPrevPlayerId = prevPlayer.id;
          this.startPartyIntermission(prevPlayer);
          return;
        }
        if (xs.cooldownTurnsLeft > 0) {
          xs.cooldownTurnsLeft -= 1;
        }
      }
    }

    this.continueTurnAfterIntermission(this.activePlayerId, skipCount);
  }

  private continueTurnAfterIntermission(fromPlayerId: string | null, skipCount: number): void {
    const currentIdx = this.players.findIndex((p) => p.id === fromPlayerId);
    const startIdx = currentIdx === -1 ? 0 : currentIdx;
    const nextIdx = this.getNextPlayerIndex(startIdx, 1 + skipCount);
    const nextPlayer = this.players[nextIdx];

    this.activePlayerId = nextPlayer.id;
    this.phase = 'awaiting_move';
    this.turnNumber += 1;

    this.pushEvent('turn_started', `${nextPlayer.name}'s turn.`, {
      actorId: nextPlayer.id,
      actorName: nextPlayer.name,
    });
    this.startActiveTurnTimer();
  }

  private removeCardFromDeckAndDiscard(cardId: string): void {
    const dIdx = this.deck.findIndex((c) => c.id === cardId);
    if (dIdx !== -1) this.deck.splice(dIdx, 1);
    const pIdx = this.discardPile.findIndex((c) => c.id === cardId);
    if (pIdx !== -1) this.discardPile.splice(pIdx, 1);
  }

  private triggerEffect(
    power: SpecialPower,
    cardName: string,
    actorName: string,
    extra: Partial<Omit<NonNullable<PublicGameSnapshot['lastEffect']>, 'eventId' | 'power' | 'cardName' | 'actorName' | 'timestamp'>> = {}
  ): void {
    this.lastEffect = {
      eventId: generateId('fx'),
      power,
      cardName,
      actorName,
      ...extra,
      timestamp: Date.now(),
    };
  }

  public playCard(playerId: string, cardId: string): ActionResult {
    if (this.phase !== 'awaiting_move') {
      return { ok: false, error: 'Not waiting for a card play right now.' };
    }
    if (this.activePlayerId !== playerId) {
      return { ok: false, error: 'It is not your turn.' };
    }
    const player = this.findPlayer(playerId);
    if (!player) return { ok: false, error: 'Player not found.' };

    const cardIdx = player.hand.findIndex((c) => c.id === cardId);
    if (cardIdx === -1) {
      return { ok: false, error: 'Card not found in your hand.' };
    }

    const card = player.hand[cardIdx];

    // Special card path
    if (card.type === 'special' && card.power) {
      if (this.doubleTakeRemaining > 0) {
        return { ok: false, error: 'During Double Take, play a celebrity card to make a movie connection.' };
      }
      return this.activateSpecialCard(player, cardIdx, card);
    }

    // Celebrity card path: move to awaiting_movie while keeping card reserved until resolution
    if (!this.centerCard) {
      return { ok: false, error: 'No center card available.' };
    }

    this.pendingSubmission = {
      id: generateId('sub'),
      playerId: player.id,
      playerName: player.name,
      playedCard: card,
      centerCard: this.centerCard,
      submittedTitle: '',
      validation: { status: 'INVALID_INPUT' },
      challengedBy: null,
      challengedByName: null,
      challengeResolved: false,
      votes: {},
      deadlineAt: this.deadlineAt ?? Date.now() + 30_000,
      isDoubleTakeSecond: this.doubleTakeRemaining === 1,
    };

    this.phase = 'awaiting_movie';
    this.pushEvent('card_played', `${player.name} selected a celebrity card — enter the connecting movie.`, {
      actorId: player.id,
      actorName: player.name,
    });
    this.emit();
    return { ok: true };
  }

  public cancelSelectedCard(playerId: string): ActionResult {
    if (
      (this.phase !== 'awaiting_movie' && this.phase !== 'awaiting_title_confirm') ||
      this.activePlayerId !== playerId
    ) {
      return { ok: false, error: 'Cannot cancel selection right now.' };
    }
    this.pendingSubmission = null;
    this.phase = 'awaiting_move';
    this.emit();
    return { ok: true };
  }

  public drawCardPassTurn(playerId: string): ActionResult {
    if (this.phase !== 'awaiting_move') {
      return { ok: false, error: 'You cannot draw right now.' };
    }
    if (this.activePlayerId !== playerId) {
      return { ok: false, error: 'It is not your turn.' };
    }
    const player = this.findPlayer(playerId);
    if (!player) return { ok: false, error: 'Player not found.' };

    this.drawCardsForPlayer(player, 1, true);
    this.doubleTakeRemaining = 0;
    this.advanceTurn(0);
    this.emit();
    return { ok: true };
  }

  private activateSpecialCard(player: PlayerRecord, cardIdx: number, card: CardDefinition): ActionResult {
    const power = card.power!;
    // Check Flashback feasibility cleanly (never duplicate a card currently held in any player's hand!)
    if (power === 'flashback') {
      if (!this.previousCenterCard) {
        return { ok: false, error: 'No previous center celebrity is available to restore yet.' };
      }
      const prevId = this.previousCenterCard.id;
      const availableInPool =
        this.deck.some((c) => c.id === prevId) || this.discardPile.some((c) => c.id === prevId);
      if (!availableInPool) {
        return { ok: false, error: 'The previous center celebrity is no longer available in the deck or discard pile.' };
      }
    }

    // Remove card from hand and place in discard pile
    player.hand.splice(cardIdx, 1);
    this.discardPile.push(card);
    player.stats.cardsPlayed += 1;
    player.stats.specialsPlayed += 1;
    this.lastPlayedCard = card;
    this.specialCardsPlayed += 1;

    this.pushEvent('special_activated', `${player.name} played ${card.name}!`, {
      actorId: player.id,
      actorName: player.name,
      power,
      card,
    });

    // Trigger initial effect only for powers that resolve immediately or open modal
    // (cut/reboot emit richer completion effects after selection too)
    if (power !== 'interval' && power !== 'flashback' && power !== 'crossover' && power !== 'twist' && power !== 'climax') {
      this.triggerEffect(power, card.name, player.name, {
        actorId: player.id,
        card,
      });
    }

    // Check if emptying hand won the match
    if (player.hand.length === 0) {
      this.triggerEffect(power, card.name, player.name, {
        actorId: player.id,
        card,
      });
      this.finishMatch(player.id);
      return { ok: true };
    }

    switch (power) {
      case 'cut': {
        // Director's Cut: choose a new eligible center celebrity
        const candidates = this.buildDirectorsCutOptions(8);
        if (candidates.length === 0) {
          this.advanceTurn(0);
          this.emit();
          return { ok: true };
        }
        this.directorsCutOptions = candidates;
        this.phase = 'awaiting_directors_cut';
        this.scheduleTimeout(CONFIG.directorsCutWindowMs, () => this.handleTurnTimeout());
        this.emit();
        return { ok: true };
      }

      case 'interval': {
        // Interval: skip the next player's turn
        const currentIdx = this.players.findIndex((p) => p.id === player.id);
        const skipped = this.players[this.getNextPlayerIndex(currentIdx, 1)];
        const landing = this.players[this.getNextPlayerIndex(currentIdx, 2)];
        this.triggerEffect('interval', card.name, player.name, {
          actorId: player.id,
          card,
          targetId: skipped.id,
          targetName: skipped.name,
        });
        this.pushEvent('turn_skipped', `${skipped.name}'s turn is skipped → ${landing.name}.`, {
          actorId: player.id,
          actorName: player.name,
          targetId: skipped.id,
          targetName: skipped.name,
          power: 'interval',
        });
        this.advanceTurn(1);
        this.emit();
        return { ok: true };
      }

      case 'flashback': {
        // Flashback: restore previous center celebrity without duplicating in deck/discard
        const current = this.centerCard;
        const restored = this.previousCenterCard!;
        this.removeCardFromDeckAndDiscard(restored.id);
        if (current) {
          this.discardPile = this.discardPile.filter((c) => c.id !== current.id);
          this.discardPile.push(current);
        }
        this.centerCard = restored;
        this.previousCenterCard = current;
        this.lastMovieConnection = null;
        this.triggerEffect('flashback', card.name, player.name, {
          actorId: player.id,
          card,
          previousCenterCard: current,
          newCenterCard: restored,
        });
        this.pushEvent('center_changed', `Flashback restored ${restored.name} to the center!`, {
          card: restored,
          power: 'flashback',
        });
        this.advanceTurn(0);
        this.emit();
        return { ok: true };
      }

      case 'crossover': {
        // Crossover: randomly select a center celebrity from the OTHER industry strictly from deck/discard (no duplicates!)
        const fromRoster = this.centerCard?.roster ?? 'Telugu';
        const targetRoster = fromRoster === 'Telugu' ? 'Tamil' : 'Telugu';
        const deckMatches = this.deck.filter(
          (c) => c.type === 'celebrity' && c.roster === targetRoster && c.id !== this.centerCard?.id
        );
        const discardMatches = this.discardPile.filter(
          (c) => c.type === 'celebrity' && c.roster === targetRoster && c.id !== this.centerCard?.id
        );
        const pool = deckMatches.length > 0 ? deckMatches : discardMatches;
        const picked = secureShuffle(pool)[0];
        const outgoing = this.centerCard;

        if (picked) {
          this.removeCardFromDeckAndDiscard(picked.id);
          if (this.centerCard) {
            this.discardPile = this.discardPile.filter((c) => c.id !== this.centerCard!.id);
            this.discardPile.push(this.centerCard);
            this.previousCenterCard = this.centerCard;
          }
          this.centerCard = picked;
          this.lastMovieConnection = null;
          this.triggerEffect('crossover', card.name, player.name, {
            actorId: player.id,
            card,
            previousCenterCard: outgoing,
            newCenterCard: picked,
            fromRoster,
            toRoster: targetRoster,
          });
          this.pushEvent(
            'center_changed',
            `Crossover shifted to ${targetRoster} cinema — new center: ${picked.name}.`,
            { card: picked, power: 'crossover' }
          );
        } else {
          this.triggerEffect('crossover', card.name, player.name, {
            actorId: player.id,
            card,
            fromRoster,
            toRoster: targetRoster,
          });
          this.pushEvent(
            'center_changed',
            `Crossover played, but all ${targetRoster} celebrities are currently in players' hands — center unchanged.`,
            { power: 'crossover' }
          );
        }
        this.advanceTurn(0);
        this.emit();
        return { ok: true };
      }

      case 'reboot': {
        // Reboot: exchange up to 3 celebrity cards from hand
        this.phase = 'awaiting_reboot';
        this.scheduleTimeout(CONFIG.rebootWindowMs, () => this.handleTurnTimeout());
        this.emit();
        return { ok: true };
      }

      case 'double': {
        // Double Take: play two consecutive valid connections on this turn
        this.doubleTakeRemaining = 2;
        this.phase = 'awaiting_move';
        this.pushEvent(
          'double_take_active',
          `${player.name} activated Double Take — play 2 consecutive celebrity connections!`,
          { actorId: player.id, actorName: player.name, power: 'double' }
        );
        this.startActiveTurnTimer();
        this.emit();
        return { ok: true };
      }

      case 'climax': {
        // Climax: halve the next player's turn timer
        const currentIdx = this.players.findIndex((p) => p.id === player.id);
        const affected = this.players[this.getNextPlayerIndex(currentIdx, 1)];
        const oldTimerSeconds = this.settings.turnTimerSeconds;
        const newTimerSeconds = Math.max(10, Math.round(oldTimerSeconds * 0.5));
        this.climaxActiveForNext = true;
        this.triggerEffect('climax', card.name, player.name, {
          actorId: player.id,
          card,
          targetId: affected?.id,
          targetName: affected?.name,
          oldTimerSeconds,
          newTimerSeconds,
        });
        this.advanceTurn(0);
        this.emit();
        return { ok: true };
      }

      case 'twist': {
        // Plot Twist: reverse the direction of play
        const oldDirection = this.direction;
        this.direction = this.direction === 1 ? -1 : 1;
        this.triggerEffect('twist', card.name, player.name, {
          actorId: player.id,
          card,
          oldDirection,
          newDirection: this.direction,
        });
        this.pushEvent(
          'direction_reversed',
          `Direction reversed (${this.direction === 1 ? 'clockwise' : 'counter-clockwise'})!`,
          { actorId: player.id, actorName: player.name, power: 'twist' }
        );
        this.advanceTurn(0);
        this.emit();
        return { ok: true };
      }
    }
  }

  private buildDirectorsCutOptions(count: number): CardDefinition[] {
    // Draw strictly from deck (then discard if deck has fewer than count) to guarantee zero duplication
    const deckPool = this.deck.filter((c) => c.type === 'celebrity' && c.id !== this.centerCard?.id);
    const discardPool = this.discardPile.filter(
      (c) => c.type === 'celebrity' && c.id !== this.centerCard?.id
    );
    const combinedMap = new Map<string, CardDefinition>();
    for (const c of [...deckPool, ...discardPool]) {
      if (!combinedMap.has(c.id)) combinedMap.set(c.id, c);
    }
    return secureShuffle([...combinedMap.values()]).slice(0, count);
  }

  public chooseDirectorsCut(playerId: string, cardId: string): ActionResult {
    if (this.phase !== 'awaiting_directors_cut' || this.activePlayerId !== playerId) {
      return { ok: false, error: 'Director\'s Cut selection is not active for you.' };
    }
    const chosen = this.directorsCutOptions.find((c) => c.id === cardId);
    if (!chosen) return { ok: false, error: 'Selected celebrity is not an eligible option.' };

    // Remove chosen from deck/discard and move old center to discard to conserve exact 200 cards
    this.removeCardFromDeckAndDiscard(chosen.id);

    const outgoing = this.centerCard;
    if (this.centerCard) {
      this.discardPile = this.discardPile.filter((c) => c.id !== this.centerCard!.id);
      this.discardPile.push(this.centerCard);
      this.previousCenterCard = this.centerCard;
    }
    this.centerCard = chosen;
    this.lastMovieConnection = null;
    this.directorsCutOptions = [];

    const actor = this.findPlayer(playerId);
    this.triggerEffect('cut', "Director's Cut", actor?.name ?? 'Player', {
      actorId: playerId,
      card: this.lastPlayedCard ?? undefined,
      previousCenterCard: outgoing,
      newCenterCard: chosen,
    });

    this.pushEvent('center_changed', `Director's Cut set the new center celebrity to ${chosen.name}.`, {
      actorId: playerId,
      card: chosen,
      power: 'cut',
    });

    this.advanceTurn(0);
    this.emit();
    return { ok: true };
  }

  public completeReboot(playerId: string, cardIds: string[]): ActionResult {
    if (this.phase !== 'awaiting_reboot' || this.activePlayerId !== playerId) {
      return { ok: false, error: 'Reboot is not active for you.' };
    }
    const player = this.findPlayer(playerId);
    if (!player) return { ok: false, error: 'Player not found.' };

    const uniqueIds = [...new Set(cardIds)].slice(0, 3);
    // Ensure we never discard more cards than the deck/discard can replace (strict card-count conservation!)
    if (this.deck.length < uniqueIds.length) {
      this.reshuffleDiscardIntoDeck();
    }
    const maxExchange = Math.min(uniqueIds.length, this.deck.length);
    const removed: CardDefinition[] = [];

    for (const cid of uniqueIds) {
      if (removed.length >= maxExchange) break;
      const idx = player.hand.findIndex((c) => c.id === cid && c.type === 'celebrity');
      if (idx !== -1) {
        const [card] = player.hand.splice(idx, 1);
        removed.push(card);
      }
    }

    if (removed.length > 0) {
      const drawn = this.drawCardsForPlayer(player, removed.length, false);
      if (drawn.length < removed.length) {
        // Safety fallback: return unreplaced cards to hand rather than deleting them
        player.hand.push(...removed.slice(drawn.length));
        removed.splice(drawn.length);
      }
      this.deck.push(...removed);
      this.deck = secureShuffle(this.deck);
    }

    // Authoritative count only — NEVER reveal exchanged card identities to opponents
    this.triggerEffect('reboot', 'Reboot', player.name, {
      actorId: player.id,
      card: this.lastPlayedCard ?? undefined,
      exchangedCount: removed.length,
    });

    this.pushEvent(
      'reboot_completed',
      `${player.name} exchanged ${removed.length} celebrity card${removed.length === 1 ? '' : 's'} with the deck.`,
      { actorId: player.id, actorName: player.name, power: 'reboot', penaltyCount: removed.length }
    );

    this.advanceTurn(0);
    this.emit();
    return { ok: true };
  }

  public submitMovie(playerId: string, rawTitle: unknown, year?: number | null): ActionResult {
    if (
      (this.phase !== 'awaiting_movie' && this.phase !== 'awaiting_title_confirm') ||
      this.activePlayerId !== playerId ||
      !this.pendingSubmission
    ) {
      return { ok: false, error: 'No movie submission expected right now.' };
    }
    const titleCheck = sanitizeMovieTitle(rawTitle);
    if (!titleCheck.ok) {
      return { ok: false, error: titleCheck.error };
    }

    const sub = this.pendingSubmission;
    const validation = validateMovieConnection(
      this.movieDb,
      sub.centerCard.id,
      sub.playedCard.id,
      titleCheck.value,
      typeof year === 'number' && Number.isInteger(year) ? year : null
    );

    sub.submittedTitle = titleCheck.value;
    sub.submittedYear = typeof year === 'number' ? year : undefined;
    sub.validation = validation;

    // If typo/variant suggestions or multiple release years, let player confirm before broadcasting card/title
    if (validation.status === 'CLARIFY_TITLE' || validation.status === 'CLARIFY_YEAR') {
      this.phase = 'awaiting_title_confirm';
      this.emit();
      return { ok: true };
    }

    this.pushEvent(
      'movie_submitted',
      `${sub.playerName} connected ${sub.centerCard.name} & ${sub.playedCard.name} with "${titleCheck.value}".`,
      { actorId: playerId, actorName: sub.playerName }
    );

    // Open challenge window for VALID_SOURCE_MATCH, or go to manual verification if inconclusive
    if (validation.status === 'VALID_SOURCE_MATCH') {
      this.openChallengeWindow();
      return { ok: true };
    }

    // UNKNOWN or MANUAL_REVIEW: do NOT auto-reject! Open manual verification if allowed, else challenge window
    if (this.settings.allowManualVerification) {
      this.openManualVerification();
    } else {
      this.openChallengeWindow();
    }
    return { ok: true };
  }

  public proceedWithUnconfirmedTitle(playerId: string): ActionResult {
    if (this.phase !== 'awaiting_title_confirm' || this.activePlayerId !== playerId || !this.pendingSubmission) {
      return { ok: false, error: 'Not awaiting confirmation.' };
    }
    const sub = this.pendingSubmission;
    this.pushEvent(
      'movie_submitted',
      `${sub.playerName} connected ${sub.centerCard.name} & ${sub.playedCard.name} with "${sub.submittedTitle}".`,
      { actorId: playerId, actorName: sub.playerName }
    );
    if (this.settings.allowManualVerification) {
      this.openManualVerification();
    } else {
      this.openChallengeWindow();
    }
    return { ok: true };
  }

  private openChallengeWindow(): void {
    if (!this.pendingSubmission) return;
    const windowMs = this.settings.challengeWindowSeconds * 1000;
    this.phase = 'challenge_window';
    this.pendingSubmission.deadlineAt = Date.now() + windowMs;
    this.pushEvent(
      'validation_result',
      `Database verified "${this.pendingSubmission.movieDisplayTitle ?? this.pendingSubmission.validation.movie?.display_title ?? this.pendingSubmission.submittedTitle}" — ${this.settings.challengeWindowSeconds}s challenge window open.`
    );
    this.scheduleTimeout(windowMs, () => this.resolveUnchallengedSubmission());
    this.emit();
  }

  private openManualVerification(): void {
    if (!this.pendingSubmission) return;
    const windowMs = CONFIG.manualVoteWindowMs;
    this.phase = 'manual_verification';
    this.pendingSubmission.votes = {};
    this.pendingSubmission.deadlineAt = Date.now() + windowMs;
    this.pushEvent(
      'validation_result',
      `Database could not definitively verify "${this.pendingSubmission.submittedTitle}" (${this.pendingSubmission.validation.status}). Manual verification vote started.`
    );
    this.scheduleTimeout(windowMs, () => this.resolveManualVerification());
    this.emit();
  }

  public initiateChallenge(playerId: string): ActionResult {
    if (this.phase !== 'challenge_window' || !this.pendingSubmission) {
      return { ok: false, error: 'Challenge window is not open.' };
    }
    if (this.pendingSubmission.playerId === playerId) {
      return { ok: false, error: 'You cannot challenge your own submission.' };
    }
    if (this.pendingSubmission.challengedBy || this.pendingSubmission.challengeResolved) {
      return { ok: false, error: 'A challenge has already been initiated.' };
    }
    const challenger = this.findPlayer(playerId);
    if (!challenger) return { ok: false, error: 'Player not found.' };

    this.clearTimer();
    this.totalChallenges += 1;
    challenger.stats.challengesInitiated += 1;
    this.pendingSubmission.challengedBy = challenger.id;
    this.pendingSubmission.challengedByName = challenger.name;

    this.pushEvent(
      'challenge_initiated',
      `${challenger.name} challenged "${this.pendingSubmission.submittedTitle}"!`,
      {
        actorId: challenger.id,
        actorName: challenger.name,
        targetId: this.pendingSubmission.playerId,
        targetName: this.pendingSubmission.playerName,
      }
    );

    // If database has a definitive VALID_SOURCE_MATCH, resolve immediately!
    if (this.pendingSubmission.validation.status === 'VALID_SOURCE_MATCH') {
      this.applyChallengeOutcome(true);
      return { ok: true };
    }

    // Otherwise inconclusive — escalate to manual verification vote
    this.openManualVerification();
    return { ok: true };
  }

  public castManualVote(playerId: string, vote: 'accept' | 'reject'): ActionResult {
    if (this.phase !== 'manual_verification' || !this.pendingSubmission) {
      return { ok: false, error: 'Manual verification is not active.' };
    }
    if (this.pendingSubmission.playerId === playerId) {
      return { ok: false, error: 'The submitting player cannot vote on their own movie.' };
    }
    if (vote !== 'accept' && vote !== 'reject') {
      return { ok: false, error: 'Invalid vote.' };
    }
    const voter = this.findPlayer(playerId);
    if (!voter) return { ok: false, error: 'Player not found.' };

    this.pendingSubmission.votes[playerId] = vote;
    this.pushEvent('manual_vote_cast', `${voter.name} voted.`, {
      actorId: voter.id,
      actorName: voter.name,
    });

    // Check if all eligible connected other players have voted
    if (!this.tryResolveManualVerificationIfAllVoted()) {
      this.emit();
    }
    return { ok: true };
  }

  private tryResolveManualVerificationIfAllVoted(): boolean {
    if (this.phase !== 'manual_verification' || !this.pendingSubmission) return false;
    const eligibleVoters = this.players.filter(
      (p) => p.id !== this.pendingSubmission!.playerId && p.connected
    );
    if (
      eligibleVoters.length > 0 &&
      eligibleVoters.every((p) => Boolean(this.pendingSubmission!.votes[p.id]))
    ) {
      this.resolveManualVerification();
      return true;
    }
    return false;
  }

  private resolveManualVerification(): void {
    const sub = this.pendingSubmission;
    if (!sub || sub.challengeResolved) return;
    this.clearTimer();

    const votes = Object.values(sub.votes);
    const acceptCount = votes.filter((v) => v === 'accept').length;
    const rejectCount = votes.filter((v) => v === 'reject').length;

    let resolution: 'accepted' | 'rejected' | 'inconclusive';
    if (acceptCount > rejectCount) {
      resolution = 'accepted';
    } else if (rejectCount > acceptCount) {
      resolution = 'rejected';
    } else {
      // Tie / no votes: documented default — stand without false penalty pending founder sign-off
      resolution = 'inconclusive';
    }

    // Record manual verification outcome for future database review
    try {
      this.movieDb.recordManualVerification({
        roomCode: this.code,
        matchId: this.matchId ?? 'unknown',
        cardAId: sub.centerCard.id,
        cardBId: sub.playedCard.id,
        submittedTitle: sub.submittedTitle,
        normalizedTitle: normalizeTitle(sub.submittedTitle),
        dbStatus: sub.validation.status,
        resolution,
        votesAccept: acceptCount,
        votesReject: rejectCount,
        submittedBy: sub.playerName,
      });
    } catch {
      // Logging failure must never break gameplay
    }

    this.pushEvent(
      'manual_resolved',
      `Manual verification for "${sub.submittedTitle}": ${resolution.toUpperCase()} (${acceptCount} accept / ${rejectCount} reject).`
    );

    if (sub.challengedBy) {
      if (resolution === 'accepted') {
        this.applyChallengeOutcome(true, 'manual');
      } else if (resolution === 'rejected') {
        this.applyChallengeOutcome(false, 'manual');
      } else {
        // Inconclusive tie: connection accepted with no penalty
        this.commitValidConnection('unverified');
      }
    } else {
      if (resolution === 'rejected') {
        const submitter = this.findPlayer(sub.playerId);
        if (submitter) {
          submitter.stats.invalidSubmissions += 1;
          submitter.stats.penaltiesReceived += 2;
          this.drawCardsForPlayer(submitter, 2, false);
          this.pushEvent(
            'penalty_drawn',
            `${sub.playerName}'s movie was rejected — drew 2 penalty cards.`,
            { actorId: submitter.id, actorName: submitter.name, penaltyCount: 2 }
          );
        }
        this.advanceTurn(0);
        this.emit();
      } else {
        this.commitValidConnection(resolution === 'accepted' ? 'manual' : 'unverified');
      }
    }
  }

  /**
   * Exact approved challenge penalty mechanics:
   * - Incorrect submission => submitter receives 2 cards from the deck.
   * - Correct submission => every OTHER player receives 1 card from the deck.
   */
  private applyChallengeOutcome(
    submissionIsCorrect: boolean,
    verifiedBy: 'database' | 'manual' = 'database'
  ): void {
    const sub = this.pendingSubmission;
    if (!sub || sub.challengeResolved) return; // Idempotency guard: never apply twice!
    sub.challengeResolved = true;
    this.clearTimer();

    const submitter = this.findPlayer(sub.playerId);
    const challenger = sub.challengedBy ? this.findPlayer(sub.challengedBy) : undefined;

    if (submissionIsCorrect) {
      // EXACT RULE: Every other player receives 1 card from the deck
      const affected: string[] = [];
      for (const pl of this.players) {
        if (pl.id !== sub.playerId) {
          this.drawCardsForPlayer(pl, 1, false);
          pl.stats.penaltiesReceived += 1;
          affected.push(pl.name);
        }
      }
      this.pushEvent(
        'challenge_resolved',
        `Challenge failed — "${sub.submittedTitle}" is valid! Every other player draws 1 card (${affected.join(', ')}).`,
        {
          actorId: sub.playerId,
          actorName: sub.playerName,
          penaltyCount: 1,
        }
      );
      this.commitValidConnection(verifiedBy);
    } else {
      // EXACT RULE: Submitter receives 2 cards from the deck
      if (challenger) challenger.stats.challengesWon += 1;
      if (submitter) {
        submitter.stats.invalidSubmissions += 1;
        submitter.stats.penaltiesReceived += 2;
        this.drawCardsForPlayer(submitter, 2, false);
      }
      this.pushEvent(
        'challenge_resolved',
        `Challenge succeeded — "${sub.submittedTitle}" rejected! ${sub.playerName} draws 2 penalty cards.`,
        {
          actorId: sub.challengedBy ?? undefined,
          actorName: sub.challengedByName ?? undefined,
          targetId: sub.playerId,
          targetName: sub.playerName,
          penaltyCount: 2,
        }
      );
      this.advanceTurn(0);
      this.emit();
    }
  }

  private resolveUnchallengedSubmission(): void {
    const sub = this.pendingSubmission;
    if (!sub || sub.challengeResolved) return;
    sub.challengeResolved = true;
    this.commitValidConnection(
      sub.validation.status === 'VALID_SOURCE_MATCH' ? 'database' : 'unverified'
    );
  }

  private commitValidConnection(verifiedBy: 'database' | 'manual' | 'unverified'): void {
    const sub = this.pendingSubmission;
    if (!sub) return;
    this.clearTimer();

    const submitter = this.findPlayer(sub.playerId);
    if (submitter) {
      const idx = submitter.hand.findIndex((c) => c.id === sub.playedCard.id);
      if (idx !== -1) submitter.hand.splice(idx, 1);
      submitter.stats.cardsPlayed += 1;
      submitter.stats.validSubmissions += 1;
    }

    if (this.centerCard) {
      this.previousCenterCard = this.centerCard;
      this.discardPile.push(this.centerCard);
    }
    this.centerCard = sub.playedCard;
    this.lastPlayedCard = sub.playedCard;

    const displayMovieTitle = sub.validation.movie?.display_title ?? sub.submittedTitle;
    const displayYear = sub.validation.movie?.release_year ?? sub.submittedYear;

    this.lastMovieConnection = {
      title: displayMovieTitle,
      year: displayYear,
      cardAName: sub.centerCard.name,
      cardBName: sub.playedCard.name,
      verifiedBy,
    };

    // Check victory
    if (submitter && submitter.hand.length === 0) {
      this.finishMatch(submitter.id);
      return;
    }

    // Handle Double Take continuation
    if (this.doubleTakeRemaining > 1) {
      this.doubleTakeRemaining -= 1;
      this.pendingSubmission = null;
      this.phase = 'awaiting_move';
      this.pushEvent(
        'double_take_active',
        `${sub.playerName} completed connection 1 of 2 — play your second celebrity card!`,
        { actorId: sub.playerId, actorName: sub.playerName, power: 'double' }
      );
      this.startActiveTurnTimer();
      this.emit();
      return;
    }

    this.advanceTurn(0);
    this.emit();
  }

  private finishMatch(winnerId: string | null): void {
    this.clearTimer();
    if (this.settings.gameLevel === 'xclass') {
      this.activePartyOffer = null;
      this.pendingPrevPlayerId = null;
      this.pendingNextSkipCount = 0;
      if (!this.postMatchPartyOffer) {
        const queuedWinner = winnerId ? this.getXClassState(winnerId)?.partyChallengeQueued : false;
        const queuedPlayer = queuedWinner
          ? this.findPlayer(winnerId!)
          : this.players.find((pl) => this.getXClassState(pl.id)?.partyChallengeQueued);
        if (queuedPlayer) {
          const xs = this.getXClassState(queuedPlayer.id);
          if (xs) xs.partyChallengeQueued = false;
          this.postMatchPartyOffer = this.buildPartyOffer(queuedPlayer, true);
        }
      }
    }
    this.phase = 'finished';
    this.winnerId = winnerId;
    this.matchEndedAt = Date.now();
    this.pendingSubmission = null;
    this.directorsCutOptions = [];
    this.activePlayerId = null;

    const winner = winnerId ? this.findPlayer(winnerId) : undefined;
    this.pushEvent(
      'match_finished',
      winner ? `${winner.name} wins CineWars!` : 'Match concluded.',
      { actorId: winner?.id, actorName: winner?.name }
    );

    // Record match history summary
    try {
      const durationSeconds = this.matchStartedAt
        ? Math.max(1, Math.round((this.matchEndedAt - this.matchStartedAt) / 1000))
        : 0;
      this.movieDb.recordMatchHistory({
        matchId: this.matchId ?? generateId('match'),
        roomCode: this.code,
        winnerName: winner?.name ?? null,
        playerCount: this.players.length,
        durationSeconds,
        totalTurns: this.turnNumber,
        totalChallenges: this.totalChallenges,
        specialCardsPlayed: this.specialCardsPlayed,
      });
    } catch {
      // Non-fatal
    }

    this.emit();
  }

  public requestRematch(playerId: string): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p) return { ok: false, error: 'Player not found.' };
    if (this.phase !== 'finished') return { ok: false, error: 'Match has not finished yet.' };

    this.clearTimer();
    this.phase = 'lobby';
    this.matchId = null;
    this.centerCard = null;
    this.previousCenterCard = null;
    this.lastPlayedCard = null;
    this.lastMovieConnection = null;
    this.pendingSubmission = null;
    this.directorsCutOptions = [];
    this.activePlayerId = null;
    this.winnerId = null;
    this.doubleTakeRemaining = 0;
    this.climaxActiveForNext = false;
    this.direction = 1;
    this.deck = [];
    this.discardPile = [];
    this.lastEffect = null;
    this.activePartyOffer = null;
    this.postMatchPartyOffer = null;
    this.pendingNextSkipCount = 0;
    this.pendingPrevPlayerId = null;
    // Reset match-scoped XClass counters while keeping bounded recentPromptIds across rematches
    this.xclassPlayers.clear();
    this.xclassSeenPromptIds.clear();
    this.xclassHistory = [];

    for (const pl of this.players) {
      pl.hand = [];
      pl.ready = pl.isHost;
    }

    this.pushEvent('rematch_reset', `${p.name} returned the room to the lobby for a rematch.`, {
      actorId: p.id,
      actorName: p.name,
    });
    this.emit();
    return { ok: true };
  }

  /**
   * Produces a STRICTLY privacy-scoped snapshot for one specific player.
   * Opponent hands are NEVER exposed.
   */
  public getSnapshotForPlayer(playerId: string): PublicGameSnapshot {
    const self = this.findPlayer(playerId);
    const rankings = [...this.players]
      .sort((a, b) => a.hand.length - b.hand.length || a.seatIndex - b.seatIndex)
      .map((pl, idx) => ({
        rank: idx + 1,
        playerId: pl.id,
        name: pl.name,
        avatar: pl.avatar,
        cardCount: pl.hand.length,
        stats: pl.stats,
      }));

    const durationSeconds =
      this.matchStartedAt && this.matchEndedAt
        ? Math.max(1, Math.round((this.matchEndedAt - this.matchStartedAt) / 1000))
        : null;

    const now = Date.now();
    return {
      roomCode: this.code,
      stateRevision: this.stateRevision,
      persistence: this.persistenceInfo,
      matchId: this.matchId,
      phase: this.phase,
      settings: this.settings,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        connected: p.connected,
        connectionState: this.computeConnectionState(p, now),
        disconnectedAt: p.disconnectedAt ?? null,
        lastRttMs: p.lastRttMs ?? null,
        ready: p.ready,
        isHost: p.isHost,
        seatIndex: p.seatIndex,
        cardCount: p.hand.length,
        stats: p.stats,
      })),
      selfId: playerId,
      selfHand: self ? self.hand : [],
      centerCard: this.centerCard,
      previousCenterCard: this.previousCenterCard,
      lastPlayedCard: this.lastPlayedCard,
      lastMovieConnection: this.lastMovieConnection,
      deckCount: this.deck.length,
      discardCount: this.discardPile.length,
      activePlayerId: this.activePlayerId,
      direction: this.direction,
      climaxActiveForNext: this.climaxActiveForNext,
      doubleTakeRemaining: this.doubleTakeRemaining,
      deadlineAt: this.deadlineAt,
      serverTime: Date.now(),
      turnDurationMs: this.turnDurationMs,
      pendingSubmission: this.buildPublicPendingSubmission(playerId),
      directorsCutOptions:
        this.phase === 'awaiting_directors_cut' && this.activePlayerId === playerId
          ? this.directorsCutOptions
          : [],
      turnNumber: this.turnNumber,
      matchStartedAt: this.matchStartedAt,
      winnerId: this.winnerId,
      rankings,
      matchDurationSeconds: durationSeconds,
      events: this.events.slice(-40),
      lastEffect: this.lastEffect,
      xclass: this.buildPublicXClassSnapshot(playerId),
    };
  }

  // --- CW-006 XClass Smart Hints & Cinema Party Mode (strictly isolated from Classic) ---

  private getXClassState(playerId: string): InternalXClassPlayerState | undefined {
    return this.xclassPlayers.get(playerId);
  }

  private recordRecentPrompt(id: string, family: string, celebCardId: string | null): void {
    this.xclassSeenPromptIds.add(id);
    if (!this.xclassRecentPromptIds.includes(id)) {
      this.xclassRecentPromptIds.push(id);
      if (this.xclassRecentPromptIds.length > 250) {
        this.xclassRecentPromptIds.shift();
      }
    }
    this.xclassRecentFamilies.push(family);
    if (this.xclassRecentFamilies.length > 5) {
      this.xclassRecentFamilies.shift();
    }
    if (celebCardId) {
      this.xclassRecentCelebrities.push(celebCardId);
      if (this.xclassRecentCelebrities.length > 3) {
        this.xclassRecentCelebrities.shift();
      }
    }
  }

  private pickPartyKind(): XClassChallengeKind {
    const cfg = this.settings.xclass.challengeKind;
    if (cfg === 'truth') return 'truth';
    if (cfg === 'dare') return 'dare';
    return crypto.randomInt(0, 2) === 0 ? 'truth' : 'dare';
  }

  private buildPartyOffer(
    target: PlayerRecord,
    postMatch: boolean,
    overrideIgnoreFilters = false,
    forceKind?: XClassChallengeKind
  ): PartyOfferState {
    const xc = this.settings.xclass;
    const kind = forceKind ?? this.pickPartyKind();
    const useManualPromptPhase = xc.challengeSource === 'manual' && !overrideIgnoreFilters;

    const base: PartyOfferState = {
      id: generateId('party'),
      targetPlayerId: target.id,
      targetPlayerName: target.name,
      state: useManualPromptPhase ? 'awaiting_manual' : 'active',
      settingsRevision: this.xclassSettingsRevision,
      frozenPolicy: xc.confirmationPolicy,
      frozenAllowSkipRestore: xc.restoreOnSkip,
      frozenCountdownSeconds: xc.dareCountdownSeconds,
      challengeId: null,
      kind,
      category: 'manual',
      tone: 'cinema',
      family: 'manual',
      prompt: '',
      celebrityName: null,
      celebrityCardId: null,
      celebrityPortrait: null,
      isManual: useManualPromptPhase,
      exhausted: false,
      suggestedById: null,
      suggestedByName: null,
      regenerationsUsed: 0,
      maxRegenerations: xc.regenerateLimit,
      eligibleVoterIds: [],
      votes: {},
      deadlineAt: null,
      resolution: null,
      restoredKeys: 0,
      postMatch,
    };

    if (useManualPromptPhase) {
      return base;
    }

    if (!this.xclassDb) {
      base.exhausted = true;
      base.prompt = 'No catalog loaded — ask a friend to write a safe party challenge or skip.';
      return base;
    }

    let row = this.xclassDb.selectChallenge({
      kind,
      tones: overrideIgnoreFilters ? [] : xc.tones,
      categories: overrideIgnoreFilters ? [] : xc.categories,
      seenIds: this.xclassSeenPromptIds,
      recentIds: this.xclassRecentPromptIds,
      recentFamilies: this.xclassRecentFamilies,
      recentCelebrities: this.xclassRecentCelebrities,
    });
    if (!row && xc.challengeKind === 'both' && !forceKind) {
      const altKind: XClassChallengeKind = kind === 'truth' ? 'dare' : 'truth';
      row = this.xclassDb.selectChallenge({
        kind: altKind,
        tones: overrideIgnoreFilters ? [] : xc.tones,
        categories: overrideIgnoreFilters ? [] : xc.categories,
        seenIds: this.xclassSeenPromptIds,
        recentIds: this.xclassRecentPromptIds,
        recentFamilies: this.xclassRecentFamilies,
        recentCelebrities: this.xclassRecentCelebrities,
      });
    }

    if (!row) {
      base.exhausted = true;
      base.prompt = 'All unseen challenges matching your current filters have been used.';
      return base;
    }

    // Mark seen immediately (including skipped or regenerated)
    this.recordRecentPrompt(row.id, row.family, row.celebrity_card_id);
    base.challengeId = row.id;
    base.kind = row.kind;
    base.category = row.category;
    base.tone = row.tone;
    base.family = row.family;
    base.prompt = row.prompt;
    base.celebrityName = row.celebrity_name;
    base.celebrityCardId = row.celebrity_card_id;
    base.celebrityPortrait = resolveCelebrityPortrait(row.celebrity_card_id);
    return base;
  }

  private schedulePartyTimer(offer: PartyOfferState, seconds: number): void {
    if (offer.postMatch || seconds <= 0) {
      offer.deadlineAt = null;
      return;
    }
    const ms = seconds * 1000;
    offer.deadlineAt = Date.now() + ms;
    this.scheduleTimeout(ms, () => this.handlePartyTimeout());
  }

  private startPartyIntermission(target: PlayerRecord): void {
    this.clearTimer();
    this.phase = 'party_intermission';
    const offer = this.buildPartyOffer(target, false);
    this.activePartyOffer = offer;
    if (offer.state === 'active' && !offer.exhausted && offer.frozenCountdownSeconds > 0) {
      this.schedulePartyTimer(offer, offer.frozenCountdownSeconds);
    } else if (offer.state === 'awaiting_manual') {
      this.schedulePartyTimer(offer, 45);
    }
    this.pushEvent(
      'xclass_party_started',
      `XClass Party Intermission for ${target.name} (${offer.kind}).`,
      { actorId: target.id, actorName: target.name }
    );
    this.emit();
  }

  public requestHint(
    playerId: string,
    payload: {
      requestId?: unknown;
      hintType?: unknown;
      cardId?: unknown;
      centerCardId?: unknown;
    }
  ): ActionResult & { hint?: PrivateHintResult; charged?: boolean } {
    if (this.settings.gameLevel !== 'xclass') {
      return { ok: false, error: 'Hints are only available in XClass mode.', code: 'CLASSIC_MODE' };
    }
    if (this.phase !== 'awaiting_move' && this.phase !== 'awaiting_movie') {
      return { ok: false, error: 'Hints are only available during your active turn.', code: 'INVALID_PHASE' };
    }
    if (this.activePlayerId !== playerId) {
      return { ok: false, error: 'You can only request hints on your own turn.', code: 'NOT_YOUR_TURN' };
    }
    const player = this.findPlayer(playerId);
    const xs = this.getXClassState(playerId);
    if (!player || !xs) return { ok: false, error: 'Player not found.' };
    if (!this.centerCard) return { ok: false, error: 'No center card active.' };

    // Reject stale center requests (protects against racing transitions)
    if (typeof payload.centerCardId === 'string' && payload.centerCardId !== this.centerCard.id) {
      return { ok: false, error: 'Center card changed — hint request expired. No key charged.', code: 'STALE_TURN' };
    }

    const requestId =
      typeof payload.requestId === 'string' && payload.requestId.trim().length > 0
        ? payload.requestId.trim().slice(0, 64)
        : generateId('hr');

    // Idempotent duplicate request check — never double-charges!
    const existing = xs.seenHintRequestIds.get(requestId);
    if (existing) {
      return { ok: true, hint: existing, charged: false };
    }

    const hintType = payload.hintType as XClassHintType;
    if (!['year', 'genre', 'masked_title', 'connection'].includes(hintType)) {
      return { ok: false, error: 'Invalid hint type.' };
    }
    if (!this.settings.xclass.allowedHintTypes.includes(hintType)) {
      return { ok: false, error: 'This hint type is disabled by the host.' };
    }
    if (xs.keysRemaining <= 0) {
      return { ok: false, error: 'No hint keys remaining.', code: 'NO_KEYS' };
    }

    // Connection hint: highlight ONE owned celebrity card with verified eligible credit (no opponent info!)
    if (hintType === 'connection') {
      const eligibleIds = new Set(this.movieDb.getPlayableCardIdsFor(this.centerCard.id));
      const owned = player.hand.filter((c) => c.type === 'celebrity' && eligibleIds.has(c.id));
      if (owned.length === 0) {
        const noData: PrivateHintResult = {
          id: generateId('hint'),
          requestId,
          hintType,
          targetCardId: this.centerCard.id,
          targetCardName: this.centerCard.name,
          centerCardId: this.centerCard.id,
          message: 'No verified eligible connection found in your hand. No key charged.',
          charged: false,
          timestamp: Date.now(),
        };
        xs.seenHintRequestIds.set(requestId, noData);
        return { ok: true, hint: noData, charged: false };
      }
      const chosen = owned[crypto.randomInt(0, owned.length)];
      xs.keysRemaining -= 1;
      if (xs.keysRemaining === 0) xs.partyChallengeQueued = true;
      const hint: PrivateHintResult = {
        id: generateId('hint'),
        requestId,
        hintType,
        targetCardId: chosen.id,
        targetCardName: chosen.name,
        centerCardId: this.centerCard.id,
        suggestedCardId: chosen.id,
        suggestedCardName: chosen.name,
        message: `${chosen.name} has a verified eligible connection with ${this.centerCard.name}.`,
        charged: true,
        timestamp: Date.now(),
      };
      xs.seenHintRequestIds.set(requestId, hint);
      xs.privateHints = [hint, ...xs.privateHints].slice(0, 12);
      this.pushEvent('xclass_hint_used', `${player.name} used a private hint key.`, {
        actorId: player.id,
        actorName: player.name,
      });
      this.emit();
      return { ok: true, hint, charged: true };
    }

    // Card-targeted hints (year / genre / masked_title)
    const targetCardId =
      this.phase === 'awaiting_movie' && this.pendingSubmission
        ? this.pendingSubmission.playedCard.id
        : typeof payload.cardId === 'string'
          ? payload.cardId
          : '';
    const targetCard = player.hand.find((c) => c.id === targetCardId && c.type === 'celebrity');
    if (!targetCard) {
      return { ok: false, error: 'Select a celebrity card in your hand to request this hint.', code: 'INVALID_CARD' };
    }

    // Honest missing-data handling: Movie DB V2 has no verified genre column -> NEVER charge or guess!
    if (hintType === 'genre') {
      const noGenre: PrivateHintResult = {
        id: generateId('hint'),
        requestId,
        hintType,
        targetCardId: targetCard.id,
        targetCardName: targetCard.name,
        centerCardId: this.centerCard.id,
        message: 'Verified genre data is not available for this database. No key charged.',
        charged: false,
        timestamp: Date.now(),
      };
      xs.seenHintRequestIds.set(requestId, noGenre);
      return { ok: true, hint: noGenre, charged: false };
    }

    // Reuse existing session bound to same (centerCardId, targetCardId) so progressive clues stay on ONE movie
    let session = xs.hintSession;
    if (!session || session.centerCardId !== this.centerCard.id || session.targetCardId !== targetCard.id) {
      const shared = this.movieDb.getEligibleSharedMoviesForHint(this.centerCard.id, targetCard.id);
      if (shared.length === 0) {
        const none: PrivateHintResult = {
          id: generateId('hint'),
          requestId,
          hintType,
          targetCardId: targetCard.id,
          targetCardName: targetCard.name,
          centerCardId: this.centerCard.id,
          message: 'No verified eligible SQL movie found for this pair. No key charged.',
          charged: false,
          timestamp: Date.now(),
        };
        xs.seenHintRequestIds.set(requestId, none);
        return { ok: true, hint: none, charged: false };
      }
      const picked = shared[crypto.randomInt(0, shared.length)];
      session = {
        centerCardId: this.centerCard.id,
        targetCardId: targetCard.id,
        movieId: picked.movie_id,
        year: picked.release_year,
        maskedTitle: maskMovieTitle(picked.display_title),
        revealedTypes: new Set(),
      };
      xs.hintSession = session;
    }

    // Re-requesting an already revealed clue on the same movie session does not double-charge!
    if (session.revealedTypes.has(hintType)) {
      const cached: PrivateHintResult = {
        id: generateId('hint'),
        requestId,
        hintType,
        targetCardId: targetCard.id,
        targetCardName: targetCard.name,
        centerCardId: this.centerCard.id,
        ...(hintType === 'year' ? { year: session.year } : { maskedTitle: session.maskedTitle }),
        message:
          hintType === 'year'
            ? `Release year (already revealed): ${session.year}`
            : `Masked title (already revealed): ${session.maskedTitle}`,
        charged: false,
        timestamp: Date.now(),
      };
      xs.seenHintRequestIds.set(requestId, cached);
      return { ok: true, hint: cached, charged: false };
    }

    // Atomic single-key deduction; turn deadlineAt is preserved verbatim!
    xs.keysRemaining -= 1;
    session.revealedTypes.add(hintType);
    if (xs.keysRemaining === 0) xs.partyChallengeQueued = true;

    const hint: PrivateHintResult = {
      id: generateId('hint'),
      requestId,
      hintType,
      targetCardId: targetCard.id,
      targetCardName: targetCard.name,
      centerCardId: this.centerCard.id,
      ...(hintType === 'year' ? { year: session.year } : { maskedTitle: session.maskedTitle }),
      message:
        hintType === 'year'
          ? `Verified release year for a connecting film: ${session.year}`
          : `Masked connecting title: ${session.maskedTitle}`,
      charged: true,
      timestamp: Date.now(),
    };
    xs.seenHintRequestIds.set(requestId, hint);
    xs.privateHints = [hint, ...xs.privateHints].slice(0, 12);
    this.pushEvent('xclass_hint_used', `${player.name} used a private hint key.`, {
      actorId: player.id,
      actorName: player.name,
    });
    this.emit();
    return { ok: true, hint, charged: true };
  }

  private getActiveOrPostMatchOffer(): PartyOfferState | null {
    if (this.phase === 'party_intermission' && this.activePartyOffer) return this.activePartyOffer;
    if (this.phase === 'finished' && this.postMatchPartyOffer) return this.postMatchPartyOffer;
    return null;
  }

  public submitManualPartyPrompt(
    playerId: string,
    rawPrompt: unknown,
    rawKind?: unknown
  ): ActionResult {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || (offer.state !== 'awaiting_manual' && !offer.exhausted)) {
      return { ok: false, error: 'Not waiting for a manual party prompt.' };
    }
    const p = this.findPlayer(playerId);
    if (!p) return { ok: false, error: 'Player not found.' };
    if (p.id === offer.targetPlayerId && !offer.exhausted) {
      return { ok: false, error: 'Another player should suggest the challenge prompt.' };
    }
    const clean = sanitizeManualPrompt(rawPrompt);
    if (!clean.ok) return { ok: false, error: clean.error };

    offer.kind = rawKind === 'truth' ? 'truth' : rawKind === 'dare' ? 'dare' : offer.kind;
    offer.category = 'manual';
    offer.tone = 'cinema';
    offer.family = 'manual';
    offer.challengeId = null;
    offer.celebrityName = null;
    offer.celebrityCardId = null;
    offer.celebrityPortrait = null;
    offer.prompt = clean.value;
    offer.isManual = true;
    offer.exhausted = false;
    offer.suggestedById = p.id;
    offer.suggestedByName = p.name;
    offer.state = 'awaiting_manual_accept';
    if (!offer.postMatch) this.schedulePartyTimer(offer, 30);
    this.emit();
    return { ok: true };
  }

  public respondManualPartyOffer(playerId: string, accept: boolean): ActionResult {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || offer.state !== 'awaiting_manual_accept') {
      return { ok: false, error: 'No manual challenge awaiting approval.' };
    }
    if (playerId !== offer.targetPlayerId) {
      return { ok: false, error: 'Only the target player can accept or decline this prompt.' };
    }
    if (!accept) {
      return this.skipPartyOffer(playerId);
    }
    offer.state = 'active';
    if (offer.frozenCountdownSeconds > 0 && !offer.postMatch) {
      this.schedulePartyTimer(offer, offer.frozenCountdownSeconds);
    } else if (!offer.postMatch) {
      this.clearTimer();
      offer.deadlineAt = null;
    }
    this.emit();
    return { ok: true };
  }

  public regeneratePartyOffer(playerId: string): ActionResult {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || (offer.state !== 'active' && !offer.exhausted)) {
      return { ok: false, error: 'Cannot regenerate right now.' };
    }
    if (playerId !== offer.targetPlayerId) {
      return { ok: false, error: 'Only the target player can regenerate.' };
    }
    if (offer.regenerationsUsed >= offer.maxRegenerations) {
      return { ok: false, error: 'No regenerations left for this challenge.' };
    }
    const target = this.findPlayer(offer.targetPlayerId);
    if (!target) return { ok: false, error: 'Player not found.' };

    const next = this.buildPartyOffer(target, offer.postMatch);
    next.regenerationsUsed = offer.regenerationsUsed + 1;
    next.maxRegenerations = offer.maxRegenerations;
    next.settingsRevision = offer.settingsRevision;
    next.frozenPolicy = offer.frozenPolicy;
    next.frozenAllowSkipRestore = offer.frozenAllowSkipRestore;
    next.frozenCountdownSeconds = offer.frozenCountdownSeconds;

    if (offer.postMatch) {
      this.postMatchPartyOffer = next;
    } else {
      this.activePartyOffer = next;
      if (next.state === 'active' && !next.exhausted && next.frozenCountdownSeconds > 0) {
        this.schedulePartyTimer(next, next.frozenCountdownSeconds);
      }
    }
    this.emit();
    return { ok: true };
  }

  public expandPartyFilters(playerId: string): ActionResult {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || !offer.exhausted) {
      return { ok: false, error: 'Current filters are not exhausted.' };
    }
    if (playerId !== offer.targetPlayerId) {
      const p = this.findPlayer(playerId);
      if (!p?.isHost) return { ok: false, error: 'Only the target player or host can expand filters.' };
    }
    const target = this.findPlayer(offer.targetPlayerId);
    if (!target) return { ok: false, error: 'Player not found.' };

    const next = this.buildPartyOffer(target, offer.postMatch, true);
    next.regenerationsUsed = offer.regenerationsUsed;
    next.maxRegenerations = offer.maxRegenerations;
    next.settingsRevision = offer.settingsRevision;
    next.frozenPolicy = offer.frozenPolicy;
    next.frozenAllowSkipRestore = offer.frozenAllowSkipRestore;
    next.frozenCountdownSeconds = offer.frozenCountdownSeconds;

    if (offer.postMatch) {
      this.postMatchPartyOffer = next;
    } else {
      this.activePartyOffer = next;
      if (next.state === 'active' && !next.exhausted && next.frozenCountdownSeconds > 0) {
        this.schedulePartyTimer(next, next.frozenCountdownSeconds);
      }
    }
    this.emit();
    return { ok: true };
  }

  public markPartyDone(playerId: string): ActionResult {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || offer.state !== 'active' || offer.exhausted) {
      return { ok: false, error: 'No active challenge to complete.' };
    }
    if (playerId !== offer.targetPlayerId) {
      return { ok: false, error: 'Only the target player can mark the challenge Done.' };
    }
    if (offer.frozenPolicy === 'self') {
      this.resolvePartyOffer('confirmed', true);
      return { ok: true };
    }

    // Freeze eligible connected voters at offer completion request time!
    const others = this.players.filter((p) => p.id !== offer.targetPlayerId && p.connected);
    let voters: string[];
    if (offer.frozenPolicy === 'host') {
      const host = others.find((p) => p.isHost);
      voters = host ? [host.id] : [];
    } else {
      voters = others.map((p) => p.id);
    }

    offer.eligibleVoterIds = voters;
    offer.votes = {};
    offer.state = 'confirming';

    if (voters.length === 0) {
      this.resolvePartyOffer('inconclusive', false);
      return { ok: true };
    }

    if (!offer.postMatch) {
      this.schedulePartyTimer(offer, 20); // Proposed 20s confirmation deadline
    } else {
      offer.deadlineAt = Date.now() + 20_000;
    }
    this.emit();
    return { ok: true };
  }

  public castPartyVote(playerId: string, vote: 'confirm' | 'dispute'): ActionResult {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || offer.state !== 'confirming') {
      return { ok: false, error: 'Confirmation voting is not open.' };
    }
    if (vote !== 'confirm' && vote !== 'dispute') {
      return { ok: false, error: 'Invalid vote.' };
    }
    if (!offer.eligibleVoterIds.includes(playerId)) {
      return { ok: false, error: 'You are not eligible to vote on this challenge.' };
    }
    // Idempotent duplicate vote guard
    if (offer.votes[playerId] !== undefined) {
      return { ok: true };
    }
    offer.votes[playerId] = vote;
    this.tryResolvePartyVotesIfDecided(false);
    return { ok: true };
  }

  public skipPartyOffer(playerId: string): ActionResult {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || offer.state === 'resolved') {
      return { ok: false, error: 'No active challenge to skip.' };
    }
    if (playerId !== offer.targetPlayerId) {
      return { ok: false, error: 'Only the target player can skip their challenge.' };
    }
    // Never let a player dodge a pending confirmation dispute via restoreOnSkip
    const allowSkipRestore = offer.state === 'confirming' ? false : offer.frozenAllowSkipRestore;
    this.resolvePartyOffer('skipped', allowSkipRestore);
    return { ok: true };
  }

  private tryResolvePartyVotesIfDecided(forceFinalize: boolean): void {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || offer.state !== 'confirming') return;
    const outcome = evaluatePartyVotes(
      offer.eligibleVoterIds,
      offer.votes,
      offer.frozenPolicy,
      forceFinalize
    );
    if (outcome === null) {
      this.emit();
      return;
    }
    this.resolvePartyOffer(outcome, outcome === 'confirmed');
  }

  private handlePartyTimeout(): void {
    const offer = this.activePartyOffer;
    if (!offer || offer.state === 'resolved') return;
    if (offer.state === 'confirming') {
      this.tryResolvePartyVotesIfDecided(true);
    } else {
      this.resolvePartyOffer('timeout', false);
    }
  }

  private resolvePartyOffer(
    resolution: 'confirmed' | 'skipped' | 'disputed' | 'inconclusive' | 'timeout',
    allowRestore: boolean
  ): void {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || offer.state === 'resolved') return;
    if (!offer.postMatch) this.clearTimer();
    offer.state = 'resolved';
    offer.resolution = resolution;
    offer.deadlineAt = null;

    // Exact-once key restoration check (capped by maxRestores + cooldownTurnsLeft; postMatch never alters match!)
    let restoredKeys = 0;
    const xs = this.getXClassState(offer.targetPlayerId);
    if (!offer.postMatch && allowRestore) {
      if (xs && canRestoreKeys(xs, this.settings.xclass)) {
        xs.keysRemaining = this.settings.xclass.hintKeysPerPlayer;
        xs.restoresUsed += 1;
        xs.cooldownTurnsLeft = this.settings.xclass.restoreCooldownTurns;
        restoredKeys = xs.keysRemaining;
        this.pushEvent(
          'xclass_keys_restored',
          `${offer.targetPlayerName} restored ${restoredKeys} hint keys.`,
          { actorId: offer.targetPlayerId, actorName: offer.targetPlayerName }
        );
      }
    }
    // If no restoration happened on this completed turn, advance existing cooldown by 1 own turn
    if (!offer.postMatch && restoredKeys === 0 && xs && xs.cooldownTurnsLeft > 0) {
      xs.cooldownTurnsLeft -= 1;
    }
    offer.restoredKeys = restoredKeys;

    // Privacy-safe history ONLY: ID, kind, category, result, participant, revision, timestamp (ZERO answers/manual text!)
    this.xclassHistory.push({
      id: generateId('xh'),
      promptId: offer.challengeId ?? 'manual',
      kind: offer.kind,
      category: offer.category,
      isManual: offer.isManual,
      result: resolution,
      participantId: offer.targetPlayerId,
      settingsRevision: offer.settingsRevision,
      timestamp: Date.now(),
    });
    if (this.xclassHistory.length > 60) {
      this.xclassHistory.shift();
    }

    // Clear transient manual prompt text immediately after resolution!
    if (offer.isManual) {
      offer.prompt = '';
      offer.suggestedById = null;
      offer.suggestedByName = null;
    }

    this.pushEvent(
      'xclass_party_resolved',
      `Party ${offer.kind} ${resolution}${restoredKeys > 0 ? ` · +${restoredKeys} keys` : ''}.`,
      { actorId: offer.targetPlayerId, actorName: offer.targetPlayerName }
    );

    if (offer.postMatch) {
      this.postMatchPartyOffer = null;
      this.emit();
      return;
    }

    const fromId = this.pendingPrevPlayerId;
    const skipCount = this.pendingNextSkipCount;
    this.activePartyOffer = null;
    this.pendingPrevPlayerId = null;
    this.pendingNextSkipCount = 0;

    this.continueTurnAfterIntermission(fromId, skipCount);
    this.emit();
  }

  private buildPublicXClassSnapshot(playerId: string): PublicGameSnapshot['xclass'] {
    if (this.settings.gameLevel !== 'xclass') return null;
    const players: Record<string, PublicXClassPlayerState> = {};
    for (const pl of this.players) {
      const xs = this.getXClassState(pl.id);
      players[pl.id] = {
        keysRemaining: xs?.keysRemaining ?? 0,
        restoresUsed: xs?.restoresUsed ?? 0,
        cooldownTurnsLeft: xs?.cooldownTurnsLeft ?? 0,
        partyChallengeQueued: xs?.partyChallengeQueued ?? false,
      };
    }
    const selfState = this.getXClassState(playerId);
    return {
      settingsRevision: this.xclassSettingsRevision,
      self: players[playerId] ?? {
        keysRemaining: 0,
        restoresUsed: 0,
        cooldownTurnsLeft: 0,
        partyChallengeQueued: false,
      },
      players,
      privateHints: selfState ? [...selfState.privateHints] : [],
      activePartyOffer: this.activePartyOffer
        ? { ...this.activePartyOffer, votes: { ...this.activePartyOffer.votes }, eligibleVoterIds: [...this.activePartyOffer.eligibleVoterIds] }
        : null,
      postMatchPartyOffer: this.postMatchPartyOffer
        ? { ...this.postMatchPartyOffer, votes: { ...this.postMatchPartyOffer.votes }, eligibleVoterIds: [...this.postMatchPartyOffer.eligibleVoterIds] }
        : null,
      history: [...this.xclassHistory],
    };
  }

  /**
   * Privacy-scoped pendingSubmission view:
   * - Before the player finalizes a submission (awaiting_movie / awaiting_title_confirm),
   *   opponents do NOT see the reserved card identity or typo suggestion answers.
   * - Strips internal source_url metadata from client snapshots.
   */
  public toPersistedState(): PersistedRoomState {
    const xclassPlayers: Array<[string, PersistedXClassPlayerState]> = [];
    for (const [id, st] of this.xclassPlayers.entries()) {
      xclassPlayers.push([
        id,
        {
          keysRemaining: st.keysRemaining,
          restoresUsed: st.restoresUsed,
          cooldownTurnsLeft: st.cooldownTurnsLeft,
          partyChallengeQueued: st.partyChallengeQueued,
          hintSession: st.hintSession
            ? {
                centerCardId: st.hintSession.centerCardId,
                targetCardId: st.hintSession.targetCardId,
                movieId: st.hintSession.movieId,
                year: st.hintSession.year,
                maskedTitle: st.hintSession.maskedTitle,
                revealedTypes: [...st.hintSession.revealedTypes],
              }
            : null,
          seenHintRequestIds: [...st.seenHintRequestIds.entries()],
          privateHints: [...st.privateHints],
        },
      ]);
    }

    return {
      code: this.code,
      createdAt: this.createdAt,
      lastActivityAt: this.lastActivityAt,
      stateRevision: this.stateRevision,
      settings: this.settings,
      matchId: this.matchId,
      phase: this.phase,
      players: this.players.map(({ socketId: _s, ...rest }) => rest),
      deck: this.deck,
      discardPile: this.discardPile,
      centerCard: this.centerCard,
      previousCenterCard: this.previousCenterCard,
      lastPlayedCard: this.lastPlayedCard,
      lastMovieConnection: this.lastMovieConnection,
      activePlayerId: this.activePlayerId,
      direction: this.direction,
      climaxActiveForNext: this.climaxActiveForNext,
      doubleTakeRemaining: this.doubleTakeRemaining,
      deadlineAt: this.deadlineAt,
      turnDurationMs: this.turnDurationMs,
      pendingSubmission: this.pendingSubmission,
      directorsCutOptions: this.directorsCutOptions,
      turnNumber: this.turnNumber,
      totalChallenges: this.totalChallenges,
      specialCardsPlayed: this.specialCardsPlayed,
      matchStartedAt: this.matchStartedAt,
      matchEndedAt: this.matchEndedAt,
      winnerId: this.winnerId,
      eventSeq: this.eventSeq,
      events: this.events.slice(-80),
      lastEffect: this.lastEffect,
      processedActions: this.processedActions.slice(-140),
      xclassSettingsRevision: this.xclassSettingsRevision,
      xclassPlayers,
      xclassSeenPromptIds: [...this.xclassSeenPromptIds],
      xclassRecentPromptIds: [...this.xclassRecentPromptIds],
      xclassRecentFamilies: [...this.xclassRecentFamilies],
      xclassRecentCelebrities: [...this.xclassRecentCelebrities],
      xclassHistory: [...this.xclassHistory],
      activePartyOffer: this.activePartyOffer,
      postMatchPartyOffer: this.postMatchPartyOffer,
      pendingNextSkipCount: this.pendingNextSkipCount,
      pendingPrevPlayerId: this.pendingPrevPlayerId,
    };
  }

  public static fromPersistedState(
    state: PersistedRoomState,
    movieDb: MovieDatabase,
    onChange: SnapshotCallback,
    xclassDb?: XClassDatabase,
    opts?: { disableLocalTimers?: boolean; persistenceInfo?: PublicGameSnapshot['persistence'] }
  ): GameRoom {
    const room = new GameRoom(state.code, state.settings, movieDb, onChange, xclassDb);
    room.events = [];
    (room as unknown as { createdAt: number }).createdAt = state.createdAt;
    room.lastActivityAt = state.lastActivityAt;
    room.stateRevision = state.stateRevision;
    room.settings = room.normalizeSettings(state.settings);
    room.matchId = state.matchId;
    room.phase = state.phase;
    room.players = state.players.map((p) => ({ ...p, socketId: null }));
    room.deck = state.deck;
    room.discardPile = state.discardPile;
    room.centerCard = state.centerCard;
    room.previousCenterCard = state.previousCenterCard;
    room.lastPlayedCard = state.lastPlayedCard;
    room.lastMovieConnection = state.lastMovieConnection;
    room.activePlayerId = state.activePlayerId;
    room.direction = state.direction;
    room.climaxActiveForNext = state.climaxActiveForNext;
    room.doubleTakeRemaining = state.doubleTakeRemaining;
    room.deadlineAt = state.deadlineAt;
    room.turnDurationMs = state.turnDurationMs;
    room.pendingSubmission = state.pendingSubmission;
    room.directorsCutOptions = state.directorsCutOptions;
    room.turnNumber = state.turnNumber;
    room.totalChallenges = state.totalChallenges;
    room.specialCardsPlayed = state.specialCardsPlayed;
    room.matchStartedAt = state.matchStartedAt;
    room.matchEndedAt = state.matchEndedAt;
    room.winnerId = state.winnerId;
    room.eventSeq = state.eventSeq;
    room.events = state.events;
    room.lastEffect = state.lastEffect;
    room.processedActions = state.processedActions ?? [];
    room.xclassSettingsRevision = state.xclassSettingsRevision ?? 1;
    room.xclassPlayers = new Map(
      (state.xclassPlayers ?? []).map(([id, st]) => [
        id,
        {
          keysRemaining: st.keysRemaining,
          restoresUsed: st.restoresUsed,
          cooldownTurnsLeft: st.cooldownTurnsLeft,
          partyChallengeQueued: st.partyChallengeQueued,
          hintSession: st.hintSession
            ? {
                centerCardId: st.hintSession.centerCardId,
                targetCardId: st.hintSession.targetCardId,
                movieId: st.hintSession.movieId,
                year: st.hintSession.year,
                maskedTitle: st.hintSession.maskedTitle,
                revealedTypes: new Set(st.hintSession.revealedTypes),
              }
            : null,
          seenHintRequestIds: new Map(st.seenHintRequestIds ?? []),
          privateHints: st.privateHints ?? [],
        },
      ])
    );
    room.xclassSeenPromptIds = new Set(state.xclassSeenPromptIds ?? []);
    room.xclassRecentPromptIds = state.xclassRecentPromptIds ?? [];
    room.xclassRecentFamilies = state.xclassRecentFamilies ?? [];
    room.xclassRecentCelebrities = state.xclassRecentCelebrities ?? [];
    room.xclassHistory = state.xclassHistory ?? [];
    room.activePartyOffer = state.activePartyOffer ?? null;
    room.postMatchPartyOffer = state.postMatchPartyOffer ?? null;
    room.pendingNextSkipCount = state.pendingNextSkipCount ?? 0;
    room.pendingPrevPlayerId = state.pendingPrevPlayerId ?? null;
    room.disableLocalTimers = Boolean(opts?.disableLocalTimers);
    if (opts?.persistenceInfo) room.persistenceInfo = opts.persistenceInfo;
    if (!room.disableLocalTimers && room.deadlineAt !== null) room.armTimerFromDeadline();
    return room;
  }

  private buildPublicPendingSubmission(playerId: string): PendingSubmission | null {
    const sub = this.pendingSubmission;
    if (!sub) return null;
    const isOwner = sub.playerId === playerId;
    if (
      !isOwner &&
      (this.phase === 'awaiting_movie' || this.phase === 'awaiting_title_confirm')
    ) {
      return null;
    }
    const safeMovie = sub.validation.movie
      ? {
          movie_id: sub.validation.movie.movie_id,
          display_title: sub.validation.movie.display_title,
          release_year: sub.validation.movie.release_year,
          eligibility: sub.validation.movie.eligibility,
          matched_people: sub.validation.movie.matched_people,
        }
      : undefined;
    const safeMovies = isOwner
      ? sub.validation.movies?.map((m) => ({
          movie_id: m.movie_id,
          display_title: m.display_title,
          release_year: m.release_year,
          eligibility: m.eligibility,
          matched_people: m.matched_people,
        }))
      : undefined;
    return {
      ...sub,
      validation: {
        status: sub.validation.status,
        reason: sub.validation.reason,
        ...(safeMovie ? { movie: safeMovie } : {}),
        ...(safeMovies ? { movies: safeMovies } : {}),
        ...(isOwner && sub.validation.suggestions
          ? { suggestions: sub.validation.suggestions }
          : {}),
      },
      votes: { ...sub.votes },
    };
  }
}

// Type guard extension for optional movieDisplayTitle internal usage
declare module '../types.js' {
  interface PendingSubmission {
    movieDisplayTitle?: string;
  }
}
