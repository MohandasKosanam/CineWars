import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { CONFIG } from '../config.js';
import { MovieDatabase } from '../db/movieDb.js';
import { loadMasterDeck } from '../game/deck.js';
import { GameRoom } from '../game/gameEngine.js';
import { RoomManager } from '../game/roomManager.js';
import {
  generateSecureRoomCode,
  sanitizeMovieTitle,
  sanitizePlayerName,
  sanitizeRoomCode,
} from '../game/sanitizer.js';
import type { CardDefinition } from '../types.js';
import { validateMovieConnection } from '../validation/movieValidator.js';

function createTempDb(): { db: MovieDatabase; cleanup: () => void; dbPath: string } {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-qual-'));
  const dbPath = path.join(tmpDir, 'cinema_game.sqlite3');
  fs.copyFileSync(CONFIG.sqlitePath, dbPath);
  const db = new MovieDatabase(dbPath);
  return {
    db,
    dbPath,
    cleanup: () => {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function createRoomWithPlayers(db: MovieDatabase, count = 3, settings = {}) {
  const room = new GameRoom(
    '482731',
    { turnTimerSeconds: 45, startingHandSize: 7, maxPlayers: Math.max(count, 2), difficulty: 'difficult', ...settings },
    db,
    () => {}
  );
  room.disableLocalTimers = true;
  const ids: string[] = [];
  const tokens: string[] = [];
  for (let i = 0; i < count; i++) {
    const token = `tok_${i}_${i.toString().padStart(20, 'a')}`;
    const res = room.addPlayer(`Player${i + 1}`, 'aperture', token, `sock_${i}`, i === 0);
    assert.equal(res.ok, true);
    if (res.ok) {
      ids.push(res.player.id);
      tokens.push(token);
      if (i > 0) room.toggleReady(res.player.id, true);
    }
  }
  return { room, ids, tokens };
}

type InternalRoom = {
  deck: CardDefinition[];
  discardPile: CardDefinition[];
  centerCard: CardDefinition | null;
  previousCenterCard: CardDefinition | null;
  activePlayerId: string | null;
  direction: 1 | -1;
  climaxActiveForNext: boolean;
  doubleTakeRemaining: number;
  players: Array<{ id: string; connected: boolean; isHost: boolean; hand: CardDefinition[] }>;
  handleTurnTimeout: () => void;
};

function assertConservationInvariant(room: GameRoom, label: string) {
  const r = room as unknown as InternalRoom;
  const all: CardDefinition[] = [
    ...r.deck,
    ...r.discardPile,
    ...(r.centerCard ? [r.centerCard] : []),
    ...r.players.flatMap((p) => p.hand),
  ];
  assert.equal(all.length, 200, `[${label}] expected 200 total cards, got ${all.length}`);
  const uniqueIds = new Set(all.map((c) => c.id));
  assert.equal(uniqueIds.size, 200, `[${label}] duplicate card detected in active game pool`);
}

function swapCardIntoHand(
  room: GameRoom,
  playerIndex: number,
  cardId: string,
  keepCount = 3
): CardDefinition {
  const r = room as unknown as InternalRoom;
  const target = r.players[playerIndex];
  // Put all existing hand cards back into deck first
  r.deck.push(...target.hand);
  target.hand = [];

  const pull = (id: string): CardDefinition | undefined => {
    let idx = r.deck.findIndex((c) => c.id === id);
    if (idx !== -1) return r.deck.splice(idx, 1)[0];
    idx = r.discardPile.findIndex((c) => c.id === id);
    if (idx !== -1) return r.discardPile.splice(idx, 1)[0];
    for (const p of r.players) {
      idx = p.hand.findIndex((c) => c.id === id);
      if (idx !== -1) {
        const [taken] = p.hand.splice(idx, 1);
        const replacement = r.deck.pop();
        if (replacement) p.hand.push(replacement);
        return taken;
      }
    }
    return undefined;
  };

  const card = pull(cardId);
  assert.ok(card, `Could not locate card ${cardId}`);
  target.hand.push(card);
  while (target.hand.length < keepCount && r.deck.length > 0) {
    target.hand.push(r.deck.pop()!);
  }
  return card;
}

function setCenterPreservingPool(room: GameRoom, cardId: string): CardDefinition {
  const r = room as unknown as InternalRoom;
  if (r.centerCard?.id === cardId) return r.centerCard;
  const old = r.centerCard;
  let pulled: CardDefinition | undefined;
  let idx = r.deck.findIndex((c) => c.id === cardId);
  if (idx !== -1) pulled = r.deck.splice(idx, 1)[0];
  if (!pulled) {
    idx = r.discardPile.findIndex((c) => c.id === cardId);
    if (idx !== -1) pulled = r.discardPile.splice(idx, 1)[0];
  }
  if (!pulled) {
    for (const p of r.players) {
      idx = p.hand.findIndex((c) => c.id === cardId);
      if (idx !== -1) {
        pulled = p.hand.splice(idx, 1)[0];
        if (old) {
          p.hand.push(old);
          r.centerCard = pulled;
          return pulled;
        }
      }
    }
  }
  assert.ok(pulled, `Could not pull center card ${cardId}`);
  if (old) r.discardPile.push(old);
  r.centerCard = pulled;
  return pulled;
}

test('200-card strict conservation invariant across all player counts (2–6)', () => {
  const { db, cleanup } = createTempDb();
  try {
    for (const count of [2, 3, 4, 5, 6]) {
      const { room, ids } = createRoomWithPlayers(db, count, { startingHandSize: 7 });
      assert.equal(room.startGame(ids[0]).ok, true);
      assertConservationInvariant(room, `start-${count}p`);
      room.dispose();
    }
  } finally {
    cleanup();
  }
});

test('Flashback does not duplicate previousCenterCard when a player holds it after reshuffle', () => {
  const { db, cleanup } = createTempDb();
  const { room, ids } = createRoomWithPlayers(db, 2, { startingHandSize: 7 });
  room.startGame(ids[0]);
  try {
    const intern = room as unknown as {
      deck: CardDefinition[];
      discardPile: CardDefinition[];
      centerCard: CardDefinition | null;
      previousCenterCard: CardDefinition | null;
      players: typeof room.players;
      activePlayerId: string;
    };
    const deckCards = loadMasterDeck();
    const fbCard = deckCards.find((c) => c.power === 'flashback')!;
    const heldPrev = deckCards.find((c) => c.type === 'celebrity' && c.id !== intern.centerCard?.id)!;
    const p1 = intern.players[0];
    const p2Rec = intern.players[1];
    const moveCardTo = (id: string, dest: CardDefinition[]) => {
      for (const pool of [intern.deck, intern.discardPile, p1.hand, p2Rec.hand]) {
        const idx = pool.findIndex((c) => c.id === id);
        if (idx !== -1) {
          dest.push(pool.splice(idx, 1)[0]);
          return;
        }
      }
    };
    moveCardTo(fbCard.id, p1.hand);
    moveCardTo(heldPrev.id, p2Rec.hand);
    intern.previousCenterCard = heldPrev;
    intern.activePlayerId = p1.id;

    const totalCards = (snap: ReturnType<typeof room.getSnapshotForPlayer>) =>
      snap.deckCount + snap.discardCount + (snap.centerCard ? 1 : 0) + snap.players.reduce((s, p) => s + p.cardCount, 0);

    const blocked = room.playCard(p1.id, fbCard.id);
    assert.equal(blocked.ok, false);
    assert.ok(!blocked.error?.includes(p2Rec.name), 'must not leak which player holds the card');
    assert.equal(totalCards(room.getSnapshotForPlayer(p1.id)), 200);
    assert.equal(p1.hand.some((c) => c.id === fbCard.id), true, 'Flashback card must stay in hand when unusable');
    assert.equal(p2Rec.hand.some((c) => c.id === heldPrev.id), true, 'opponent card must remain untouched');
  } finally {
    room.dispose();
    cleanup();
  }
});

test('Special cards preserve exact 200-card conservation without leaks or duplicates (all powers)', () => {
  const { db, cleanup } = createTempDb();
  const { room, ids } = createRoomWithPlayers(db, 4);
  try {
    assert.equal(room.startGame(ids[0]).ok, true);
    const r = room as unknown as InternalRoom;
    r.activePlayerId = ids[0];

    // Flashback blocked when no previous center card exists (does NOT consume card)
    r.previousCenterCard = null;
    swapCardIntoHand(room, 0, '183', 3);
    assert.equal(room.playCard(ids[0], '183').ok, false);
    assert.equal(r.players[0].hand.length, 3);
    assertConservationInvariant(room, 'after-flashback-blocked');

    // Crossover Telugu -> Tamil
    setCenterPreservingPool(room, '009'); // Allu Arjun (Telugu)
    swapCardIntoHand(room, 0, '186', 3);
    assert.equal(room.playCard(ids[0], '186').ok, true);
    assert.equal(r.centerCard?.roster, 'Tamil');
    assert.equal(r.previousCenterCard?.id, '009');
    assertConservationInvariant(room, 'after-crossover-1');

    // Crossover Tamil -> Telugu
    swapCardIntoHand(room, 1, '187', 3);
    assert.equal(room.playCard(ids[1], '187').ok, true);
    assert.equal(r.centerCard?.roster, 'Telugu');
    assertConservationInvariant(room, 'after-crossover-2');

    // Flashback restores previous Tamil center card without leaving duplicate in discard
    const prevId = r.previousCenterCard!.id;
    swapCardIntoHand(room, 2, '183', 3);
    assert.equal(room.playCard(ids[2], '183').ok, true);
    assert.equal(r.centerCard?.id, prevId);
    assertConservationInvariant(room, 'after-flashback');

    // Director's Cut: non-active player rejected, bogus ID rejected, valid pick conserves 200 cards
    swapCardIntoHand(room, 3, '176', 3);
    assert.equal(room.playCard(ids[3], '176').ok, true);
    const dcOpts = room.getSnapshotForPlayer(ids[3]).directorsCutOptions;
    assert.ok(dcOpts.length > 0);
    assert.equal(room.getSnapshotForPlayer(ids[0]).directorsCutOptions.length, 0);
    assert.equal(room.chooseDirectorsCut(ids[0], dcOpts[0].id).ok, false);
    assert.equal(room.chooseDirectorsCut(ids[3], '999').ok, false);
    assert.equal(room.chooseDirectorsCut(ids[3], dcOpts[0].id).ok, true);
    assert.equal(r.centerCard?.id, dcOpts[0].id);
    assertConservationInvariant(room, 'after-directors-cut');

    // Flashback immediately after Director's Cut restores previous center
    const prevAfterDc = r.previousCenterCard!.id;
    swapCardIntoHand(room, 0, '184', 3);
    assert.equal(room.playCard(ids[0], '184').ok, true);
    assert.equal(r.centerCard?.id, prevAfterDc);
    assertConservationInvariant(room, 'after-dc-flashback');

    // Reboot: duplicate IDs deduplicated & special cards ignored
    swapCardIntoHand(room, 1, '189', 4);
    const celebToSwap = r.players[1].hand.find((c) => c.type === 'celebrity')!.id;
    assert.equal(room.playCard(ids[1], '189').ok, true);
    assert.equal(room.completeReboot(ids[1], [celebToSwap, celebToSwap, '197']).ok, true);
    assert.equal(r.players[1].hand.length, 3);
    assertConservationInvariant(room, 'after-reboot');
  } finally {
    room.dispose();
    cleanup();
  }
});

test('Crossover handles exhausted other-roster deck by pulling from discard or keeping center intact', () => {
  const { db, cleanup } = createTempDb();
  const { room, ids } = createRoomWithPlayers(db, 2);
  try {
    assert.equal(room.startGame(ids[0]).ok, true);
    const r = room as unknown as InternalRoom;
    r.activePlayerId = ids[0];
    setCenterPreservingPool(room, '009'); // Telugu
    swapCardIntoHand(room, 0, '186', 3);

    // Move all Tamil celebrities from deck into discardPile (simulate exhausted deck)
    const tamilInDeck = r.deck.filter((c) => c.type === 'celebrity' && c.roster === 'Tamil');
    r.deck = r.deck.filter((c) => !(c.type === 'celebrity' && c.roster === 'Tamil'));
    r.discardPile.push(...tamilInDeck);

    assert.equal(room.playCard(ids[0], '186').ok, true);
    assert.equal(r.centerCard?.roster, 'Tamil');
    assertConservationInvariant(room, 'after-crossover-from-discard');
  } finally {
    room.dispose();
    cleanup();
  }
});

test('Reboot with insufficient deck never deletes cards or triggers false instant win', () => {
  const { db, cleanup } = createTempDb();
  const { room, ids } = createRoomWithPlayers(db, 2);
  try {
    assert.equal(room.startGame(ids[0]).ok, true);
    const r = room as unknown as InternalRoom;
    r.activePlayerId = ids[0];
    // Fill P0 hand with Reboot (189) + 3 explicit celebrity cards
    r.deck.push(...r.players[0].hand);
    r.players[0].hand = [];
    const pullFromDeck = (pred: (c: CardDefinition) => boolean) => {
      const i = r.deck.findIndex(pred);
      if (i !== -1) return r.deck.splice(i, 1)[0];
      for (const p of r.players) {
        const j = p.hand.findIndex(pred);
        if (j !== -1) return p.hand.splice(j, 1)[0];
      }
      return undefined;
    };
    const rebootCard = pullFromDeck((c) => c.id === '189')!;
    const celeb1 = pullFromDeck((c) => c.type === 'celebrity')!;
    const celeb2 = pullFromDeck((c) => c.type === 'celebrity')!;
    const celeb3 = pullFromDeck((c) => c.type === 'celebrity')!;
    r.players[0].hand = [rebootCard, celeb1, celeb2, celeb3];
    const celebs = [celeb1.id, celeb2.id, celeb3.id];
    assert.equal(celebs.length, 3);

    // Empty discard and shrink deck to only 1 card (move excess to P1 hand)
    r.players[1].hand.push(...r.discardPile);
    r.discardPile = [];
    const moved = r.deck.splice(0, Math.max(0, r.deck.length - 1));
    r.players[1].hand.push(...moved);
    assert.equal(r.deck.length, 1);

    assert.equal(room.playCard(ids[0], '189').ok, true);
    assert.equal(room.completeReboot(ids[0], celebs).ok, true);
    // Player 0 MUST still hold 3 cards (1 swapped, 2 preserved), NOT 1 card!
    assert.equal(r.players[0].hand.length, 3);
    assert.equal(room.phase, 'awaiting_move');
    assertConservationInvariant(room, 'after-low-deck-reboot');
  } finally {
    room.dispose();
    cleanup();
  }
});

test('Special card combinations: Plot Twist + Interval, Climax + Double Take, Double Take challenge failure', () => {
  const { db, cleanup } = createTempDb();
  const { room, ids } = createRoomWithPlayers(db, 4, { turnTimerSeconds: 60 });
  try {
    assert.equal(room.startGame(ids[0]).ok, true);
    const r = room as unknown as InternalRoom;
    r.activePlayerId = ids[0];

    // P0 plays Plot Twist -> reverses CW (1) to CCW (-1), turn goes P0 -> P3
    swapCardIntoHand(room, 0, '197', 3);
    assert.equal(room.playCard(ids[0], '197').ok, true);
    assert.equal(r.direction, -1);
    assert.equal(r.activePlayerId, ids[3]);

    // P3 plays Interval under CCW -> skips P2, turn goes P3 -> P1
    swapCardIntoHand(room, 3, '179', 3);
    assert.equal(room.playCard(ids[3], '179').ok, true);
    assert.equal(r.activePlayerId, ids[1]);
    assert.equal(room.getSnapshotForPlayer(ids[0]).lastEffect?.targetId, ids[2]);

    // P1 plays Climax (on 60s timer -> next player P0 gets 30s halved timer)
    swapCardIntoHand(room, 1, '195', 3);
    assert.equal(room.playCard(ids[1], '195').ok, true);
    assert.equal(r.activePlayerId, ids[0]);
    assert.equal(room.getSnapshotForPlayer(ids[0]).turnDurationMs, 30_000);

    // P0 plays Double Take (while Climax was already applied to P0's turn)
    swapCardIntoHand(room, 0, '192', 4);
    assert.equal(room.playCard(ids[0], '192').ok, true);
    assert.equal(r.doubleTakeRemaining, 2);
    // Double Take blocks playing another special card
    const extraSpecial = swapCardIntoHand(room, 0, '198', 3);
    assert.equal(room.playCard(ids[0], extraSpecial.id).ok, false);

    // Complete connection #1 validly (Prabhas 008 + Rana 128 -> Baahubali 2015)
    setCenterPreservingPool(room, '008');
    swapCardIntoHand(room, 0, '128', 3);
    assert.equal(room.playCard(ids[0], '128').ok, true);
    assert.equal(room.submitMovie(ids[0], 'Baahubali', 2015).ok, true);
    // Opponent challenges connection #1 (which is VALID) -> every other player (P1, P2, P3) draws +1
    const p1b = r.players[1].hand.length;
    const p2b = r.players[2].hand.length;
    const p3b = r.players[3].hand.length;
    assert.equal(room.initiateChallenge(ids[2]).ok, true);
    assert.equal(r.players[1].hand.length, p1b + 1);
    assert.equal(r.players[2].hand.length, p2b + 1);
    assert.equal(r.players[3].hand.length, p3b + 1);
    // Still P0's turn for connection #2!
    assert.equal(r.activePlayerId, ids[0]);
    assert.equal(r.doubleTakeRemaining, 1);

    // On connection #2, P0 submits a fictional movie rejected by peers -> +2 penalty & Double Take resets & turn passes CCW to P3
    const p0Before = r.players[0].hand.length;
    const card2 = r.players[0].hand.find((c) => c.type === 'celebrity')!;
    assert.equal(room.playCard(ids[0], card2.id).ok, true);
    assert.equal(room.submitMovie(ids[0], 'Nonexistent Bogus Film 12345').ok, true);
    assert.equal(room.castManualVote(ids[1], 'reject').ok, true);
    assert.equal(room.castManualVote(ids[2], 'reject').ok, true);
    assert.equal(room.castManualVote(ids[3], 'reject').ok, true);
    assert.equal(r.players[0].hand.length, p0Before + 2);
    assert.equal(r.doubleTakeRemaining, 0);
    assert.equal(r.activePlayerId, ids[3]);
    assertConservationInvariant(room, 'after-special-combos');
  } finally {
    room.dispose();
    cleanup();
  }
});

test('Exact challenge penalties across 2 and 6 players, simultaneous rejection, and empty deck', () => {
  const { db, cleanup } = createTempDb();
  try {
    // 6-player valid challenged -> ALL 5 other players receive exactly 1 card
    const { room, ids } = createRoomWithPlayers(db, 6);
    const r = room as unknown as InternalRoom;
    assert.equal(room.startGame(ids[0]).ok, true);
    r.activePlayerId = ids[0];
    setCenterPreservingPool(room, '008');
    swapCardIntoHand(room, 0, '128', 3);
    const beforeCounts = r.players.map((p) => p.hand.length);
    assert.equal(room.playCard(ids[0], '128').ok, true);
    assert.equal(room.submitMovie(ids[0], 'Baahubali', 2015).ok, true);
    // Self-challenge blocked
    assert.equal(room.initiateChallenge(ids[0]).ok, false);
    // Simultaneous challenges: only first succeeds, all subsequent fail
    assert.equal(room.initiateChallenge(ids[1]).ok, true);
    assert.equal(room.initiateChallenge(ids[2]).ok, false);
    assert.equal(room.initiateChallenge(ids[3]).ok, false);
    assert.equal(room.initiateChallenge(ids[4]).ok, false);
    assert.equal(room.initiateChallenge(ids[5]).ok, false);
    for (let i = 1; i < 6; i++) {
      assert.equal(r.players[i].hand.length, beforeCounts[i] + 1);
    }
    assert.equal(r.players[0].hand.length, beforeCounts[0] - 1);
    assertConservationInvariant(room, 'after-6p-valid-challenge');
    room.dispose();

    // Empty draw deck & discard on penalty -> graceful zero draw, no crash or NaN
    const { room: r2, ids: ids2 } = createRoomWithPlayers(db, 2);
    const ri = r2 as unknown as InternalRoom;
    assert.equal(r2.startGame(ids2[0]).ok, true);
    ri.activePlayerId = ids2[0];
    setCenterPreservingPool(r2, '008');
    swapCardIntoHand(r2, 0, '128', 2);
    // Empty both deck and discard into P1 hand
    ri.players[1].hand.push(...ri.deck, ...ri.discardPile);
    ri.deck = [];
    ri.discardPile = [];
    const p1Total = ri.players[1].hand.length;
    assert.equal(r2.playCard(ids2[0], '128').ok, true);
    assert.equal(r2.submitMovie(ids2[0], 'Baahubali', 2015).ok, true);
    assert.equal(r2.initiateChallenge(ids2[1]).ok, true);
    assert.equal(ri.players[1].hand.length, p1Total);
    assertConservationInvariant(r2, 'after-empty-deck-challenge');
    r2.dispose();
  } finally {
    cleanup();
  }
});

test('Manual verification: tie resolves inconclusive (no penalty), disconnect resolves immediately, logged to DB', () => {
  const { db, dbPath, cleanup } = createTempDb();
  const { room, ids } = createRoomWithPlayers(db, 3);
  try {
    assert.equal(room.startGame(ids[0]).ok, true);
    const r = room as unknown as InternalRoom;
    r.activePlayerId = ids[0];
    const card = r.players[0].hand.find((c) => c.type === 'celebrity')!;
    const p0Before = r.players[0].hand.length;
    assert.equal(room.playCard(ids[0], card.id).ok, true);
    assert.equal(room.submitMovie(ids[0], 'Obscure Unindexed Film').ok, true);

    // Submitter cannot vote
    assert.equal(room.castManualVote(ids[0], 'accept').ok, false);
    // 1 accept / 1 reject -> tie -> inconclusive, zero penalty, connection stands
    assert.equal(room.castManualVote(ids[1], 'accept').ok, true);
    assert.equal(room.castManualVote(ids[2], 'reject').ok, true);
    assert.equal(r.players[0].hand.length, p0Before - 1);
    assert.equal(r.activePlayerId, ids[1]);

    // Now test immediate resolution when remaining unvoted player disconnects
    const card2 = r.players[1].hand.find((c) => c.type === 'celebrity')!;
    assert.equal(room.playCard(ids[1], card2.id).ok, true);
    assert.equal(room.submitMovie(ids[1], 'Another Obscure Film').ok, true);
    assert.equal(room.castManualVote(ids[0], 'accept').ok, true);
    assert.equal(room.phase, 'manual_verification');
    // P2 disconnects -> P0 already voted, so vote resolves immediately without stalling!
    room.setPlayerSocket(ids[2], null);
    assert.equal(room.phase, 'awaiting_move');

    // Verify manual_verifications table logged both rows
    const rawDb = new DatabaseSync(dbPath);
    const rows = rawDb
      .prepare('SELECT resolution FROM manual_verifications WHERE room_code = ? ORDER BY id DESC LIMIT 2')
      .all(room.code) as Array<{ resolution: string }>;
    rawDb.close();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].resolution, 'accepted');
    assert.equal(rows[1].resolution, 'inconclusive');
  } finally {
    room.dispose();
    cleanup();
  }
});

test('Hidden-card privacy: awaiting_movie & awaiting_title_confirm leak nothing to opponents', () => {
  const { db, cleanup } = createTempDb();
  const { room, ids } = createRoomWithPlayers(db, 3);
  try {
    assert.equal(room.startGame(ids[0]).ok, true);
    (room as unknown as InternalRoom).activePlayerId = ids[0];
    setCenterPreservingPool(room, '013'); // Vijay Deverakonda
    swapCardIntoHand(room, 0, '109', 3); // Sandeep Reddy Vanga

    assert.equal(room.playCard(ids[0], '109').ok, true);
    const oppSnap1 = room.getSnapshotForPlayer(ids[1]);
    assert.equal(oppSnap1.pendingSubmission, null);
    assert.ok(!oppSnap1.events.some((e) => e.message.includes('Sandeep Reddy Vanga')));

    // Submit typo -> CLARIFY_TITLE
    assert.equal(room.submitMovie(ids[0], 'Arjun Redy').ok, true);
    const selfSnap = room.getSnapshotForPlayer(ids[0]);
    const oppSnap2 = room.getSnapshotForPlayer(ids[1]);
    assert.equal(selfSnap.phase, 'awaiting_title_confirm');
    assert.ok((selfSnap.pendingSubmission?.validation.suggestions?.length ?? 0) > 0);
    // Opponents MUST NOT see suggestions or playedCard before confirmation
    assert.equal(oppSnap2.pendingSubmission, null);

    // Cancel returns card safely
    assert.equal(room.cancelSelectedCard(ids[0]).ok, true);
    assert.equal(room.phase, 'awaiting_move');
    assert.equal(room.getSnapshotForPlayer(ids[0]).selfHand.some((c) => c.id === '109'), true);
  } finally {
    room.dispose();
    cleanup();
  }
});

test('Turn timeout, active player leave seat order, host reassignment, and unauthorized actions', () => {
  const { db, cleanup } = createTempDb();
  const { room, ids } = createRoomWithPlayers(db, 3);
  try {
    // Non-host cannot update settings or start game
    assert.equal(room.updateSettings(ids[1], { turnTimerSeconds: 30 }).ok, false);
    assert.equal(room.startGame(ids[1]).ok, false);
    assert.equal(room.startGame(ids[0]).ok, true);
    (room as unknown as InternalRoom).activePlayerId = ids[0];

    // Late join rejected
    assert.equal(room.addPlayer('Late', 'nova', 'late_tok', null, false).ok, false);

    // Out-of-turn action rejected
    const p1Card = room.getSnapshotForPlayer(ids[1]).selfHand[0].id;
    assert.equal(room.playCard(ids[1], p1Card).ok, false);

    // Playing card not in hand rejected
    assert.equal(room.playCard(ids[0], p1Card).ok, false);

    // Turn timeout while card is selected returns card to hand, draws +1 penalty, passes turn
    const r = room as unknown as InternalRoom;
    const p0Card = r.players[0].hand.find((c) => c.type === 'celebrity')!;
    const p0Before = r.players[0].hand.length;
    assert.equal(room.playCard(ids[0], p0Card.id).ok, true);
    r.handleTurnTimeout();
    assert.equal(r.players[0].hand.length, p0Before + 1);
    assert.equal(r.players[0].hand.some((c) => c.id === p0Card.id), true);
    assert.equal(r.activePlayerId, ids[1]);

    // Remove active player (ids[1]) -> turn goes cleanly to ids[2], NOT skipped!
    assert.equal(room.removePlayer(ids[1]).ok, true);
    assert.equal(r.activePlayerId, ids[2]);

    // Remove host (ids[0]) leaving only 1 player -> match ends cleanly, ids[2] wins & becomes host
    assert.equal(room.removePlayer(ids[0]).ok, true);
    assert.equal(room.phase, 'finished');
    assert.equal(room.getSnapshotForPlayer(ids[2]).winnerId, ids[2]);
    assert.equal(r.players[0].isHost, true);
    assertConservationInvariant(room, 'after-player-exits');
  } finally {
    room.dispose();
    cleanup();
  }
});

test('Movie validator covers Indic scripts, aliases, year collisions, unverified Tamil dubs, and wrong movies', () => {
  const { db, cleanup } = createTempDb();
  const rawDb = new DatabaseSync(CONFIG.sqlitePath);
  try {
    // 1. Dynamic real Telugu-script title test
    const teRow = rawDb
      .prepare(
        `SELECT t.title, m.release_year, c1.card_id AS a, c2.card_id AS b
         FROM movie_titles t
         JOIN movies m USING (movie_id)
         JOIN movie_credits mc1 ON mc1.movie_id = m.movie_id
         JOIN movie_credits mc2 ON mc2.movie_id = m.movie_id AND mc2.celebrity_id > mc1.celebrity_id
         JOIN cards c1 ON c1.celebrity_id = mc1.celebrity_id
         JOIN cards c2 ON c2.celebrity_id = mc2.celebrity_id
         WHERE t.language_code = 'te' AND m.eligibility = 'telugu_original'
         LIMIT 1`
      )
      .get() as { title: string; release_year: number; a: string; b: string } | undefined;
    assert.ok(teRow, 'Expected at least one Telugu script eligible title');
    const teRes = validateMovieConnection(db, teRow.a, teRow.b, teRow.title, teRow.release_year);
    assert.equal(teRes.status, 'VALID_SOURCE_MATCH');

    // 2. Ambiguous title without year triggers CLARIFY_YEAR (Baahubali 2015 vs 2017)
    const amb = validateMovieConnection(db, '008', '128', 'Baahubali');
    assert.equal(amb.status, 'CLARIFY_YEAR');
    assert.ok((amb.movies?.length ?? 0) >= 2);

    // 3. All 4 tamil_dub_evidence_review movies return MANUAL_REVIEW (never falsely accepted or rejected)
    const reviewRows = rawDb
      .prepare(
        `SELECT m.display_title, m.release_year, c1.card_id AS a, c2.card_id AS b
         FROM movies m
         JOIN movie_credits mc1 ON mc1.movie_id = m.movie_id
         JOIN movie_credits mc2 ON mc2.movie_id = m.movie_id AND mc2.celebrity_id > mc1.celebrity_id
         JOIN cards c1 ON c1.celebrity_id = mc1.celebrity_id
         JOIN cards c2 ON c2.celebrity_id = mc2.celebrity_id
         WHERE m.eligibility = 'tamil_dub_evidence_review'
         GROUP BY m.movie_id`
      )
      .all() as Array<{ display_title: string; release_year: number; a: string; b: string }>;
    assert.ok(reviewRows.length >= 3);
    for (const row of reviewRows) {
      const res = validateMovieConnection(db, row.a, row.b, row.display_title, row.release_year);
      assert.equal(res.status, 'MANUAL_REVIEW', `Expected MANUAL_REVIEW for ${row.display_title}`);
    }

    // 4. tamil_dub_unverified returns MANUAL_REVIEW (never auto-accepted!)
    const unvRow = rawDb
      .prepare(
        `SELECT m.display_title, m.release_year, c1.card_id AS a, c2.card_id AS b
         FROM movies m
         JOIN movie_credits mc1 ON mc1.movie_id = m.movie_id
         JOIN movie_credits mc2 ON mc2.movie_id = m.movie_id AND mc2.celebrity_id > mc1.celebrity_id
         JOIN cards c1 ON c1.celebrity_id = mc1.celebrity_id
         JOIN cards c2 ON c2.celebrity_id = mc2.celebrity_id
         WHERE m.eligibility = 'tamil_dub_unverified'
         LIMIT 1`
      )
      .get() as { display_title: string; release_year: number; a: string; b: string };
    const unvRes = validateMovieConnection(db, unvRow.a, unvRow.b, unvRow.display_title, unvRow.release_year);
    assert.equal(unvRes.status, 'MANUAL_REVIEW');

    // 5. Wrong real movie for a pair returns MANUAL_REVIEW (not VALID_SOURCE_MATCH!)
    const wrong = validateMovieConnection(db, '008', '128', 'Arjun Reddy', 2017);
    assert.equal(wrong.status, 'MANUAL_REVIEW');

    // 6. Unrelated fuzzy query never falsely suggests an unrelated movie
    const unrel = validateMovieConnection(db, '013', '109', 'Sarkar');
    assert.equal(unrel.status, 'MANUAL_REVIEW');
  } finally {
    rawDb.close();
    cleanup();
  }
});

test('Sanitizer strips XSS/control characters and validates room codes', () => {
  const xssLong = sanitizePlayerName('<script>alert(1)</script>');
  assert.equal(xssLong.ok, false); // Stripped length 21 exceeds 20-char limit

  const xssShort = sanitizePlayerName('<b>Ali</b>');
  assert.equal(xssShort.ok, true);
  assert.ok(!xssShort.value.includes('<') && !xssShort.value.includes('>'));

  const shortName = sanitizePlayerName(' A ');
  assert.equal(shortName.ok, false);

  const longTitle = sanitizeMovieTitle('A'.repeat(150));
  assert.equal(longTitle.ok, false);

  const cleanTitle = sanitizeMovieTitle('  <b>Pushpa</b>  \n');
  assert.equal(cleanTitle.ok, true);
  assert.equal(cleanTitle.value, 'bPushpa/b');

  assert.equal(sanitizeRoomCode('482-731'), '482731');
  assert.equal(sanitizeRoomCode('12345'), null);
  for (let i = 0; i < 50; i++) {
    const code = generateSecureRoomCode();
    assert.match(code, /^[1-9]\d{5}$/);
  }
});

test('RoomManager respects expiration and deck integrity check', () => {
  const { db, cleanup } = createTempDb();
  const rm = new RoomManager(db, () => {});
  try {
    const c = rm.createRoom('Host', 'aperture');
    assert.equal(c.ok, true);
    if (!c.ok) return;
    // Simulate idle TTL expired
    c.room.lastActivityAt = Date.now() - CONFIG.roomIdleTtlMs - 10_000;
    const j = rm.joinRoom(c.room.code, 'Guest', 'prism');
    assert.equal(j.ok, false);
    if (!j.ok) assert.equal(j.code, 'ROOM_EXPIRED');
    assert.equal(rm.getActiveRoomCount(), 0);
  } finally {
    rm.dispose();
    cleanup();
  }
});

test('Master Deck V2 IDs 001–200 are strictly unique with zero missing names', () => {
  const deck = loadMasterDeck();
  const ids = new Set(deck.map((c) => c.id));
  assert.equal(ids.size, 200);
  for (const c of deck) {
    assert.ok(c.name.trim().length > 0);
    if (c.type === 'special') {
      assert.ok(c.power && c.instruction);
    } else {
      assert.ok(c.portrait && c.roster);
    }
  }
});

test('CW-003: All 8 special cards emit authoritative choreography metadata with zero opponent card leak', () => {
  const { db, cleanup } = createTempDb();
  const { room, ids } = createRoomWithPlayers(db, 3, { turnTimerSeconds: 40 });
  try {
    assert.equal(room.startGame(ids[0]).ok, true);
    const r = room as unknown as InternalRoom;
    r.activePlayerId = ids[0];

    // 1. Crossover (186) -> fromRoster/toRoster + previous/new center
    setCenterPreservingPool(room, '009'); // Telugu
    swapCardIntoHand(room, 0, '186', 3);
    assert.equal(room.playCard(ids[0], '186').ok, true);
    let fx = room.getSnapshotForPlayer(ids[1]).lastEffect!;
    assert.equal(fx.power, 'crossover');
    assert.equal(fx.fromRoster, 'Telugu');
    assert.equal(fx.toRoster, 'Tamil');
    assert.equal(fx.previousCenterCard?.id, '009');
    assert.equal(fx.newCenterCard?.roster, 'Tamil');

    // 2. Flashback (183) -> restores exact previous center (009)
    swapCardIntoHand(room, 1, '183', 3);
    assert.equal(room.playCard(ids[1], '183').ok, true);
    fx = room.getSnapshotForPlayer(ids[0]).lastEffect!;
    assert.equal(fx.power, 'flashback');
    assert.equal(fx.newCenterCard?.id, '009');

    // 3. Interval (179) -> targetId + targetName = skipped player (ids[0])
    swapCardIntoHand(room, 2, '179', 3);
    assert.equal(room.playCard(ids[2], '179').ok, true);
    fx = room.getSnapshotForPlayer(ids[0]).lastEffect!;
    assert.equal(fx.power, 'interval');
    assert.equal(fx.targetId, ids[0]);
    assert.ok(fx.targetName);

    // 4. Plot Twist (197) -> oldDirection=1, newDirection=-1
    swapCardIntoHand(room, 1, '197', 3);
    assert.equal(room.playCard(ids[1], '197').ok, true);
    fx = room.getSnapshotForPlayer(ids[2]).lastEffect!;
    assert.equal(fx.power, 'twist');
    assert.equal(fx.oldDirection, 1);
    assert.equal(fx.newDirection, -1);

    // 5. Climax (195) -> oldTimerSeconds=45 (normalized allowed value), newTimerSeconds=23, targetId=ids[2]
    swapCardIntoHand(room, 0, '195', 3);
    assert.equal(room.playCard(ids[0], '195').ok, true);
    fx = room.getSnapshotForPlayer(ids[1]).lastEffect!;
    assert.equal(fx.power, 'climax');
    assert.equal(fx.targetId, ids[2]);
    assert.equal(fx.oldTimerSeconds, 45);
    assert.equal(fx.newTimerSeconds, 23);

    // 6. Director's Cut (176) -> newCenterCard populated after selection
    swapCardIntoHand(room, 2, '176', 3);
    assert.equal(room.playCard(ids[2], '176').ok, true);
    const chosen = room.getSnapshotForPlayer(ids[2]).directorsCutOptions[0];
    assert.equal(room.chooseDirectorsCut(ids[2], chosen.id).ok, true);
    fx = room.getSnapshotForPlayer(ids[0]).lastEffect!;
    assert.equal(fx.power, 'cut');
    assert.equal(fx.newCenterCard?.id, chosen.id);

    // 7. Reboot (189) -> exchangedCount only (NO card IDs leaked!)
    swapCardIntoHand(room, 1, '189', 4);
    const swapIds = r.players[1].hand.filter((c) => c.type === 'celebrity').slice(0, 2).map((c) => c.id);
    assert.equal(room.playCard(ids[1], '189').ok, true);
    assert.equal(room.completeReboot(ids[1], swapIds).ok, true);
    fx = room.getSnapshotForPlayer(ids[0]).lastEffect!;
    assert.equal(fx.power, 'reboot');
    assert.equal(fx.exchangedCount, swapIds.length);
    assert.equal('exchangedCards' in fx, false);

    // 8. Double Take (192) -> card + actorId
    swapCardIntoHand(room, 0, '192', 3);
    assert.equal(room.playCard(ids[0], '192').ok, true);
    fx = room.getSnapshotForPlayer(ids[2]).lastEffect!;
    assert.equal(fx.power, 'double');
    assert.equal(fx.actorId, ids[0]);
    assert.equal(fx.card?.id, '192');
  } finally {
    room.dispose();
    cleanup();
  }
});

test('CW-003A: Raghuvaran B.Tech (Dhanush + Amala Paul) typo suggestion & unverified dub safety', () => {
  const { db, cleanup } = createTempDb();
  try {
    // 040 = Dhanush, 088 = Amala Paul; DB Wikidata te label has typo "raguvaran B tech" (missing 'h')
    const res = validateMovieConnection(db, '040', '088', 'Raghuvaran B.Tech');
    assert.equal(res.status, 'CLARIFY_TITLE');
    assert.ok(res.suggestions?.some((s) => s.release_year === 2014 && s.movie_id === 'Q16255153'));

    // Selecting suggested title routes to MANUAL_REVIEW because eligibility='tamil_dub_unverified' (never auto-accepted/rejected!)
    const confirmed = validateMovieConnection(db, '040', '088', 'raguvaran B tech', 2014);
    assert.equal(confirmed.status, 'MANUAL_REVIEW');

    // Fictional movie never falsely fuzzy-matches
    const fake = validateMovieConnection(db, '040', '088', 'QA nonexistent film');
    assert.equal(fake.status, 'UNKNOWN');
    assert.equal(fake.suggestions?.length ?? 0, 0);
  } finally {
    cleanup();
  }
});

test('CW-003A: Reconnect snapshot preserves stable lastEffect.eventId for client deduplication', () => {
  const { db, cleanup } = createTempDb();
  const { room, ids, tokens } = createRoomWithPlayers(db, 2);
  try {
    assert.equal(room.startGame(ids[0]).ok, true);
    (room as unknown as InternalRoom).activePlayerId = ids[0];
    setCenterPreservingPool(room, '009');
    swapCardIntoHand(room, 0, '186', 3);
    assert.equal(room.playCard(ids[0], '186').ok, true);

    const firstEventId = room.getSnapshotForPlayer(ids[1]).lastEffect?.eventId;
    assert.ok(firstEventId);

    // Simulate disconnect & reconnect
    room.setPlayerSocket(ids[1], null);
    const reauthed = room.authenticatePlayer(tokens[1]);
    assert.equal(reauthed?.id, ids[1]);
    const hydratedSnap = room.getSnapshotForPlayer(reauthed!.id);
    // Stable eventId lets hydration mark it seen & suppress replay
    assert.equal(hydratedSnap.lastEffect?.eventId, firstEventId);

    // New authoritative event AFTER reconnect MUST receive a brand-new eventId
    swapCardIntoHand(room, 1, '197', 3);
    assert.equal(room.playCard(ids[1], '197').ok, true);
    const newEventId = room.getSnapshotForPlayer(ids[1]).lastEffect?.eventId;
    assert.ok(newEventId && newEventId !== firstEventId);
  } finally {
    room.dispose();
    cleanup();
  }
});
