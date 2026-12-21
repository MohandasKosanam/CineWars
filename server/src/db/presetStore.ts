import crypto from 'node:crypto';
import type { Pool } from 'pg';
import type { RoomPresetRecord, RoomSettings } from '../types.js';

export interface PresetStore {
  list(ownerKey: string): Promise<RoomPresetRecord[]>;
  save(ownerKey: string, input: { id?: string; name: string; description?: string; settings: Partial<RoomSettings>; isDefault?: boolean }): Promise<RoomPresetRecord>;
  remove(ownerKey: string, id: string): Promise<boolean>;
}

function sanitizeOwnerKey(raw: string): string {
  const clean = String(raw || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  return clean || 'default';
}

function sanitizePresetName(raw: string): string {
  return String(raw || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60);
}

export class MemoryPresetStore implements PresetStore {
  private readonly records = new Map<string, RoomPresetRecord>();

  async list(ownerKey: string): Promise<RoomPresetRecord[]> {
    const key = sanitizeOwnerKey(ownerKey);
    return [...this.records.values()]
      .filter((r) => r.ownerKey === key)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async save(
    ownerKey: string,
    input: { id?: string; name: string; description?: string; settings: Partial<RoomSettings>; isDefault?: boolean }
  ): Promise<RoomPresetRecord> {
    const key = sanitizeOwnerKey(ownerKey);
    const name = sanitizePresetName(input.name);
    if (!name) throw new Error('Preset name is required.');
    const now = Date.now();
    const existing = input.id ? this.records.get(input.id) : undefined;
    if (existing && existing.ownerKey !== key) {
      throw new Error('Not authorized to edit this preset.');
    }
    const id = existing ? existing.id : `preset_${crypto.randomBytes(6).toString('hex')}`;
    const rec: RoomPresetRecord = {
      id,
      ownerKey: key,
      name,
      description: String(input.description ?? '').trim().slice(0, 140),
      settings: JSON.parse(JSON.stringify(input.settings ?? {})) as Partial<RoomSettings>,
      isDefault: Boolean(input.isDefault),
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };
    this.records.set(id, rec);
    return rec;
  }

  async remove(ownerKey: string, id: string): Promise<boolean> {
    const key = sanitizeOwnerKey(ownerKey);
    const existing = this.records.get(id);
    if (!existing || existing.ownerKey !== key) return false;
    return this.records.delete(id);
  }
}

export class PostgresPresetStore implements PresetStore {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async list(ownerKey: string): Promise<RoomPresetRecord[]> {
    const key = sanitizeOwnerKey(ownerKey);
    const res = await this.pool.query<{
      id: string;
      owner_key: string;
      name: string;
      description: string;
      settings_json: Partial<RoomSettings>;
      is_default: boolean;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, owner_key, name, description, settings_json, is_default, created_at, updated_at
       FROM room_presets WHERE owner_key = $1 ORDER BY updated_at DESC LIMIT 40`,
      [key]
    );
    return res.rows.map((r) => ({
      id: r.id,
      ownerKey: r.owner_key,
      name: r.name,
      description: r.description,
      settings: r.settings_json ?? {},
      isDefault: Boolean(r.is_default),
      createdAt: new Date(r.created_at).getTime(),
      updatedAt: new Date(r.updated_at).getTime(),
    }));
  }

  async save(
    ownerKey: string,
    input: { id?: string; name: string; description?: string; settings: Partial<RoomSettings>; isDefault?: boolean }
  ): Promise<RoomPresetRecord> {
    const key = sanitizeOwnerKey(ownerKey);
    const name = sanitizePresetName(input.name);
    if (!name) throw new Error('Preset name is required.');
    const description = String(input.description ?? '').trim().slice(0, 140);
    const id = input.id && /^preset_[a-f0-9]{12}$/.test(input.id)
      ? input.id
      : `preset_${crypto.randomBytes(6).toString('hex')}`;

    const existing = await this.pool.query<{ owner_key: string; created_at: Date }>(
      `SELECT owner_key, created_at FROM room_presets WHERE id = $1`,
      [id]
    );
    if (existing.rows[0] && existing.rows[0].owner_key !== key) {
      throw new Error('Not authorized to edit this preset.');
    }

    const res = await this.pool.query<{
      id: string;
      owner_key: string;
      name: string;
      description: string;
      settings_json: Partial<RoomSettings>;
      is_default: boolean;
      created_at: Date;
      updated_at: Date;
    }>(
      `INSERT INTO room_presets (id, owner_key, name, description, settings_json, is_default, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW(), NOW())
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         settings_json = EXCLUDED.settings_json,
         is_default = EXCLUDED.is_default,
         updated_at = NOW()
       RETURNING id, owner_key, name, description, settings_json, is_default, created_at, updated_at`,
      [id, key, name, description, JSON.stringify(input.settings ?? {}), Boolean(input.isDefault)]
    );
    const r = res.rows[0];
    return {
      id: r.id,
      ownerKey: r.owner_key,
      name: r.name,
      description: r.description,
      settings: r.settings_json ?? {},
      isDefault: Boolean(r.is_default),
      createdAt: new Date(r.created_at).getTime(),
      updatedAt: new Date(r.updated_at).getTime(),
    };
  }

  async remove(ownerKey: string, id: string): Promise<boolean> {
    const key = sanitizeOwnerKey(ownerKey);
    const res = await this.pool.query(
      `DELETE FROM room_presets WHERE id = $1 AND owner_key = $2`,
      [id, key]
    );
    return (res.rowCount ?? 0) > 0;
  }
}

export function createPresetStore(pool: Pool | null): PresetStore {
  return pool ? new PostgresPresetStore(pool) : new MemoryPresetStore();
}
