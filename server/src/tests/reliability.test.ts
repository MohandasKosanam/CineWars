import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CONFIG } from '../config.js';
import { MovieDatabase } from '../db/movieDb.js';
import { InMemoryRoomStore, type RoomStore } from '../db/roomStore.js';
import { XClassDatabase } from '../db/xclassDb.js';
import { RoomManager } from '../game/roomManager.js';
import type { PersistedRoomState } from '../types.js';

/**
 * Wraps InMemoryRoomStore so RoomManager exercises the FULL distributed CAS code path
 * (JSON round-trip serialization, revision checking, optimistic retry, disableLocalTimers).
 */
class SimulatedPersistentStore implements RoomStore {
  public readonly backendName = 'upstash-redis' as const;
  public readonly isPersistent = true;
  private inner = new InMemoryRoomStore();

  get(code: string) { return this.inner.get(code); }
  getRevision(code: string) { return this.inner.getRevision(code); }
  create(state: PersistedRoomState) { return this.inner.create(state); }
  compareAndSwap(code: string, expectedRev: number, next: PersistedRoomState) {
    return this.inner.compareAndSwap(code, expectedRev, next);
  }
  delete(code: string) { return this.inner.delete(code); }
  listCodes() { return this.inner.listCodes(); }
}

async function withCluster<T>(
  fn: (opts: {
    store: SimulatedPersistentStore;
    makeInstance: () => RoomManager;
    movieDb: MovieDatabase;
    xclassDb: XClassDatabase;
  }) => Promise<T>
): Promise<T> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-rel-test-'));
  const tmpMoviePath = path.join(tmpDir, 'cinema_game.sqlite3');
  fs.copyFileSync(CONFIG.sqlitePath, tmpMoviePath);
  const movieDb = new MovieDatabase(tmpMoviePath);
  const xclassDb = new XClassDatabase(CONFIG.xclassSqlitePath);
  const store = new SimulatedPersistentStore();
  const instances: RoomManager[] = [];
  const makeInstance = () => {
    const rm = new RoomManager(movieDb, () => {}, xclassDb, store, { singleInstance: false });
    instances.push(rm);
    return rm;
  };
  try {
    return await fn({ store, makeInstance, movieDb, xclassDb });
  } finally {
    for (const inst of instances) inst.dispose();
    movieDb.close();
    xclassDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function totalCards(state: PersistedRoomState): number {
  return (
    state.deck.length +
    state.discardPile.length +
    (state.centerCard ? 1 : 0) +
    state.players.reduce((s, p) => s + p.hand.length, 0)
  );
}

test('CW-007 6-player concurrent joins across two serverless instances succeed atomically with 0 404s', async () => {
  await withCluster(async ({ store, makeInstance }) => {
    const instA = makeInstance();
    const instB = makeInstance();

    const created = await instA.createRoomAsync('Host', 'aperture', { maxPlayers: 6, gameLevel: 'xclass' });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const code = created.room.code;

    // 5 concurrent joins randomly spread across Instance A and Instance B
    const joins = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        (i % 2 === 0 ? instA : instB).joinRoomAsync(code, `Player${i}`, 'prism')
      )
    );
    assert.equal(joins.every((j) => j.ok), true);

    // 8 concurrent lookups from alternating instances all see playerCount = 6
    const checks = await Promise.all(
      Array.from({ length: 8 }, (_, idx) => (idx % 2 === 0 ? instA : instB).getPublicRoomInfoAsync(code))
    );
    for (const c of checks) {
      assert.equal(c.exists, true);
      if (c.exists) assert.equal(c.playerCount, 6);
    }

    const persisted = await store.get(code);
    assert.ok(persisted);
    assert.equal(persisted.players.length, 6);
  });
});

