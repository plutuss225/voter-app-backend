import os from 'node:os';
import app from './app.js';
import { env } from './config/env.js';
import { closeDbPool, testDbConnection } from './config/db.js';
import { initDatabaseSchema } from './config/schema.js';

function getLanUrls(port) {
  const interfaces = os.networkInterfaces();
  const urls = [];
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        urls.push(`http://${entry.address}:${port}`);
      }
    }
  }
  return urls;
}

try {
  await testDbConnection();
  if (!env.skipSchemaInit) {
    await initDatabaseSchema();
  }
  console.log(`Database connected (${env.db.host}:${env.db.port}/${env.db.name})`);
} catch (err) {
  console.error(`Startup database initialization failed: ${err.message}`);
  await closeDbPool().catch(() => {});
  process.exit(1);
}

const server = app.listen(env.port, env.host, () => {
  console.log(`Server listening on http://localhost:${env.port} (${env.nodeEnv})`);
  if (env.nodeEnv !== 'production') {
    console.log(`Swagger UI available at http://localhost:${env.port}/api-docs`);
    for (const lanUrl of getLanUrls(env.port)) {
      console.log(`Network access: ${lanUrl}/api-docs`);
    }
  }
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);

  const forceTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  server.close(async () => {
    await closeDbPool().catch(() => {});
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  shutdown('uncaughtException');
});

export default server;
