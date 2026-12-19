# CineWars

A real-time multiplayer minimalist cinematic card game celebrating Telugu and Tamil cinema.

**Black. White. Cinema. Stars.**

## Quick Start

Requires Node.js **22.5+** (built-in `node:sqlite`).

```bash
# 1. Install dependencies (root, server, client)
npm install
npm --prefix server install
npm --prefix client install

# 2. Optional: configure environment variables
cp .env.example .env

# 3. Run development servers (authoritative server :3001 + Vite client :5173)
npm run dev
```

Open `http://localhost:5173` in two separate browser windows (or devices on your network) to test real-time multiplayer with a 6-digit room code or `?join=XXXXXX` invite link.

## Production Build & Start

```bash
npm run build
npm start
```

The Node server serves both the built frontend and the `/api` + WebSocket server on `PORT` (default `3001`).

## Automated Tests

```bash
npm test
npm run typecheck
```

## Replacing Celebrity Portraits

All 175 celebrity portraits live independently at `client/public/assets/portraits/<id>.jpg`. Swap or adjust any portrait without changing card IDs, names, categories, or game logic:

- **Visual tool (dev mode):** Click **Studio** on the landing page to adjust horizontal/vertical focus, zoom, upload replacement portraits, save overrides, or export JSON.
- **CLI tool:**
  ```bash
  node scripts/replace_portrait.mjs --id 009 --file ./photo.jpg --focusX 50 --focusY 30 --zoom 1.1
  ```

## Documentation

- [Technical Architecture](docs/ARCHITECTURE.md)
- [Audit Decisions, DB Coverage & Pending Founder Rules](docs/DECISIONS_AND_LIMITATIONS.md)
- [Deployment & PostgreSQL Guide](docs/DEPLOYMENT.md)
