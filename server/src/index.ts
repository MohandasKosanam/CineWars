import { CONFIG } from './config.js';
import { server, shutdown } from './app.js';

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(CONFIG.port, () => {
  console.log(`CineWars authoritative server listening on http://localhost:${CONFIG.port}`);
});