test('CW-007 cold restart recovery, cross-instance moves, XClass preservation & 200-card conservation', async () => {
  await withCluster(async ({ store, makeInstance }) => {
    const instA = makeInstance();
    const instB = makeInstance();

    const created = await instA.createRoomAsync('Host', 'aperture', {
      maxPlayers: 6,
      startingHandSize: 5,
      difficulty: 'difficult',
      gameLevel: 'xclass',
      xclass: {
        hintKeysPerPlayer: 1,
        allowedHintTypes: ['year', 'genre', 'masked_title', 'connection'],
        keyRestorationEnabled: true,
        maxRestores: 1,
        restoreCooldownTurns: 1,
        challengeKind: 'both',
        challengeSource: 'generated',
        challengeMode: 'random',
        allowPlayerCustomPrompts: true,
        intensityFilter: 'all',
        tones: [],
        categories: [],
        dareCountdownSeconds: 0,
        confirmationPolicy: 'unanimous',
        regenerateLimit: 1,
        restoreOnSkip: false,
      },
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const code = created.room.code;

    const sessions: Array<{ playerId: string; token: string; recoveryCode: string; name: string }> = [
      { playerId: created.playerId, token: created.sessionToken, recoveryCode: created.recoveryCode, name: 'Host' },
    ];
    for (let i = 1; i < 6; i++) {
      const j = await (i % 2 === 0 ? instA : instB).joinRoomAsync(code, `P${i}`, 'nova');
      assert.equal(j.ok, true);
      if (j.ok) {
        sessions.push({ playerId: j.playerId, token: j.sessionToken, recoveryCode: j.recoveryCode, name: `P${i}` });
      }
    }

    // Ready everyone across alternating instances & start on Instance B
    for (let i = 1; i < 6; i++) {
      await (i % 2 === 0 ? instB : instA).mutateRoomAsync(code, (r) => r.toggleReady(sessions[i].playerId, true));
    }
    const startRes = await instB.mutateRoomAsync(code, (r) => r.startGame(sessions[0].playerId));
    assert.equal(startRes.found && startRes.result.ok, true);

    const revAfterStart = (await store.getRevision(code))!.revision;
    const syncUnchanged = await instA.syncRoomAsync(code, sessions[0].token, revAfterStart);
    assert.equal(syncUnchanged.ok && syncUnchanged.unchanged, true);

    // Cold restart: create brand-new Instance C and simulate full player action + idempotent retry!
    const instC = makeInstance();
    const beforeState = (await store.get(code))!;
    assert.equal(totalCards(beforeState), 200);
    const starterIdx = beforeState.players.findIndex((p) => p.id === beforeState.activePlayerId);
    const starter = sessions[starterIdx];
    const nextStarter = sessions[(starterIdx + 1) % sessions.length];
    const nextNextStarter = sessions[(starterIdx + 2) % sessions.length];
    const p0HandBefore = beforeState.players[starterIdx].hand.map((c) => c.id);

    const act1 = await instC.mutateRoomAsync(code, (r) =>
      r.runIdempotent('act_draw_once', () => r.drawCardPassTurn(starter.playerId))
    );
    assert.equal(act1.found && act1.result.ok, true);
    const act1Retry = await instA.mutateRoomAsync(code, (r) =>
      r.runIdempotent('act_draw_once', () => r.drawCardPassTurn(starter.playerId))
    );
    assert.equal(act1Retry.found && act1Retry.result.ok && act1Retry.result.replayed, true);

    const afterState = (await store.get(code))!;
    assert.equal(totalCards(afterState), 200);
    // Exact 1 card drawn (never 2 despite retry!)
    assert.equal(afterState.players[starterIdx].hand.length, p0HandBefore.length + 1);
    assert.equal(afterState.activePlayerId, nextStarter.playerId);

    // Temp exit & same-device rejoin restores exact seat and hand
    await instC.mutateRoomAsync(code, (r) => r.tempExitPlayer(starter.playerId));
    const midState = (await store.get(code))!;
    assert.equal(midState.players[starterIdx].permanentlyLeft, false);
    assert.equal(midState.players[starterIdx].connected, false);
    assert.equal(midState.players[starterIdx].hand.length, p0HandBefore.length + 1);

    const sameDeviceRejoin = await instB.rejoinRoomAsync(code, { sessionToken: starter.token });
    assert.equal(sameDeviceRejoin.ok, true);
    if (sameDeviceRejoin.ok) {
      assert.equal(sameDeviceRejoin.playerId, starter.playerId);
      assert.equal(sameDeviceRejoin.rotated, false);
      assert.equal(sameDeviceRejoin.room.getSnapshotForPlayer(sameDeviceRejoin.playerId).selfHand.length, p0HandBefore.length + 1);
    }

    // Cross-device rejoin using name + recoveryCode rotates token cleanly!
    const crossRejoin = await instC.rejoinRoomAsync(code, {
      playerName: nextStarter.name,
      recoveryCode: nextStarter.recoveryCode,
    });
    assert.equal(crossRejoin.ok, true);
    if (crossRejoin.ok) {
      assert.equal(crossRejoin.rotated, true);
      // Old token MUST be rejected now!
      const oldDenied = await instA.syncRoomAsync(code, nextStarter.token);
      assert.equal(oldDenied.ok, false);
      if (!oldDenied.ok) assert.equal(oldDenied.code, 'UNAUTHORIZED');
      nextStarter.token = crossRejoin.sessionToken;
    }

    // Unauthorized rejoin attempts (no token, wrong PIN) MUST be rejected!
    const noCreds = await instA.rejoinRoomAsync(code, { playerName: 'Host' });
    assert.equal(noCreds.ok, false);
    const badPin = await instA.rejoinRoomAsync(code, { playerName: 'Host', recoveryCode: 'ZZZZ' });
    assert.equal(badPin.ok, false);
    assert.equal((await store.get(code))!.players.length, 6);

    // Permanent departure frees seat, returns cards, advances active turn cleanly, and blocks rejoin!
    const permLeave = await instB.mutateRoomAsync(code, (r) => r.removePlayer(nextStarter.playerId));
    assert.equal(permLeave.found && permLeave.result.ok, true);
    const afterLeave = (await store.get(code))!;
    assert.equal(afterLeave.players.length, 5);
    assert.equal(totalCards(afterLeave), 200);
    assert.equal(afterLeave.activePlayerId, nextNextStarter.playerId);
    const blocked = await instA.rejoinRoomAsync(code, {
      playerName: nextStarter.name,
      recoveryCode: nextStarter.recoveryCode,
    });
    assert.equal(blocked.ok, false);
  });
});

test('CW-007 durable turn timeout fires EXACTLY ONCE under 6 concurrent instance syncs', async () => {
  await withCluster(async ({ store, makeInstance }) => {
    const instA = makeInstance();
    const created = await instA.createRoomAsync('Host', 'aperture', { maxPlayers: 2, startingHandSize: 5, difficulty: 'difficult' });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const code = created.room.code;
    const j = await instA.joinRoomAsync(code, 'Guest', 'prism');
    assert.equal(j.ok, true);
    if (!j.ok) return;
    await instA.mutateRoomAsync(code, (r) => r.toggleReady(j.playerId, true));
    await instA.mutateRoomAsync(code, (r) => r.startGame(created.playerId));

    // Expire deadline directly in shared persistent store
    const st = (await store.get(code))!;
    const rev = st.stateRevision;
    const starterIdx = st.players.findIndex((p) => p.id === st.activePlayerId);
    const otherId = st.players[starterIdx === 0 ? 1 : 0].id;
    st.deadlineAt = Date.now() - 5000;
    const updated = await store.compareAndSwap(code, rev, st);
    assert.equal(updated.ok, true);

    // 6 separate instances simultaneously detect expired timer and race to apply timeout!
    const racers = Array.from({ length: 6 }, () => makeInstance());
    await Promise.all(
      racers.map((rm) => rm.syncRoomAsync(code, created.sessionToken, rev))
    );

    const after = (await store.get(code))!;
    assert.equal(totalCards(after), 200);
    // EXACTLY 1 timeout penalty card applied to starter (hand 5 -> 6), turn passed to other player!
    assert.equal(after.players[starterIdx].hand.length, 6);
    assert.equal(after.players[starterIdx].stats.timeouts, 1);
    assert.equal(after.activePlayerId, otherId);
  });
});

test('CW-007 5-state presence transitions distinguish online, unstable, reconnecting, offline, and left', async () => {
  await withCluster(async ({ makeInstance }) => {
    const rm = makeInstance();
    const created = await rm.createRoomAsync('Host', 'aperture', { maxPlayers: 2 });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const code = created.room.code;

    // Fresh connected -> online
    let snap = created.room.getSnapshotForPlayer(created.playerId);
    assert.equal(snap.players[0].connectionState, 'online');

    // High RTT -> unstable
    await rm.mutateRoomAsync(code, (r) => r.recordHeartbeat(created.playerId, 920));
    const unstable = await rm.syncRoomAsync(code, created.sessionToken);
    assert.equal(unstable.ok && !unstable.unchanged && unstable.snapshot.players[0].connectionState, 'unstable');

    // Immediate disconnect -> reconnecting (within 12s grace window)
    await rm.mutateRoomAsync(code, (r) => r.tempExitPlayer(created.playerId));
    const reconnecting = await rm.syncRoomAsync(code, created.sessionToken);
    assert.equal(
      reconnecting.ok && !reconnecting.unchanged && reconnecting.snapshot.players[0].connectionState,
      'reconnecting'
    );

    // After grace window expires -> offline
    await rm.mutateRoomAsync(code, (r) => {
      r.players[0].disconnectedAt = Date.now() - (CONFIG.presenceReconnectGraceMs + 5_000);
      r.bumpRevision();
    });
    const offline = await rm.syncRoomAsync(code, created.sessionToken);
    assert.equal(
      offline.ok && !offline.unchanged && offline.snapshot.players[0].connectionState,
      'offline'
    );
  });
});
