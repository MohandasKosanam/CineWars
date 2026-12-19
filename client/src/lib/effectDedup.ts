/**
 * CW-003A — Hydration & Reconnect Effect Deduplication Store
 *
 * Separates historical game snapshots (hydrated via session:attach / reload / reconnect)
 * from newly confirmed authoritative server events arriving live over Socket.IO.
 * Persists the most recent seen effect eventIds per room in sessionStorage so even
 * refreshing mid-animation never replays the last special-card effect, sound, or haptic.
 */
const MAX_SEEN_PER_ROOM = 25;
const memorySeen = new Map<string, Set<string>>();

function storageKey(roomCode: string): string {
  return `cw_seen_effects_${roomCode}`;
}

function getSet(roomCode: string): Set<string> {
  let set = memorySeen.get(roomCode);
  if (set) return set;
  set = new Set<string>();
  try {
    const raw = sessionStorage.getItem(storageKey(roomCode));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const id of parsed) {
          if (typeof id === 'string') set.add(id);
        }
      }
    }
  } catch {
    // Graceful fallback if sessionStorage is unavailable
  }
  memorySeen.set(roomCode, set);
  return set;
}

export function hasEffectBeenSeen(roomCode: string, eventId: string): boolean {
  if (!roomCode || !eventId) return false;
  return getSet(roomCode).has(eventId);
}

export function markEffectSeen(roomCode: string, eventId: string): void {
  if (!roomCode || !eventId) return;
  const set = getSet(roomCode);
  set.add(eventId);
  while (set.size > MAX_SEEN_PER_ROOM) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
    else break;
  }
  try {
    sessionStorage.setItem(storageKey(roomCode), JSON.stringify([...set]));
  } catch {
    // Ignore storage errors
  }
}

export function clearSeenEffects(roomCode: string): void {
  if (!roomCode) return;
  memorySeen.delete(roomCode);
  try {
    sessionStorage.removeItem(storageKey(roomCode));
  } catch {
    // Ignore
  }
}
