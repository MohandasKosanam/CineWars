import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { sanitizeManualPrompt, sanitizePlayerName, sanitizeRecoveryCode, sanitizeRoomCode } from '../game/sanitizer.js';

// Mirrors server/src/app.ts Zod v4 schemas verbatim to guard against v3 -> v4 regressions
const XClassSettingsSchema = z
  .object({
    hintKeysPerPlayer: z.union([z.literal(1), z.literal(3), z.literal(5)]).optional(),
    allowedHintTypes: z.array(z.enum(['year', 'genre', 'masked_title', 'connection'])).max(4).optional(),
    keyRestorationEnabled: z.boolean().optional(),
    maxRestores: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal('unlimited')]).optional(),
    restoreCooldownTurns: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    challengeKind: z.enum(['truth', 'dare', 'both']).optional(),
    challengeSource: z.enum(['generated', 'manual', 'mixed']).optional(),
    tones: z.array(z.enum(['cinema', 'funny', 'raw', 'deep'])).max(4).optional(),
    categories: z.array(z.string().max(32)).max(16).optional(),
    dareCountdownSeconds: z.union([z.literal(0), z.literal(15), z.literal(30), z.literal(60)]).optional(),
    confirmationPolicy: z.enum(['majority', 'host', 'self']).optional(),
    regenerateLimit: z.number().int().min(0).max(3).optional(),
    restoreOnSkip: z.boolean().optional(),
  })
  .optional();

const RoomSettingsSchema = z
  .object({
    maxPlayers: z.number().int().min(2).max(6).optional(),
    startingHandSize: z.union([z.literal(5), z.literal(7), z.literal(10)]).optional(),
    turnTimerSeconds: z.union([z.literal(30), z.literal(45), z.literal(60), z.literal(90)]).optional(),
    difficulty: z.enum(['easy', 'balanced', 'hard', 'custom']).optional(),
    challengeWindowSeconds: z.union([z.literal(10), z.literal(15), z.literal(20)]).optional(),
    gameMode: z.enum(['classic', 'quick']).optional(),
    gameLevel: z.enum(['classic', 'xclass']).optional(),
    xclass: XClassSettingsSchema,
    allowManualVerification: z.boolean().optional(),
  })
  .optional();

test('CW-009 Zod v4 accepts valid room and XClass settings payloads', () => {
  assert.equal(
    RoomSettingsSchema.safeParse({
      maxPlayers: 6,
      startingHandSize: 7,
      turnTimerSeconds: 90,
      difficulty: 'easy',
      challengeWindowSeconds: 15,
      gameMode: 'classic',
      gameLevel: 'xclass',
      xclass: {
        hintKeysPerPlayer: 3,
        allowedHintTypes: ['year', 'genre', 'masked_title', 'connection'],
        maxRestores: 'unlimited',
        tones: ['cinema', 'funny'],
        categories: ['hero_acting'],
        regenerateLimit: 2,
        restoreOnSkip: false,
      },
    }).success,
    true
  );
});

test('CW-009 Zod v4 rejects oversized collections and invalid enum values (GHSA-mrhx-c7xc-m3w5)', () => {
  assert.equal(
    XClassSettingsSchema.safeParse({
      categories: Array.from({ length: 50 }, (_, i) => `cat_${i}`),
    }).success,
    false
  );
  assert.equal(
    XClassSettingsSchema.safeParse({
      allowedHintTypes: ['year', 'year', 'year', 'year', 'year'],
    }).success,
    false
  );
  assert.equal(
    RoomSettingsSchema.safeParse({
      maxPlayers: 9,
    }).success,
    false
  );
  assert.equal(
    RoomSettingsSchema.safeParse({
      difficulty: 'impossible',
    }).success,
    false
  );
  assert.equal(sanitizeRoomCode('12345'), null);
  assert.equal(sanitizeRoomCode('482731'), '482731');
  assert.equal(sanitizeRecoveryCode('ab12'), 'AB12');
  assert.equal(sanitizePlayerName('<script>x</script>').value, 'scriptx/script');
  assert.equal(sanitizeManualPrompt('short').ok, false);
});
