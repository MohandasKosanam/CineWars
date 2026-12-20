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

export interface CardDefinition {
  id: string;
  name: string;
  category: CardCategory;
  type: 'celebrity' | 'special';
  roster?: 'Telugu' | 'Tamil';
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

export type GameLevel = 'classic' | 'xclass';
export type XClassHintType = 'year' | 'genre' | 'masked_title' | 'connection';
export type XClassChallengeKind = 'truth' | 'dare';
export type XClassChallengeKindSetting = 'truth' | 'dare' | 'both';
export type XClassChallengeSource = 'generated' | 'manual' | 'mixed';
export type XClassTone = 'cinema' | 'funny' | 'raw' | 'deep';
export type XClassConfirmationPolicy = 'majority' | 'host' | 'self';
export type XClassMaxRestores = 0 | 1 | 2 | 3 | 'unlimited';

export interface XClassSettings {
  hintKeysPerPlayer: 1 | 3 | 5;
  allowedHintTypes: XClassHintType[];
  keyRestorationEnabled: boolean;
  maxRestores: XClassMaxRestores;
  restoreCooldownTurns: 0 | 1 | 2;
  challengeKind: XClassChallengeKindSetting;
  challengeSource: XClassChallengeSource;
  tones: XClassTone[];
  categories: string[];
  dareCountdownSeconds: 0 | 15 | 30 | 60;
  confirmationPolicy: XClassConfirmationPolicy;
  regenerateLimit: number;
  restoreOnSkip: boolean;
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

export const DIFFICULTY_LABELS: Record<DifficultyPreset, string> = {
  easy: 'Easy (90s)',
  balanced: 'Balanced (45s)',
  hard: 'Hard (30s)',
  custom: 'Custom timer',
};

export interface RoomSettings {
  maxPlayers: number;
  startingHandSize: number;
  turnTimerSeconds: number;
  difficulty: DifficultyPreset;
  challengeWindowSeconds: number;
  gameMode: 'classic' | 'quick';
  gameLevel: GameLevel;
  xclass: XClassSettings;
  allowManualVerification: boolean;
}

export type GamePhase =
  | 'lobby'
  | 'awaiting_move'
  | 'awaiting_movie'
  | 'awaiting_title_confirm'
  | 'challenge_window'
  | 'manual_verification'
  | 'awaiting_directors_cut'
  | 'awaiting_reboot'
  | 'party_intermission'
  | 'finished';

export type ConnectionState = 'online' | 'unstable' | 'reconnecting' | 'offline' | 'left';

export interface PublicPlayer {
  id: string;
  name: string;
  avatar: string;
  connected: boolean;
  connectionState?: ConnectionState;
  disconnectedAt?: number | null;
  lastRttMs?: number | null;
  ready: boolean;
  isHost: boolean;
  seatIndex: number;
  cardCount: number;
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

export interface PendingSubmission {
  id: string;
  playerId: string;
  playerName: string;
  playedCard: CardDefinition;
  centerCard: CardDefinition;
  submittedTitle: string;
  submittedYear?: number;
  validation: {
    status: string;
    movie?: MovieCandidate;
    movies?: MovieCandidate[];
    suggestions?: TitleSuggestion[];
    reason?: string;
  };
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
  type: string;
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

export interface PublicGameSnapshot {
  roomCode: string;
  stateRevision?: number;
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
    stats: PublicPlayer['stats'];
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
    fromRoster?: 'Telugu' | 'Tamil';
    toRoster?: 'Telugu' | 'Tamil';
    timestamp: number;
  } | null;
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

export type HandSizePreset = 'compact' | 'normal' | 'large' | 'expanded' | 'custom';

export interface PlayerPreferences {
  name: string;
  avatar: string;
  soundEnabled: boolean;
  volume: number;
  hapticsEnabled: boolean;
  reducedMotion: boolean;
  handPreset: HandSizePreset;
  handWidth: number | null;
}

export interface ActiveSession {
  roomCode: string;
  playerId: string;
  sessionToken: string;
  recoveryCode?: string;
  playerName?: string;
}

export const CATEGORY_LABELS: Record<CardCategory, string> = {
  actor: 'Actor',
  heroine: 'Heroine',
  director: 'Director',
  music: 'Music',
  comedian: 'Comedian',
  support: 'Support / Villain',
  special: 'Special',
};

export const AVATAR_LIST = [
  'aperture',
  'prism',
  'horizon',
  'eclipse',
  'monolith',
  'nova',
  'orbit',
  'frame',
] as const;
