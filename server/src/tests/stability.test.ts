import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CONFIG } from '../config.js';
import { MovieDatabase } from '../db/movieDb.js';
import { InMemoryRoomStore, type RoomStore } from '../db/roomStore.js';
import { XClassDatabase } from '../db/xclassDb.js';
import { GameRoom } from '../game/gameEngine.js';
import { RoomManager } from '../game/roomManager.js';
import type { PersistedRoomState } from '../types.js';

class SimulatedPersistentStore implements RoomStore {
  public readonly backendName = 'neon-postgres' as const;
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
  touch(code: string, at?: number) { return this.inner.touch(code, at); }
}

async function withDbs<T>(fn: (movieDb: MovieDatabase, xclassDb: XClassDatabase) => T | Promise<T>): Promise<T> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-stab-'));
  const tmpMoviePath = path.join(tmpDir, 'cinema_game.sqlite3');
  fs.copyFileSync(CONFIG.sqlitePath, tmpMoviePath);
  const movieDb = new MovieDatabase(tmpMoviePath);
  const xclassDb = new XClassDatabase(CONFIG.xclassSqlitePath);
  try {
    return await fn(movieDb, xclassDb);
  } finally {
    movieDb.close();
    xclassDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('Mission Stability: stale socket detachConnection cannot mark newer connectionId offline', () => {
  withDbs((mdb, xdb) => {
    const room = new GameRoom('112233', { maxPlayers: 2 }, mdb, () => {}, xdb);
    try {
      const joined = room.addPlayer('Arjun', 'aperture', 'tok_arjun_12345678', null, true);
      assert.equal(joined.ok, true);
      if (!joined.ok) return;
      const pid = joined.player.id;

      // Newer connection takes lease conn_2 after conn_1
      assert.equal(room.attachConnection(pid, 'conn_1', 'inst_a'), true);
      assert.equal(room.attachConnection(pid, 'conn_2', 'inst_a'), true);

      // Delayed disconnect of stale conn_1 MUST be ignored completely!
      assert.equal(room.detachConnection(pid, 'conn_1'), false);
      const snap = room.getSnapshotForPlayer(pid);
      assert.equal(snap.players[0].connected, true);
      assert.equal(snap.players[0].connectionState, 'online');

      // Active conn_2 disconnect DOES transition to reconnecting (never instant offline!)
      assert.equal(room.detachConnection(pid, 'conn_2'), true);
      const after = room.getSnapshotForPlayer(pid);
      assert.equal(after.players[0].connected, false);
      assert.equal(after.players[0].connectionState, 'reconnecting');
    } finally {
      room.dispose();
    }
  });
});

test('Mission Stability: CW-009 deck difficulty presets stay decoupled from turn timer in Classic and XClass', () => {
  withDbs((mdb, xdb) => {
    const room = new GameRoom('223344', { difficulty: 'easy', turnTimerSeconds: 90, gameLevel: 'xclass' }, mdb, () => {}, xdb);
    try {
      assert.equal(room.settings.difficulty, 'easy');
      assert.equal(room.settings.turnTimerSeconds, 90);

      const host = room.addPlayer('Host', 'aperture', 'tok_host_123456789', null, true);
      assert.equal(host.ok, true);
      if (!host.ok) return;

      // Switch deck difficulty independently without overwriting turn timer
      assert.equal(room.updateSettings(host.player.id, { difficulty: 'difficult' }).ok, true);
      assert.equal(room.settings.difficulty, 'difficult');
      assert.equal(room.settings.turnTimerSeconds, 90);

      // Customizing turn timer keeps deck difficulty & XClass settings intact
      assert.equal(room.updateSettings(host.player.id, { turnTimerSeconds: 60 }).ok, true);
      assert.equal(room.settings.difficulty, 'difficult');
      assert.equal(room.settings.turnTimerSeconds, 60);
      assert.equal(room.settings.xclass.hintKeysPerPlayer, 3);

      // Legacy 'balanced' name maps safely to 'normal'
      assert.equal(room.updateSettings(host.player.id, { difficulty: 'balanced' as never }).ok, true);
      assert.equal(room.settings.difficulty, 'normal');
    } finally {
      room.dispose();
    }
  });
});

test('Mission Stability: Single-node durable cache persists to Neon-like store & recovers after restart', async () => {
  await withDbs(async (mdb, xdb) => {
    const store = new SimulatedPersistentStore();
    const rm1 = new RoomManager(mdb, () => {}, xdb, store);
    try {
      const created = await rm1.createRoomAsync('Arjun', 'aperture', {
        maxPlayers: 2,
        difficulty: 'easy',
        turnTimerSeconds: 90,
        gameLevel: 'xclass',
      });
      assert.equal(created.ok, true);
      if (!created.ok) return;
      const code = created.room.code;

      const joined = await rm1.joinRoomAsync(code, 'Kavya', 'prism');
      assert.equal(joined.ok, true);
      if (!joined.ok) return;

      await rm1.mutateRoomAsync(code, (r) => r.toggleReady(joined.playerId, true));
      await rm1.mutateRoomAsync(code, (r) => r.startGame(created.playerId));
      const before = await store.get(code);
      assert.ok(before);
      assert.equal(before.settings.difficulty, 'easy');
      assert.equal(before.settings.turnTimerSeconds, 90);
      const handBefore = before.players[0].hand.map((c) => c.id);

      // Simulate complete backend process restart (brand-new RoomManager pointing at same persistent store!)
      rm1.dispose();
      const rm2 = new RoomManager(mdb, () => {}, xdb, store);
      try {
        const sync = await rm2.syncRoomAsync(code, created.sessionToken);
        assert.equal(sync.ok && !sync.unchanged, true);
        if (sync.ok && !sync.unchanged) {
          assert.deepEqual(
            sync.snapshot.selfHand.map((c) => c.id),
            handBefore
          );
          assert.equal(sync.snapshot.xclass?.self.keysRemaining, 3);
        }
      } finally {
        rm2.dispose();
      }
    } finally {
      rm1.dispose();
    }
  });
});

test('Mission Stability: Expired deadline after restart executes timeout EXACTLY ONCE', async () => {
  await withDbs((mdb, xdb) => {
    const room = new GameRoom('334455', { maxPlayers: 2, startingHandSize: 5 }, mdb, () => {}, xdb);
    try {
      const h = room.addPlayer('Host', 'aperture', 'tok_h_123456789012', null, true);
      const g = room.addPlayer('Guest', 'prism', 'tok_g_123456789012', null, false);
      assert.ok(h.ok && g.ok);
      room.toggleReady(g.player.id, true);
      room.startGame(h.player.id);

      const persisted = room.toPersistedState();
      const starterIdx = persisted.players.findIndex((p) => p.id === persisted.activePlayerId);
      persisted.deadlineAt = Date.now() - 10_000;

      const restored = GameRoom.fromPersistedState(persisted, mdb, () => {}, xdb, { disableLocalTimers: true });
      try {
        assert.equal(restored.advanceIfExpired(), true);
        assert.equal(restored.advanceIfExpired(), false);
        assert.equal(restored.players[starterIdx].stats.timeouts, 1);
        assert.equal(restored.players[starterIdx].hand.length, 6);
      } finally {
        restored.dispose();
      }
    } finally {
      room.dispose();
    }
  });
});
