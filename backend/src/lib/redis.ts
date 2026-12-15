import Redis from 'ioredis';
import type { ConnectionOptions } from 'bullmq';
import { env } from '../config/env';

export const bullmqConnection: ConnectionOptions = {
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  password: env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
};

export const redis = new Redis({
  host: env.REDIS_HOST,
  port: env.REDIS_PORT,
  password: env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: 3,
  lazyConnect: true,
  retryStrategy(times) {
    return Math.min(times * 250, 3000);
  },
});

redis.on('error', (err) => {
  console.error('Redis connection error:', err.message);
});

export async function checkRedisHealth(): Promise<{ ok: boolean; error?: string }> {
  try {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    const pong = await redis.ping();
    return { ok: pong === 'PONG' };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Unknown Redis error',
    };
  }
}
