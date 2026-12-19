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

export interface RoomSettings {
  maxPlayers: number;       // 2–6 (default 6, pending founder lock)
  startingHandSize: number; // 5, 7, or 10 (default 7, pending founder lock)
  turnTimerSeconds: number; // 30, 45, 60, or 90 (default 45)
  challengeWindowSeconds: number; // 10, 15, 20 (default 15)
  gameMode: GameMode;
  allowManualVerification: boolean;
}

export interface PlayerRecord {
  id: string;
  name: string;
  avatar: string;
  tokenHash: string;
  socketId: string | null;
  connected: boolean;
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
    | 'rematch_reset';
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
  ready: boolean;
  isHost: boolean;
  seatIndex: number;
  cardCount: number;
  stats: PlayerRecord['stats'];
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
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  code?: string;
}
