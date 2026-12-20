import type { PersistedRoomState } from '../types.js';
import { getPostgresPool } from './postgres.js';
import { PostgresRoomStore } from './postgresRoomStore.js';

export type RoomStoreBackend = 'neon-postgres' | 'upstash-redis' | 'memory';

export interface RoomStore {
  readonly backendName: RoomStoreBackend;
  readonly isPersistent: boolean;
  get(code: string): Promise<PersistedRoomState | null>;
  getRevision(code: string): Promise<{ revision: number; deadlineAt: number | null } | null>;
  create(state: PersistedRoomState): Promise<boolean>;
  compareAndSwap(
    code: string,
    expectedRevision: number,
    next: PersistedRoomState
  ): Promise<{ ok: boolean; current: PersistedRoomState | null }>;
  delete(code: string): Promise<void>;
  listCodes(): Promise<string[]>;
  /** Refreshes idle expiry for a room without changing its state revision. */
  touch?(code: string, at?: number): Promise<void>;
}

const ROOM_TTL_SECONDS = 4 * 60 * 60; // 4 hours idle TTL

function cloneState<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

/**
 * In-memory RoomStore for local dev, single-node servers, and unit tests.
 * Always clones JSON snapshots so callers cannot accidentally bypass compareAndSwap.
 */
export class InMemoryRoomStore implements RoomStore {
  public readonly backendName = 'memory' as const;
  public readonly isPersistent = false;
  private rooms = new Map<string, PersistedRoomState>();

  async get(code: string): Promise<PersistedRoomState | null> {
    const cur = this.rooms.get(code);
    return cur ? cloneState(cur) : null;
  }

  async getRevision(code: string): Promise<{ revision: number; deadlineAt: number | null } | null> {
    const cur = this.rooms.get(code);
    if (!cur) return null;
    return { revision: cur.stateRevision, deadlineAt: cur.deadlineAt };
  }

  async create(state: PersistedRoomState): Promise<boolean> {
    if (this.rooms.has(state.code)) return false;
    this.rooms.set(state.code, cloneState(state));
    return true;
  }

  async compareAndSwap(
    code: string,
    expectedRevision: number,
    next: PersistedRoomState
  ): Promise<{ ok: boolean; current: PersistedRoomState | null }> {
    const cur = this.rooms.get(code);
    if (!cur) return { ok: false, current: null };
    if (cur.stateRevision !== expectedRevision) {
      return { ok: false, current: cloneState(cur) };
    }
    this.rooms.set(code, cloneState(next));
    return { ok: true, current: cloneState(next) };
  }

  async delete(code: string): Promise<void> {
    this.rooms.delete(code);
  }

  async listCodes(): Promise<string[]> {
    return [...this.rooms.keys()];
  }

  async touch(code: string, at = Date.now()): Promise<void> {
    const cur = this.rooms.get(code);
    if (cur) cur.lastActivityAt = at;
  }
}

/**
 * Zero-dependency Upstash Redis REST RoomStore (also accepts Vercel KV aliases).
 * Safe for horizontally scaled Vercel serverless functions:
 * - Atomic SET NX EX on room creation (zero 6-digit code collisions)
 * - Atomic Lua compare-and-swap (CAS) on every mutation using monotonic stateRevision
 * - Lightweight revision+deadline key so unchanged sync polls stay tiny
 */
