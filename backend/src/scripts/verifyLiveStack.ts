import { checkDatabaseHealth, pool } from '../db/pool';
import { checkRedisHealth, redis } from '../lib/redis';
import { emailQueue } from '../queues/emailQueue';
import { checkElasticsearchHealth, esClient } from '../services/elasticsearchService';

async function main() {
  console.log('Checking live infrastructure connectivity...');
  const [pg, rd, es] = await Promise.all([
    checkDatabaseHealth(),
    checkRedisHealth(),
    checkElasticsearchHealth(),
  ]);

  console.log('PostgreSQL:', pg);
  console.log('Redis:', rd);
  console.log('Elasticsearch:', es);

  if (!pg.ok || !rd.ok || !es.ok) {
    console.error('One or more backing services are unavailable. Run `docker compose up -d` first.');
    process.exitCode = 1;
  } else {
    const counts = await emailQueue.getJobCounts('wait', 'active', 'delayed', 'completed', 'failed');
    console.log('BullMQ queue counts:', counts);
    console.log('Live stack check passed.');
  }

  await Promise.allSettled([emailQueue.close(), redis.quit(), esClient.close(), pool.end()]);
}

main().catch((err) => {
  console.error('Live stack verification error:', err);
  process.exit(1);
});
