import type { MovieDatabase } from '../db/movieDb.js';
import { getDeckWithOverrides } from './deck.js';
import type {
  CardCategory,
  CardDefinition,
  CustomDeckConfig,
  DeckPreview,
  DifficultyPreset,
  IndustryMode,
  RoomSettings,
  SpecialFrequency,
  SpecialPower,
} from '../types.js';

export const DECK_TIER_VERSION = 'cw009-v1';

export type CoreDifficultyTier = 'easy' | 'moderate' | 'normal' | 'difficult';

export const ALL_CELEBRITY_CATEGORIES: CardCategory[] = [
  'actor',
  'heroine',
  'director',
  'music',
  'comedian',
  'support',
];

export const ALL_SPECIAL_POWERS: SpecialPower[] = [
  'cut',
  'interval',
  'flashback',
  'crossover',
  'reboot',
  'double',
  'climax',
  'twist',
];

export const DIFFICULTY_TARGET_COUNTS: Record<
  CoreDifficultyTier,
  Record<CardCategory, number> & { total: number }
> = {
  easy: {
    actor: 22,
    heroine: 15,
    director: 10,
    music: 5,
    comedian: 9,
    support: 4,
    special: 10,
    total: 75,
  },
  moderate: {
    actor: 36,
    heroine: 25,
    director: 19,
    music: 9,
    comedian: 15,
    support: 8,
    special: 18,
    total: 130,
  },
  normal: {
    actor: 48,
    heroine: 35,
    director: 26,
    music: 13,
    comedian: 18,
    support: 12,
    special: 23,
    total: 175,
  },
  difficult: {
    actor: 55,
    heroine: 40,
    director: 30,
    music: 15,
    comedian: 20,
    support: 15,
    special: 25,
    total: 200,
  },
};

// Strictly nested deterministic pools: easy ⊂ moderate ⊂ normal ⊂ difficult (= Master Deck V2 200 cards)
// Audited against Movie Database V2 verified edges (minimum Easy degree = 20; 0 isolated cards).
export const EASY_TIER_IDS: readonly string[] = [
  // Actors (22)
  '001','002','003','004','005','006','007','008','009','010','011','012','013','014','015','027','129','130','131','034','036','038',
  // Actresses / heroines (15)
  '051','054','055','056','057','058','059','060','061','062','063','064','077','078','082',
  // Directors (10)
  '091','092','093','094','095','096','097','100','107','111',
  // Music directors (5)
  '121','122','123','124','133',
  // Comedians (9)
  '141','142','143','144','145','146','149','153','154',
  // Supporting artists (4)
  '161','163','164','171',
  // Special cards (10 — all 8 powers represented)
  '176','179','180','183','186','189','192','195','197','198',
];

export const MODERATE_ADD_IDS: readonly string[] = [
  // Actors (+14 = 36)
  '017','018','019','020','025','026','028','030','035','039','043','050','128','132',
  // Actresses (+10 = 25)
  '052','053','068','073','074','076','079','080','081','083',
  // Directors (+9 = 19)
  '098','099','101','102','105','110','115','116','120',
  // Music directors (+4 = 9)
  '126','135','136','137',
  // Comedians (+6 = 15)
  '147','148','150','151','152','158',
  // Supporting artists (+4 = 8)
  '162','165','168','170',
  // Special cards (+8 = 18)
  '177','181','184','187','190','193','196','199',
];

export const NORMAL_ADD_IDS: readonly string[] = [
  // Actors (+12 = 48)
  '016','021','022','024','031','037','041','044','045','047','048','049',
  // Actresses (+10 = 35)
  '065','066','067','069','071','084','085','087','088','090',
  // Directors (+7 = 26)
  '103','104','108','109','112','113','114',
  // Music directors (+4 = 13)
  '125','127','134','138',
  // Comedians (+3 = 18)
  '155','156','157',
  // Supporting artists (+4 = 12)
  '166','167','169','172',
  // Special cards (+5 = 23)
  '178','182','185','188','191',
];

export const DIFFICULT_ADD_IDS: readonly string[] = [
  // Actors (+7 = 55)
  '023','029','032','033','040','042','046',
  // Actresses (+5 = 40)
  '070','072','075','086','089',
  // Directors (+4 = 30)
  '106','117','118','119',
  // Music directors (+2 = 15)
  '139','140',
  // Comedians (+2 = 20)
  '159','160',
  // Supporting artists (+3 = 15)
  '173','174','175',
  // Special cards (+2 = 25)
  '194','200',
];

