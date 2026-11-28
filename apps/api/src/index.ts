import { createApp } from './app.js';
import { loadEnv } from './config/env.js';

const env = loadEnv();
const app = createApp(env);

const server = app.listen(env.API_PORT, () => {
  console.log(`[flowforge-api] listening on http://localhost:${env.API_PORT} (${env.NODE_ENV})`);
});

function shutdown(signal: string) {
  console.log(`[flowforge-api] received ${signal}, shutting down gracefully...`);
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
