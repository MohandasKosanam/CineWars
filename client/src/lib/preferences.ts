import type { ActiveSession, HandSizePreset, PlayerPreferences } from '../types';

const PREFS_KEY = 'cinewars_prefs_v2';
const SESSION_KEY = 'cinewars_session_v2';

export const DEFAULT_PREFS: PlayerPreferences = {
  name: '',
  avatar: 'aperture',
  soundEnabled: true,
  volume: 0.5,
  hapticsEnabled: true,
  reducedMotion: false,
  handPreset: 'normal',
  handWidth: null,
};

const VALID_HAND_PRESETS: HandSizePreset[] = ['compact', 'normal', 'large', 'expanded', 'custom'];

export function loadPreferences(): PlayerPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<PlayerPreferences>;
    return {
      name: typeof parsed.name === 'string' ? parsed.name.slice(0, 20) : '',
      avatar: typeof parsed.avatar === 'string' ? parsed.avatar : 'aperture',
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
      volume: typeof parsed.volume === 'number' ? Math.max(0, Math.min(1, parsed.volume)) : 0.5,
      hapticsEnabled: typeof parsed.hapticsEnabled === 'boolean' ? parsed.hapticsEnabled : true,
      reducedMotion: typeof parsed.reducedMotion === 'boolean' ? parsed.reducedMotion : false,
      handPreset:
        typeof parsed.handPreset === 'string' &&
        VALID_HAND_PRESETS.includes(parsed.handPreset as HandSizePreset)
          ? (parsed.handPreset as HandSizePreset)
          : DEFAULT_PREFS.handPreset,
      handWidth:
        typeof parsed.handWidth === 'number' &&
        Number.isFinite(parsed.handWidth) &&
        parsed.handWidth > 0
          ? parsed.handWidth
          : null,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePreferences(prefs: PlayerPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSession(): ActiveSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveSession>;
    if (
      typeof parsed.roomCode === 'string' &&
      typeof parsed.playerId === 'string' &&
      typeof parsed.sessionToken === 'string'
    ) {
      return {
        roomCode: parsed.roomCode,
        playerId: parsed.playerId,
        sessionToken: parsed.sessionToken,
        ...(typeof parsed.recoveryCode === 'string' ? { recoveryCode: parsed.recoveryCode } : {}),
        ...(typeof parsed.playerName === 'string' ? { playerName: parsed.playerName } : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSession(session: ActiveSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_KEY);
    } else {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore
  }
}
