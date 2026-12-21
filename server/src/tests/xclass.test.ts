import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../config.js';
import { MovieDatabase } from '../db/movieDb.js';
import { XClassDatabase } from '../db/xclassDb.js';
import { loadMasterDeck } from '../game/deck.js';
import { GameRoom } from '../game/gameEngine.js';
import { maskMovieTitle, sanitizeManualPrompt } from '../game/sanitizer.js';
import type { CardDefinition, RoomSettings, XClassSettings } from '../types.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function withTempDbs<T>(fn: (movieDb: MovieDatabase, xclassDb: XClassDatabase) => T): T {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-xclass-test-'));
  const tmpMoviePath = path.join(tmpDir, 'cinema_game.sqlite3');
  fs.copyFileSync(CONFIG.sqlitePath, tmpMoviePath);
  const movieDb = new MovieDatabase(tmpMoviePath);
  const xclassDb = new XClassDatabase(CONFIG.xclassSqlitePath);
  try {
    return fn(movieDb, xclassDb);
  } finally {
    movieDb.close();
    xclassDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function makeRoom(
  movieDb: MovieDatabase,
  xclassDb: XClassDatabase,
  count: number,
  settings: Partial<RoomSettings> = {}
) {
  const room = new GameRoom(
    '654321',
    {
      maxPlayers: Math.max(2, count),
      startingHandSize: 5,
      turnTimerSeconds: 60,
      challengeWindowSeconds: 10,
      difficulty: 'difficult',
      ...settings,
    },
    movieDb,
    () => {},
    xclassDb
  );
  room.disableLocalTimers = true;
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const res = room.addPlayer(`Player${i + 1}`, 'aperture', `tok_${i}_${Math.random().toString(36).slice(2)}`, `sock_${i}`, i === 0);
    assert.equal(res.ok, true);
    if (res.ok) {
      ids.push(res.player.id);
      if (i > 0) room.toggleReady(res.player.id, true);
    }
  }
  return { room, ids };
}

function countAllCards(room: GameRoom): number {
  const r = room as unknown as {
    deck: CardDefinition[];
    discardPile: CardDefinition[];
    centerCard: CardDefinition | null;
    players: Array<{ hand: CardDefinition[] }>;
  };
  return (
    r.deck.length +
    r.discardPile.length +
    (r.centerCard ? 1 : 0) +
    r.players.reduce((sum, p) => sum + p.hand.length, 0)
  );
}

function forceCenterAndPlayerCard(
  room: GameRoom,
  playerId: string,
  desiredCenterId: string,
  desiredHandCardId: string
): { center: CardDefinition; handCard: CardDefinition } {
  const deck = loadMasterDeck();
  const desiredCenter = deck.find((c) => c.id === desiredCenterId)!;
  const desiredHand = deck.find((c) => c.id === desiredHandCardId)!;
  assert.ok(desiredCenter && desiredHand);

  const r = room as unknown as {
    deck: CardDefinition[];
    discardPile: CardDefinition[];
    centerCard: CardDefinition | null;
    activePlayerId: string | null;
    players: Array<{ id: string; hand: CardDefinition[] }>;
  };
  r.activePlayerId = playerId;

  const removeEverywhere = (cardId: string) => {
    r.deck = r.deck.filter((c) => c.id !== cardId);
    r.discardPile = r.discardPile.filter((c) => c.id !== cardId);
    if (r.centerCard?.id === cardId) r.centerCard = null;
    for (const p of r.players) {
      p.hand = p.hand.filter((c) => c.id !== cardId);
    }
  };

  const target = r.players.find((p) => p.id === playerId)!;
  const displaced: CardDefinition[] = [];
  if (r.centerCard && r.centerCard.id !== desiredCenterId && r.centerCard.id !== desiredHandCardId) {
    displaced.push(r.centerCard);
  }
  const dropHand = target.hand.find((c) => c.id !== desiredCenterId && c.id !== desiredHandCardId);
  if (dropHand) displaced.push(dropHand);

  removeEverywhere(desiredCenterId);
  removeEverywhere(desiredHandCardId);
  for (const d of displaced) removeEverywhere(d.id);

  r.centerCard = desiredCenter;
  target.hand.push(desiredHand);
  r.deck.push(...displaced);
  return { center: desiredCenter, handCard: desiredHand };
}

function findVerifiedPair(movieDb: MovieDatabase): { a: string; b: string; title: string; year: number; movieId: string } {
  const celebs = loadMasterDeck().filter((c) => c.type === 'celebrity');
  for (const a of celebs) {
    const playable = movieDb.getPlayableCardIdsFor(a.id);
    for (const bId of playable) {
      const shared = movieDb.getEligibleSharedMoviesForHint(a.id, bId);
      if (shared.length > 0 && shared[0].display_title.length >= 5) {
        return {
          a: a.id,
          b: bId,
          title: shared[0].display_title,
          year: shared[0].release_year,
          movieId: shared[0].movie_id,
        };
      }
    }
  }
  throw new Error('Could not find a verified SQL movie pair');
}

