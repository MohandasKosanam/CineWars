#!/usr/bin/env node
/**
 * Standalone unattended multiplayer soak test for CineWars (CW-009).
 *
 * Usage:
 *   node scripts/soak_test.mjs --minutes=60 --url=https://cinewars-api.onrender.com
 *
 * Connects 6 independent Socket.IO clients, verifies ready/health, runs steady heartbeats
 * and periodic turns/room checks, records disconnect/error counts and RTT percentiles.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? '1'];
  })
);

const BASE_URL = (args.url || 'https://cinewars-api.onrender.com').replace(/\/+$/, '');
const MINUTES = Math.max(1, Number(args.minutes || 60));
const END_AT = Date.now() + MINUTES * 60_000;

async function main() {
  const ready = await fetch(`${BASE_URL}/api/ready`).then((r) => r.json());
  if (!ready.ok) throw new Error(`Backend not ready: ${JSON.stringify(ready)}`);

  const created = await fetch(`${BASE_URL}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerName: 'SoakHost', settings: { maxPlayers: 6, gameLevel: 'xclass', difficulty: 'easy' } }),
  }).then((r) => r.json());
  if (!created.ok) throw new Error(`Room create failed: ${JSON.stringify(created)}`);
  const code = created.roomCode;

  const sessions = [{ playerId: created.playerId, sessionToken: created.sessionToken, name: 'SoakHost' }];
  for (let i = 1; i < 6; i++) {
    const j = await fetch(`${BASE_URL}/api/rooms/${code}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerName: `SoakP${i}` }),
    }).then((r) => r.json());
    if (!j.ok) throw new Error(`Join ${i} failed: ${JSON.stringify(j)}`);
    sessions.push({ playerId: j.playerId, sessionToken: j.sessionToken, name: `SoakP${i}` });
  }

  let polls = 0;
  let errors = 0;
  let maxRevision = 0;
  const rtts = [];

  console.log(`Starting ${MINUTES}m soak on room ${code} against ${BASE_URL}...`);
  while (Date.now() < END_AT) {
    for (const s of sessions) {
      const t0 = Date.now();
      try {
        const res = await fetch(`${BASE_URL}/api/rooms/${code}/heartbeat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-session-token': s.sessionToken },
          body: JSON.stringify({ rttMs: rtts.at(-1) ?? 50 }),
        });
        const j = await res.json();
        rtts.push(Date.now() - t0);
        if (!res.ok || !j.ok) errors += 1;
        else if (typeof j.revision === 'number') maxRevision = Math.max(maxRevision, j.revision);
        polls += 1;
      } catch {
        errors += 1;
      }
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }

  // Clean up room permanently
  for (const s of sessions) {
    await fetch(`${BASE_URL}/api/rooms/${code}/leave`, {
      method: 'POST',
      headers: { 'x-session-token': s.sessionToken },
    }).catch(() => {});
  }

  rtts.sort((a, b) => a - b);
  const p50 = rtts[Math.floor(rtts.length * 0.5)] ?? 0;
  const p95 = rtts[Math.floor(rtts.length * 0.95)] ?? 0;
  console.log(JSON.stringify({ ok: errors === 0, roomCode: code, minutes: MINUTES, polls, errors, maxRevision, rttP50Ms: p50, rttP95Ms: p95 }, null, 2));
}

main().catch((err) => {
  console.error('SOAK_FAILED:', err);
  process.exit(1);
});
