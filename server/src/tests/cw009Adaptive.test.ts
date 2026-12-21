import assert from 'node:assert/strict';
import test from 'node:test';
import { MovieDatabase } from '../db/movieDb.js';
import { MemoryPresetStore } from '../db/presetStore.js';
import { XClassDatabase } from '../db/xclassDb.js';
import { getDeckWithOverrides } from '../game/deck.js';
import {
  buildMatchDeck,
  computeDeckPreview,
  DIFFICULTY_TARGET_COUNTS,
  EASY_TIER_IDS,
  getTierCardIdSet,
  MODERATE_ADD_IDS,
  NORMAL_ADD_IDS,
  DIFFICULT_ADD_IDS,
  normalizeDifficultyPreset,
} from '../game/difficultyTiers.js';
import { GameRoom } from '../game/gameEngine.js';
import { evaluatePartyVotes } from '../game/xclassHelpers.js';
import type { CardDefinition } from '../types.js';

const movieDb = new MovieDatabase();
const xclassDb = new XClassDatabase();

function totalCardsInRoom(snap: ReturnType<GameRoom['getSnapshotForPlayer']>, room: GameRoom): number {
  const persisted = room.toPersistedState();
  return (
    persisted.deck.length +
    persisted.discardPile.length +
    (persisted.centerCard ? 1 : 0) +
    persisted.players.reduce((sum, p) => sum + p.hand.length, 0) +
    0 * snap.deckCount
  );
}

function makeRoom(count: number, settings?: Parameters<typeof GameRoom.prototype.updateSettings>[1]) {
  const room = new GameRoom('900101', settings, movieDb, () => {}, xclassDb);
  room.disableLocalTimers = true;
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const res = room.addPlayer(`Player${i + 1}`, 'star', `tok_${i}_12345678901234`, `s_${i}`, i === 0);
    assert.ok(res.ok);
    ids.push(res.player.id);
    if (i > 0) room.toggleReady(res.player.id, true);
  }
  return { room, ids };
}

test('CW-009: exact difficulty tier counts, strict nesting, and zero duplicates across 200 cards', () => {
  const tiers = ['easy', 'moderate', 'normal', 'difficult'] as const;
  for (const tier of tiers) {
    const deck = buildMatchDeck({
      difficulty: tier,
      industryMode: 'telugu_tamil',
      specialFrequency: 'standard',
    });
    const target = DIFFICULTY_TARGET_COUNTS[tier];
    assert.equal(deck.length, target.total, `${tier} total`);
    const ids = new Set(deck.map((c) => c.id));
    assert.equal(ids.size, target.total, `${tier} unique IDs`);

    for (const cat of ['actor', 'heroine', 'director', 'music', 'comedian', 'support', 'special'] as const) {
      const cnt = deck.filter((c) => c.category === cat).length;
      assert.equal(cnt, target[cat], `${tier} ${cat}`);
    }
  }

  // Strict nesting easy ⊂ moderate ⊂ normal ⊂ difficult
  const easy = getTierCardIdSet('easy');
  const mod = getTierCardIdSet('moderate');
  const norm = getTierCardIdSet('normal');
  const diff = getTierCardIdSet('difficult');
  for (const id of easy) assert.ok(mod.has(id), `${id} in moderate`);
  for (const id of mod) assert.ok(norm.has(id), `${id} in normal`);
  for (const id of norm) assert.ok(diff.has(id), `${id} in difficult`);
  assert.equal(
    EASY_TIER_IDS.length + MODERATE_ADD_IDS.length + NORMAL_ADD_IDS.length + DIFFICULT_ADD_IDS.length,
    200
  );

  // Easy includes all 8 special powers
  const easyPowers = new Set(
    buildMatchDeck({ difficulty: 'easy', industryMode: 'telugu_tamil', specialFrequency: 'standard' })
      .filter((c) => c.type === 'special')
      .map((c) => c.power)
  );
  assert.equal(easyPowers.size, 8);

  // Legacy preset names map safely
  assert.equal(normalizeDifficultyPreset('balanced'), 'normal');
  assert.equal(normalizeDifficultyPreset('hard'), 'difficult');
});