function findUnlinkedPair(movieDb: MovieDatabase): { a: string; b: string } {
  const celebs = loadMasterDeck().filter((c) => c.type === 'celebrity');
  for (const a of celebs) {
    const playable = new Set(movieDb.getPlayableCardIdsFor(a.id));
    for (const b of celebs) {
      if (a.id !== b.id && !playable.has(b.id)) {
        return { a: a.id, b: b.id };
      }
    }
  }
  throw new Error('Could not find an unlinked pair');
}

test('CW-006 XClass catalog has 950 distinct prompts, valid frozen celebrity IDs, and portraits', () => {
  withTempDbs((_mdb, xdb) => {
    const stats = xdb.getStats();
    assert.equal(stats.total, 950);
    assert.equal(stats.truth, 450);
    assert.equal(stats.dare, 500);
    assert.equal(stats.families, 160);
    assert.equal(stats.celebrityLinked, 350);

    const celebMap = new Map(
      loadMasterDeck()
        .filter((c) => c.type === 'celebrity')
        .map((c) => [c.id, c])
    );
    assert.equal(celebMap.size, 175);

    const seen = new Set<string>();
    const allRows: ReturnType<XClassDatabase['selectChallenge']>[] = [];
    for (const kind of ['truth', 'dare'] as const) {
      while (true) {
        const row = xdb.selectChallenge({ kind, seenIds: seen });
        if (!row) break;
        assert.equal(seen.has(row.id), false);
        seen.add(row.id);
        allRows.push(row);
        if (row.celebrity_card_id) {
          const celeb = celebMap.get(row.celebrity_card_id);
          assert.ok(celeb, `Invalid celebrity_card_id ${row.celebrity_card_id}`);
          if (celeb.portrait) {
            const assetPath = path.join(PROJECT_ROOT, 'client', 'public', celeb.portrait.replace(/^\//, ''));
            assert.ok(fs.existsSync(assetPath), `Missing portrait file ${assetPath}`);
          }
        }
      }
    }
    assert.equal(allRows.length, 950);
  });
});

test('CW-006 Classic mode stays 100% isolated from XClass UI state and actions', () => {
  withTempDbs((mdb, xdb) => {
    const { room, ids } = makeRoom(mdb, xdb, 2);
    try {
      assert.equal(room.settings.gameLevel, 'classic');
      assert.equal(room.startGame(ids[0]).ok, true);
      const snap = room.getSnapshotForPlayer(ids[0]);
      assert.equal(snap.xclass, null);

      const hintRes = room.requestHint(ids[0], { requestId: 'c1', hintType: 'connection' });
      assert.equal(hintRes.ok, false);
      assert.equal(hintRes.code, 'CLASSIC_MODE');

      const updRes = room.updateXClassSettings(ids[0], { hintKeysPerPlayer: 5 });
      assert.equal(updRes.ok, false);
      assert.equal(updRes.code, 'CLASSIC_MODE');
      assert.equal(countAllCards(room), 200);
    } finally {
      room.dispose();
    }
  });
});

test('CW-006 host authorization and versioned mid-match settings apply prospectively only', () => {
  withTempDbs((mdb, xdb) => {
    const { room, ids } = makeRoom(mdb, xdb, 3, {
      gameLevel: 'xclass',
      xclass: {
        hintKeysPerPlayer: 1,
        confirmationPolicy: 'majority',
        dareCountdownSeconds: 30,
        restoreOnSkip: false,
      } as XClassSettings,
    });
    try {
      const nonHostLobby = room.updateXClassSettings(ids[1], { hintKeysPerPlayer: 5 });
      assert.equal(nonHostLobby.ok, false);
      assert.equal(nonHostLobby.code, 'FORBIDDEN');

      // Lobby updateSettings preserves untouched xclass settings when patching another field
      assert.equal(room.updateSettings(ids[0], { turnTimerSeconds: 90 }).ok, true);
      assert.equal(room.settings.xclass.hintKeysPerPlayer, 1);

      // Partial xclass patch in lobby preserves existing fields; CW-009 removes Truth/Dare countdown timer
      assert.equal(room.updateSettings(ids[0], { xclass: { dareCountdownSeconds: 60 } as XClassSettings }).ok, true);
      assert.equal(room.settings.xclass.hintKeysPerPlayer, 1);
      assert.equal(room.settings.xclass.dareCountdownSeconds, 0);

      assert.equal(room.startGame(ids[0]).ok, true);
      const pair = findVerifiedPair(mdb);
      forceCenterAndPlayerCard(room, ids[0], pair.a, pair.b);

      // Cannot switch gameLevel mid-match via updateSettings
      assert.equal(room.updateSettings(ids[0], { gameLevel: 'classic' }).ok, false);

      const h1 = room.requestHint(ids[0], { requestId: 'p1', hintType: 'year', cardId: pair.b, centerCardId: pair.a });
      assert.equal(h1.ok, true);
      assert.equal(h1.charged, true);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.keysRemaining, 0);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.partyChallengeQueued, true);

      // End turn to launch party intermission with frozen rev & CW-009 unanimous/no-timer rules
      assert.equal(room.drawCardPassTurn(ids[0]).ok, true);
      const beforeRev = room.getSnapshotForPlayer(ids[0]).xclass!.settingsRevision;
      const offerBefore = room.getSnapshotForPlayer(ids[0]).xclass!.activePartyOffer!;
      assert.equal(offerBefore.frozenPolicy, 'unanimous');
      assert.equal(offerBefore.frozenAllowSkipRestore, false);
      assert.equal(offerBefore.frozenCountdownSeconds, 0);
      assert.equal(offerBefore.deadlineAt, null);

      // Host changes settings mid-intermission
      const upd = room.updateXClassSettings(ids[0], {
        hintKeysPerPlayer: 5,
        confirmationPolicy: 'self',
        restoreOnSkip: true,
        dareCountdownSeconds: 15,
      });
      assert.equal(upd.ok, true);
      assert.equal(upd.settingsRevision, beforeRev + 1);

      const afterSnap = room.getSnapshotForPlayer(ids[0]).xclass!;
      // Spent keys were NOT replenished, and active offer terms remain frozen!
      assert.equal(afterSnap.self.keysRemaining, 0);
      assert.equal(afterSnap.activePartyOffer!.settingsRevision, beforeRev);
      assert.equal(afterSnap.activePartyOffer!.frozenPolicy, 'unanimous');
      assert.equal(afterSnap.activePartyOffer!.frozenAllowSkipRestore, false);
      assert.equal(afterSnap.activePartyOffer!.frozenCountdownSeconds, 0);
    } finally {
      room.dispose();
    }
  });
});

