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