const EASY_SET = new Set(EASY_TIER_IDS);
const MOD_SET = new Set([...EASY_TIER_IDS, ...MODERATE_ADD_IDS]);
const NORM_SET = new Set([...EASY_TIER_IDS, ...MODERATE_ADD_IDS, ...NORMAL_ADD_IDS]);

export function getCardMinTier(cardId: string): CoreDifficultyTier {
  if (EASY_SET.has(cardId)) return 'easy';
  if (MOD_SET.has(cardId)) return 'moderate';
  if (NORM_SET.has(cardId)) return 'normal';
  return 'difficult';
}

export function getTierCardIdSet(tier: CoreDifficultyTier): Set<string> {
  if (tier === 'easy') return new Set(EASY_TIER_IDS);
  if (tier === 'moderate') return new Set(MOD_SET);
  if (tier === 'normal') return new Set(NORM_SET);
  return new Set([...EASY_TIER_IDS, ...MODERATE_ADD_IDS, ...NORMAL_ADD_IDS, ...DIFFICULT_ADD_IDS]);
}

export function normalizeDifficultyPreset(raw: unknown): DifficultyPreset {
  if (raw === 'easy' || raw === 'moderate' || raw === 'normal' || raw === 'difficult' || raw === 'custom') {
    return raw;
  }
  // Backward compatibility with legacy timer-only preset names
  if (raw === 'balanced') return 'normal';
  if (raw === 'hard') return 'difficult';
  return 'normal';
}

export function normalizeIndustryMode(raw: unknown): IndustryMode {
  return raw === 'telugu_only' ? 'telugu_only' : 'telugu_tamil';
}

export function normalizeSpecialFrequency(raw: unknown): SpecialFrequency {
  if (raw === 'off' || raw === 'low' || raw === 'standard' || raw === 'high') return raw;
  return 'standard';
}

export function normalizeCustomDeckConfig(raw?: Partial<CustomDeckConfig>): CustomDeckConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const categories = Array.isArray(raw.categories)
    ? Array.from(
        new Set(raw.categories.filter((c): c is CardCategory => ALL_CELEBRITY_CATEGORIES.includes(c as CardCategory)))
      )
    : undefined;
  const specialPowers = Array.isArray(raw.specialPowers)
    ? Array.from(
        new Set(raw.specialPowers.filter((p): p is SpecialPower => ALL_SPECIAL_POWERS.includes(p as SpecialPower)))
      )
    : undefined;
  const includeCelebrityIds = Array.isArray(raw.includeCelebrityIds)
    ? Array.from(new Set(raw.includeCelebrityIds.filter((id) => typeof id === 'string' && /^\d{3}$/.test(id))))
    : undefined;
  const excludeCelebrityIds = Array.isArray(raw.excludeCelebrityIds)
    ? Array.from(new Set(raw.excludeCelebrityIds.filter((id) => typeof id === 'string' && /^\d{3}$/.test(id))))
    : undefined;
  const includeSpecialIds = Array.isArray(raw.includeSpecialIds)
    ? Array.from(new Set(raw.includeSpecialIds.filter((id) => typeof id === 'string' && /^\d{3}$/.test(id))))
    : undefined;

  return {
    ...(categories ? { categories } : {}),
    ...(specialPowers ? { specialPowers } : {}),
    ...(includeCelebrityIds ? { includeCelebrityIds } : {}),
    ...(excludeCelebrityIds ? { excludeCelebrityIds } : {}),
    ...(includeSpecialIds ? { includeSpecialIds } : {}),
  };
}

/**
 * Selects special cards from the Master Deck according to the difficulty tier and specialFrequency.
 * Preserves exact card IDs and never duplicates or invents cards.
 */
