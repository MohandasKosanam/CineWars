import assert from 'node:assert/strict';
import test from 'node:test';
import { MovieDatabase } from '../db/movieDb.js';
import { loadMasterDeck } from '../game/deck.js';
import { GameRoom } from '../game/gameEngine.js';
import { RoomManager } from '../game/roomManager.js';
import type { CardDefinition } from '../types.js';

function createRoomWithPlayers(db: MovieDatabase, count = 3) {
  const room = new GameRoom('123456', { turnTimerSeconds: 45, startingHandSize: 7 }, db, () => {});
  const tokens: string[] = [];
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const token = `tok_${i}_${Math.random().toString(36).slice(2)}`;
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

test('RoomManager generates unique 6-digit codes, validates joins, and rejects bad codes', () => {
  const db = new MovieDatabase();
  const rm = new RoomManager(db, () => {});
  try {
    const created = rm.createRoom('Alice', 'aperture', { maxPlayers: 2 });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.match(created.room.code, /^\d{6}$/);

    // Invalid code rejected
    const bad = rm.joinRoom('999', 'Bob', 'prism');
    assert.equal(bad.ok, false);

    // Valid join succeeds
    const joined = rm.joinRoom(created.room.code, 'Bob', 'prism');
    assert.equal(joined.ok, true);

    // Third player rejected when full
    const full = rm.joinRoom(created.room.code, 'Charlie', 'nova');
    assert.equal(full.ok, false);
    if (!full.ok) assert.equal(full.code, 'ROOM_FULL');
  } finally {
    rm.dispose();
    db.close();
  }
});

test('Snapshots strictly hide opponent hands and preserve session reconnection', () => {
  const db = new MovieDatabase();
  const { room, ids, tokens } = createRoomWithPlayers(db, 3);
  try {
    const started = room.startGame(ids[0]);
    assert.equal(started.ok, true);

    const snap0 = room.getSnapshotForPlayer(ids[0]);
    const snap1 = room.getSnapshotForPlayer(ids[1]);

    // Player 0 sees ONLY their 7 cards, never Player 1's cards
    assert.equal(snap0.selfHand.length, 7);
    assert.equal(snap1.selfHand.length, 7);
    assert.equal('hand' in snap0.players[1], false);
    const p0Ids = new Set(snap0.selfHand.map((c) => c.id));
    for (const c of snap1.selfHand) {
      assert.equal(p0Ids.has(c.id), false);
    }

    // Reconnection via token returns exact same player and hand
    const authed = room.authenticatePlayer(tokens[1]);
    assert.equal(authed?.id, ids[1]);
    assert.deepEqual(
      room.getSnapshotForPlayer(authed!.id).selfHand.map((c) => c.id),
      snap1.selfHand.map((c) => c.id)
    );
  } finally {
    room.dispose();
    db.close();
  }
});

test('Challenge penalties match approved rules exactly (valid challenge -> others +1, invalid -> submitter +2)', () => {
  const db = new MovieDatabase();
  const deckById = new Map(loadMasterDeck().map((c) => [c.id, c]));
  const { room, ids } = createRoomWithPlayers(db, 3);
  try {
    assert.equal(room.startGame(ids[0]).ok, true);

    // Inject known valid celebrity pair: center = Prabhas (008), player 0 hand has Rana (128)
    const r = room as unknown as {
      centerCard: CardDefinition;
      activePlayerId: string;
      players: Array<{ id: string; hand: CardDefinition[] }>;
    };
    r.activePlayerId = ids[0];
    r.centerCard = deckById.get('008')!;
    r.players[0].hand = [deckById.get('128')!, deckById.get('001')!, deckById.get('002')!];
    const p1Before = r.players[1].hand.length;
    const p2Before = r.players[2].hand.length;

    assert.equal(room.playCard(ids[0], '128').ok, true);
    assert.equal(room.submitMovie(ids[0], 'Baahubali', 2015).ok, true);

    // Player 1 challenges a VALID submission -> every other player (P1 & P2) draws 1 card!
    assert.equal(room.initiateChallenge(ids[1]).ok, true);
    assert.equal(r.players[1].hand.length, p1Before + 1);
    assert.equal(r.players[2].hand.length, p2Before + 1);

    // Duplicate challenge rejected (no double penalty!)
    assert.equal(room.initiateChallenge(ids[2]).ok, false);
    assert.equal(r.players[1].hand.length, p1Before + 1);

    // Now Player 1 submits an UNKNOWN movie, challenged and rejected by manual vote -> P1 draws 2 penalty cards!
    const p1BeforeBad = r.players[1].hand.length;
    const p1Card = r.players[1].hand.find((c) => c.type === 'celebrity')!;
    assert.equal(room.playCard(ids[1], p1Card.id).ok, true);
    assert.equal(room.submitMovie(ids[1], 'Totally Made Up Movie Xyz').ok, true);
    assert.equal(room.getSnapshotForPlayer(ids[0]).phase, 'manual_verification');

    // Both other players reject
    assert.equal(room.castManualVote(ids[0], 'reject').ok, true);
    assert.equal(room.castManualVote(ids[2], 'reject').ok, true);
    assert.equal(r.players[1].hand.length, p1BeforeBad + 2);
  } finally {
    room.dispose();
    db.close();
  }
});

test('All 8 special card mechanics execute correctly', () => {
  const db = new MovieDatabase();
  const deckById = new Map(loadMasterDeck().map((c) => [c.id, c]));
  const { room, ids } = createRoomWithPlayers(db, 3);
  try {
    assert.equal(room.startGame(ids[0]).ok, true);
    const r = room as unknown as {
      centerCard: CardDefinition;
      previousCenterCard: CardDefinition | null;
      activePlayerId: string;
      direction: 1 | -1;
      climaxActiveForNext: boolean;
      doubleTakeRemaining: number;
      players: Array<{ id: string; hand: CardDefinition[] }>;
    };

    const dummy = deckById.get('001')!;
    const dummy2 = deckById.get('002')!;

    // 1. Crossover (186): switches center industry Telugu -> Tamil
    r.centerCard = { ...deckById.get('009')! }; // Telugu
    r.players[0].hand = [deckById.get('186')!, dummy, dummy2];
    r.activePlayerId = ids[0];
    assert.equal(room.playCard(ids[0], '186').ok, true);
    assert.equal(r.centerCard.roster, 'Tamil');
    assert.equal(r.previousCenterCard?.id, '009');

    // 2. Flashback (183): restores previous center celebrity (009)
    r.players[1].hand = [deckById.get('183')!, dummy];
    assert.equal(room.playCard(ids[1], '183').ok, true);
    assert.equal(r.centerCard.id, '009');

    // 3. Interval (179): skips next player (P0) so turn goes from P2 -> P1
    r.players[2].hand = [deckById.get('179')!, dummy];
    assert.equal(room.playCard(ids[2], '179').ok, true);
    assert.equal(r.activePlayerId, ids[1]);

    // 4. Plot Twist (197): reverses play direction (1 -> -1)
    assert.equal(r.direction, 1);
    r.players[1].hand = [deckById.get('197')!, dummy];
    assert.equal(room.playCard(ids[1], '197').ok, true);
    assert.equal(r.direction, -1);
    assert.equal(r.activePlayerId, ids[0]);

    // 5. Climax (195): halves next player's turn timer
    r.players[0].hand = [deckById.get('195')!, dummy];
    assert.equal(room.playCard(ids[0], '195').ok, true);
    const climaxSnap = room.getSnapshotForPlayer(ids[2]);
    assert.equal(climaxSnap.turnDurationMs, 23_000); // Math.round(45 * 0.5) * 1000

    // 6. Director's Cut (176): lets active player pick a new center celebrity
    r.players[2].hand = [deckById.get('176')!, dummy];
    assert.equal(room.playCard(ids[2], '176').ok, true);
    const dcSnap = room.getSnapshotForPlayer(ids[2]);
    assert.equal(dcSnap.phase, 'awaiting_directors_cut');
    assert.ok(dcSnap.directorsCutOptions.length > 0);
    const chosenId = dcSnap.directorsCutOptions[0].id;
    assert.equal(room.chooseDirectorsCut(ids[2], chosenId).ok, true);
    assert.equal(r.centerCard.id, chosenId);

    // 7. Reboot (189): exchanges up to 3 celebrity cards
    r.players[1].hand = [deckById.get('189')!, deckById.get('003')!, deckById.get('004')!, deckById.get('005')!];
    assert.equal(room.playCard(ids[1], '189').ok, true);
    assert.equal(room.completeReboot(ids[1], ['003', '004']).ok, true);
    assert.equal(r.players[1].hand.length, 3); // 3 left after playing 189, swapped 2 for 2

    // 8. Double Take (192): grants 2 consecutive connections on the same turn
    r.players[0].hand = [deckById.get('192')!, deckById.get('128')!, deckById.get('006')!];
    assert.equal(room.playCard(ids[0], '192').ok, true);
    assert.equal(r.doubleTakeRemaining, 2);
    assert.equal(r.activePlayerId, ids[0]);
  } finally {
    room.dispose();
    db.close();
  }
});

test('Rematch cleanly resets room back to lobby', () => {
  const db = new MovieDatabase();
  const deckById = new Map(loadMasterDeck().map((c) => [c.id, c]));
  const { room, ids } = createRoomWithPlayers(db, 2);
  try {
    assert.equal(room.startGame(ids[0]).ok, true);
    const r = room as unknown as {
      activePlayerId: string;
      players: Array<{ id: string; hand: CardDefinition[] }>;
    };
    r.activePlayerId = ids[0];
    // Empty hand via playing final special card
    r.players[0].hand = [deckById.get('197')!];
    assert.equal(room.playCard(ids[0], '197').ok, true);
    assert.equal(room.phase, 'finished');
    assert.equal(room.getSnapshotForPlayer(ids[0]).winnerId, ids[0]);

    assert.equal(room.requestRematch(ids[0]).ok, true);
    assert.equal(room.phase, 'lobby');
    assert.equal(room.getSnapshotForPlayer(ids[0]).selfHand.length, 0);
  } finally {
    room.dispose();
    db.close();
  }
});
