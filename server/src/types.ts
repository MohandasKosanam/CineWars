export type CardCategory =
  | 'actor'
  | 'heroine'
  | 'director'
  | 'music'
  | 'comedian'
  | 'support'
  | 'special';

export type SpecialPower =
  | 'cut'
  | 'interval'
  | 'flashback'
  | 'crossover'
  | 'reboot'
  | 'double'
  | 'climax'
  | 'twist';

export type RosterIndustry = 'Telugu' | 'Tamil';

export interface CardDefinition {
  id: string;
  name: string;
  category: CardCategory;
  type: 'celebrity' | 'special';
  roster?: RosterIndustry;
  focusX?: number;
  focusY?: number;
  zoom?: number;
  portrait?: string;
  source?: string;
  power?: SpecialPower;
  instruction?: string;
  effect?: string;
  symbol?: string;
}

export interface PortraitOverride {
  portrait?: string;
  focusX?: number;
  focusY?: number;
  zoom?: number;
}

export type GameMode = 'classic' | 'quick';
export type GameLevel = 'classic' | 'xclass';
export type XClassHintType = 'year' | 'genre' | 'masked_title' | 'connection';
export type XClassChallengeKind = 'truth' | 'dare';
export type XClassChallengeKindSetting = 'truth' | 'dare' | 'both';
export type XClassChallengeSource = 'generated' | 'manual' | 'mixed';
export type XClassTone = 'cinema' | 'funny' | 'raw' | 'deep';
export type XClassConfirmationPolicy = 'majority' | 'host' | 'self';
export type XClassMaxRestores = 0 | 1 | 2 | 3 | 'unlimited';

export interface XClassSettings {
  hintKeysPerPlayer: 1 | 3 | 5;          // Proposed default: 3
  allowedHintTypes: XClassHintType[];    // Proposed default: all 4 (genre discloses unavailable, no charge)
  keyRestorationEnabled: boolean;        // Proposed default: true
  maxRestores: XClassMaxRestores;        // Proposed default: 1 successful restoration
  restoreCooldownTurns: 0 | 1 | 2;       // Proposed default: 1 completed own turn
  challengeKind: XClassChallengeKindSetting; // Proposed default: 'both'
  challengeSource: XClassChallengeSource;    // Proposed default: 'mixed'
  tones: XClassTone[];                   // Empty = all tones (mixed)
  categories: string[];                  // Empty = all categories
  dareCountdownSeconds: 0 | 15 | 30 | 60; // Proposed default: 30 (0 = Off)
  confirmationPolicy: XClassConfirmationPolicy; // Proposed default: 'majority'
  regenerateLimit: number;               // Proposed default: 1 (0–3)
  restoreOnSkip: boolean;                // Proposed default: false
}

export const DEFAULT_XCLASS_SETTINGS: XClassSettings = {
  hintKeysPerPlayer: 3,
  allowedHintTypes: ['year', 'genre', 'masked_title', 'connection'],
  keyRestorationEnabled: true,
  maxRestores: 1,
  restoreCooldownTurns: 1,
  challengeKind: 'both',
  challengeSource: 'mixed',
  tones: [],
  categories: [],
  dareCountdownSeconds: 30,
  confirmationPolicy: 'majority',
  regenerateLimit: 1,
  restoreOnSkip: false,
};

export interface PrivateHintResult {
  id: string;
  requestId: string;
  hintType: XClassHintType;
  targetCardId: string;
  targetCardName: string;
  centerCardId: string;
  year?: number;
  maskedTitle?: string;
  suggestedCardId?: string;
  suggestedCardName?: string;
  message: string;
  charged: boolean;
  timestamp: number;
}