test('CW-009: industry filter, special frequency, custom deck preview, and turn timer decoupling', () => {
  const teluguEasy = computeDeckPreview(
    { difficulty: 'easy', industryMode: 'telugu_only', specialFrequency: 'standard', maxPlayers: 4, startingHandSize: 5, gameMode: 'classic' },
    movieDb
  );
  assert.equal(teluguEasy.byRoster.Tamil, 0);
  assert.ok(teluguEasy.valid);
  assert.equal(teluguEasy.byPower.crossover ?? 0, 0);

  const noSpecials = buildMatchDeck({ difficulty: 'normal', industryMode: 'telugu_tamil', specialFrequency: 'off' });
  assert.equal(noSpecials.filter((c) => c.type === 'special').length, 0);
  assert.equal(noSpecials.length, 152);

  const lowSpecials = buildMatchDeck({ difficulty: 'normal', industryMode: 'telugu_tamil', specialFrequency: 'low' });
  const highSpecials = buildMatchDeck({ difficulty: 'normal', industryMode: 'telugu_tamil', specialFrequency: 'high' });
  assert.ok(lowSpecials.filter((c) => c.type === 'special').length < 23);
  assert.equal(highSpecials.filter((c) => c.type === 'special').length, 25);

  const tinyInvalid = computeDeckPreview(
    {
      difficulty: 'custom',
      industryMode: 'telugu_tamil',
      specialFrequency: 'off',
      customDeck: { includeCelebrityIds: ['001', '002'] },
      maxPlayers: 4,
      startingHandSize: 7,
      gameMode: 'classic',
    },
    movieDb
  );
  assert.equal(tinyInvalid.valid, false);
  assert.ok(tinyInvalid.errors.length > 0);

  // Turn timer is independent from difficulty
  const { room, ids } = makeRoom(2, { difficulty: 'easy', turnTimerSeconds: 30 });
  assert.equal(room.settings.difficulty, 'easy');
  assert.equal(room.settings.turnTimerSeconds, 30);
  assert.ok(room.updateSettings(ids[0], { turnTimerSeconds: 90 }).ok);
  assert.equal(room.settings.difficulty, 'easy');
  assert.equal(room.settings.turnTimerSeconds, 90);
  assert.ok(room.resetSettingsToDefaults(ids[0]).ok);
  assert.equal(room.settings.difficulty, 'normal');
  assert.equal(room.settings.turnTimerSeconds, 45);
});

test('CW-009: persistent preset CRUD enforces owner isolation', async () => {
  const store = new MemoryPresetStore();
  const saved = await store.save('owner_alpha_1', {
    name: 'Friday Telugu Fast',
    description: 'Easy Telugu-only 30s',
    settings: { difficulty: 'easy', industryMode: 'telugu_only', turnTimerSeconds: 30 },
  });
  assert.equal((await store.list('owner_alpha_1')).length, 1);
  assert.equal((await store.list('owner_beta_2')).length, 0);
  await assert.rejects(() => store.save('owner_beta_2', { id: saved.id, name: 'Hijack', settings: {} }));
  assert.equal(await store.remove('owner_beta_2', saved.id), false);
  assert.equal(await store.remove('owner_alpha_1', saved.id), true);
  assert.equal((await store.list('owner_alpha_1')).length, 0);
});

