import { env } from './config/env';
import { createApp } from './app';
import { pool } from './db/pool';
import { redis } from './lib/redis';
import { emailQueue } from './queues/emailQueue';
import {
  ensureEmailIndex,
  esClient,
  syncAllEmailsToElasticsearch,
} from './services/elasticsearchService';
import { registerSlackRateLimitNotifier } from './services/rateLimitNotificationService';
import { sendSlackRateLimitAlert } from './services/slackService';
import { reconcilePendingEmailsOnStartup, startEmailWorker } from './workers/emailWorker';

async function bootstrap() {
  try {
    await ensureEmailIndex();
    const indexedCount = await syncAllEmailsToElasticsearch();
    console.log(
      `Elasticsearch index "${env.ELASTICSEARCH_EMAIL_INDEX}" is ready (${indexedCount} email(s) synced).`,
    );
  } catch (error) {
    console.warn(
      'Elasticsearch not reachable on startup; search indexing will retry automatically:',
      error instanceof Error ? error.message : error,
    );
  }

  try {
    const requeued = await reconcilePendingEmailsOnStartup();
    if (requeued > 0) {
      console.log(`Reconciled ${requeued} pending email(s) into BullMQ on startup.`);
    }
  } catch (error) {
    console.warn(
      'Startup email reconciliation skipped (DB/Redis unavailable):',
      error instanceof Error ? error.message : error,
    );
  }

  registerSlackRateLimitNotifier(sendSlackRateLimitAlert);

  const worker = startEmailWorker();
  console.log(`BullMQ email worker started (concurrency=${env.WORKER_CONCURRENCY}).`);

  const app = createApp();

  const server = app.listen(env.PORT, () => {
    console.log(`Backend server listening on http://localhost:${env.PORT}`);
    console.log(`BullMQ dashboard available at http://localhost:${env.PORT}/admin/queues`);
  });

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      await Promise.allSettled([
        worker.close(),
        emailQueue.close(),
        redis.quit(),
        esClient.close(),
        pool.end(),
      ]);
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((error) => {
  console.error('Fatal startup error:', error);
  process.exit(1);
});