export class UpstashRedisRoomStore implements RoomStore {
  public readonly backendName = 'upstash-redis' as const;
  public readonly isPersistent = true;
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
  }

  private roomKey(code: string): string {
    return `cw:room:${code}`;
  }

  private metaKey(code: string): string {
    // Stores "<revision>:<deadlineAt|0>" for single-GET lightweight polling checks
    return `cw:meta:${code}`;
  }

  private indexKey(): string {
    return 'cw:rooms';
  }

  private async exec(command: Array<string | number>): Promise<unknown> {
    const res = await fetch(this.baseUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(command),
    });
    if (!res.ok) {
      throw new Error(`Upstash Redis HTTP ${res.status}`);
    }
    const body = (await res.json()) as { result?: unknown; error?: string };
    if (body.error) {
      throw new Error(`Upstash Redis error: ${body.error}`);
    }
    return body.result;
  }

  async get(code: string): Promise<PersistedRoomState | null> {
    const raw = await this.exec(['GET', this.roomKey(code)]);
    if (typeof raw !== 'string' || !raw) return null;
    try {
      return JSON.parse(raw) as PersistedRoomState;
    } catch {
      return null;
    }
  }

  async getRevision(code: string): Promise<{ revision: number; deadlineAt: number | null } | null> {
    const raw = await this.exec(['GET', this.metaKey(code)]);
    if (typeof raw !== 'string' || !raw) return null;
    const [revStr, dlStr] = raw.split(':');
    const revision = Number(revStr);
    const dl = Number(dlStr);
    if (!Number.isFinite(revision)) return null;
    return {
      revision,
      deadlineAt: Number.isFinite(dl) && dl > 0 ? dl : null,
    };
  }

  async create(state: PersistedRoomState): Promise<boolean> {
    const script = `
      if redis.call('EXISTS', KEYS[1]) == 1 then
        return 0
      end
      redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
      redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
      redis.call('SADD', KEYS[3], ARGV[4])
      return 1
    `;
    const meta = `${state.stateRevision}:${state.deadlineAt ?? 0}`;
    const res = await this.exec([
      'EVAL',
      script,
      3,
      this.roomKey(state.code),
      this.metaKey(state.code),
      this.indexKey(),
      JSON.stringify(state),
      meta,
      ROOM_TTL_SECONDS,
      state.code,
    ]);
    return Number(res) === 1;
  }

  async compareAndSwap(
    code: string,
    expectedRevision: number,
    next: PersistedRoomState
  ): Promise<{ ok: boolean; current: PersistedRoomState | null }> {
    const script = `
      local cur = redis.call('GET', KEYS[1])
      if not cur then
        return {0, ''}
      end
      local meta = redis.call('GET', KEYS[2]) or '0:0'
      local sep = string.find(meta, ':')
      local curRev = tonumber(sep and string.sub(meta, 1, sep - 1) or meta) or 0
      if curRev ~= tonumber(ARGV[1]) then
        return {0, cur}
      end
      redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[4])
      redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[4])
      redis.call('SADD', KEYS[3], ARGV[5])
      return {1, ARGV[2]}
    `;
    const meta = `${next.stateRevision}:${next.deadlineAt ?? 0}`;
    const raw = (await this.exec([
      'EVAL',
      script,
      3,
      this.roomKey(code),
      this.metaKey(code),
      this.indexKey(),
      expectedRevision,
      JSON.stringify(next),
      meta,
      ROOM_TTL_SECONDS,
      code,
    ])) as [number, string] | null;

    if (!Array.isArray(raw)) {
      throw new Error('Unexpected Upstash CAS response');
    }
    const ok = Number(raw[0]) === 1;
    const payload = typeof raw[1] === 'string' && raw[1] ? (JSON.parse(raw[1]) as PersistedRoomState) : null;
    return { ok, current: payload };
  }

  async delete(code: string): Promise<void> {
    await this.exec(['DEL', this.roomKey(code), this.metaKey(code)]);
    await this.exec(['SREM', this.indexKey(), code]);
  }

  async listCodes(): Promise<string[]> {
    const res = await this.exec(['SMEMBERS', this.indexKey()]);
    if (!Array.isArray(res)) return [];
    return res.filter((v): v is string => typeof v === 'string');
  }

  async touch(code: string): Promise<void> {
    await this.exec(['EXPIRE', this.roomKey(code), ROOM_TTL_SECONDS]);
    await this.exec(['EXPIRE', this.metaKey(code), ROOM_TTL_SECONDS]);
  }
}

export function createRoomStoreFromEnv(): RoomStore {
  // 1. Founder-selected primary datastore: Neon PostgreSQL (pooled connection via DATABASE_URL / POSTGRES_URL)
  const pgPool = getPostgresPool();
  if (pgPool) {
    return new PostgresRoomStore(pgPool);
  }
  // 2. Optional Upstash Redis REST fallback (also accepts Vercel KV aliases)
  const url =
    process.env.UPSTASH_REDIS_REST_URL?.trim() ||
    process.env.KV_REST_API_URL?.trim() ||
    '';
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ||
    process.env.KV_REST_API_TOKEN?.trim() ||
    '';
  if (url && token) {
    return new UpstashRedisRoomStore(url, token);
  }
  // 3. Local dev / single-node fallback
  return new InMemoryRoomStore();
}
