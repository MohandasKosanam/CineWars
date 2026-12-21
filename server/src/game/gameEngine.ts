import crypto from 'node:crypto';
import type { MovieDatabase } from '../db/movieDb.js';
import type { XClassDatabase } from '../db/xclassDb.js';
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
  buildMatchDeck,
  computeDeckPreview,
  normalizeCustomDeckConfig,
  normalizeDifficultyPreset,
  normalizeIndustryMode,
  normalizeSpecialFrequency,
} from './difficultyTiers.js';
import {
  DEFAULT_XCLASS_SETTINGS,
  type ActionResult,
  type CardDefinition,
  type ConnectionState,
  type CustomXClassPrompt,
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
  type XClassTone,
} from '../types.js';
import { CONFIG } from '../config.js';

export type SnapshotCallback = (room: GameRoom) => void;

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  maxPlayers: 6,
  startingHandSize: 7,
  turnTimerSeconds: 45,
  difficulty: 'normal',
  industryMode: 'telugu_tamil',
  specialFrequency: 'standard',
  shuffleCooldownSeconds: 30,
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
  private initialDeckSize = 175;
  private centerCard: CardDefinition | null = null;
  private previousCenterCard: CardDefinition | null = null;
  private lastPlayedCard: CardDefinition | null = null;
  private lastMovieConnection: PublicGameSnapshot['lastMovieConnection'] = null;

  private lastShuffleAt: number | null = null;
  private lastShuffleEventId: string | null = null;
  private lastShuffleScope: 'pre_match' | 'redeal' | 'draw_pile' | null = null;
  private firstTurnEventId: string | null = null;
  private firstTurnPlayerId: string | null = null;
  private firstTurnSeatIndex: number | null = null;
  private preMatchShuffleCount = 0;
  private deadlockNotice: PublicGameSnapshot['deadlockNotice'] = null;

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
  private xclassCustomPrompts: CustomXClassPrompt[] = [];
  private xclassPostponedOffers = new Map<string, PartyOfferState>();
  private xclassRetryQueuedPlayerIds = new Set<string>();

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

    // CW-009: Deck-based difficulty is decoupled from turn timer!
    const turnTimerSeconds =
      input?.turnTimerSeconds && allowedTimers.includes(input.turnTimerSeconds)
        ? input.turnTimerSeconds
        : DEFAULT_ROOM_SETTINGS.turnTimerSeconds;
    const difficulty: DifficultyPreset =
      input?.difficulty !== undefined
        ? normalizeDifficultyPreset(input.difficulty)
        : DEFAULT_ROOM_SETTINGS.difficulty;

    const industryMode = normalizeIndustryMode(input?.industryMode);
    const specialFrequency = normalizeSpecialFrequency(input?.specialFrequency);
    const customDeck = input?.customDeck ? normalizeCustomDeckConfig(input.customDeck) : undefined;
    const shuffleCooldownSeconds =
      typeof input?.shuffleCooldownSeconds === 'number' &&
      Number.isInteger(input.shuffleCooldownSeconds) &&
      input.shuffleCooldownSeconds >= 5 &&
      input.shuffleCooldownSeconds <= 180
        ? input.shuffleCooldownSeconds
        : DEFAULT_ROOM_SETTINGS.shuffleCooldownSeconds;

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
      industryMode,
      specialFrequency,
      ...(customDeck ? { customDeck } : {}),
      shuffleCooldownSeconds,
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
    if (this.phase !== 'lobby') {
      return { ok: false, error: 'Deck and room settings are locked after the match starts.', code: 'SETTINGS_LOCKED' };
    }
    const patch = rawSettings ?? {};
    const merged: Partial<RoomSettings> = {
      ...this.settings,
      ...patch,
      ...(patch.customDeck !== undefined
        ? { customDeck: patch.customDeck }
        : patch.difficulty && patch.difficulty !== 'custom'
          ? { customDeck: undefined }
          : {}),
    };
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

  public resetSettingsToDefaults(playerId: string): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p || !p.isHost) return { ok: false, error: 'Only the host can reset settings.' };
    if (this.phase !== 'lobby') return { ok: false, error: 'Settings are locked after the match starts.' };
    this.settings = this.normalizeSettings({
      ...DEFAULT_ROOM_SETTINGS,
      maxPlayers: Math.max(2, this.players.length, DEFAULT_ROOM_SETTINGS.maxPlayers),
      gameLevel: this.settings.gameLevel,
    });
    if (this.settings.gameLevel === 'xclass') this.xclassSettingsRevision += 1;
    this.emit();
    return { ok: true };
  }

  /**
   * CW-009 Host-only Pre-Match Shuffle (records synchronized shuffle event & animation token).
   */
  public shufflePreMatch(playerId: string): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p || !p.isHost) return { ok: false, error: 'Only the host can shuffle the deck.', code: 'FORBIDDEN' };
    if (this.phase !== 'lobby') return { ok: false, error: 'Use Draw-Pile Shuffle during a match.' };
    this.preMatchShuffleCount += 1;
    const ev = this.pushEvent('deck_shuffled', `${p.name} shuffled the match deck.`, {
      actorId: p.id,
      actorName: p.name,
    });
    this.lastShuffleAt = Date.now();
    this.lastShuffleEventId = ev.id;
    this.lastShuffleScope = 'pre_match';
    this.emit();
    return { ok: true };
  }

  /**
   * CW-009 Host-only Pre-Match Shuffle & Redeal (re-shuffles and resets non-host ready marks cleanly).
   */
  public shuffleRedealPreMatch(playerId: string): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p || !p.isHost) return { ok: false, error: 'Only the host can shuffle and redeal.', code: 'FORBIDDEN' };
    if (this.phase !== 'lobby') return { ok: false, error: 'Shuffle and redeal is only available before the match starts.' };
    this.preMatchShuffleCount += 1;
    for (const pl of this.players) {
      pl.hand = [];
    }
    const ev = this.pushEvent('deck_redeal', `${p.name} shuffled and prepared a fresh deal.`, {
      actorId: p.id,
      actorName: p.name,
    });
    this.lastShuffleAt = Date.now();
    this.lastShuffleEventId = ev.id;
    this.lastShuffleScope = 'redeal';
    this.emit();
    return { ok: true };
  }

  /**
   * CW-009 Host-only In-Match Draw Pile Shuffle:
   * - Shuffles `this.deck` ONLY!
   * - NEVER alters player hands, center card, discard pile, active turn, or match progress.
   * - Enforces configurable cooldown (default 30s).
   */
  public shuffleDrawPile(playerId: string): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p || !p.isHost) return { ok: false, error: 'Only the host can shuffle the draw pile.', code: 'FORBIDDEN' };
    if (this.phase === 'lobby' || this.phase === 'finished') {
      return { ok: false, error: 'No active draw pile to shuffle right now.' };
    }
    if (this.deck.length < 2) {
      return { ok: false, error: 'Draw pile needs at least 2 cards to shuffle.' };
    }
    const cooldownMs = this.settings.shuffleCooldownSeconds * 1000;
    const now = Date.now();
    if (this.lastShuffleScope === 'draw_pile' && this.lastShuffleAt !== null && now - this.lastShuffleAt < cooldownMs) {
      const waitSec = Math.ceil((cooldownMs - (now - this.lastShuffleAt)) / 1000);
      return { ok: false, error: `Shuffle cooldown active — wait ${waitSec}s.`, code: 'SHUFFLE_COOLDOWN' };
    }
    this.deck = secureShuffle(this.deck);
    const ev = this.pushEvent('deck_shuffled', `${p.name} shuffled the remaining draw pile (${this.deck.length} cards).`, {
      actorId: p.id,
      actorName: p.name,
    });
    this.lastShuffleAt = now;
    this.lastShuffleEventId = ev.id;
    this.lastShuffleScope = 'draw_pile';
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
    this.deadlockNotice = null;
    this.discardPile = [];

    // CW-009: Build adaptive match deck from configured difficulty tier, industry, special frequency & custom deck
    const preview = computeDeckPreview(this.settings, this.movieDb, { playerCount: this.players.length });
    if (!preview.valid) {
      return { ok: false, error: preview.errors[0] ?? 'Invalid deck configuration.', code: 'INVALID_DECK' };
    }
    const fullDeck = secureShuffle(buildMatchDeck(this.settings));
    this.initialDeckSize = fullDeck.length;

    // Pick balanced opening center celebrity (preferring verified in-deck connectivity >= tier threshold)
    const deckCelebSet = new Set(fullDeck.filter((c) => c.type === 'celebrity').map((c) => c.id));
    const minOpeningDegree =
      this.settings.difficulty === 'easy' ? 8 : this.settings.difficulty === 'moderate' ? 5 : 2;
    const celebCandidates = fullDeck
      .map((card, idx) => ({ card, idx }))
      .filter(({ card }) => card.type === 'celebrity')
      .map(({ card, idx }) => {
        const deg = this.movieDb.getPlayableCardIdsFor(card.id).filter((id) => deckCelebSet.has(id) && id !== card.id).length;
        return { card, idx, deg };
      });
    if (celebCandidates.length === 0) {
      return { ok: false, error: 'Deck integrity error: no celebrity card found.' };
    }
    const wellConnected = celebCandidates.filter((c) => c.deg >= minOpeningDegree);
    const nonDeadEnd = celebCandidates.filter((c) => c.deg >= 1);
    const pool = wellConnected.length > 0 ? wellConnected : nonDeadEnd.length > 0 ? nonDeadEnd : celebCandidates;
    const chosenCenter = pool[crypto.randomInt(0, pool.length)];
    const [initialCenter] = fullDeck.splice(chosenCenter.idx, 1);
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

    // CW-009: Randomly select the first turn player (host does NOT automatically go first!)
    const firstIdx = crypto.randomInt(0, this.players.length);
    const firstPlayer = this.players[firstIdx];
    this.activePlayerId = firstPlayer.id;
    this.phase = 'awaiting_move';
    this.turnNumber = 1;

    // Initialize XClass per-player key allocations cleanly (Classic remains completely untouched)
    this.xclassPlayers.clear();
    this.xclassSeenPromptIds.clear();
    this.xclassHistory = [];
    this.activePartyOffer = null;
    this.postMatchPartyOffer = null;
    this.xclassPostponedOffers.clear();
    this.xclassRetryQueuedPlayerIds.clear();
    this.pendingNextSkipCount = 0;
    this.pendingPrevPlayerId = null;
    if (this.settings.gameLevel === 'xclass') {
      for (const pl of this.players) {
        this.xclassPlayers.set(pl.id, createInitialXClassPlayer(this.settings.xclass.hintKeysPerPlayer));
      }
    }

    const firstEv = this.pushEvent(
      'first_turn_selected',
      `Random first turn: ${firstPlayer.name} (seat ${firstPlayer.seatIndex + 1}) opens!`,
      { actorId: firstPlayer.id, actorName: firstPlayer.name }
    );
    this.firstTurnEventId = firstEv.id;
    this.firstTurnPlayerId = firstPlayer.id;
    this.firstTurnSeatIndex = firstPlayer.seatIndex;

    this.pushEvent(
      'match_started',
      `Match started${this.settings.gameLevel === 'xclass' ? ' (XClass)' : ''} · ${this.initialDeckSize}-card deck (${this.settings.difficulty}). Opening center celebrity: ${initialCenter.name}.`,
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
        if (
          xs.partyChallengeQueued ||
          this.xclassRetryQueuedPlayerIds.has(prevPlayer.id) ||
          this.xclassPostponedOffers.has(prevPlayer.id)
        ) {
          const isRetry = this.xclassRetryQueuedPlayerIds.has(prevPlayer.id);
          xs.partyChallengeQueued = false;
          this.xclassRetryQueuedPlayerIds.delete(prevPlayer.id);
          this.pendingNextSkipCount = skipCount;
          this.pendingPrevPlayerId = prevPlayer.id;
          this.startPartyIntermission(prevPlayer, isRetry);
          return;
        }
        if (xs.cooldownTurnsLeft > 0) {
          xs.cooldownTurnsLeft -= 1;
        }
      }
    }

    // CW-009 Deadlock Protection: check center connectivity strictly server-side before next turn
    this.checkAndRecoverDeadlock();

    this.continueTurnAfterIntermission(this.activePlayerId, skipCount);
  }

  /**
   * CW-009 Server-Side Deadlock Detection & Recovery:
   * Checks verified movie connections for the current center celebrity against remaining match cards
   * without EVER exposing opponent hands or movie answers. Only triggers when 0 verified edges exist
   * AND no swap special card ('cut' | 'crossover' | 'flashback') remains in the pool.
   */
  public checkAndRecoverDeadlock(): { detected: boolean; recovered: boolean; previousCenterName?: string; newCenterName?: string } {
    if (!this.centerCard || this.phase === 'lobby' || this.phase === 'finished') {
      return { detected: false, recovered: false };
    }
    const allInMatch = [
      ...this.deck,
      ...this.discardPile,
      ...this.players.flatMap((p) => p.hand),
    ];
    const remainingCelebIds = new Set(
      allInMatch.filter((c) => c.type === 'celebrity' && c.id !== this.centerCard!.id).map((c) => c.id)
    );
    const verifiedNeighbors = this.movieDb
      .getPlayableCardIdsFor(this.centerCard.id)
      .filter((id) => remainingCelebIds.has(id));
    if (verifiedNeighbors.length > 0) {
      return { detected: false, recovered: false };
    }
    const hasSwapSpecial = allInMatch.some(
      (c) => c.type === 'special' && (c.power === 'cut' || c.power === 'crossover' || c.power === 'flashback')
    );
    if (hasSwapSpecial) {
      return { detected: false, recovered: false };
    }

    // Genuine deadlock detected — swap center with highest-connectivity celebrity from deck/discard
    const oldCenter = this.centerCard;
    this.pushEvent(
      'deadlock_detected',
      `Deadlock protection: ${oldCenter.name} has no remaining verified movie connections.`,
      { card: oldCenter }
    );
    const pool = [...this.deck, ...this.discardPile].filter(
      (c) => c.type === 'celebrity' && c.id !== oldCenter.id
    );
    let bestCard: CardDefinition | null = null;
    let bestDeg = -1;
    for (const cand of pool) {
      const deg = this.movieDb
        .getPlayableCardIdsFor(cand.id)
        .filter((id) => remainingCelebIds.has(id) && id !== cand.id).length;
      if (deg > bestDeg) {
        bestDeg = deg;
        bestCard = cand;
      }
    }
    if (!bestCard || bestDeg <= 0) {
      return { detected: true, recovered: false, previousCenterName: oldCenter.name };
    }
    this.removeCardFromDeckAndDiscard(bestCard.id);
    this.discardPile = this.discardPile.filter((c) => c.id !== oldCenter.id);
    this.discardPile.push(oldCenter);
    this.previousCenterCard = oldCenter;
    this.centerCard = bestCard;
    this.lastMovieConnection = null;

    const ev = this.pushEvent(
      'deadlock_recovered',
      `Deadlock recovered: ${oldCenter.name} swapped for ${bestCard.name} (${bestDeg} verified connections in deck).`,
      { card: bestCard }
    );
    this.deadlockNotice = {
      eventId: ev.id,
      message: `No verified connections remained for ${oldCenter.name}. Swapped cleanly with ${bestCard.name}.`,
      previousCenterName: oldCenter.name,
      newCenterName: bestCard.name,
      timestamp: Date.now(),
    };
    return {
      detected: true,
      recovered: true,
      previousCenterName: oldCenter.name,
      newCenterName: bestCard.name,
    };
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
    this.deadlockNotice = null;
    this.firstTurnEventId = null;
    this.firstTurnPlayerId = null;
    this.firstTurnSeatIndex = null;
    this.lastShuffleAt = null;
    this.lastShuffleEventId = null;
    this.lastShuffleScope = null;
    this.activePartyOffer = null;
    this.postMatchPartyOffer = null;
    this.xclassPostponedOffers.clear();
    this.xclassRetryQueuedPlayerIds.clear();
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
      initialDeckSize: this.initialDeckSize,
      deckLocked: this.phase !== 'lobby',
      shuffleState: {
        lastShuffleAt: this.lastShuffleAt,
        lastShuffleEventId: this.lastShuffleEventId,
        lastShuffleScope: this.lastShuffleScope,
        cooldownSeconds: this.settings.shuffleCooldownSeconds,
        cooldownRemainingMs:
          this.lastShuffleScope === 'draw_pile' && this.lastShuffleAt !== null
            ? Math.max(0, this.settings.shuffleCooldownSeconds * 1000 - (now - this.lastShuffleAt))
            : 0,
        firstTurnEventId: this.firstTurnEventId,
        firstTurnPlayerId: this.firstTurnPlayerId,
        firstTurnSeatIndex: this.firstTurnSeatIndex,
        preMatchShuffleCount: this.preMatchShuffleCount,
      },
      deadlockNotice: this.deadlockNotice,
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
    forceKind?: XClassChallengeKind,
    isRetry = false
  ): PartyOfferState {
    const xc = this.settings.xclass;
    const kind = forceKind ?? this.pickPartyKind();
    // CW-009: honor challengeMode ('random' | 'host_selected' | 'player_selected' | 'mixed')
    const useManualPromptPhase =
      !overrideIgnoreFilters &&
      (xc.challengeSource === 'manual' || xc.challengeMode === 'host_selected' || xc.challengeMode === 'player_selected');

    const base: PartyOfferState = {
      id: generateId('party'),
      targetPlayerId: target.id,
      targetPlayerName: target.name,
      state: useManualPromptPhase ? 'awaiting_manual' : 'active',
      settingsRevision: this.xclassSettingsRevision,
      // CW-009: hint restoration strictly enforces unanimous explicit approval from every other participating player!
      frozenPolicy: 'unanimous',
      frozenAllowSkipRestore: false,
      frozenCountdownSeconds: 0, // CW-009: Truth or Dare has NO countdown timer!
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
      requiresUnanimous: true,
      isCustomPrompt: false,
      declinedCount: 0,
      retryOnNextTurn: isRetry,
    };

    if (useManualPromptPhase) {
      return base;
    }

    // CW-009: Include unseen custom prompts matching filters when source is 'mixed' or mode is 'mixed'
    const eligibleCustom = this.xclassCustomPrompts.filter((cp) => {
      if (this.xclassSeenPromptIds.has(cp.id)) return false;
      if (xc.challengeKind !== 'both' && cp.kind !== xc.challengeKind) return false;
      if (!overrideIgnoreFilters && xc.tones.length > 0 && !xc.tones.includes(cp.tone)) return false;
      if (!overrideIgnoreFilters && xc.intensityFilter === 'light' && cp.tone === 'raw') return false;
      if (!overrideIgnoreFilters && xc.intensityFilter === 'spicy' && cp.tone !== 'raw' && cp.tone !== 'deep') return false;
      return true;
    });
    if (eligibleCustom.length > 0 && (xc.challengeSource === 'manual' || crypto.randomInt(0, 3) === 0)) {
      const cp = eligibleCustom[crypto.randomInt(0, eligibleCustom.length)];
      this.recordRecentPrompt(cp.id, 'custom', null);
      base.challengeId = cp.id;
      base.kind = cp.kind;
      base.category = cp.category;
      base.tone = cp.tone;
      base.family = 'custom';
      base.prompt = cp.prompt;
      base.isManual = false;
      base.isCustomPrompt = true;
      base.suggestedById = cp.createdById;
      base.suggestedByName = cp.createdByName;
      return base;
    }

    if (!this.xclassDb) {
      base.exhausted = true;
      base.prompt = 'No catalog loaded — ask a friend to write a safe party challenge or skip.';
      return base;
    }

    // Apply intensityFilter on top of host tone selection
    let effectiveTones: XClassTone[] = overrideIgnoreFilters ? [] : [...xc.tones];
    if (!overrideIgnoreFilters && effectiveTones.length === 0) {
      if (xc.intensityFilter === 'light') effectiveTones = ['cinema', 'funny'];
      else if (xc.intensityFilter === 'spicy') effectiveTones = ['raw', 'deep'];
    } else if (!overrideIgnoreFilters && xc.intensityFilter === 'light') {
      effectiveTones = effectiveTones.filter((t) => t !== 'raw');
    } else if (!overrideIgnoreFilters && xc.intensityFilter === 'spicy') {
      effectiveTones = effectiveTones.filter((t) => t === 'raw' || t === 'deep');
    }

    let row = this.xclassDb.selectChallenge({
      kind,
      tones: effectiveTones,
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
        tones: effectiveTones,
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

    // Mark seen immediately (including skipped, declined, or regenerated — strict non-repetition!)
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

  private schedulePartyTimer(offer: PartyOfferState, _seconds: number): void {
    // CW-009: Countdown timer is completely REMOVED from Truth or Dare challenges!
    offer.deadlineAt = null;
    this.clearTimer();
  }

  private startPartyIntermission(target: PlayerRecord, isRetry = false): void {
    this.clearTimer();
    this.phase = 'party_intermission';
    // Resume a postponed challenge if one was saved for this player, else build a brand-new unseen prompt
    const postponed = !isRetry ? this.xclassPostponedOffers.get(target.id) : undefined;
    const offer = postponed ?? this.buildPartyOffer(target, false, false, undefined, isRetry);
    if (postponed) this.xclassPostponedOffers.delete(target.id);
    offer.deadlineAt = null; // Guaranteed NO countdown timer
    offer.frozenCountdownSeconds = 0;
    this.activePartyOffer = offer;
    this.pushEvent(
      'xclass_party_started',
      `XClass Truth or Dare for ${target.name} (${offer.kind}${isRetry ? ' — retry challenge' : ''}). No countdown timer.`,
      { actorId: target.id, actorName: target.name }
    );
    this.emit();
  }

  /** CW-009: Add a validated custom Truth or Dare prompt (prompt template only — zero personal answers!). */
  public addCustomXClassPrompt(
    playerId: string,
    payload: { kind?: unknown; category?: unknown; tone?: unknown; prompt?: unknown }
  ): ActionResult & { promptId?: string } {
    if (this.settings.gameLevel !== 'xclass') {
      return { ok: false, error: 'Custom prompts are only available in XClass mode.', code: 'CLASSIC_MODE' };
    }
    const p = this.findPlayer(playerId);
    if (!p) return { ok: false, error: 'Player not found.' };
    if (!p.isHost && !this.settings.xclass.allowPlayerCustomPrompts) {
      return { ok: false, error: 'Only the host can add custom prompts in this room.', code: 'FORBIDDEN' };
    }
    const clean = sanitizeManualPrompt(payload?.prompt);
    if (!clean.ok) return { ok: false, error: clean.error };
    if (this.xclassCustomPrompts.length >= 60) {
      return { ok: false, error: 'Maximum of 60 custom prompts per room reached.' };
    }
    const kind: XClassChallengeKind = payload?.kind === 'dare' ? 'dare' : 'truth';
    const validTones: XClassTone[] = ['cinema', 'funny', 'raw', 'deep'];
    const tone: XClassTone = validTones.includes(payload?.tone as XClassTone)
      ? (payload.tone as XClassTone)
      : 'cinema';
    const rawCat = typeof payload?.category === 'string' ? payload.category.trim().slice(0, 32) : 'custom';
    const category = rawCat || 'custom';
    // Deduplicate identical prompts in the same room
    if (this.xclassCustomPrompts.some((c) => c.prompt.toLowerCase() === clean.value.toLowerCase())) {
      return { ok: false, error: 'That custom prompt is already in the room deck.' };
    }
    const entry: CustomXClassPrompt = {
      id: generateId('cust'),
      kind,
      category,
      tone,
      prompt: clean.value,
      createdById: p.id,
      createdByName: p.name,
      createdAt: Date.now(),
    };
    this.xclassCustomPrompts.push(entry);
    this.pushEvent('xclass_prompt_custom', `${p.name} added a custom ${kind} prompt to the XClass deck.`, {
      actorId: p.id,
      actorName: p.name,
    });
    this.emit();
    return { ok: true, promptId: entry.id };
  }

  public removeCustomXClassPrompt(playerId: string, promptId: string): ActionResult {
    const p = this.findPlayer(playerId);
    if (!p) return { ok: false, error: 'Player not found.' };
    const idx = this.xclassCustomPrompts.findIndex((c) => c.id === promptId);
    if (idx === -1) return { ok: false, error: 'Custom prompt not found.' };
    const target = this.xclassCustomPrompts[idx];
    if (!p.isHost && target.createdById !== p.id) {
      return { ok: false, error: 'Only the host or creator can remove this prompt.', code: 'FORBIDDEN' };
    }
    this.xclassCustomPrompts.splice(idx, 1);
    this.emit();
    return { ok: true };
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

    // CW-009 MANDATORY HINT RESTORATION RULES:
    // - EVERY other participating player (non-left, including temporarily disconnected players!) must explicitly approve.
    // - Disconnection, abstention, missing votes, or expired sessions NEVER count as approval.
    // - No self-approval, no duplicate votes, no host override.
    // - No countdown timer! Unresolved challenges can be postponed cleanly without blocking the match.
    const others = this.players.filter((p) => p.id !== offer.targetPlayerId && !p.permanentlyLeft);
    const voters = others.map((p) => p.id);

    offer.frozenPolicy = 'unanimous';
    offer.requiresUnanimous = true;
    offer.eligibleVoterIds = voters;
    offer.votes = {};
    offer.state = 'confirming';
    offer.deadlineAt = null; // No countdown timer!

    if (voters.length === 0) {
      this.resolvePartyOffer('inconclusive', false);
      return { ok: true };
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
    if (playerId === offer.targetPlayerId) {
      return { ok: false, error: 'You cannot approve your own Truth or Dare challenge.', code: 'SELF_APPROVAL_FORBIDDEN' };
    }
    if (!offer.eligibleVoterIds.includes(playerId)) {
      return { ok: false, error: 'You are not eligible to vote on this challenge.' };
    }
    // Idempotent duplicate vote guard: first vote stands and cannot be overwritten/duplicated
    if (offer.votes[playerId] !== undefined) {
      return { ok: true, replayed: true };
    }
    const voter = this.findPlayer(playerId);
    offer.votes[playerId] = vote;
    this.pushEvent(
      'xclass_hint_restore_voted',
      `${voter?.name ?? 'Player'} voted ${vote === 'confirm' ? 'Approve' : 'Reject'} on ${offer.targetPlayerName}'s challenge.`,
      { actorId: playerId, actorName: voter?.name }
    );
    this.tryResolvePartyVotesIfDecided(false);
    return { ok: true };
  }

  /**
   * CW-009: Voluntary refusal of an uncomfortable challenge — immediately provides a different unseen alternative
   * without disclosing private info or restoring keys prematurely.
   */
  public declinePartyOffer(playerId: string): ActionResult {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || offer.state === 'resolved') {
      return { ok: false, error: 'No active challenge to decline.' };
    }
    if (playerId !== offer.targetPlayerId) {
      return { ok: false, error: 'Only the target player can decline their challenge.' };
    }
    if (offer.state === 'confirming') {
      return { ok: false, error: 'Voting is already open; use Postpone or wait for votes.' };
    }
    const target = this.findPlayer(offer.targetPlayerId);
    if (!target) return { ok: false, error: 'Player not found.' };

    this.xclassHistory.push({
      id: generateId('xh'),
      promptId: offer.challengeId ?? 'manual',
      kind: offer.kind,
      category: offer.category,
      isManual: offer.isManual,
      result: 'declined',
      participantId: offer.targetPlayerId,
      settingsRevision: offer.settingsRevision,
      timestamp: Date.now(),
    });
    const next = this.buildPartyOffer(target, offer.postMatch, false, undefined, Boolean(offer.retryOnNextTurn));
    next.declinedCount = (offer.declinedCount ?? 0) + 1;
    next.regenerationsUsed = offer.regenerationsUsed;
    next.maxRegenerations = offer.maxRegenerations;
    next.settingsRevision = offer.settingsRevision;
    if (offer.postMatch) this.postMatchPartyOffer = next;
    else this.activePartyOffer = next;
    this.pushEvent(
      'xclass_prompt_declined',
      `${target.name} declined a prompt — a new alternative was dealt.`,
      { actorId: target.id, actorName: target.name }
    );
    this.emit();
    return { ok: true };
  }

  /**
   * CW-009: Postpone an unresolved Truth or Dare / voting challenge so the match is NEVER permanently blocked.
   * Restores ZERO hint keys; keeps the challenge state safely stored for the player.
   */
  public postponePartyOffer(playerId: string): ActionResult {
    const offer = this.getActiveOrPostMatchOffer();
    if (!offer || offer.state === 'resolved') {
      return { ok: false, error: 'No active challenge to postpone.' };
    }
    const caller = this.findPlayer(playerId);
    if (!caller) return { ok: false, error: 'Player not found.' };
    if (playerId !== offer.targetPlayerId && !caller.isHost) {
      return { ok: false, error: 'Only the target player or host can postpone an unresolved challenge.' };
    }

    if (offer.postMatch) {
      this.postMatchPartyOffer = null;
      this.emit();
      return { ok: true };
    }

    this.clearTimer();
    const targetId = offer.targetPlayerId;
    this.xclassPostponedOffers.set(targetId, { ...offer, votes: { ...offer.votes }, eligibleVoterIds: [...offer.eligibleVoterIds], deadlineAt: null });
    this.xclassHistory.push({
      id: generateId('xh'),
      promptId: offer.challengeId ?? 'manual',
      kind: offer.kind,
      category: offer.category,
      isManual: offer.isManual,
      result: 'postponed',
      participantId: targetId,
      settingsRevision: offer.settingsRevision,
      timestamp: Date.now(),
    });
    this.pushEvent(
      'xclass_prompt_postponed',
      `${offer.targetPlayerName}'s challenge was postponed so play can continue (0 keys restored).`,
      { actorId: caller.id, actorName: caller.name, targetId }
    );
    const fromId = this.pendingPrevPlayerId;
    const skipCount = this.pendingNextSkipCount;
    this.activePartyOffer = null;
    this.pendingPrevPlayerId = null;
    this.pendingNextSkipCount = 0;
    this.continueTurnAfterIntermission(fromId, skipCount);
    this.emit();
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
    // CW-009: Skipping NEVER restores hint keys (strict unanimous approval required).
    this.resolvePartyOffer('skipped', false);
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

    // Exact-once key restoration check (strictly requires unanimous approval!)
    let restoredKeys = 0;
    const xs = this.getXClassState(offer.targetPlayerId);
    if (!offer.postMatch && allowRestore && resolution === 'confirmed') {
      if (xs && canRestoreKeys(xs, this.settings.xclass)) {
        xs.keysRemaining = this.settings.xclass.hintKeysPerPlayer;
        xs.restoresUsed += 1;
        xs.cooldownTurnsLeft = this.settings.xclass.restoreCooldownTurns;
        restoredKeys = xs.keysRemaining;
        this.xclassRetryQueuedPlayerIds.delete(offer.targetPlayerId);
        this.pushEvent(
          'xclass_keys_restored',
          `${offer.targetPlayerName} restored ${restoredKeys} hint keys (unanimous approval).`,
          { actorId: offer.targetPlayerId, actorName: offer.targetPlayerName }
        );
      }
    }
    // CW-009 Rule 4 & 5: A single rejection means NO keys restored, AND on the player's next eligible card turn
    // a DIFFERENT Truth or Dare challenge is queued automatically!
    if (!offer.postMatch && (resolution === 'disputed' || resolution === 'inconclusive' || resolution === 'skipped')) {
      if (resolution === 'disputed') {
        this.xclassRetryQueuedPlayerIds.add(offer.targetPlayerId);
        this.pushEvent(
          'xclass_hint_restore_denied',
          `Hint restoration denied for ${offer.targetPlayerName} (0 keys restored). A new challenge will be offered next turn.`,
          { actorId: offer.targetPlayerId, actorName: offer.targetPlayerName }
        );
      }
      if (xs && xs.cooldownTurnsLeft > 0) {
        xs.cooldownTurnsLeft -= 1;
      }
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
        partyChallengeQueued: Boolean(xs?.partyChallengeQueued || this.xclassRetryQueuedPlayerIds.has(pl.id)),
        postponedChallenge: this.xclassPostponedOffers.has(pl.id),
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
        postponedChallenge: false,
      },
      players,
      privateHints: selfState ? [...selfState.privateHints] : [],
      activePartyOffer: this.activePartyOffer
        ? { ...this.activePartyOffer, votes: { ...this.activePartyOffer.votes }, eligibleVoterIds: [...this.activePartyOffer.eligibleVoterIds] }
        : null,
      postMatchPartyOffer: this.postMatchPartyOffer
        ? { ...this.postMatchPartyOffer, votes: { ...this.postMatchPartyOffer.votes }, eligibleVoterIds: [...this.postMatchPartyOffer.eligibleVoterIds] }
        : null,
      customPrompts: [...this.xclassCustomPrompts],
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
      initialDeckSize: this.initialDeckSize,
      lastShuffleAt: this.lastShuffleAt,
      lastShuffleEventId: this.lastShuffleEventId,
      lastShuffleScope: this.lastShuffleScope,
      firstTurnEventId: this.firstTurnEventId,
      firstTurnPlayerId: this.firstTurnPlayerId,
      firstTurnSeatIndex: this.firstTurnSeatIndex,
      preMatchShuffleCount: this.preMatchShuffleCount,
      deadlockNotice: this.deadlockNotice,
      xclassCustomPrompts: [...this.xclassCustomPrompts],
      xclassPostponedOffers: [...this.xclassPostponedOffers.entries()],
      xclassRetryQueuedPlayerIds: [...this.xclassRetryQueuedPlayerIds],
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
    room.initialDeckSize =
      typeof state.initialDeckSize === 'number' && state.initialDeckSize > 0
        ? state.initialDeckSize
        : state.deck.length +
          state.discardPile.length +
          state.players.reduce((sum, p) => sum + p.hand.length, 0) +
          (state.centerCard ? 1 : 0);
    room.lastShuffleAt = state.lastShuffleAt ?? null;
    room.lastShuffleEventId = state.lastShuffleEventId ?? null;
    room.lastShuffleScope = state.lastShuffleScope ?? null;
    room.firstTurnEventId = state.firstTurnEventId ?? null;
    room.firstTurnPlayerId = state.firstTurnPlayerId ?? null;
    room.firstTurnSeatIndex = typeof state.firstTurnSeatIndex === 'number' ? state.firstTurnSeatIndex : null;
    room.preMatchShuffleCount = state.preMatchShuffleCount ?? 0;
    room.deadlockNotice = state.deadlockNotice ?? null;
    room.xclassCustomPrompts = state.xclassCustomPrompts ?? [];
    room.xclassPostponedOffers = new Map(state.xclassPostponedOffers ?? []);
    room.xclassRetryQueuedPlayerIds = new Set(state.xclassRetryQueuedPlayerIds ?? []);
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
