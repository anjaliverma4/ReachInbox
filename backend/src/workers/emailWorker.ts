import { DelayedError, Job, Worker } from 'bullmq';
import { env } from '../config/env';
import { query } from '../db/pool';
import { bullmqConnection } from '../lib/redis';
import { EMAIL_QUEUE_NAME, EmailJobData, emailQueue, enqueueEmailJob } from '../queues/emailQueue';
import { indexEmailDocument } from '../services/elasticsearchService';
import { getSenderById, sendEmailViaEthereal } from '../services/etherealService';
import { acquireSendSlot, reserveOverflowTimestamp } from '../services/rateLimiterService';
import { handleRateLimitHit } from '../services/rateLimitNotificationService';

interface EmailRow {
  id: string;
  campaign_id: string | null;
  user_id: string;
  sender_id: string;
  recipient_email: string;
  subject: string;
  body: string;
  scheduled_at: Date;
  sent_at: Date | null;
  status: 'scheduled' | 'processing' | 'rate_limited' | 'sent' | 'failed';
  bullmq_job_id: string | null;
  idempotency_key: string;
  attempts: number;
  last_error: string | null;
  ethereal_message_id: string | null;
  ethereal_preview_url: string | null;
  created_at: Date;
  updated_at: Date;
}

async function syncEmailToSearch(row: EmailRow, senderEmail: string): Promise<void> {
  await indexEmailDocument({
    id: row.id,
    campaignId: row.campaign_id,
    userId: row.user_id,
    senderId: row.sender_id,
    senderEmail,
    recipientEmail: row.recipient_email,
    subject: row.subject,
    body: row.body,
    status: row.status,
    scheduledAt: new Date(row.scheduled_at).toISOString(),
    sentAt: row.sent_at ? new Date(row.sent_at).toISOString() : null,
    etherealPreviewUrl: row.ethereal_preview_url,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  });
}

async function refreshCampaignStatus(campaignId: string | null): Promise<void> {
  if (!campaignId) return;

  const stats = await query<{
    pending_count: string;
    failed_count: string;
    sent_count: string;
  }>(
    `SELECT
       COUNT(*) FILTER (WHERE status IN ('scheduled', 'processing', 'rate_limited')) AS pending_count,
       COUNT(*) FILTER (WHERE status = 'failed') AS failed_count,
       COUNT(*) FILTER (WHERE status = 'sent') AS sent_count
     FROM emails
     WHERE campaign_id = $1`,
    [campaignId],
  );

  const row = stats.rows[0];
  if (!row) return;

  const pending = Number(row.pending_count);
  const failed = Number(row.failed_count);
  const sent = Number(row.sent_count);

  let nextStatus = 'in_progress';
  if (pending === 0) {
    nextStatus = failed > 0 ? 'partial_failure' : 'completed';
  } else if (sent === 0 && failed === 0) {
    nextStatus = 'scheduled';
  }

  await query(
    `UPDATE email_campaigns SET status = $2, updated_at = NOW() WHERE id = $1`,
    [campaignId, nextStatus],
  );
}