function selectSpecialCards(
  tier: CoreDifficultyTier,
  frequency: SpecialFrequency,
  allSpecials: CardDefinition[],
  industryMode: IndustryMode,
  customDeck?: CustomDeckConfig
): CardDefinition[] {
  if (frequency === 'off') return [];

  // Filter out Crossover only when Telugu-only? No: keep Crossover selectable in custom decks,
  // but for default Telugu-only standard decks omit Crossover cards because there is no Tamil roster.
  const baseEligible = allSpecials.filter((c) => {
    if (customDeck?.includeSpecialIds && customDeck.includeSpecialIds.length > 0) {
      return customDeck.includeSpecialIds.includes(c.id);
    }
    if (customDeck?.specialPowers) {
      if (!c.power || !customDeck.specialPowers.includes(c.power)) return false;
    }
    if (industryMode === 'telugu_only' && c.power === 'crossover' && !customDeck?.specialPowers?.includes('crossover')) {
      return false;
    }
    return true;
  });

  if (customDeck?.includeSpecialIds && customDeck.includeSpecialIds.length > 0) {
    return baseEligible;
  }

  const tierIds = getTierCardIdSet(tier);
  const inTier = baseEligible.filter((c) => tierIds.has(c.id));

  if (frequency === 'standard') {
    return inTier;
  }
  if (frequency === 'high') {
    // Include every eligible special card from Master Deck V2 (up to 25)
    return baseEligible;
  }
  // 'low': roughly half of the tier's special cards, keeping 1 per distinct power first
  const byPower = new Map<string, CardDefinition>();
  for (const c of inTier) {
    if (c.power && !byPower.has(c.power)) byPower.set(c.power, c);
  }
  const targetLow = Math.max(Math.min(inTier.length, 4), Math.round(inTier.length * 0.5));
  const picked = new Map<string, CardDefinition>();
  for (const c of byPower.values()) {
    if (picked.size < targetLow) picked.set(c.id, c);
  }
  for (const c of inTier) {
    if (picked.size < targetLow && !picked.has(c.id)) picked.set(c.id, c);
  }
  return [...picked.values()];
}

export function buildMatchDeck(
  settings: Pick<RoomSettings, 'difficulty' | 'industryMode' | 'specialFrequency' | 'customDeck'>,
  sourceCards?: CardDefinition[]
): CardDefinition[] {
  const all = sourceCards ?? getDeckWithOverrides();
  const tier: CoreDifficultyTier =
    settings.difficulty === 'custom' ? 'difficult' : normalizeDifficultyPreset(settings.difficulty) as CoreDifficultyTier;
  const industryMode = normalizeIndustryMode(settings.industryMode);
  const frequency = normalizeSpecialFrequency(settings.specialFrequency);
  const custom = settings.customDeck;
  const tierIds = getTierCardIdSet(tier);

  const celebrities = all.filter((c) => {
    if (c.type !== 'celebrity') return false;
    if (industryMode === 'telugu_only' && c.roster !== 'Telugu') return false;

    if (settings.difficulty === 'custom' && custom) {
      if (custom.excludeCelebrityIds?.includes(c.id)) return false;
      if (custom.includeCelebrityIds && custom.includeCelebrityIds.length > 0) {
        return custom.includeCelebrityIds.includes(c.id);
      }
      if (custom.categories && custom.categories.length > 0) {
        return custom.categories.includes(c.category);
      }
      return true;
    }

    if (!tierIds.has(c.id)) return false;
    if (custom?.excludeCelebrityIds?.includes(c.id)) return false;
    if (custom?.categories && custom.categories.length > 0 && !custom.categories.includes(c.category)) {
      return false;
    }
    return true;
  });

  // Explicit extra inclusions even when starting from a base tier
  if (settings.difficulty !== 'custom' && custom?.includeCelebrityIds && custom.includeCelebrityIds.length > 0) {
    const have = new Set(celebrities.map((c) => c.id));
    for (const c of all) {
      if (
        c.type === 'celebrity' &&
        !have.has(c.id) &&
        custom.includeCelebrityIds.includes(c.id) &&
        !custom.excludeCelebrityIds?.includes(c.id) &&
        (industryMode !== 'telugu_only' || c.roster === 'Telugu')
      ) {
        celebrities.push(c);
      }
    }
  }

  const allSpecials = all.filter((c) => c.type === 'special');
  const specials = selectSpecialCards(tier, frequency, allSpecials, industryMode, custom);

  return [...celebrities, ...specials].map((c) => ({ ...c }));
}

export function getMinimumRequiredCards(settings: Pick<RoomSettings, 'maxPlayers' | 'startingHandSize' | 'gameMode'>, playerCount?: number): number {
  const effectivePlayers = Math.max(2, playerCount ?? settings.maxPlayers);
  const handSize =
    settings.gameMode === 'quick'
      ? Math.min(settings.startingHandSize, 5)
      : settings.startingHandSize;
  // Need hands for every player + 1 center card + at least 3 draw cards for healthy flow
  return effectivePlayers * handSize + 4;
}