export interface PartyOfferState {
  id: string;
  targetPlayerId: string;
  targetPlayerName: string;
  state: 'awaiting_manual' | 'awaiting_manual_accept' | 'active' | 'confirming' | 'resolved';
  settingsRevision: number;
  frozenPolicy: XClassConfirmationPolicy;
  frozenAllowSkipRestore: boolean;
  frozenCountdownSeconds: 0 | 15 | 30 | 60;
  challengeId: string | null;
  kind: XClassChallengeKind;
  category: string;
  tone: XClassTone;
  family: string;
  prompt: string;
  celebrityName: string | null;
  celebrityCardId: string | null;
  celebrityPortrait: string | null;
  isManual: boolean;
  exhausted: boolean;
  suggestedById: string | null;
  suggestedByName: string | null;
  regenerationsUsed: number;
  maxRegenerations: number;
  eligibleVoterIds: string[];
  votes: Record<string, 'confirm' | 'dispute'>;
  deadlineAt: number | null;
  resolution: 'confirmed' | 'skipped' | 'disputed' | 'inconclusive' | 'timeout' | null;
  restoredKeys: number;
  postMatch: boolean;
}

export interface PartyHistoryEntry {
  id: string;
  promptId: string;
  kind: XClassChallengeKind;
  category: string;
  isManual: boolean;
  result: 'confirmed' | 'skipped' | 'disputed' | 'inconclusive' | 'timeout';
  participantId: string;
  settingsRevision: number;
  timestamp: number;
}

export interface PublicXClassPlayerState {
  keysRemaining: number;
  restoresUsed: number;
  cooldownTurnsLeft: number;
  partyChallengeQueued: boolean;
}

export type DifficultyPreset = 'easy' | 'balanced' | 'hard' | 'custom';

/** Provisional defaults. Difficulty presets only set the turn timer. */
export const DIFFICULTY_TIMER_SECONDS: Record<Exclude<DifficultyPreset, 'custom'>, number> = {
  easy: 90,
  balanced: 45,
  hard: 30,
};

export interface RoomSettings {
  maxPlayers: number;       // 2–6 (default 6, pending founder lock)
  startingHandSize: number; // 5, 7, or 10 (default 7, pending founder lock)
  turnTimerSeconds: number; // 30, 45, 60, or 90 (default 45)
  difficulty: DifficultyPreset; // Host difficulty preset; only sets the turn timer
  challengeWindowSeconds: number; // 10, 15, 20 (default 15)
  gameMode: GameMode;
  gameLevel: GameLevel;     // 'classic' (default) or 'xclass'
  xclass: XClassSettings;
  allowManualVerification: boolean;
}

export type ConnectionState = 'online' | 'unstable' | 'reconnecting' | 'offline' | 'left';

export interface PlayerRecord {
  id: string;
  name: string;
  avatar: string;
  tokenHash: string;
  recoveryCodeHash?: string;
  socketId: string | null;
  /** Per-connection lease. Stale socket disconnects cannot mark a newer connection offline. */
  connectionId?: string | null;
  /** Server instance that owns the current connection. Used to clear stale presence after a restart. */
  connectionInstanceId?: string | null;
  connected: boolean;
  disconnectedAt?: number | null;
  permanentlyLeft?: boolean;
  lastRttMs?: number | null;
  ready: boolean;
  isHost: boolean;
  seatIndex: number;
  hand: CardDefinition[];
  joinedAt: number;
  lastSeenAt: number;
  stats: {
    cardsPlayed: number;
    validSubmissions: number;
    invalidSubmissions: number;
    challengesInitiated: number;
    challengesWon: number;
    specialsPlayed: number;
    penaltiesReceived: number;
    timeouts: number;
  };
}

export type GamePhase =
  | 'lobby'
  | 'awaiting_move'          // Active player selects & plays a card
  | 'awaiting_movie'         // Active player played celebrity card, submits movie connection
  | 'awaiting_title_confirm' // Validator returned CLARIFY_TITLE or CLARIFY_YEAR
  | 'challenge_window'       // Other players can challenge the submitted movie
  | 'manual_verification'    // DB inconclusive or challenged without definitive match; players vote
  | 'awaiting_directors_cut' // Active player chooses a new eligible center celebrity
  | 'awaiting_reboot'        // Active player chooses up to 3 celebrity cards to exchange
  | 'party_intermission'     // XClass Truth/Dare intermission between turns (separate from movie challenges)
  | 'finished';

