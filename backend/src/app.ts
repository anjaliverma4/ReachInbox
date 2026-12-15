import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env';
import { checkDatabaseHealth } from './db/pool';
import { checkRedisHealth } from './lib/redis';
import { checkElasticsearchHealth } from './services/elasticsearchService';
import { BULL_BOARD_BASE_PATH, createBullBoardRouter } from './queues/bullBoard';
import { authRouter } from './routes/auth';
import { slackRouter } from './routes/slack';
import { sendersRouter } from './routes/senders';
import { emailsRouter } from './routes/emails';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      // Allow Bull Board inline scripts/styles on its UI route
      contentSecurityPolicy: false,
    }),
  );
  app.use(
    cors({
      origin: env.FRONTEND_URL,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  // Live BullMQ dashboard for real-time queue visibility
  app.use(BULL_BOARD_BASE_PATH, createBullBoardRouter());

  app.use('/api/auth', authRouter);
  app.use('/api/integrations/slack', slackRouter);
  app.use('/api/senders', sendersRouter);
  app.use('/api/emails', emailsRouter);

  app.get('/health', async (_req: Request, res: Response) => {
    const [postgres, redisHealth, elasticsearch] = await Promise.all([
      checkDatabaseHealth(),
      checkRedisHealth(),
      checkElasticsearchHealth(),
    ]);

    const allHealthy = postgres.ok && redisHealth.ok && elasticsearch.ok;

    res.status(allHealthy ? 200 : 503).json({
      status: allHealthy ? 'ok' : 'degraded',
      service: 'reachinbox-scheduler-backend',
      timestamp: new Date().toISOString(),
      dependencies: {
        postgres,
        redis: redisHealth,
        elasticsearch,
      },
    });
  });

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled Express error:', err);
    res.status(500).json({
      error: 'Internal Server Error',
      message: env.NODE_ENV === 'development' ? err.message : undefined,
    });
  });

  return app;
}