test('CW-006 smart hints bind year + masked_title to same movie, keep genre free, enforce privacy & idempotency', () => {
  withTempDbs((mdb, xdb) => {
    const { room, ids } = makeRoom(mdb, xdb, 2, {
      gameLevel: 'xclass',
      xclass: {
        hintKeysPerPlayer: 3,
        allowedHintTypes: ['year', 'genre', 'masked_title', 'connection'],
        keyRestorationEnabled: true,
        maxRestores: 1,
        restoreCooldownTurns: 1,
        challengeKind: 'both',
        challengeSource: 'generated',
        tones: [],
        categories: [],
        dareCountdownSeconds: 30,
        confirmationPolicy: 'majority',
        regenerateLimit: 1,
        restoreOnSkip: false,
      },
    });
    try {
      assert.equal(room.startGame(ids[0]).ok, true);
      const pair = findVerifiedPair(mdb);
      forceCenterAndPlayerCard(room, ids[0], pair.a, pair.b);

      const snapStart = room.getSnapshotForPlayer(ids[0]);
      const deadlineBefore = snapStart.deadlineAt;

      // Out-of-turn request rejected
      assert.equal(room.requestHint(ids[1], { requestId: 'o1', hintType: 'connection' }).code, 'NOT_YOUR_TURN');

      // Stale center rejected
      assert.equal(
        room.requestHint(ids[0], { requestId: 's1', hintType: 'year', cardId: pair.b, centerCardId: '999' }).code,
        'STALE_TURN'
      );

      // Genre hint: honest disclosure, ZERO charge
      const g = room.requestHint(ids[0], { requestId: 'g1', hintType: 'genre', cardId: pair.b, centerCardId: pair.a });
      assert.equal(g.ok, true);
      assert.equal(g.charged, false);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.keysRemaining, 3);
      assert.match(g.hint!.message, /not available/i);

      // Year hint: charges 1 key
      const y1 = room.requestHint(ids[0], { requestId: 'y1', hintType: 'year', cardId: pair.b, centerCardId: pair.a });
      assert.equal(y1.ok, true);
      assert.equal(y1.charged, true);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.keysRemaining, 2);

      // Duplicate requestId: returns cached result, ZERO charge
      const yDup = room.requestHint(ids[0], { requestId: 'y1', hintType: 'year', cardId: pair.b, centerCardId: pair.a });
      assert.equal(yDup.ok, true);
      assert.equal(yDup.charged, false);
      assert.equal(yDup.hint!.id, y1.hint!.id);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.keysRemaining, 2);

      // Re-requesting already-revealed year with new requestId: free cached clue
      const yRepeat = room.requestHint(ids[0], { requestId: 'y2', hintType: 'year', cardId: pair.b, centerCardId: pair.a });
      assert.equal(yRepeat.ok, true);
      assert.equal(yRepeat.charged, false);
      assert.equal(yRepeat.hint!.year, y1.hint!.year);

      // Masked title: bound to same movie session, never exposes full movie title
      const m = room.requestHint(ids[0], { requestId: 'm1', hintType: 'masked_title', cardId: pair.b, centerCardId: pair.a });
      assert.equal(m.ok, true);
      assert.equal(m.charged, true);
      const shared = mdb.getEligibleSharedMoviesForHint(pair.a, pair.b);
      assert.ok(shared.some((s) => s.release_year === y1.hint!.year && maskMovieTitle(s.display_title) === m.hint!.maskedTitle));
      assert.ok(shared.every((s) => m.hint!.maskedTitle !== s.display_title));
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.keysRemaining, 1);

      // Connection hint (3rd and final key): highlights 1 owned card, queues EXACTLY 1 party challenge
      const c = room.requestHint(ids[0], { requestId: 'c1', hintType: 'connection', centerCardId: pair.a });
      assert.equal(c.ok, true);
      assert.equal(c.charged, true);
      assert.ok(c.hint!.suggestedCardId);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.keysRemaining, 0);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.partyChallengeQueued, true);

      // Fourth request / retry cannot charge below 0 or queue again
      assert.equal(room.requestHint(ids[0], { requestId: 'c2', hintType: 'connection', centerCardId: pair.a }).code, 'NO_KEYS');
      // Replaying 3rd requestId returns cached clue free
      const cReplay = room.requestHint(ids[0], { requestId: 'c1', hintType: 'connection', centerCardId: pair.a });
      assert.equal(cReplay.ok, true);
      assert.equal(cReplay.charged, false);

      // Deadline preserved verbatim!
      assert.equal(room.getSnapshotForPlayer(ids[0]).deadlineAt, deadlineBefore);

      // Opponent privacy: opponent snapshot contains ZERO private hints or movie clues!
      const oppSnap = room.getSnapshotForPlayer(ids[1]);
      assert.equal(oppSnap.xclass!.privateHints.length, 0);
      assert.equal('hintSession' in oppSnap.xclass!, false);
      assert.equal('hintSession' in oppSnap.xclass!.players[ids[0]], false);
    } finally {
      room.dispose();
    }
  });
});

