import crypto from 'node:crypto';

const AVATAR_IDS = [
  'aperture',
  'prism',
  'horizon',
  'eclipse',
  'monolith',
  'nova',
  'orbit',
  'frame',
] as const;

export function sanitizePlayerName(raw: unknown): { ok: boolean; value: string; error?: string } {
  if (typeof raw !== 'string') {
    return { ok: false, value: '', error: 'Please enter a valid player name.' };
  }
  // Remove control chars, HTML brackets, and collapse whitespace
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < 2) {
    return { ok: false, value: '', error: 'Name must be at least 2 characters.' };
  }
  if (cleaned.length > 20) {
    return { ok: false, value: '', error: 'Name must be 20 characters or fewer.' };
  }
  return { ok: true, value: cleaned };
}

export function sanitizeAvatar(raw: unknown): string {
  if (typeof raw === 'string' && (AVATAR_IDS as readonly string[]).includes(raw)) {
    return raw;
  }
  return 'aperture';
}

export function sanitizeMovieTitle(raw: unknown): { ok: boolean; value: string; error?: string } {
  if (typeof raw !== 'string') {
    return { ok: false, value: '', error: 'Please enter a movie title.' };
  }
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    return { ok: false, value: '', error: 'Movie title cannot be empty.' };
  }
  if (cleaned.length > 120) {
    return { ok: false, value: '', error: 'Movie title is too long.' };
  }
  return { ok: true, value: cleaned };
}

/**
 * CW-006 Sanitize friend-submitted manual Truth/Dare prompt.
 * Plain text only, bounded length, control characters and HTML angle brackets stripped.
 * Text is held strictly transiently while pending and cleared upon resolution.
 */
export function sanitizeManualPrompt(raw: unknown): { ok: boolean; value: string; error?: string } {
  if (typeof raw !== 'string') {
    return { ok: false, value: '', error: 'Please enter a challenge prompt.' };
  }
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 6) {
    return { ok: false, value: '', error: 'Prompt must be at least 6 characters.' };
  }
  if (cleaned.length > 180) {
    return { ok: false, value: '', error: 'Prompt must be 180 characters or fewer.' };
  }
  return { ok: true, value: cleaned };
}

/**
 * CW-006 Mask a movie title for progressive Smart Hints without ever revealing the full answer.
 * Reveals word boundaries, punctuation/digits, and at most the first letter of words with 3+ letters.
 */
export function maskMovieTitle(title: string): string {
  const words = title.trim().split(/\s+/);
  return words
    .map((word) => {
      const chars = Array.from(word);
      let revealed = false;
      return chars
        .map((ch, idx) => {
          if (!/[\p{L}\p{N}]/u.test(ch)) return ch;
          if (!revealed && chars.length >= 3 && idx === 0) {
            revealed = true;
            return ch;
          }
          return '•';
        })
        .join('');
    })
    .join('  ');
}

export function sanitizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 6) return null;
  return digits;
}

export function generateSecureRoomCode(): string {
  // Secure 6-digit numeric code: 100000–999999
  const num = crypto.randomInt(100000, 1000000);
  return String(num);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates a short human-friendly 4-character CSPRNG recovery code for cross-device rejoin.
 * Stored hashed (SHA-256) server-side; never exposed in public room snapshots.
 */
export function generateRecoveryCode(): string {
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
  }
  return out;
}

export function sanitizeRecoveryCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length < 4 || clean.length > 8) return null;
  return clean;
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function safeHashEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateId(prefix = 'id'): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function secureShuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
