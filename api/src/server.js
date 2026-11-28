import { config } from './config.js';
import { createApp } from './app.js';
import { migrate } from './db/migrate.js';
import { getDb, closeDb } from './db/index.js';
import { logger } from './lib/logger.js';
import { createDevTools } from './dev.js';

const database = await getDb();
await migrate();

const server = createApp({ devTools: createDevTools() }).listen(config.port, () => {
  logger.info('api_started', {
    port: config.port,
    database: database.kind,
    agentMode: config.llm.apiKey ? `llm (${config.llm.model})` : 'fallback (no ANTHROPIC_API_KEY)',
  });
});

// Finish in-flight requests before exiting, so deploys and restarts do not drop them.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
