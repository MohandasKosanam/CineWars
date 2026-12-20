import { CONFIG } from './config.js';
import { server, shutdown, roomManager } from './app.js';
import { logEvent } from './lib/logger.js';

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(CONFIG.port, () => {
  const persistence = roomManager.getPersistenceInfo();
  logEvent('info', 'server_boot', {
    port: CONFIG.port,
    singleInstance: CONFIG.singleInstance,
    persistence,
  });
  if (
    !persistence.persistent &&
    (CONFIG.env === 'production' || process.env.REQUIRE_PERSISTENT_STORE === '1')
  ) {
    logEvent('error', 'persistent_store_missing', {
      env: CONFIG.env,
      backend: persistence.backend,
      message: 'Production booted without DATABASE_URL; /api/ready will return 503.',
    });
  }
});
