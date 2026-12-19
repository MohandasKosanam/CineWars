import fs from 'node:fs';
import { CONFIG } from '../config.js';
import type { CardDefinition, PortraitOverride } from '../types.js';

let cachedDeck: CardDefinition[] | null = null;
let cachedOverrides: Record<string, PortraitOverride> = {};

export function loadMasterDeck(): CardDefinition[] {
  if (cachedDeck) return cachedDeck;
  const raw = fs.readFileSync(CONFIG.cardsPath, 'utf-8');
  const cards = JSON.parse(raw) as CardDefinition[];
  if (cards.length !== 200) {
    throw new Error(`Master Deck V2 integrity error: expected 200 cards, got ${cards.length}`);
  }
  cachedDeck = cards;
  loadPortraitOverrides();
  return cards;
}

export function loadPortraitOverrides(): Record<string, PortraitOverride> {
  try {
    if (fs.existsSync(CONFIG.overridesPath)) {
      const raw = fs.readFileSync(CONFIG.overridesPath, 'utf-8');
      cachedOverrides = JSON.parse(raw) as Record<string, PortraitOverride>;
    }
  } catch {
    cachedOverrides = {};
  }
  return cachedOverrides;
}

export function getDeckWithOverrides(): CardDefinition[] {
  const base = loadMasterDeck();
  const overrides = loadPortraitOverrides();
  return base.map((card) => {
    const ov = overrides[card.id];
    if (!ov || card.type !== 'celebrity') return { ...card };
    return {
      ...card,
      portrait: ov.portrait ?? card.portrait,
      focusX: typeof ov.focusX === 'number' ? ov.focusX : card.focusX,
      focusY: typeof ov.focusY === 'number' ? ov.focusY : card.focusY,
      zoom: typeof ov.zoom === 'number' ? ov.zoom : card.zoom,
    };
  });
}

export function savePortraitOverride(cardId: string, ov: PortraitOverride): CardDefinition | null {
  const base = loadMasterDeck();
  const card = base.find((c) => c.id === cardId);
  if (!card || card.type !== 'celebrity') return null;

  const overrides = { ...loadPortraitOverrides() };
  overrides[cardId] = {
    ...(overrides[cardId] ?? {}),
    ...(ov.portrait !== undefined ? { portrait: ov.portrait } : {}),
    ...(typeof ov.focusX === 'number' ? { focusX: Math.min(100, Math.max(0, ov.focusX)) } : {}),
    ...(typeof ov.focusY === 'number' ? { focusY: Math.min(100, Math.max(0, ov.focusY)) } : {}),
    ...(typeof ov.zoom === 'number' ? { zoom: Math.min(2.2, Math.max(0.8, ov.zoom)) } : {}),
  };
  fs.writeFileSync(CONFIG.overridesPath, JSON.stringify(overrides, null, 2) + '\n', 'utf-8');
  cachedOverrides = overrides;
  return { ...card, ...overrides[cardId] };
}

export function getDeckStats() {
  const deck = loadMasterDeck();
  const byCategory: Record<string, number> = {};
  const byPower: Record<string, number> = {};
  const byRoster: Record<string, number> = {};
  for (const c of deck) {
    byCategory[c.category] = (byCategory[c.category] ?? 0) + 1;
    if (c.power) byPower[c.power] = (byPower[c.power] ?? 0) + 1;
    if (c.roster) byRoster[c.roster] = (byRoster[c.roster] ?? 0) + 1;
  }
  return { total: deck.length, byCategory, byPower, byRoster };
}