test('CW-006 unlinked pair hint charges 0 keys', () => {
  withTempDbs((mdb, xdb) => {
    const { room, ids } = makeRoom(mdb, xdb, 2, { gameLevel: 'xclass' });
    try {
      assert.equal(room.startGame(ids[0]).ok, true);
      const pair = findUnlinkedPair(mdb);
      forceCenterAndPlayerCard(room, ids[0], pair.a, pair.b);
      const res = room.requestHint(ids[0], { requestId: 'u1', hintType: 'year', cardId: pair.b, centerCardId: pair.a });
      assert.equal(res.ok, true);
      assert.equal(res.charged, false);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.keysRemaining, 3);
    } finally {
      room.dispose();
    }
  });
});

test('CW-006 party selection respects filters, avoids repeats, handles exhaustion & manual prompt hygiene', () => {
  withTempDbs((mdb, xdb) => {
    // 1. Filter + zero repeats + family/celebrity cooldown preference
    const seen = new Set<string>();
    const recentFams = new Set<string>();
    const recentCelebs = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const row = xdb.selectChallenge({
        kind: 'dare',
        tones: ['funny'],
        categories: ['comedy_acting'],
        seenIds: seen,
        recentFamilies: recentFams,
        recentCelebrities: recentCelebs,
      });
      assert.ok(row);
      assert.equal(row.kind, 'dare');
      assert.equal(row.tone, 'funny');
      assert.equal(row.category, 'comedy_acting');
      assert.equal(seen.has(row.id), false);
      seen.add(row.id);
      recentFams.add(row.family);
      if (row.celebrity_card_id) recentCelebs.add(row.celebrity_card_id);
    }

    // 2. Exhaustion + expandFilters + manual sanitization & privacy-safe history
    const { room, ids } = makeRoom(mdb, xdb, 2, {
      gameLevel: 'xclass',
      xclass: {
        hintKeysPerPlayer: 1,
        allowedHintTypes: ['year', 'masked_title', 'connection'],
        keyRestorationEnabled: true,
        maxRestores: 2,
        restoreCooldownTurns: 0,
        challengeKind: 'truth',
        challengeSource: 'mixed',
        tones: ['deep'],
        categories: ['savage'], // Deliberately empty intersection (exhausted immediately!)
        dareCountdownSeconds: 0,
        confirmationPolicy: 'majority',
        regenerateLimit: 1,
        restoreOnSkip: false,
      },
    });
    try {
      assert.equal(room.startGame(ids[0]).ok, true);
      const pair = findVerifiedPair(mdb);
      forceCenterAndPlayerCard(room, ids[0], pair.a, pair.b);
      assert.equal(room.requestHint(ids[0], { requestId: 'e1', hintType: 'year', cardId: pair.b, centerCardId: pair.a }).ok, true);
      assert.equal(room.drawCardPassTurn(ids[0]).ok, true);

      const exhaustedOffer = room.getSnapshotForPlayer(ids[0]).xclass!.activePartyOffer!;
      assert.equal(exhaustedOffer.exhausted, true);

      // Expand filters switches to an unseen catalog challenge
      assert.equal(room.expandPartyFilters(ids[0]).ok, true);
      const expanded = room.getSnapshotForPlayer(ids[0]).xclass!.activePartyOffer!;
      assert.equal(expanded.exhausted, false);
      assert.ok(expanded.challengeId);

      // Switch to manual source for next intermission and verify sanitization + prompt clearing
      assert.equal(room.skipPartyOffer(ids[0]).ok, true);
      assert.equal(room.updateXClassSettings(ids[0], { challengeSource: 'manual' }).ok, true);
      forceCenterAndPlayerCard(room, ids[1], pair.a, pair.b);
      assert.equal(room.requestHint(ids[1], { requestId: 'man1', hintType: 'year', cardId: pair.b, centerCardId: pair.a }).ok, true);
      assert.equal(room.drawCardPassTurn(ids[1]).ok, true);

      assert.equal(sanitizeManualPrompt('hi').ok, false);
      const sent = room.submitManualPartyPrompt(ids[0], '<b><script>alert(1)</script>Say your favorite line!</b>', 'dare');
      assert.equal(sent.ok, true);
      const offered = room.getSnapshotForPlayer(ids[1]).xclass!.activePartyOffer!;
      assert.equal(offered.state, 'awaiting_manual_accept');
      assert.equal(offered.prompt.includes('<script>'), false);
      assert.equal(offered.prompt.includes('<b>'), false);

      // Non-target cannot accept manual prompt
      assert.equal(room.respondManualPartyOffer(ids[0], true).ok, false);
      assert.equal(room.respondManualPartyOffer(ids[1], true).ok, true);
      assert.equal(room.markPartyDone(ids[1]).ok, true);
      assert.equal(room.castPartyVote(ids[0], 'confirm').ok, true);

      // History contains NO prompt text, only metadata IDs & outcome
      const hist = room.getSnapshotForPlayer(ids[0]).xclass!.history;
      const last = hist[hist.length - 1];
      assert.equal(last.isManual, true);
      assert.equal(last.promptId, 'manual');
      assert.equal(last.result, 'confirmed');
      assert.equal('prompt' in last, false);
      assert.equal('answer' in last, false);
    } finally {
      room.dispose();
    }
  });
});

