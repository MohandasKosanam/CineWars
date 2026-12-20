import type { Pool, PoolClient } from 'pg';
import type { PersistedRoomState } from '../types.js';
import type { RoomStore } from './roomStore.js';

const ROOM_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours idle expiry

/**
 * Authoritative Neon PostgreSQL RoomStore using real ACID transactions & row-level locks.
 * - `game_rooms`: authoritative serialized room/match snapshot + state_revision + deadline_at
 * - `room_players`: normalized membership, recovery hashes, presence, & XClass counters
 * - `room_events`: privacy-safe bounded match history (last 80 events)
 * - `room_actions`: idempotent action log (prevents double draws/plays/penalties on retry)
 * - `party_history`: privacy-safe XClass audit (zero truth answers/recordings/manual prompts)
 */
export class PostgresRoomStore implements RoomStore {
  public readonly backendName = 'neon-postgres' as const;
  public readonly isPersistent = true;
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  private async syncAuxiliaryTables(client: PoolClient, state: PersistedRoomState): Promise<void> {
    // 1. Sync room_players membership & recovery metadata
    const activeIds = state.players.map((p) => p.id);
    if (activeIds.length > 0) {
      await client.query(
        `DELETE FROM room_players WHERE room_code = $1 AND NOT (player_id = ANY($2::text[]))`,
        [state.code, activeIds]
      );
    } else {
      await client.query(`DELETE FROM room_players WHERE room_code = $1`, [state.code]);
    }

    const xcMap = new Map(state.xclassPlayers ?? []);
    for (const p of state.players) {
      const xc = xcMap.get(p.id);
      await client.query(
        `INSERT INTO room_players (
          room_code, player_id, seat_index, name, avatar, token_hash, recovery_code_hash,
          is_host, ready, connected, permanently_left, disconnected_at, last_seen_at,
          last_rtt_ms, card_count, xclass_keys_remaining, xclass_cooldown_turns, xclass_restores_used
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18
        )
        ON CONFLICT (room_code, player_id) DO UPDATE SET
          seat_index = EXCLUDED.seat_index,
          name = EXCLUDED.name,
          avatar = EXCLUDED.avatar,
          token_hash = EXCLUDED.token_hash,
          recovery_code_hash = EXCLUDED.recovery_code_hash,
          is_host = EXCLUDED.is_host,
          ready = EXCLUDED.ready,
          connected = EXCLUDED.connected,
          permanently_left = EXCLUDED.permanently_left,
          disconnected_at = EXCLUDED.disconnected_at,
          last_seen_at = EXCLUDED.last_seen_at,
          last_rtt_ms = EXCLUDED.last_rtt_ms,
          card_count = EXCLUDED.card_count,
          xclass_keys_remaining = EXCLUDED.xclass_keys_remaining,
          xclass_cooldown_turns = EXCLUDED.xclass_cooldown_turns,
          xclass_restores_used = EXCLUDED.xclass_restores_used`,
        [
          state.code,
          p.id,
          p.seatIndex,
          p.name,
          p.avatar,
          p.tokenHash,
          p.recoveryCodeHash ?? null,
          p.isHost,
          p.ready,
          p.connected,
          Boolean(p.permanentlyLeft),
          p.disconnectedAt ?? null,
          p.lastSeenAt,
          p.lastRttMs ?? null,
          p.hand.length,
          xc ? xc.keysRemaining : null,
          xc ? xc.cooldownTurnsLeft : null,
          xc ? xc.restoresUsed : null,
        ]
      );
    }

    // 2. Append any new privacy-safe events (idempotent ON CONFLICT DO NOTHING, bounded to 80)
    const recentEvents = state.events.slice(-25);
    for (const ev of recentEvents) {
      await client.query(
        `INSERT INTO room_events (id, room_code, seq, event_type, message, actor_id, target_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (room_code, id) DO NOTHING`,
        [ev.id, state.code, ev.seq, ev.type, ev.message, ev.actorId ?? null, ev.targetId ?? null]
      );
    }
    await client.query(
      `DELETE FROM room_events
       WHERE room_code = $1 AND seq < (
         SELECT COALESCE(MAX(seq), 0) - 80 FROM room_events WHERE room_code = $1
       )`,
      [state.code]
    );

    // 3. Persist recent idempotent actions (bounded to 140)
    const recentActions = state.processedActions.slice(-25);
    for (const act of recentActions) {
      await client.query(
        `INSERT INTO room_actions (room_code, action_id, ok, error, code)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (room_code, action_id) DO NOTHING`,
        [state.code, act.id, act.result.ok, act.result.error ?? null, act.result.code ?? null]
      );
    }

    // 4. Persist privacy-safe XClass history entries (IDs & outcomes only; zero answers!)
    for (const h of (state.xclassHistory ?? []).slice(-10)) {
      await client.query(
        `INSERT INTO party_history (
          id, room_code, match_id, prompt_id, kind, category, is_manual, result, participant_id, settings_revision
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT (id) DO NOTHING`,
        [
          h.id,
          state.code,
          state.matchId,
          h.promptId,
          h.kind,
          h.category,
          h.isManual,
          h.result,
          h.participantId,
          h.settingsRevision,
        ]
      );
    }
  }