export type ValidationStatus =
  | 'VALID_SOURCE_MATCH'
  | 'CLARIFY_YEAR'
  | 'CLARIFY_TITLE'
  | 'MANUAL_REVIEW'
  | 'UNKNOWN'
  | 'INVALID_INPUT';

export interface MovieCandidate {
  movie_id: string;
  display_title: string;
  release_year: number;
  eligibility: string;
  source_url?: string;
  matched_people?: number;
}

export interface TitleSuggestion {
  movie_id: string;
  title: string;
  normalized_title: string;
  release_year: number;
  similarity: number;
}

export interface ValidationResult {
  status: ValidationStatus;
  movie?: MovieCandidate;
  movies?: MovieCandidate[];
  suggestions?: TitleSuggestion[];
  reason?: string;
}

export interface PendingSubmission {
  id: string;
  playerId: string;
  playerName: string;
  playedCard: CardDefinition;
  centerCard: CardDefinition;
  submittedTitle: string;
  submittedYear?: number;
  validation: ValidationResult;
  challengedBy: string | null;
  challengedByName: string | null;
  challengeResolved: boolean;
  votes: Record<string, 'accept' | 'reject'>;
  deadlineAt: number;
  isDoubleTakeSecond?: boolean;
}

export interface GameEvent {
  id: string;
  seq: number;
  type:
    | 'room_created'
    | 'player_joined'
    | 'player_left'
    | 'player_reconnected'
    | 'host_changed'
    | 'match_started'
    | 'turn_started'
    | 'card_played'
    | 'movie_submitted'
    | 'validation_result'
    | 'challenge_initiated'
    | 'challenge_resolved'
    | 'manual_vote_cast'
    | 'manual_resolved'
    | 'penalty_drawn'
    | 'card_drawn'
    | 'turn_timeout'
    | 'special_activated'
    | 'turn_skipped'
    | 'direction_reversed'
    | 'center_changed'
    | 'reboot_completed'
    | 'double_take_active'
    | 'climax_active'
    | 'deck_reshuffled'
    | 'match_finished'
    | 'rematch_reset'
    | 'xclass_settings_updated'
    | 'xclass_hint_used'
    | 'xclass_party_started'
    | 'xclass_party_resolved'
    | 'xclass_keys_restored';
  message: string;
  actorId?: string;
  actorName?: string;
  targetId?: string;
  targetName?: string;
  power?: SpecialPower;
  card?: CardDefinition;
  penaltyCount?: number;
  timestamp: number;
}

export interface PublicPlayer {
  id: string;
  name: string;
  avatar: string;
  connected: boolean;
  connectionState: ConnectionState;
  disconnectedAt?: number | null;
  lastRttMs?: number | null;
  ready: boolean;
  isHost: boolean;
  seatIndex: number;
  cardCount: number;
  stats: PlayerRecord['stats'];
}

