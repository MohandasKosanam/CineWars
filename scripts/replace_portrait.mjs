#!/usr/bin/env node
/**
 * Developer CLI workflow for replacing or framing any of the 175 celebrity portraits
 * without changing card IDs, names, categories, or game rules.
 *
 * Usage:
 *   node scripts/replace_portrait.mjs --id 009 --file ./new_photo.jpg --focusX 50 --focusY 30 --zoom 1.1
 *   node scripts/replace_portrait.mjs --id 078 --focusY 25 --zoom 1.15
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OVERRIDES_PATH = path.join(ROOT, 'data/portrait_overrides.json');
const PORTRAITS_DIR = path.join(ROOT, 'client/public/assets/portraits');
const CARDS_PATH = path.join(ROOT, 'data/cards.json');

const args = process.argv.slice(2);
const getArg = (flag) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && idx + 1 < args.length ? args[idx + 1] : undefined;
};

const rawId = getArg('--id');
if (!rawId) {
  console.error('Usage: node scripts/replace_portrait.mjs --id <001-175> [--file <path>] [--focusX <0-100>] [--focusY <0-100>] [--zoom <0.8-2.2>]');
  process.exit(1);
}

const cardId = String(rawId).padStart(3, '0');
const cards = JSON.parse(fs.readFileSync(CARDS_PATH, 'utf-8'));
const card = cards.find((c) => c.id === cardId);
if (!card || card.type !== 'celebrity') {
  console.error(`Error: Celebrity card ${cardId} not found in frozen Master Deck V2.`);
  process.exit(1);
}

const overrides = fs.existsSync(OVERRIDES_PATH)
  ? JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf-8'))
  : {};
const entry = { ...(overrides[cardId] ?? {}) };

const fileArg = getArg('--file');
if (fileArg) {
  const src = path.resolve(fileArg);
  if (!fs.existsSync(src)) {
    console.error(`Error: Source image not found: ${src}`);
    process.exit(1);
  }
  const ext = path.extname(src).toLowerCase().replace('.jpeg', '.jpg');
  if (!['.jpg', '.png', '.webp'].includes(ext)) {
    console.error('Error: Supported extensions are .jpg, .jpeg, .png, .webp.');
    process.exit(1);
  }
  const destName = `${cardId}${ext}`;
  fs.mkdirSync(PORTRAITS_DIR, { recursive: true });
  fs.copyFileSync(src, path.join(PORTRAITS_DIR, destName));
  entry.portrait = `/assets/portraits/${destName}`;
  console.log(`Replaced portrait file -> client/public/assets/portraits/${destName}`);
}

const fx = getArg('--focusX');
const fy = getArg('--focusY');
const zm = getArg('--zoom');
if (fx !== undefined) entry.focusX = Math.max(0, Math.min(100, Number(fx)));
if (fy !== undefined) entry.focusY = Math.max(0, Math.min(100, Number(fy)));
if (zm !== undefined) entry.zoom = Math.max(0.8, Math.min(2.2, Number(zm)));

overrides[cardId] = entry;
fs.writeFileSync(OVERRIDES_PATH, JSON.stringify(overrides, null, 2) + '\n', 'utf-8');
console.log(`Updated override for ${cardId} (${card.name}):`, entry);
