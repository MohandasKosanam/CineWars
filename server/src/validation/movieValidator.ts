import type { MovieDatabase } from '../db/movieDb.js';
import type { TitleSuggestion, ValidationResult } from '../types.js';

/**
 * Normalize movie titles consistently with Movie Database V2:
 * NFKC normalization + casefold + keep letters, marks, numbers across Latin, Telugu & Tamil scripts.
 */
export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

/**
 * Secondary soft normalization for common Roman/digit/spelling variants
 * (e.g., "Part I" -> "part1", "Chapter 2" -> "chapter2", collapsed double vowels/consonants).
 * Used ONLY to surface confirmation candidates — never to auto-accept an unconfirmed match.
 */
function phoneticKey(normalized: string): string {
  return normalized
    .replace(/partiii$/g, 'part3')
    .replace(/partii$/g, 'part2')
    .replace(/parti$/g, 'part1')
    .replace(/chapterii$/g, 'chapter2')
    .replace(/chapteri$/g, 'chapter1')
    .replace(/aa+/g, 'a')
    .replace(/ee+/g, 'i')
    .replace(/oo+/g, 'u')
    .replace(/uu+/g, 'u')
    .replace(/([bcdfghjklmnpqrstvwxyz])\1+/g, '$1')
    .replace(/ph/g, 'f')
    .replace(/bh/g, 'b')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/sh/g, 's');
}

/**
 * Levenshtein-based similarity ratio in [0, 1].
 */
export function similarityRatio(a: string, b: string): number {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  if (a === b) return 1;

  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > Math.max(m, n) * 0.5 && Math.min(m, n) > 4) {
    return 0;
  }

  // Optimal string alignment (restricted Damerau-Levenshtein) handles adjacent transpositions
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = best;
    }
  }
  const dist = dp[m][n];
  return 1 - dist / Math.max(m, n);
}

/**
 * Authoritative server-side movie connection validation.
 * Mirrors Movie Database V2 rules strictly:
 * - Exact normalized title + both celebrities credited + eligible release => VALID_SOURCE_MATCH
 * - Multiple eligible matches => CLARIFY_YEAR
 * - Close typo/transliteration match on a shared credit => CLARIFY_TITLE (player confirms, then exact lookup runs)
 * - Title found but incomplete credit or unverified Tamil dub => MANUAL_REVIEW (no automatic penalty!)
 * - No matching record => UNKNOWN (absence is NOT proof of an incorrect answer!)
 */
export function validateMovieConnection(
  db: MovieDatabase,
  cardA: string,
  cardB: string,
  title: string,
  year?: number | null
): ValidationResult {
  const normA = String(cardA).padStart(3, '0');
  const normB = String(cardB).padStart(3, '0');

  if (normA === normB) {
    return { status: 'INVALID_INPUT', reason: 'Choose two different celebrity cards.' };
  }

  const celebIds = db.getCelebrityIdsForCards(normA, normB);
  if (celebIds.length !== 2) {
    return { status: 'INVALID_INPUT', reason: 'Unknown or special card ID.' };
  }

  const normalized = normalizeTitle(title);
  if (!normalized) {
    return { status: 'INVALID_INPUT', reason: 'Movie title cannot be empty.' };
  }

  const exactMovies = db.findMoviesByNormalizedTitle(normalized, year);

  if (exactMovies.length === 0) {
    const sharedOptions = db.getSharedMovieTitles(celebIds[0], celebIds[1]);
    const inputPhonetic = phoneticKey(normalized);
    const seen = new Set<string>();
    const scored: TitleSuggestion[] = [];

    for (const opt of sharedOptions) {
      const dedupeKey = `${opt.movie_id}:${opt.normalized_title}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const directRatio = similarityRatio(normalized, opt.normalized_title);
      const phoneticRatio = similarityRatio(inputPhonetic, phoneticKey(opt.normalized_title));
      // Blend generously enough for Telugu/Tamil transliteration typos while guarding unrelated titles
      const score = Math.max(directRatio, phoneticRatio * 0.96);

      if (score >= 0.72) {
        scored.push({
          movie_id: opt.movie_id,
          title: opt.title,
          normalized_title: opt.normalized_title,
          release_year: opt.release_year,
          similarity: Math.round(score * 1000) / 1000,
        });
      }
    }

    scored.sort((a, b) => b.similarity - a.similarity);

    // Deduplicate by movie_id keeping highest-scoring title variant
    const bestByMovie = new Map<string, TitleSuggestion>();
    for (const s of scored) {
      const prev = bestByMovie.get(s.movie_id);
      if (!prev || s.similarity > prev.similarity) {
        bestByMovie.set(s.movie_id, s);
      }
    }
    const suggestions = [...bestByMovie.values()].slice(0, 5);

    if (suggestions.length > 0) {
      return {
        status: 'CLARIFY_TITLE',
        suggestions,
        reason: 'Did you mean one of these verified titles? Confirm to validate.',
      };
    }

    return {
      status: 'UNKNOWN',
      suggestions: [],
      reason: 'Not found in Movie Database V2. Missing records do not prove a movie is incorrect.',
    };
  }

  const valid = [];
  const pending = [];

  for (const m of exactMovies) {
    const matched = db.countMatchedCelebrities(m.movie_id, celebIds[0], celebIds[1]);
    const enriched = { ...m, matched_people: matched };
    if (
      matched === 2 &&
      (m.eligibility === 'telugu_original' || m.eligibility === 'telugu_dub_approved')
    ) {
      valid.push(enriched);
    } else {
      pending.push(enriched);
    }
  }

  if (valid.length === 1) {
    return { status: 'VALID_SOURCE_MATCH', movie: valid[0] };
  }
  if (valid.length > 1) {
    return {
      status: 'CLARIFY_YEAR',
      movies: valid,
      reason: 'Multiple eligible films share this title. Select the release year.',
    };
  }

  return {
    status: 'MANUAL_REVIEW',
    movies: pending,
    reason:
      'Credits or Telugu-dubbing evidence are incomplete in the database. Players should verify manually rather than penalizing automatically.',
  };
}
