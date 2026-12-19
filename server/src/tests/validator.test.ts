import assert from 'node:assert/strict';
import test from 'node:test';
import { MovieDatabase } from '../db/movieDb.js';
import { getDeckStats, loadMasterDeck } from '../game/deck.js';
import { normalizeTitle, validateMovieConnection } from '../validation/movieValidator.js';

test('Master Deck V2 preserves exact 200-card distribution', () => {
  const deck = loadMasterDeck();
  assert.equal(deck.length, 200);
  const stats = getDeckStats();
  assert.deepEqual(stats.byCategory, {
    actor: 55,
    heroine: 40,
    director: 30,
    music: 15,
    comedian: 20,
    support: 15,
    special: 25,
  });
  assert.deepEqual(stats.byPower, {
    cut: 3,
    interval: 4,
    flashback: 3,
    crossover: 3,
    reboot: 3,
    double: 3,
    climax: 2,
    twist: 4,
  });
  // Verify V2 roster replacements 128–132
  const byId = new Map(deck.map((c) => [c.id, c]));
  assert.equal(byId.get('128')?.name, 'Rana Daggubati');
  assert.equal(byId.get('129')?.name, 'Mohan Babu');
  assert.equal(byId.get('130')?.name, 'Rajendra Prasad');
  assert.equal(byId.get('131')?.name, 'Meka Srikanth');
  assert.equal(byId.get('132')?.name, 'S. J. Suryah');
});

test('Title normalization handles case, spaces, punctuation, and Indic scripts', () => {
  assert.equal(normalizeTitle('Baahubali: The Beginning'), 'baahubalithebeginning');
  assert.equal(normalizeTitle('  arjun  reddy! '), 'arjunreddy');
  assert.equal(normalizeTitle('గోలీమార్'), 'గోలీమార్');
});

test('Movie validator handles exact, fuzzy typo, ambiguous, unknown, and invalid inputs accurately', () => {
  const db = new MovieDatabase();
  try {
    // Exact valid match: Rana Daggubati (128) & Prabhas (008) in Baahubali (2015)
    const exact = validateMovieConnection(db, '128', '008', 'Baahubali', 2015);
    assert.equal(exact.status, 'VALID_SOURCE_MATCH');
    assert.equal(exact.movie?.release_year, 2015);

    // Misspelled title triggers CLARIFY_TITLE (never auto-accepts fuzzy match silently)
    const fuzzy = validateMovieConnection(db, '013', '109', 'Arjun Redy');
    assert.equal(fuzzy.status, 'CLARIFY_TITLE');
    assert.ok((fuzzy.suggestions?.length ?? 0) > 0);

    // Missing movie returns UNKNOWN (never falsely rejects as wrong)
    const unknown = validateMovieConnection(db, '009', '078', 'Completely Fictional Nonexistent Movie 9999');
    assert.equal(unknown.status, 'UNKNOWN');

    // Duplicate card ID rejected as INVALID_INPUT
    const dup = validateMovieConnection(db, '009', '009', 'Pushpa');
    assert.equal(dup.status, 'INVALID_INPUT');

    // Special card ID rejected as INVALID_INPUT
    const special = validateMovieConnection(db, '176', '009', 'Pushpa');
    assert.equal(special.status, 'INVALID_INPUT');

    // Approved Telugu dub match: Soori (159) & Vetrimaaran (117) -> Vidudhala Part 1
    const dub = validateMovieConnection(db, '159', '117', 'Vidudhala Part 1');
    assert.equal(dub.status, 'VALID_SOURCE_MATCH');
  } finally {
    db.close();
  }
});
