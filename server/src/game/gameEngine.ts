import type { MovieDatabase } from '../db/movieDb.js';
import { getDeckWithOverrides } from './deck.js';
import {
  generateId,
  hashToken,
  sanitizeAvatar,
  sanitizeMovieTitle,
  sanitizePlayerName,
  secureShuffle,
} from './sanitizer.js';
import { normalizeTitle, validateMovieConnection } from '../validation/movieValidator.js';
import type {
  ActionResult,
  CardDefinition,
  GameEvent,
  GamePhase,
  PendingSubmission,
  PlayerRecord,
  PublicGameSnapshot,
  RoomSettings,
  SpecialPower,
} from '../types.js';
import { CONFIG } from '../config.js';

export type SnapshotCallback = (room: GameRoom) => void;

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  maxPlayers: 6,
  startingHandSize: 7,
  turnTimerSeconds: 45,
  challengeWindowSeconds: 15,
  gameMode: 'classic',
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

  private readonly movieDb: MovieDatabase;
  private readonly onChange: SnapshotCallback;

  constructor(
    code: string,
    settings: Partial<RoomSettings> | undefined,
    movieDb: MovieDatabase,
    onChange: SnapshotCallback
  ) {
    this.code = code;
    this.createdAt = Date.now();
    this.lastActivityAt = this.createdAt;
    this.settings = this.normalizeSettings(settings);
    this.movieDb = movieDb;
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
    const turnTimerSeconds =
      input?.turnTimerSeconds && allowedTimers.includes(input.turnTimerSeconds)
        ? input.turnTimerSeconds
        : DEFAULT_ROOM_SETTINGS.turnTimerSeconds;
    const challengeWindowSeconds =
      input?.challengeWindowSeconds && allowedChallenge.includes(input.challengeWindowSeconds)
        ? input.challengeWindowSeconds
        : DEFAULT_ROOM_SETTINGS.challengeWindowSeconds;
    const gameMode = input?.gameMode === 'quick' ? 'quick' : 'classic';
    const allowManualVerification =
      typeof input?.allowManualVerification === 'boolean'
        ? input.allowManualVerification
        : DEFAULT_ROOM_SETTINGS.allowManualVerification;

    return {
      maxPlayers,
      startingHandSize,
      turnTimerSeconds,
      challengeWindowSeconds,
      gameMode,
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
    this.activeTimer = setTimeout(() => {
      this.activeTimer = null;
      handler();
    }, durationMs);
  }

  public dispose(): void {
    this.clearTimer();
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
    this.touch();
    this.onChange(this);
  }

  private findPlayer(playerId: string): PlayerRecord | undefined {
    return this.players.find((p) => p.id === playerId);
  }

  public authenticatePlayer(sessionToken: string): PlayerRecord | undefined {
    if (!sessionToken || typeof sessionToken !== 'string') return undefined;
    const h = hashToken(sessionToken);
    return this.players.find((p) => p.tokenHash === h);
  }

  public addPlayer(
    rawName: unknown,
    rawAvatar: unknown,
    sessionToken: string,
    socketId: string | null = null,
    isHost = false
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
      socketId,
      connected: true,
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

  public setPlayerSocket(
    playerId: string,
    socketId: string | null,
    opts?: { emit?: boolean }
  ): void {
    const p = this.findPlayer(playerId);
    if (!p) return;
    const wasDisconnected = !p.connected;
    p.socketId = socketId;
    p.connected = socketId !== null;
    p.lastSeenAt = Date.now();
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
      if (p.isHost && (this.phase === 'lobby' || this.phase === 'finished')) {
        this.reassignHostIfNeeded(p.id);
      }
      // Re-evaluate manual verification if all remaining connected voters have voted
      if (this.phase === 'manual_verification' && this.pendingSubmission) {
        this.tryResolveManualVerificationIfAllVoted();
        return;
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
    const next = this.normalizeSettings({ ...this.settings, ...rawSettings });
    if (next.maxPlayers < this.players.length) {
      return { ok: false, error: 'Max players cannot be less than current players in room.' };
    }
    this.settings = next;
    this.emit();
    return { ok: true };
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

    this.pushEvent(
      'match_started',
      `Match started. Opening center celebrity: ${initialCenter.name}.`,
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

    // Check victory condition
    const winner = this.players.find((p) => p.hand.length === 0);
    if (winner) {
      this.finishMatch(winner.id);
      return;
    }

    const currentIdx = this.players.findIndex((p) => p.id === this.activePlayerId);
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
    // Check Flashback feasibility cleanly
    if (power === 'flashback' && !this.previousCenterCard) {
      return { ok: false, error: 'No previous center celebrity is available to restore yet.' };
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

    return {
      roomCode: this.code,
      matchId: this.matchId,
      phase: this.phase,
      settings: this.settings,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        connected: p.connected,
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
    };
  }

  /**
   * Privacy-scoped pendingSubmission view:
   * - Before the player finalizes a submission (awaiting_movie / awaiting_title_confirm),
   *   opponents do NOT see the reserved card identity or typo suggestion answers.
   * - Strips internal source_url metadata from client snapshots.
   */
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
