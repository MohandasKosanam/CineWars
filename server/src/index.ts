import { CONFIG } from './config.js';
import { server, shutdown, roomManager } from './app.js';
import { logEvent } from './lib/logger.js';

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(CONFIG.port, () => {
  logEvent('info', 'server_boot', {
    port: CONFIG.port,
    singleInstance: CONFIG.singleInstance,
    persistence: roomManager.getPersistenceInfo(),
  });
});
