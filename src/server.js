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

const server = app.listen(env.port, env.host, async () => {
  console.log(`Server listening on http://localhost:${env.port}`);
  console.log(`Swagger UI available at http://localhost:${env.port}/api-docs`);
  for (const lanUrl of getLanUrls(env.port)) {
    console.log(`Network access: ${lanUrl}/api-docs`);
  }

  try {
    await testDbConnection();
    await initDatabaseSchema();
    console.log(`Database connected (${env.db.host}:${env.db.port}/${env.db.name})`);
  } catch (err) {
    console.error(`Database connection failed: ${err.message}`);
  }
});

async function shutdown() {
  await closeDbPool().catch(() => {});
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export default server;