async function processEmailJob(job: Job<EmailJobData>, token?: string) {
  const { emailId } = job.data;

  // 1. Idempotency check & atomic DB claim
  const existing = await query<EmailRow>(`SELECT * FROM emails WHERE id = $1`, [emailId]);
  const currentRow = existing.rows[0];

  if (!currentRow) {
    return { skipped: true, reason: 'email_record_missing' };
  }

  if (currentRow.status === 'sent') {
    return { skipped: true, reason: 'already_sent' };
  }

  const sender = await getSenderById(currentRow.sender_id);
  if (!sender) {
    const failed = await query<EmailRow>(
      `UPDATE emails
       SET status = 'failed', last_error = 'Sender account not found', updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [emailId],
    );
    if (failed.rows[0]) {
      await syncEmailToSearch(failed.rows[0], 'unknown');
      await refreshCampaignStatus(failed.rows[0].campaign_id);
    }
    throw new Error(`Sender ${currentRow.sender_id} not found`);
  }

  // 2. Distributed Redis hourly rate limit & per-sender minimum delay enforcement
  const effectiveHourlyLimit =
    job.data.hourlyLimit || sender.hourly_limit || env.MAX_EMAILS_PER_HOUR_PER_SENDER;
  const effectiveDelayMs = Math.max(
    env.MIN_DELAY_BETWEEN_EMAILS_MS,
    job.data.delayBetweenEmailsMs || 0,
  );

  const slot = await acquireSendSlot({
    senderId: sender.id,
    senderHourlyLimit: effectiveHourlyLimit,
    globalHourlyLimit: env.MAX_EMAILS_PER_HOUR_GLOBAL,
    minDelayMs: effectiveDelayMs,
  });

  if (slot.status === 'rate_limited') {
    const nextTs = await reserveOverflowTimestamp(
      sender.id,
      effectiveHourlyLimit,
      effectiveDelayMs,
    );
    const rescheduledAt = new Date(nextTs);

    const updated = await query<EmailRow>(
      `UPDATE emails
       SET status = 'rate_limited', scheduled_at = $2, updated_at = NOW()
       WHERE id = $1 AND status != 'sent'
       RETURNING *`,
      [emailId, rescheduledAt],
    );

    if (updated.rows[0]) {
      await syncEmailToSearch(updated.rows[0], sender.email);
    }

    await handleRateLimitHit({
      userId: currentRow.user_id,
      senderId: sender.id,
      senderEmail: sender.email,
      hourWindow: slot.hourWindow,
      limitValue:
        slot.limitScope === 'global' ? env.MAX_EMAILS_PER_HOUR_GLOBAL : effectiveHourlyLimit,
      currentCount: slot.limitScope === 'global' ? slot.globalCount : slot.senderCount,
      rescheduledTo: rescheduledAt,
    });

    await job.moveToDelayed(nextTs, token);
    throw new DelayedError(
      `Hourly rate limit reached (${slot.limitScope}); rescheduled to ${rescheduledAt.toISOString()}`,
    );
  }

  if (slot.status === 'spacing_delayed') {
    const nextDate = new Date(slot.retryAtMs);
    await query(
      `UPDATE emails
       SET scheduled_at = $2, updated_at = NOW()
       WHERE id = $1 AND status != 'sent'`,
      [emailId, nextDate],
    );
    await job.moveToDelayed(slot.retryAtMs, token);
    throw new DelayedError(`Minimum delay enforced; rescheduled to ${nextDate.toISOString()}`);
  }

  // 3. Claim record as processing (guards against concurrent duplicate execution)
  const claimed = await query<EmailRow>(
    `UPDATE emails
     SET status = 'processing', attempts = attempts + 1, updated_at = NOW()
     WHERE id = $1 AND status != 'sent'
     RETURNING *`,
    [emailId],
  );

  if (claimed.rows.length === 0) {
    return { skipped: true, reason: 'already_sent' };
  }

  // 4. Send email over Ethereal SMTP
  try {
    const sendResult = await sendEmailViaEthereal(sender, {
      to: currentRow.recipient_email,
      subject: currentRow.subject,
      body: currentRow.body,
    });

    const sentRow = await query<EmailRow>(
      `UPDATE emails
       SET status = 'sent',
           sent_at = NOW(),
           ethereal_message_id = $2,
           ethereal_preview_url = $3,
           last_error = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [emailId, sendResult.messageId, sendResult.previewUrl],
    );

    if (sentRow.rows[0]) {
      await syncEmailToSearch(sentRow.rows[0], sender.email);
      await refreshCampaignStatus(sentRow.rows[0].campaign_id);
    }

    return {
      emailId,
      messageId: sendResult.messageId,
      previewUrl: sendResult.previewUrl,
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown SMTP send error';
    const maxAttempts = job.opts.attempts ?? 5;
    const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;

    const failedOrRetry = await query<EmailRow>(
      `UPDATE emails
       SET status = $2, last_error = $3, updated_at = NOW()
       WHERE id = $1 AND status != 'sent'
       RETURNING *`,
      [emailId, isFinalAttempt ? 'failed' : 'scheduled', errMsg],
    );

    if (failedOrRetry.rows[0]) {
      await syncEmailToSearch(failedOrRetry.rows[0], sender.email);
      if (isFinalAttempt) {
        await refreshCampaignStatus(failedOrRetry.rows[0].campaign_id);
      }
    }

    throw error;
  }
}

export function startEmailWorker(): Worker<EmailJobData> {
  const worker = new Worker<EmailJobData>(
    EMAIL_QUEUE_NAME,
    async (job, token) => processEmailJob(job, token),
    {
      connection: bullmqConnection,
      concurrency: env.WORKER_CONCURRENCY,
    },
  );

  worker.on('completed', (job, result) => {
    if (result && typeof result === 'object' && 'skipped' in result && result.skipped) {
      return;
    }
    console.log(`Email job ${job.id} completed.`);
  });

  worker.on('failed', (job, err) => {
    if (err instanceof DelayedError) return;
    console.error(`Email job ${job?.id ?? 'unknown'} failed:`, err.message);
  });

  worker.on('error', (err) => {
    console.error('BullMQ worker error:', err.message);
  });

  return worker;
}

/**
 * Startup-only reconciliation: ensures any pending DB emails missing from Redis
 * (for example after an unexpected crash or Redis reset) are re-enqueued cleanly
 * at their persisted scheduled_at timestamp without duplicating sent emails.
 */
export async function reconcilePendingEmailsOnStartup(): Promise<number> {
  const pending = await query<
    EmailRow & { delay_between_emails_ms: number | null; hourly_limit: number | null }
  >(
    `SELECT e.*, c.delay_between_emails_ms, c.hourly_limit
     FROM emails e
     LEFT JOIN email_campaigns c ON c.id = e.campaign_id
     WHERE e.status IN ('scheduled', 'rate_limited', 'processing')
       AND e.sent_at IS NULL
     ORDER BY e.scheduled_at ASC`,
  );

  let requeued = 0;

  for (const row of pending.rows) {
    const jobId = row.bullmq_job_id || `email-${row.id}`;
    const existingJob = await emailQueue.getJob(jobId);

    if (!existingJob) {
      await enqueueEmailJob(
        {
          emailId: row.id,
          campaignId: row.campaign_id,
          userId: row.user_id,
          senderId: row.sender_id,
          recipientEmail: row.recipient_email,
          subject: row.subject,
          body: row.body,
          delayBetweenEmailsMs: row.delay_between_emails_ms ?? env.MIN_DELAY_BETWEEN_EMAILS_MS,
          hourlyLimit: row.hourly_limit ?? env.MAX_EMAILS_PER_HOUR_PER_SENDER,
        },
        new Date(row.scheduled_at),
        jobId,
      );
      requeued++;
    }
  }

  return requeued;
}