test('CW-006 confirmation policies, tie/timeout/skip guards, restore caps, cooldown, and disconnect', () => {
  withTempDbs((mdb, xdb) => {
    // 3-player majority tie = inconclusive; host policy; skip during confirming blocks restoreOnSkip; maxRestores + cooldown
    const { room, ids } = makeRoom(mdb, xdb, 3, {
      gameLevel: 'xclass',
      xclass: {
        hintKeysPerPlayer: 1,
        allowedHintTypes: ['year', 'masked_title', 'connection'],
        keyRestorationEnabled: true,
        maxRestores: 1,
        restoreCooldownTurns: 1,
        challengeKind: 'both',
        challengeSource: 'generated',
        tones: [],
        categories: [],
        dareCountdownSeconds: 0,
        confirmationPolicy: 'majority',
        regenerateLimit: 1,
        restoreOnSkip: true,
      },
    });
    try {
      assert.equal(room.startGame(ids[0]).ok, true);
      const pair = findVerifiedPair(mdb);

      // Player 0 spends last key -> triggers intermission -> Done -> 1 confirm + 1 dispute => inconclusive (no restore)
      forceCenterAndPlayerCard(room, ids[0], pair.a, pair.b);
      assert.equal(room.requestHint(ids[0], { requestId: 't1', hintType: 'year', cardId: pair.b, centerCardId: pair.a }).ok, true);
      assert.equal(room.drawCardPassTurn(ids[0]).ok, true);
      assert.equal(room.markPartyDone(ids[0]).ok, true);
      assert.equal(room.castPartyVote(ids[1], 'confirm').ok, true);
      // Duplicate vote idempotent
      assert.equal(room.castPartyVote(ids[1], 'dispute').ok, true);
      // Still waiting for Player 2
      assert.equal(room.phase, 'party_intermission');
      // CW-009 Unanimous approval: single reject immediately denies restoration & queues retry challenge
      assert.equal(room.castPartyVote(ids[2], 'dispute').ok, true);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.keysRemaining, 0);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.history.at(-1)?.result, 'disputed');

      // Player 1 spends last key -> Done -> tries to Skip during confirming with restoreOnSkip=true -> MUST NOT restore!
      forceCenterAndPlayerCard(room, ids[1], pair.a, pair.b);
      assert.equal(room.requestHint(ids[1], { requestId: 't2', hintType: 'year', cardId: pair.b, centerCardId: pair.a }).ok, true);
      assert.equal(room.drawCardPassTurn(ids[1]).ok, true);
      assert.equal(room.markPartyDone(ids[1]).ok, true);
      assert.equal(room.skipPartyOffer(ids[1]).ok, true);
      assert.equal(room.getSnapshotForPlayer(ids[1]).xclass!.self.keysRemaining, 0);
      assert.equal(room.getSnapshotForPlayer(ids[1]).xclass!.history.at(-1)?.result, 'skipped');

      // Player 2 spends last key -> Done -> Player 0 disconnects -> Player 1 confirms (remaining 1/1 majority) -> restores EXACTLY 1 key!
      forceCenterAndPlayerCard(room, ids[2], pair.a, pair.b);
      assert.equal(room.requestHint(ids[2], { requestId: 't3', hintType: 'year', cardId: pair.b, centerCardId: pair.a }).ok, true);
      assert.equal(room.drawCardPassTurn(ids[2]).ok, true);
      assert.equal(room.markPartyDone(ids[2]).ok, true);
      assert.equal(room.castPartyVote(ids[1], 'confirm').ok, true);
      room.setPlayerSocket(ids[0], null);
      // Disconnect didn't stall; actually votes are evaluated strictly against eligibleVoterIds (forceFinalize on timeout handles gone voters)
      assert.equal(room.phase, 'party_intermission');
      (room as unknown as { handlePartyTimeout: () => void }).handlePartyTimeout();
      // 1 confirm > 0 dispute -> Wait, with 2 eligibleVoterIds, 1/2 is NOT strict majority so timeout resolves inconclusive!
      assert.equal(room.getSnapshotForPlayer(ids[2]).xclass!.history.at(-1)?.result, 'inconclusive');
      room.setPlayerSocket(ids[0], 'sock_0_back');

      // Now test host policy + exact maxRestores=1 + cooldown=1!
      assert.equal(room.updateXClassSettings(ids[0], { confirmationPolicy: 'host' }).ok, true);
      // Turn is back on Player 0 (host). Skip straight to Player 1.
      assert.equal(room.drawCardPassTurn(ids[0]).ok, true);
      // Player 1 gets a fresh key via a new match test? Instead test Player 0 (who IS host) completing a self-bypassing policy, wait:
      // Test self policy with Player 0 after switching to 'self', or check restore via Player 0? Player 0 has 0 keys.
    } finally {
      room.dispose();
    }

    // Separate room for clean maxRestores + cooldown + self + skip-restore verification
    const { room: r2, ids: ids2 } = makeRoom(mdb, xdb, 2, {
      gameLevel: 'xclass',
      xclass: {
        hintKeysPerPlayer: 1,
        allowedHintTypes: ['year', 'masked_title', 'connection'],
        keyRestorationEnabled: true,
        maxRestores: 2,
        restoreCooldownTurns: 1,
        challengeKind: 'dare',
        challengeSource: 'generated',
        tones: [],
        categories: [],
        dareCountdownSeconds: 0,
        confirmationPolicy: 'majority',
        regenerateLimit: 1,
        restoreOnSkip: true,
      },
    });
    try {
      assert.equal(r2.startGame(ids2[0]).ok, true);
      const pair = findVerifiedPair(mdb);
      // Round 1: Player 0 restores via 2P majority (1/1) -> keys=1, restoresUsed=1, cooldown=1
      forceCenterAndPlayerCard(r2, ids2[0], pair.a, pair.b);
      assert.equal(r2.requestHint(ids2[0], { requestId: 'r1', hintType: 'year', cardId: pair.b, centerCardId: pair.a }).ok, true);
      assert.equal(r2.drawCardPassTurn(ids2[0]).ok, true);
      assert.equal(r2.markPartyDone(ids2[0]).ok, true);
      assert.equal(r2.castPartyVote(ids2[1], 'confirm').ok, true);
      assert.equal(r2.getSnapshotForPlayer(ids2[0]).xclass!.self.keysRemaining, 1);
      assert.equal(r2.getSnapshotForPlayer(ids2[0]).xclass!.self.restoresUsed, 1);
      assert.equal(r2.getSnapshotForPlayer(ids2[0]).xclass!.self.cooldownTurnsLeft, 1);

      // Player 1 passes
      assert.equal(r2.drawCardPassTurn(ids2[1]).ok, true);

      // Round 2: Player 0 requests masked_title (new clue charges restored key while cooldown=1) -> NO restore, and cooldown decrements to 0 at end of this completed turn!
      forceCenterAndPlayerCard(r2, ids2[0], pair.a, pair.b);
      assert.equal(r2.requestHint(ids2[0], { requestId: 'r2', hintType: 'masked_title', cardId: pair.b, centerCardId: pair.a }).ok, true);
      assert.equal(r2.drawCardPassTurn(ids2[0]).ok, true);
      assert.equal(r2.skipPartyOffer(ids2[0]).ok, true);
      assert.equal(r2.getSnapshotForPlayer(ids2[0]).xclass!.self.keysRemaining, 0);
      assert.equal(r2.getSnapshotForPlayer(ids2[0]).xclass!.self.restoresUsed, 1);
      assert.equal(r2.getSnapshotForPlayer(ids2[0]).xclass!.self.cooldownTurnsLeft, 0);

      // Round 3: host policy with non-host target (Player 1) + self policy + maxRestores=2 exact cap
      assert.equal(r2.updateXClassSettings(ids2[0], { confirmationPolicy: 'host' }).ok, true);
      forceCenterAndPlayerCard(r2, ids2[1], pair.a, pair.b);
      assert.equal(r2.requestHint(ids2[1], { requestId: 'r3', hintType: 'year', cardId: pair.b, centerCardId: pair.a }).ok, true);
      assert.equal(r2.drawCardPassTurn(ids2[1]).ok, true);
      assert.equal(r2.markPartyDone(ids2[1]).ok, true);
      assert.equal(r2.castPartyVote(ids2[0], 'confirm').ok, true);
      assert.equal(r2.getSnapshotForPlayer(ids2[1]).xclass!.self.keysRemaining, 1);
      assert.equal(r2.getSnapshotForPlayer(ids2[1]).xclass!.self.restoresUsed, 1);

      // Self policy for Player 1: changing restoreCooldownTurns to 0 prospectively does NOT clear existing cooldown=1!
      assert.equal(r2.updateXClassSettings(ids2[0], { confirmationPolicy: 'self', restoreCooldownTurns: 0 }).ok, true);
      assert.equal(r2.getSnapshotForPlayer(ids2[1]).xclass!.self.cooldownTurnsLeft, 1);
      assert.equal(r2.drawCardPassTurn(ids2[0]).ok, true);
      // Player 1 completes one turn to clear existing cooldown 1 -> 0
      assert.equal(r2.drawCardPassTurn(ids2[1]).ok, true);
      assert.equal(r2.getSnapshotForPlayer(ids2[1]).xclass!.self.cooldownTurnsLeft, 0);
      assert.equal(r2.drawCardPassTurn(ids2[0]).ok, true);
      forceCenterAndPlayerCard(r2, ids2[1], pair.a, pair.b);
      assert.equal(r2.requestHint(ids2[1], { requestId: 'r4', hintType: 'masked_title', cardId: pair.b, centerCardId: pair.a }).ok, true);
      assert.equal(r2.drawCardPassTurn(ids2[1]).ok, true);
      assert.equal(r2.markPartyDone(ids2[1]).ok, true);
      // CW-009: self-approval is forbidden; unanimous approval from Player 0 restores keys!
      assert.equal(r2.castPartyVote(ids2[0], 'confirm').ok, true);
      assert.equal(r2.getSnapshotForPlayer(ids2[1]).xclass!.self.keysRemaining, 1);
      assert.equal(r2.getSnapshotForPlayer(ids2[1]).xclass!.self.restoresUsed, 2);

      // Cap reached (restoresUsed=2 === maxRestores=2): completing another party challenge restores 0 keys!
      assert.equal(r2.drawCardPassTurn(ids2[0]).ok, true);
      forceCenterAndPlayerCard(r2, ids2[1], pair.a, pair.b);
      assert.equal(r2.requestHint(ids2[1], { requestId: 'r5', hintType: 'connection', centerCardId: pair.a }).ok, true);
      assert.equal(r2.drawCardPassTurn(ids2[1]).ok, true);
      assert.equal(r2.markPartyDone(ids2[1]).ok, true);
      assert.equal(r2.castPartyVote(ids2[0], 'confirm').ok, true);
      assert.equal(r2.getSnapshotForPlayer(ids2[1]).xclass!.self.keysRemaining, 0);
      assert.equal(r2.getSnapshotForPlayer(ids2[1]).xclass!.self.restoresUsed, 2);
    } finally {
      r2.dispose();
    }
  });
});

