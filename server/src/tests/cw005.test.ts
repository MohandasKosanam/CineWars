import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadMasterDeck } from '../game/deck.js';
import { POWER_HAPTIC_PATTERNS } from '../../../client/src/lib/haptics.ts';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

test('CW-005 preserves all 25 frozen special cards (IDs 176–200) and 175 celebrity cards', () => {
  const deck = loadMasterDeck();
  assert.equal(deck.length, 200);
  const celebs = deck.filter((c) => c.type === 'celebrity');
  const specials = deck.filter((c) => c.type === 'special');
  assert.equal(celebs.length, 175);
  assert.equal(specials.length, 25);

  const ids = specials.map((c) => Number(c.id)).sort((a, b) => a - b);
  assert.deepEqual(
    ids,
    Array.from({ length: 25 }, (_, i) => 176 + i)
  );

  const counts = new Map<string, number>();
  for (const s of specials) {
    assert.ok(s.power && s.name && s.instruction);
    counts.set(s.power, (counts.get(s.power) ?? 0) + 1);
  }
  assert.deepEqual(Object.fromEntries(counts), {
    cut: 3,
    interval: 4,
    flashback: 3,
    crossover: 3,
    reboot: 3,
    double: 3,
    climax: 2,
    twist: 4,
  });
});

test('CW-005 haptic patterns match Design & Motion Bible millisecond specs verbatim', () => {
  assert.deepEqual(POWER_HAPTIC_PATTERNS, {
    cut: [28],
    interval: [18, 45, 18],
    flashback: [22, 45, 22],
    crossover: [18, 35, 30],
    reboot: [16, 35, 16, 35, 16],
    double: [25, 70, 25],
    climax: [18, 30, 45],
    twist: [16, 30, 20, 30, 30],
  });
});

test('CW-005 CineCard defines exact Motion Bible special-card hex accents and panel tints', () => {
  const src = fs.readFileSync(
    path.join(PROJECT_ROOT, 'client', 'src', 'components', 'CineCard.tsx'),
    'utf-8'
  );
  for (const hex of [
    '#E7C77D',
    '#8ED6F1',
    '#C6B4FF',
    '#74DABD',
    '#A4E3A0',
    '#F4BA83',
    '#F6A2A9',
    '#B7C4FF',
  ]) {
    assert.ok(src.includes(hex), `Missing Motion Bible accent ${hex} in CineCard.tsx`);
  }
  // Ensure old circular ring is removed
  const css = fs.readFileSync(
    path.join(PROJECT_ROOT, 'client', 'src', 'styles', 'card.css'),
    'utf-8'
  );
  assert.ok(!css.includes('.cw-special-center'));
  assert.ok(css.includes('.cw-special-frame'));
});

test('CW-005 PWA manifest, icons, and safe service worker are present', () => {
  const pub = path.join(PROJECT_ROOT, 'client', 'public');
  const manifestPath = path.join(pub, 'manifest.webmanifest');
  assert.ok(fs.existsSync(manifestPath));
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
    name: string;
    display: string;
    icons: Array<{ src: string }>;
  };
  assert.equal(manifest.name, 'CineWars');
  assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(pub, icon.src.replace(/^\//, ''))), `Missing icon ${icon.src}`);
  }
  const sw = fs.readFileSync(path.join(pub, 'sw.js'), 'utf-8');
  assert.ok(sw.includes("'/api/'"), 'Service worker must bypass /api/ routes');
});