export interface PublicGameSnapshot {
  roomCode: string;
  stateRevision: number;
  persistence?: {
    backend: 'neon-postgres' | 'upstash-redis' | 'memory';
    persistent: boolean;
    realtime?: 'long-lived' | 'serverless' | 'memory';
  };
  matchId: string | null;
  phase: GamePhase;
  settings: RoomSettings;
  players: PublicPlayer[];
  selfId: string;
  selfHand: CardDefinition[];
  centerCard: CardDefinition | null;
  previousCenterCard: CardDefinition | null;
  lastPlayedCard: CardDefinition | null;
  lastMovieConnection: {
    title: string;
    year?: number;
    cardAName: string;
    cardBName: string;
    verifiedBy: 'database' | 'manual' | 'unverified';
  } | null;
  deckCount: number;
  discardCount: number;
  activePlayerId: string | null;
  direction: 1 | -1;
  climaxActiveForNext: boolean;
  doubleTakeRemaining: number;
  deadlineAt: number | null;
  serverTime: number;
  turnDurationMs: number;
  pendingSubmission: PendingSubmission | null;
  directorsCutOptions: CardDefinition[];
  turnNumber: number;
  matchStartedAt: number | null;
  winnerId: string | null;
  rankings: Array<{
    rank: number;
    playerId: string;
    name: string;
    avatar: string;
    cardCount: number;
    stats: PlayerRecord['stats'];
  }>;
  matchDurationSeconds: number | null;
  events: GameEvent[];
  lastEffect: {
    eventId: string;
    power: SpecialPower;
    cardName: string;
    actorId?: string;
    actorName: string;
    targetId?: string;
    targetName?: string;
    card?: CardDefinition;
    previousCenterCard?: CardDefinition | null;
    newCenterCard?: CardDefinition | null;
    exchangedCount?: number;
    oldDirection?: 1 | -1;
    newDirection?: 1 | -1;
    oldTimerSeconds?: number;
    newTimerSeconds?: number;
    fromRoster?: RosterIndustry;
    toRoster?: RosterIndustry;
    timestamp: number;
  } | null;
  // Strictly null/undefined in Classic mode (zero XClass leakage)
  xclass: {
    settingsRevision: number;
    self: PublicXClassPlayerState;
    players: Record<string, PublicXClassPlayerState>;
    privateHints: PrivateHintResult[];
    activePartyOffer: PartyOfferState | null;
    postMatchPartyOffer: PartyOfferState | null;
    history: PartyHistoryEntry[];
  } | null;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  code?: string;
  replayed?: boolean;
}

export interface PersistedActionRecord {
  id: string;
  result: ActionResult;
  ts: number;
}

export interface PersistedXClassPlayerState {
  keysRemaining: number;
  restoresUsed: number;
  cooldownTurnsLeft: number;
  partyChallengeQueued: boolean;
  hintSession: {
    centerCardId: string;
    targetCardId: string;
    movieId: string;
    year: number;
    maskedTitle: string;
    revealedTypes: XClassHintType[];
  } | null;
  seenHintRequestIds: Array<[string, PrivateHintResult]>;
  privateHints: PrivateHintResult[];
}

export interface PersistedRoomState {
  code: string;
  createdAt: number;
  lastActivityAt: number;
  stateRevision: number;
  settings: RoomSettings;
  matchId: string | null;
  phase: GamePhase;
  players: Array<Omit<PlayerRecord, 'socketId'>>;
  deck: CardDefinition[];
  discardPile: CardDefinition[];
  centerCard: CardDefinition | null;
  previousCenterCard: CardDefinition | null;
  lastPlayedCard: CardDefinition | null;
  lastMovieConnection: PublicGameSnapshot['lastMovieConnection'];
  activePlayerId: string | null;
  direction: 1 | -1;
  climaxActiveForNext: boolean;
  doubleTakeRemaining: number;
  deadlineAt: number | null;
  turnDurationMs: number;
  pendingSubmission: PendingSubmission | null;
  directorsCutOptions: CardDefinition[];
  turnNumber: number;
  totalChallenges: number;
  specialCardsPlayed: number;
  matchStartedAt: number | null;
  matchEndedAt: number | null;
  winnerId: string | null;
  eventSeq: number;
  events: GameEvent[];
  lastEffect: PublicGameSnapshot['lastEffect'];
  processedActions: PersistedActionRecord[];
  xclassSettingsRevision: number;
  xclassPlayers: Array<[string, PersistedXClassPlayerState]>;
  xclassSeenPromptIds: string[];
  xclassRecentPromptIds: string[];
  xclassRecentFamilies: string[];
  xclassRecentCelebrities: string[];
  xclassHistory: PartyHistoryEntry[];
  activePartyOffer: PartyOfferState | null;
  postMatchPartyOffer: PartyOfferState | null;
  pendingNextSkipCount: number;
  pendingPrevPlayerId: string | null;
}