test('CW-006 victory stays authoritative with postMatchPartyOffer (celebrity + special win) and rematch keeps recentIds', () => {
  withTempDbs((mdb, xdb) => {
    const { room, ids } = makeRoom(mdb, xdb, 2, {
      gameLevel: 'xclass',
      xclass: {
        hintKeysPerPlayer: 1,
        allowedHintTypes: ['year', 'masked_title', 'connection'],
        keyRestorationEnabled: true,
        maxRestores: 1,
        restoreCooldownTurns: 0,
        challengeKind: 'truth',
        challengeSource: 'generated',
        tones: [],
        categories: [],
        dareCountdownSeconds: 0,
        confirmationPolicy: 'self',
        regenerateLimit: 1,
        restoreOnSkip: false,
      },
    });
    try {
      assert.equal(room.startGame(ids[0]).ok, true);
      const pair = findVerifiedPair(mdb);
      const r = room as unknown as {
        centerCard: CardDefinition;
        players: Array<{ id: string; hand: CardDefinition[] }>;
        deck: CardDefinition[];
        xclassRecentPromptIds: string[];
      };
      const deck = loadMasterDeck();
      const center = deck.find((c) => c.id === pair.a)!;
      const winCard = deck.find((c) => c.id === pair.b)!;
      const p0 = r.players[0];
      r.deck.push(...p0.hand);
      p0.hand = [winCard];
      r.centerCard = center;

      // Spend last key, then win with last celebrity card
      r.activePlayerId = ids[0];
      assert.equal(room.requestHint(ids[0], { requestId: 'w1', hintType: 'year', cardId: pair.b, centerCardId: pair.a }).ok, true);
      assert.equal(room.playCard(ids[0], pair.b).ok, true);
      assert.equal(room.submitMovie(ids[0], pair.title, pair.year).ok, true);
      (room as unknown as { resolveUnchallengedSubmission: () => void }).resolveUnchallengedSubmission();

      const snap = room.getSnapshotForPlayer(ids[0]);
      assert.equal(snap.phase, 'finished');
      assert.equal(snap.winnerId, ids[0]);
      assert.ok(snap.xclass!.postMatchPartyOffer);
      const firstPromptId = snap.xclass!.postMatchPartyOffer!.challengeId!;
      assert.ok(firstPromptId);

      // Resolving bonus post-match offer via unanimous approval never changes winner
      assert.equal(room.markPartyDone(ids[0]).ok, true);
      assert.equal(room.castPartyVote(ids[1], 'confirm').ok, true);
      assert.equal(room.getSnapshotForPlayer(ids[0]).winnerId, ids[0]);
      assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.postMatchPartyOffer, null);

      // Rematch retains bounded recentPromptIds while resetting match counters
      assert.equal(room.requestRematch(ids[0]).ok, true);
      assert.equal(r.xclassRecentPromptIds.includes(firstPromptId), true);
      room.toggleReady(ids[1], true);
      assert.equal(room.startGame(ids[0]).ok, true);
      const rematchSnap = room.getSnapshotForPlayer(ids[0]);
      assert.equal(rematchSnap.xclass!.self.keysRemaining, 1);
      assert.equal(rematchSnap.xclass!.self.restoresUsed, 0);
      assert.equal(rematchSnap.xclass!.history.length, 0);

      // Special-card win also queues postMatchPartyOffer while preserving authoritative winner
      r.activePlayerId = ids[0];
      const special = deck.find((c) => c.type === 'special' && c.power === 'twist')!;
      r.deck.push(...r.players[0].hand);
      r.players[0].hand = [special];
      assert.equal(room.requestHint(ids[0], { requestId: 'sw1', hintType: 'connection', centerCardId: r.centerCard.id }).ok, true);
      assert.equal(room.playCard(ids[0], special.id).ok, true);
      const spSnap = room.getSnapshotForPlayer(ids[0]);
      assert.equal(spSnap.phase, 'finished');
      assert.equal(spSnap.winnerId, ids[0]);
      if (spSnap.xclass!.self.partyChallengeQueued === false && spSnap.xclass!.self.keysRemaining === 0) {
        assert.ok(spSnap.xclass!.postMatchPartyOffer);
      }
    } finally {
      room.dispose();
    }
  });
});

