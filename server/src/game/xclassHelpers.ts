import { getDeckWithOverrides } from './deck.js';
import {
  DEFAULT_XCLASS_SETTINGS,
  type PrivateHintResult,
  type XClassConfirmationPolicy,
  type XClassHintType,
  type XClassMaxRestores,
  type XClassSettings,
  type XClassTone,
} from '../types.js';

export interface HintSession {
  centerCardId: string;
  targetCardId: string;
  movieId: string;
  year: number;
  maskedTitle: string;
  revealedTypes: Set<XClassHintType>;
}

export interface InternalXClassPlayerState {
  keysRemaining: number;
  restoresUsed: number;
  cooldownTurnsLeft: number;
  partyChallengeQueued: boolean;
  hintSession: HintSession | null;
  seenHintRequestIds: Map<string, PrivateHintResult>;
  privateHints: PrivateHintResult[];
}

const VALID_KEY_COUNTS = new Set([1, 3, 5]);
const VALID_HINT_TYPES = new Set<XClassHintType>(['year', 'genre', 'masked_title', 'connection']);
const VALID_COOLDOWNS = new Set([0, 1, 2]);
const VALID_RESTORES = new Set<XClassMaxRestores>([0, 1, 2, 3, 'unlimited']);
const VALID_KINDS = new Set(['truth', 'dare', 'both']);
const VALID_SOURCES = new Set(['generated', 'manual', 'mixed']);
const VALID_TONES = new Set<XClassTone>(['cinema', 'funny', 'raw', 'deep']);
const VALID_COUNTDOWNS = new Set([0, 15, 30, 60]);
const VALID_POLICIES = new Set<XClassConfirmationPolicy>(['majority', 'host', 'self']);

const VALID_CATEGORIES = new Set([
  'cinema',
  'game',
  'friendship',
  'relationships',
  'confession',
  'real_life',
  'savage',
  'hero_acting',
  'comedy_acting',
  'villain_acting',
  'dialogue_emotion',
  'dance_recreation',
  'group_comedy',
]);

export function normalizeXClassSettings(
  input?: Partial<XClassSettings>,
  base: XClassSettings = DEFAULT_XCLASS_SETTINGS
): XClassSettings {
  const raw = input ?? {};
  const hintKeysPerPlayer =
    raw.hintKeysPerPlayer !== undefined && VALID_KEY_COUNTS.has(raw.hintKeysPerPlayer)
      ? (raw.hintKeysPerPlayer as 1 | 3 | 5)
      : base.hintKeysPerPlayer;

  const allowedHintTypes = Array.isArray(raw.allowedHintTypes)
    ? Array.from(new Set(raw.allowedHintTypes.filter((t): t is XClassHintType => VALID_HINT_TYPES.has(t))))
    : [...base.allowedHintTypes];

  const keyRestorationEnabled =
    typeof raw.keyRestorationEnabled === 'boolean'
      ? raw.keyRestorationEnabled
      : base.keyRestorationEnabled;

  const maxRestores =
    raw.maxRestores !== undefined && VALID_RESTORES.has(raw.maxRestores)
      ? raw.maxRestores
      : base.maxRestores;

  const restoreCooldownTurns =
    raw.restoreCooldownTurns !== undefined && VALID_COOLDOWNS.has(raw.restoreCooldownTurns)
      ? (raw.restoreCooldownTurns as 0 | 1 | 2)
      : base.restoreCooldownTurns;

  const challengeKind =
    raw.challengeKind !== undefined && VALID_KINDS.has(raw.challengeKind)
      ? raw.challengeKind
      : base.challengeKind;

  const challengeSource =
    raw.challengeSource !== undefined && VALID_SOURCES.has(raw.challengeSource)
      ? raw.challengeSource
      : base.challengeSource;

  const tones = Array.isArray(raw.tones)
    ? Array.from(new Set(raw.tones.filter((t): t is XClassTone => VALID_TONES.has(t))))
    : [...base.tones];

  const categories = Array.isArray(raw.categories)
    ? Array.from(new Set(raw.categories.filter((c) => typeof c === 'string' && VALID_CATEGORIES.has(c))))
    : [...base.categories];

  const dareCountdownSeconds =
    raw.dareCountdownSeconds !== undefined && VALID_COUNTDOWNS.has(raw.dareCountdownSeconds)
      ? (raw.dareCountdownSeconds as 0 | 15 | 30 | 60)
      : base.dareCountdownSeconds;

  const confirmationPolicy =
    raw.confirmationPolicy !== undefined && VALID_POLICIES.has(raw.confirmationPolicy)
      ? raw.confirmationPolicy
      : base.confirmationPolicy;

  const regenerateLimit =
    typeof raw.regenerateLimit === 'number' && Number.isInteger(raw.regenerateLimit)
      ? Math.max(0, Math.min(3, raw.regenerateLimit))
      : base.regenerateLimit;

  const restoreOnSkip =
    typeof raw.restoreOnSkip === 'boolean' ? raw.restoreOnSkip : base.restoreOnSkip;

  return {
    hintKeysPerPlayer,
    allowedHintTypes: allowedHintTypes.length > 0 ? allowedHintTypes : ['year', 'masked_title', 'connection'],
    keyRestorationEnabled,
    maxRestores,
    restoreCooldownTurns,
    challengeKind,
    challengeSource,
    tones,
    categories,
    dareCountdownSeconds,
    confirmationPolicy,
    regenerateLimit,
    restoreOnSkip,
  };
}

export function createInitialXClassPlayer(keys: number): InternalXClassPlayerState {
  return {
    keysRemaining: keys,
    restoresUsed: 0,
    cooldownTurnsLeft: 0,
    partyChallengeQueued: false,
    hintSession: null,
    seenHintRequestIds: new Map(),
    privateHints: [],
  };
}

export function canRestoreKeys(
  state: InternalXClassPlayerState,
  settings: XClassSettings
): boolean {
  if (!settings.keyRestorationEnabled) return false;
  if (state.cooldownTurnsLeft > 0) return false;
  if (settings.maxRestores === 'unlimited') return true;
  return state.restoresUsed < settings.maxRestores;
}

export function evaluatePartyVotes(
  eligibleVoterIds: string[],
  votes: Record<string, 'confirm' | 'dispute'>,
  policy: XClassConfirmationPolicy,
  forceFinalize: boolean
): 'confirmed' | 'disputed' | 'inconclusive' | null {
  if (policy === 'self') return 'confirmed';
  const total = eligibleVoterIds.length;
  if (total === 0) return 'inconclusive';

  let confirm = 0;
  let dispute = 0;
  let cast = 0;
  for (const id of eligibleVoterIds) {
    const v = votes[id];
    if (v === 'confirm') {
      confirm += 1;
      cast += 1;
    } else if (v === 'dispute') {
      dispute += 1;
      cast += 1;
    }
  }

  // Strict majority wins early (in 2P, 1 voter -> 1 > 0.5 confirms or disputes immediately!)
  if (confirm > total / 2) return 'confirmed';
  if (dispute > total / 2) return 'disputed';

  if (cast === total || forceFinalize) {
    return 'inconclusive';
  }
  return null;
}

export function resolveCelebrityPortrait(cardId: string | null): string | null {
  if (!cardId) return null;
  const card = getDeckWithOverrides().find((c) => c.id === cardId && c.type === 'celebrity');
  return card?.portrait ?? null;
}