test('CW-009: settings lock, host-only shuffle controls, cooldown, and zero hand/center/discard mutation', () => {
  const { room, ids } = makeRoom(3, { difficulty: 'moderate', shuffleCooldownSeconds: 30 });
  const [host, p2] = ids;

  // Non-host cannot shuffle pre-match
  assert.equal(room.shufflePreMatch(p2).ok, false);
  assert.ok(room.shufflePreMatch(host).ok);
  assert.ok(room.shuffleRedealPreMatch(host).ok);

  assert.ok(room.startGame(host).ok);
  const snapStart = room.getSnapshotForPlayer(host);
  assert.equal(snapStart.initialDeckSize, 130);
  assert.equal(snapStart.deckLocked, true);
  assert.equal(totalCardsInRoom(snapStart, room), 130);

  // Settings locked after start
  const lockedRes = room.updateSettings(host, { difficulty: 'easy' });
  assert.equal(lockedRes.ok, false);
  assert.equal(lockedRes.code, 'SETTINGS_LOCKED');

  // Record hands, center, discard BEFORE in-match draw-pile shuffle
  const before = room.toPersistedState();
  assert.equal(room.shuffleDrawPile(p2).ok, false); // Non-host forbidden
  assert.ok(room.shuffleDrawPile(host).ok);
  const after = room.toPersistedState();

  assert.deepEqual(
    after.players.map((p) => p.hand.map((c) => c.id)),
    before.players.map((p) => p.hand.map((c) => c.id))
  );
  assert.equal(after.centerCard?.id, before.centerCard?.id);
  assert.deepEqual(after.discardPile.map((c) => c.id), before.discardPile.map((c) => c.id));
  assert.equal(after.deck.length, before.deck.length);

  // Cooldown blocks immediate second shuffle
  const cdRes = room.shuffleDrawPile(host);
  assert.equal(cdRes.ok, false);
  assert.equal(cdRes.code, 'SHUFFLE_COOLDOWN');
});

test('CW-009: random first turn does not always assign host seat 0', () => {
  const starters = new Set<number>();
  for (let trial = 0; trial < 30; trial++) {
    const { room, ids } = makeRoom(4, { difficulty: 'normal' });
    assert.ok(room.startGame(ids[0]).ok);
    const snap = room.getSnapshotForPlayer(ids[0]);
    assert.ok(snap.shuffleState.firstTurnSeatIndex !== null);
    starters.add(snap.shuffleState.firstTurnSeatIndex!);
    room.dispose();
  }
  assert.ok(starters.size >= 2, `Expected random seats across 30 trials, saw ${[...starters].join(',')}`);
});

test('CW-009: deadlock detection and safe recovery conserve exact card count', () => {
  const { room, ids } = makeRoom(2, { difficulty: 'normal', specialFrequency: 'off' });
  assert.ok(room.startGame(ids[0]).ok);
  const st = room.toPersistedState();
  const deckAll = getDeckWithOverrides();
  const connectedA = deckAll.find((c) => c.id === '001')!;
  const aNeighbors = new Set(movieDb.getPlayableCardIdsFor('001'));
  const connectedB = deckAll.find((c) => c.type === 'celebrity' && c.id !== '001' && aNeighbors.has(c.id))!;
  const centerCard: CardDefinition = {
    id: '999',
    name: 'Synthetic Isolated Star',
    category: 'actor',
    type: 'celebrity',
    roster: 'Telugu',
  };
  // Build a genuine deadlocked pool: center has 0 verified neighbors and 0 swap specials
  st.centerCard = centerCard;
  st.discardPile = [];
  st.players[0].hand = [connectedB];
  st.players[1].hand = [deckAll.find((c) => c.type === 'celebrity' && c.id !== '001' && c.id !== connectedB.id)!];
  st.deck = [connectedA];
  const expectedTotal = st.deck.length + st.discardPile.length + 1 + st.players.reduce((s, p) => s + p.hand.length, 0);

  const hydrated = GameRoom.fromPersistedState(st, movieDb, () => {}, xclassDb, { disableLocalTimers: true });
  const rec = hydrated.checkAndRecoverDeadlock();
  assert.equal(rec.detected, true);
  assert.equal(rec.recovered, true);
  assert.equal(rec.newCenterName, 'Chiranjeevi');
  const after = hydrated.toPersistedState();
  const afterTotal = after.deck.length + after.discardPile.length + 1 + after.players.reduce((s, p) => s + p.hand.length, 0);
  assert.equal(afterTotal, expectedTotal);
});

