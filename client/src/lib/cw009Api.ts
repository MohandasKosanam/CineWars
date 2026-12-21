import type { DeckPreview, RoomPresetRecord, RoomSettings } from '../types';

const PRESET_OWNER_KEY = 'cinewars_preset_owner_v1';

export function getPresetOwnerKey(): string {
  try {
    const existing = localStorage.getItem(PRESET_OWNER_KEY);
    if (existing && existing.length >= 8) return existing;
    const arr = new Uint8Array(10);
    crypto.getRandomValues(arr);
    const created = `cw_${Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    localStorage.setItem(PRESET_OWNER_KEY, created);
    return created;
  } catch {
    return 'default_local';
  }
}

export async function fetchDeckPreview(
  settings: Partial<RoomSettings>,
  playerCount?: number
): Promise<DeckPreview | null> {
  try {
    const res = await fetch('/api/deck/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings, playerCount }),
    });
    const data = await res.json();
    return data?.ok ? (data.preview as DeckPreview) : null;
  } catch {
    return null;
  }
}

export async function fetchRoomPresets(): Promise<RoomPresetRecord[]> {
  try {
    const res = await fetch('/api/presets', {
      headers: { 'x-preset-owner': getPresetOwnerKey() },
    });
    const data = await res.json();
    return data?.ok && Array.isArray(data.presets) ? (data.presets as RoomPresetRecord[]) : [];
  } catch {
    return [];
  }
}

export async function saveRoomPreset(input: {
  id?: string;
  name: string;
  description?: string;
  settings: Partial<RoomSettings>;
}): Promise<RoomPresetRecord | null> {
  try {
    const res = await fetch('/api/presets', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-preset-owner': getPresetOwnerKey(),
      },
      body: JSON.stringify(input),
    });
    const data = await res.json();
    return data?.ok ? (data.preset as RoomPresetRecord) : null;
  } catch {
    return null;
  }
}

export async function deleteRoomPreset(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/presets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { 'x-preset-owner': getPresetOwnerKey() },
    });
    const data = await res.json();
    return Boolean(data?.ok);
  } catch {
    return false;
  }
}
