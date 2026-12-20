import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  normalizeApiBase,
  resolveApiUrl,
  resolveSocketUrl,
  validateProductionApiBase,
} from '../../../client/src/lib/apiConfig.ts';

const REPO_ROOT = new URL('../../../', import.meta.url);

test('vercel.json deploys frontend only with zero serverless functions or /api rewrites', () => {
  const raw = readFileSync(new URL('vercel.json', REPO_ROOT), 'utf8');
  const cfg = JSON.parse(raw) as {
    buildCommand?: string;
    outputDirectory?: string;
    functions?: unknown;
    rewrites?: Array<{ source: string; destination: string }>;
  };

  assert.equal(cfg.functions, undefined, 'vercel.json must not define serverless functions');
  assert.equal(cfg.buildCommand, 'npm --prefix client run build');
  assert.equal(cfg.outputDirectory, 'client/dist');

  const rewrites = cfg.rewrites ?? [];
  assert.ok(rewrites.length >= 1, 'SPA fallback rewrite should be present');
  for (const r of rewrites) {
    assert.ok(!r.destination.includes('/api'), `Rewrite must not route to /api: ${JSON.stringify(r)}`);
  }

  // Test the actual SPA rewrite regex matches client routes but excludes /api and static assets.
  const spa = rewrites[0];
  assert.equal(spa.destination, '/index.html');
  const match = new RegExp(`^${spa.source}$`);
  for (const clientRoute of ['/', '/lobby', '/room/123456', '/catalogue', '/studio']) {
    assert.equal(match.test(clientRoute), true, `Expected SPA rewrite to match ${clientRoute}`);
  }
  for (const excluded of [
    '/api',
    '/api/',
    '/api/ready',
    '/api/rooms/123456',
    '/api/socket.io/?EIO=4&transport=websocket',
    '/assets/index.js',
    '/assets/card-back.webp',
    '/icons/icon-192.png',
    '/sw.js',
    '/manifest.webmanifest',
    '/favicon.svg',
  ]) {
    assert.equal(match.test(excluded), false, `Expected SPA rewrite to exclude ${excluded}`);
  }
});

test('api/index.js shim is absent and .vercelignore excludes backend paths', () => {
  assert.equal(existsSync(new URL('api/index.js', REPO_ROOT)), false);
  const ignore = readFileSync(new URL('.vercelignore', REPO_ROOT), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim());
  for (const required of ['api/', 'server/', 'database/', 'data/']) {
    assert.ok(ignore.includes(required), `.vercelignore must exclude ${required}`);
  }
});

test('validateProductionApiBase fails closed on missing or invalid backend URLs', () => {
  assert.equal(
    validateProductionApiBase(' https://cinewars-api.onrender.com/// '),
    'https://cinewars-api.onrender.com'
  );
  assert.equal(
    validateProductionApiBase('http://127.0.0.1:3001', { allowHttpLocal: true }),
    'http://127.0.0.1:3001'
  );
  assert.equal(normalizeApiBase('http://localhost:3001/'), 'http://localhost:3001');

  for (const bad of ['', '   ', '/api', 'not-a-url', 'ftp://cinewars-api.onrender.com', 'http://example.com', 'http://127.0.0.1:3001', 'https://cinewars-api.onrender.com/api', 'https://cinewars-api.onrender.com?x=1', 'https://cinewars-api.onrender.com#frag', 'https://user:pass@cinewars-api.onrender.com']) {
    assert.throws(() => validateProductionApiBase(bad), `Expected rejection for "${bad}"`);
  }
});

test('resolveApiUrl and resolveSocketUrl fail closed in prod while preserving local dev proxy', () => {
  // Production without backend URL MUST fail closed.
  assert.throws(() => resolveApiUrl('/api', '', true));
  assert.throws(() => resolveApiUrl('/api/ready', '', true));
  assert.throws(() => resolveApiUrl('/api?x=1', '', true));
  assert.throws(() => resolveSocketUrl('', true));

  // Production with direct backend URL routes cleanly.
  assert.equal(resolveApiUrl('/api/ready', 'https://cinewars-api.onrender.com/', true), 'https://cinewars-api.onrender.com/api/ready');
  assert.equal(resolveSocketUrl('https://cinewars-api.onrender.com/', true), 'https://cinewars-api.onrender.com');

  // Non-API paths stay untouched.
  assert.equal(resolveApiUrl('/assets/card-back.webp', '', true), '/assets/card-back.webp');

  // Local dev preserves same-origin proxy path.
  assert.equal(resolveApiUrl('/api/ready', '', false), '/api/ready');
  assert.equal(resolveSocketUrl('', false), undefined);
});

test('client/vite.config.ts and client/src/lib/socket.ts enforce fail-closed API base wiring', () => {
  const viteCfg = readFileSync(new URL('client/vite.config.ts', REPO_ROOT), 'utf8');
  assert.ok(viteCfg.includes('validateProductionApiBase('));
  assert.ok(viteCfg.includes("command === 'build' && mode === 'production'"));

  const socketSrc = readFileSync(new URL('client/src/lib/socket.ts', REPO_ROOT), 'utf8');
  assert.ok(socketSrc.includes('resolveSocketUrl(API_BASE, import.meta.env.PROD)'));
  assert.ok(!socketSrc.includes('API_BASE || undefined'));
});

test('package.json build:vercel override is frontend-only and never bundles a serverless function', () => {
  const pkg = JSON.parse(readFileSync(new URL('package.json', REPO_ROOT), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  const buildVercel = pkg.scripts?.['build:vercel'] ?? '';
  assert.equal(buildVercel, 'npm --prefix client run build');
  assert.ok(!buildVercel.includes('build_vercel_function'));
  assert.ok(!buildVercel.includes('server'));
  assert.ok(!buildVercel.includes('api/'));
});