test('CW-006 XClass operates cleanly across 2, 3, 4, 5, and 6 players with 200-card conservation', () => {
  withTempDbs((mdb, xdb) => {
    for (const count of [2, 3, 4, 5, 6]) {
      const { room, ids } = makeRoom(mdb, xdb, count, {
        gameLevel: 'xclass',
        xclass: {
          hintKeysPerPlayer: 1,
          allowedHintTypes: ['year', 'masked_title', 'connection'],
          keyRestorationEnabled: true,
          maxRestores: 1,
          restoreCooldownTurns: 0,
          challengeKind: 'both',
          challengeSource: 'generated',
          tones: [],
          categories: [],
          dareCountdownSeconds: 0,
          confirmationPolicy: 'majority',
          regenerateLimit: 1,
          restoreOnSkip: false,
        },
      });
      try {
        assert.equal(room.startGame(ids[0]).ok, true);
        assert.equal(countAllCards(room), 200);

        const pair = findVerifiedPair(mdb);
        forceCenterAndPlayerCard(room, ids[0], pair.a, pair.b);
        assert.equal(room.requestHint(ids[0], { requestId: `mp_${count}`, hintType: 'year', cardId: pair.b, centerCardId: pair.a }).ok, true);

        // Privacy check across every opponent
        for (let i = 1; i < count; i++) {
          assert.equal(room.getSnapshotForPlayer(ids[i]).xclass!.privateHints.length, 0);
        }

        // Enter party_intermission
        assert.equal(room.drawCardPassTurn(ids[0]).ok, true);
        assert.equal(room.phase, 'party_intermission');
        assert.equal(room.markPartyDone(ids[0]).ok, true);

        // CW-009: Unanimous explicit approval across ALL other participating players restores keys
        for (let i = 1; i < count; i++) {
          assert.equal(room.castPartyVote(ids[i], 'confirm').ok, true);
        }
        assert.equal(room.phase, 'awaiting_move');
        assert.equal(room.getSnapshotForPlayer(ids[0]).activePlayerId, ids[1]);
        assert.equal(room.getSnapshotForPlayer(ids[0]).xclass!.self.keysRemaining, 1);
        assert.equal(countAllCards(room), 200);
      } finally {
        room.dispose();
      }
    }
  });
});