  async get(code: string): Promise<PersistedRoomState | null> {
    const res = await this.pool.query<{ state_json: PersistedRoomState }>(
      `SELECT state_json FROM game_rooms WHERE room_code = $1 AND expires_at > NOW()`,
      [code]
    );
    return res.rows[0]?.state_json ?? null;
  }

  async getRevision(code: string): Promise<{ revision: number; deadlineAt: number | null } | null> {
    const res = await this.pool.query<{ state_revision: number; deadline_at: string | null }>(
      `SELECT state_revision, deadline_at FROM game_rooms WHERE room_code = $1 AND expires_at > NOW()`,
      [code]
    );
    const row = res.rows[0];
    if (!row) return null;
    const dl = row.deadline_at !== null ? Number(row.deadline_at) : null;
    return {
      revision: Number(row.state_revision),
      deadlineAt: dl && Number.isFinite(dl) && dl > 0 ? dl : null,
    };
  }

  async create(state: PersistedRoomState): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const expiresAt = new Date(Date.now() + ROOM_TTL_MS);
      const inserted = await client.query(
        `INSERT INTO game_rooms (
          room_code, match_id, phase, game_level, state_revision, deadline_at, last_activity_at, expires_at, state_json, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,NOW())
        ON CONFLICT (room_code) DO NOTHING
        RETURNING room_code`,
        [
          state.code,
          state.matchId,
          state.phase,
          state.settings.gameLevel,
          state.stateRevision,
          state.deadlineAt,
          state.lastActivityAt,
          expiresAt,
          JSON.stringify(state),
        ]
      );
      if (inserted.rowCount === 0) {
        await client.query('ROLLBACK');
        return false;
      }
      await this.syncAuxiliaryTables(client, state);
      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async compareAndSwap(
    code: string,
    expectedRevision: number,
    next: PersistedRoomState
  ): Promise<{ ok: boolean; current: PersistedRoomState | null }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const lockRes = await client.query<{ state_revision: number; state_json: PersistedRoomState }>(
        `SELECT state_revision, state_json FROM game_rooms WHERE room_code = $1 FOR UPDATE`,
        [code]
      );
      const cur = lockRes.rows[0];
      if (!cur) {
        await client.query('ROLLBACK');
        return { ok: false, current: null };
      }
      if (Number(cur.state_revision) !== expectedRevision) {
        await client.query('ROLLBACK');
        return { ok: false, current: cur.state_json };
      }
      const expiresAt = new Date(Date.now() + ROOM_TTL_MS);
      await client.query(
        `UPDATE game_rooms SET
          match_id = $2,
          phase = $3,
          game_level = $4,
          state_revision = $5,
          deadline_at = $6,
          last_activity_at = $7,
          expires_at = $8,
          state_json = $9::jsonb,
          updated_at = NOW()
        WHERE room_code = $1`,
        [
          code,
          next.matchId,
          next.phase,
          next.settings.gameLevel,
          next.stateRevision,
          next.deadlineAt,
          next.lastActivityAt,
          expiresAt,
          JSON.stringify(next),
        ]
      );
      await this.syncAuxiliaryTables(client, next);
      await client.query('COMMIT');
      return { ok: true, current: next };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async delete(code: string): Promise<void> {
    await this.pool.query(`DELETE FROM game_rooms WHERE room_code = $1`, [code]);
  }

  async touch(code: string, at = Date.now()): Promise<void> {
    const expiresAt = new Date(Date.now() + ROOM_TTL_MS);
    await this.pool.query(
      `UPDATE game_rooms SET last_activity_at = $2, expires_at = $3, updated_at = NOW()
       WHERE room_code = $1 AND expires_at > NOW()`,
      [code, at, expiresAt]
    );
  }

  async listCodes(): Promise<string[]> {
    const res = await this.pool.query<{ room_code: string }>(
      `SELECT room_code FROM game_rooms WHERE expires_at > NOW()`
    );
    return res.rows.map((r) => r.room_code.trim());
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
    const t0 = Date.now();
    try {
      await this.pool.query('SELECT 1');
      return { ok: true, latencyMs: Date.now() - t0 };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - t0,
        error: err instanceof Error ? err.message : 'Database ping failed',
      };
    }
  }
}
