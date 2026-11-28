import { Redis } from 'ioredis';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

export function createRedisConnection(name = 'default', lazyConnect = false): Redis {
  const client = new Redis(REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect,
    retryStrategy(times) {
      return Math.min(times * 200, 5000);
    },
  });

  client.on('error', (err) => {
    if (process.env.NODE_ENV !== 'test') {
      console.warn(`[flowforge-redis:${name}] error:`, err.message);
    }
  });

  return client;
}

export async function checkRedisHealth(): Promise<{ connected: boolean; latencyMs?: number }> {
  const client = createRedisConnection('health', true);
  const start = Date.now();
  try {
    await client.connect();
    const pong = await client.ping();
    return { connected: pong === 'PONG', latencyMs: Date.now() - start };
  } catch {
    return { connected: false };
  } finally {
    client.disconnect();
  }
}
