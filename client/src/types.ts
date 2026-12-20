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

export interface RoomSettings {
  maxPlayers: number;
  startingHandSize: number;
  turnTimerSeconds: number;
  challengeWindowSeconds: number;
  gameMode: 'classic' | 'quick';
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
  | 'finished';

export interface PublicPlayer {
  id: string;
  name: string;
  avatar: string;
  connected: boolean;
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