test('CW-009: XClass removes Truth/Dare timer, enforces unanimous voting, reject retry, postpone, decline, and custom prompts', () => {
  // Direct unit check on evaluatePartyVotes for unanimous rules
  assert.equal(evaluatePartyVotes(['a', 'b'], { a: 'confirm' }, 'unanimous', false), null);
  assert.equal(evaluatePartyVotes(['a', 'b'], { a: 'confirm' }, 'unanimous', true), 'inconclusive');
  assert.equal(evaluatePartyVotes(['a', 'b'], { a: 'confirm', b: 'dispute' }, 'unanimous', false), 'disputed');
  assert.equal(evaluatePartyVotes(['a', 'b'], { a: 'dispute' }, 'unanimous', false), 'disputed');
  assert.equal(evaluatePartyVotes(['a', 'b'], { a: 'confirm', b: 'confirm' }, 'unanimous', false), 'confirmed');

  const { room, ids } = makeRoom(3, {
    gameLevel: 'xclass',
    difficulty: 'normal',
    xclass: {
      hintKeysPerPlayer: 1,
      keyRestorationEnabled: true,
      maxRestores: 2,
      restoreCooldownTurns: 0,
      challengeKind: 'both',
      challengeSource: 'mixed',
      challengeMode: 'mixed',
      allowPlayerCustomPrompts: true,
      intensityFilter: 'all',
      tones: [],
      categories: [],
      allowedHintTypes: ['year', 'genre', 'masked_title', 'connection'],
      dareCountdownSeconds: 60, // MUST be forced to 0!
      confirmationPolicy: 'majority',
      regenerateLimit: 1,
      restoreOnSkip: true,
    },
  });
  const [host, p2, p3] = ids;
  assert.equal(room.settings.xclass.dareCountdownSeconds, 0);
  assert.equal(room.settings.xclass.confirmationPolicy, 'unanimous');
  assert.equal(room.settings.xclass.restoreOnSkip, false);

  // Custom prompt validation & non-host permission check
  const added = room.addCustomXClassPrompt(p2, {
    kind: 'truth',
    category: 'personal_truth',
    tone: 'cinema',
    prompt: 'Which Telugu climax made you stand up in the theatre?',
  });
  assert.ok(added.ok);
  assert.equal(
    room.addCustomXClassPrompt(p3, {
      kind: 'truth',
      category: 'personal_truth',
      tone: 'cinema',
      prompt: 'Which Telugu climax made you stand up in the theatre?',
    }).ok,
    false
  );

  assert.ok(room.startGame(host).ok);
  const starterId = room.getSnapshotForPlayer(host).activePlayerId!;
  const others = ids.filter((id) => id !== starterId);

  // Exhaust starter's single key using a valid connection hint (if hand has one, else mutate test state safely via persisted roundtrip)
  const st = room.toPersistedState();
  const starterXc = st.xclassPlayers.find(([id]) => id === starterId)!;
  starterXc[1].keysRemaining = 0;
  starterXc[1].partyChallengeQueued = true;
  const r2 = GameRoom.fromPersistedState(st, movieDb, () => {}, xclassDb, { disableLocalTimers: true });

  // Ending turn launches Truth or Dare intermission with NO countdown timer
  assert.ok(r2.drawCardPassTurn(starterId).ok);
  const snapInter = r2.getSnapshotForPlayer(starterId);
  assert.equal(snapInter.phase, 'party_intermission');
  const offer1 = snapInter.xclass!.activePartyOffer!;
  assert.equal(offer1.deadlineAt, null);
  assert.equal(offer1.frozenCountdownSeconds, 0);
  assert.equal(offer1.frozenPolicy, 'unanimous');
  const prompt1Text = offer1.prompt;

  // Voluntary decline swaps to a DIFFERENT unseen prompt
  assert.ok(r2.declinePartyOffer(starterId).ok);
  const offerDeclined = r2.getSnapshotForPlayer(starterId).xclass!.activePartyOffer!;
  assert.notEqual(offerDeclined.id, offer1.id);
  assert.notEqual(offerDeclined.prompt, prompt1Text);

  // Request approval — ALL other players (even if one disconnects!) are eligible voters
  r2.setPlayerSocket(others[1], null, { resolveVotes: false, reassignHost: false });
  assert.ok(r2.markPartyDone(starterId).ok);
  const votingSnap = r2.getSnapshotForPlayer(starterId);
  const votingOffer = votingSnap.xclass!.activePartyOffer!;
  assert.equal(votingOffer.deadlineAt, null);
  assert.equal(votingOffer.eligibleVoterIds.length, 2);

  // Self-approval forbidden
  assert.equal(r2.castPartyVote(starterId, 'confirm').ok, false);

  // One approve + one offline missing vote -> MUST remain pending (offline NEVER counts as approval!)
  assert.ok(r2.castPartyVote(others[0], 'confirm').ok);
  assert.equal(r2.getSnapshotForPlayer(starterId).phase, 'party_intermission');
  // Duplicate vote ignored
  const dup = r2.castPartyVote(others[0], 'dispute');
  assert.equal(dup.ok, true);
  assert.equal(dup.replayed, true);
  assert.equal(r2.getSnapshotForPlayer(starterId).xclass!.activePartyOffer!.votes[others[0]], 'confirm');

  // Postpone allows match to continue cleanly without restoring keys!
  assert.ok(r2.postponePartyOffer(starterId).ok);
  assert.notEqual(r2.getSnapshotForPlayer(starterId).phase, 'party_intermission');
  assert.equal(r2.getSnapshotForPlayer(starterId).xclass!.self.keysRemaining, 0);
  assert.equal(r2.getSnapshotForPlayer(starterId).xclass!.self.postponedChallenge, true);

  // Single reject denies restoration and queues a DIFFERENT retry challenge on next turn
  const persistedPost = r2.toPersistedState();
  const r3 = GameRoom.fromPersistedState(persistedPost, movieDb, () => {}, xclassDb, { disableLocalTimers: true });
  assert.equal(r3.getSnapshotForPlayer(starterId).xclass!.self.postponedChallenge, true);
  // Advance turns back to starter
  while (r3.getSnapshotForPlayer(starterId).activePlayerId !== starterId || r3.getSnapshotForPlayer(starterId).phase !== 'awaiting_move') {
    const cur = r3.getSnapshotForPlayer(starterId).activePlayerId!;
    assert.ok(r3.drawCardPassTurn(cur).ok);
  }
  assert.ok(r3.drawCardPassTurn(starterId).ok); // finishes turn -> resumes postponed voting!
  assert.equal(r3.getSnapshotForPlayer(starterId).phase, 'party_intermission');
  assert.ok(r3.castPartyVote(others[1], 'dispute').ok); // single reject!
  assert.equal(r3.getSnapshotForPlayer(starterId).xclass!.self.keysRemaining, 0);
  assert.equal(r3.getSnapshotForPlayer(starterId).xclass!.self.partyChallengeQueued, true);

  // Next eligible turn -> receives a DIFFERENT retry challenge -> unanimous approve restores keys!
  while (r3.getSnapshotForPlayer(starterId).activePlayerId !== starterId || r3.getSnapshotForPlayer(starterId).phase !== 'awaiting_move') {
    const cur = r3.getSnapshotForPlayer(starterId).activePlayerId!;
    assert.ok(r3.drawCardPassTurn(cur).ok);
  }
  assert.ok(r3.drawCardPassTurn(starterId).ok);
  const retryOffer = r3.getSnapshotForPlayer(starterId).xclass!.activePartyOffer!;
  assert.equal(retryOffer.retryOnNextTurn, true);
  assert.notEqual(retryOffer.prompt, offerDeclined.prompt);
  assert.ok(r3.markPartyDone(starterId).ok);
  assert.ok(r3.castPartyVote(others[0], 'confirm').ok);
  assert.ok(r3.castPartyVote(others[1], 'confirm').ok);
  assert.equal(r3.getSnapshotForPlayer(starterId).xclass!.self.keysRemaining, 1);

  room.dispose();
  r2.dispose();
  r3.dispose();
});
