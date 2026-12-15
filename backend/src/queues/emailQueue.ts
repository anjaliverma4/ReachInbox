import { Queue } from 'bullmq';
import { bullmqConnection } from '../lib/redis';

export const EMAIL_QUEUE_NAME = 'email-send-queue';

export interface EmailJobData {
  emailId: string;
  campaignId: string | null;
  userId: string;
  senderId: string;
  recipientEmail: string;
  subject: string;
  body: string;
  delayBetweenEmailsMs: number;
  hourlyLimit: number;
}

export const emailQueue = new Queue<EmailJobData>(EMAIL_QUEUE_NAME, {
  connection: bullmqConnection,
  defaultJobOptions: {
    attempts: 5,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: {
      age: 86_400, // Keep completed jobs for 24h for Bull Board visibility
      count: 5000,
    },
    removeOnFail: {
      age: 604_800, // Keep failed jobs for 7d for debugging
    },
  },
});

/**
 * Enqueues an email as a persistent BullMQ delayed job (never cron).
 * Deterministic jobId prevents duplicate enqueueing for the same emailId.
 */
export async function enqueueEmailJob(
  data: EmailJobData,
  scheduledAt: Date,
  jobIdOverride?: string,
): Promise<string> {
  const delayMs = Math.max(0, scheduledAt.getTime() - Date.now());
  const jobId = jobIdOverride ?? `email-${data.emailId}`;

  const job = await emailQueue.add('send-email', data, {
    jobId,
    delay: delayMs,
  });

  return job.id ?? jobId;
}