export function computeDeckPreview(
  settings: Pick<
    RoomSettings,
    'difficulty' | 'industryMode' | 'specialFrequency' | 'customDeck' | 'maxPlayers' | 'startingHandSize' | 'gameMode'
  >,
  movieDb: MovieDatabase,
  opts?: { playerCount?: number; sourceCards?: CardDefinition[] }
): DeckPreview {
  const deck = buildMatchDeck(settings, opts?.sourceCards);
  const byCategory: Record<CardCategory, number> = {
    actor: 0,
    heroine: 0,
    director: 0,
    music: 0,
    comedian: 0,
    support: 0,
    special: 0,
  };
  const byRoster: Record<'Telugu' | 'Tamil', number> = { Telugu: 0, Tamil: 0 };
  const byPower: Partial<Record<SpecialPower, number>> = {};

  const celebIds: string[] = [];
  for (const c of deck) {
    byCategory[c.category] += 1;
    if (c.roster) byRoster[c.roster] += 1;
    if (c.power) byPower[c.power] = (byPower[c.power] ?? 0) + 1;
    if (c.type === 'celebrity') celebIds.push(c.id);
  }

  const celebSet = new Set(celebIds);
  let verifiedEdges = 0;
  let isolatedCount = 0;
  let minDegree = celebIds.length > 0 ? Number.POSITIVE_INFINITY : 0;
  const lowConnectivityCardIds: string[] = [];

  for (const cid of celebIds) {
    const neighbors = movieDb.getPlayableCardIdsFor(cid).filter((nid) => celebSet.has(nid));
    const deg = neighbors.length;
    verifiedEdges += deg;
    if (deg < minDegree) minDegree = deg;
    if (deg === 0) isolatedCount += 1;
    if (deg <= 2) lowConnectivityCardIds.push(cid);
  }
  if (!Number.isFinite(minDegree)) minDegree = 0;

  const directedEdges = Math.floor(verifiedEdges / 2);
  const maxPossibleEdges = celebIds.length > 1 ? (celebIds.length * (celebIds.length - 1)) / 2 : 0;
  const densityPercent = maxPossibleEdges > 0 ? Number(((directedEdges / maxPossibleEdges) * 100).toFixed(1)) : 0;

  const minRequiredCards = getMinimumRequiredCards(settings, opts?.playerCount);
  const errors: string[] = [];
  const warnings: string[] = [];

  if (celebIds.length < 4) {
    errors.push('Select at least 4 celebrity cards to play.');
  }
  if (deck.length < minRequiredCards) {
    errors.push(
      `Deck has ${deck.length} cards, but ${minRequiredCards} are required for ${Math.max(2, opts?.playerCount ?? settings.maxPlayers)} players with ${settings.gameMode === 'quick' ? Math.min(settings.startingHandSize, 5) : settings.startingHandSize}-card hands.`
    );
  }
  if (celebIds.length >= 2 && directedEdges < Math.max(4, Math.floor(celebIds.length * 0.8))) {
    errors.push('Not enough verified movie connections in this custom deck. Add more connected celebrities.');
  }
  if (isolatedCount > 0) {
    warnings.push(`${isolatedCount} celebrity card${isolatedCount === 1 ? ' has' : 's have'} 0 verified in-deck connections (deadlock protection will guard opening centers).`);
  }
  if (normalizeIndustryMode(settings.industryMode) === 'telugu_only' && (byPower.crossover ?? 0) > 0) {
    warnings.push('Crossover cards have no Tamil celebrities to swap to in Telugu Only mode.');
  }

  return {
    version: DECK_TIER_VERSION,
    difficulty: normalizeDifficultyPreset(settings.difficulty),
    industryMode: normalizeIndustryMode(settings.industryMode),
    specialFrequency: normalizeSpecialFrequency(settings.specialFrequency),
    totalCards: deck.length,
    celebrityCount: celebIds.length,
    specialCount: byCategory.special,
    byCategory,
    byRoster,
    byPower,
    minRequiredCards,
    verifiedPairs: directedEdges,
    densityPercent,
    minDegree,
    isolatedCount,
    lowConnectivityCardIds,
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
