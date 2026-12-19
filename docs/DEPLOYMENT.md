# CineWars Deployment Guide

## Single-Server Node Deployment (SQLite)

CineWars builds into a single deployable Node.js 22.5+ service that serves the built React SPA, static portrait/card-back assets, REST API, and Socket.IO WebSocket transport.

```bash
npm run build
NODE_ENV=production PORT=3001 CLIENT_ORIGIN=https://your-domain.example npm start
```

### Environment Variables

See `.env.example` for the full list:
- `NODE_ENV=production` (disables dev Portrait Studio write endpoint and locks CORS to `CLIENT_ORIGIN`)
- `PORT=3001`
- `CLIENT_ORIGIN=https://your-domain.example`
- `SQLITE_PATH=./database/cinema_game.sqlite3`

## PostgreSQL Setup (Optional Production Database)

The supplied PostgreSQL seed and runtime migration are included:

```bash
psql -v ON_ERROR_STOP=1 -d cinewars -f database/postgresql_seed.sql
psql -v ON_ERROR_STOP=1 -d cinewars -f database/migrations/002_runtime_tables_postgres.sql
```

> Note: Run `postgresql_seed.sql` on a **new, empty** PostgreSQL database. It is transactional and non-destructive.

## Vercel Deployment

The repo includes `vercel.json` and `scripts/build_vercel_function.mjs`. The Vercel build serves the built React app as static files and runs the Express + Socket.IO server as one Node function (`api/index.js`) with WebSockets over Fluid compute.

```bash
npx vercel deploy --prod
```

- WebSocket and REST traffic goes to the function through the `/api/*` rewrite. Socket.IO uses the path `/api/socket.io`.
- The bundled SQLite database is copied to a writable temp path at cold start.
- Vercel limits: the free plan closes a WebSocket connection after 300 s (the client reconnects and reattaches the session automatically), and room state lives in the memory of one function instance. For long public games, run the single Node server on a host with a persistent process (above) or add shared room storage.
