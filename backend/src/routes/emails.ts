import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { env } from '../config/env';
import { query, withTransaction } from '../db/pool';
import { requireAuth } from '../middleware/auth';
import { EmailJobData, emailQueue } from '../queues/emailQueue';
import {
  bulkIndexEmailDocuments,
  deleteEmailDocument,
  EmailSearchDocument,
  isEsCooldownActive,
  searchEmailsInElasticsearch,
} from '../services/elasticsearchService';
import {
  getOrCreateDefaultSender,
  getSenderByIdForUser,
} from '../services/etherealService';
import { extractEmailsFromText, normalizeRecipientList } from '../utils/emailParser';

export const emailsRouter = Router();

emailsRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max CSV/TXT upload
  },
});

const schedulePayloadSchema = z.object({
  subject: z.string().trim().min(1, 'Subject is required').max(500),
  body: z.string().trim().min(1, 'Body is required').max(100_000),
  startTime: z.string().datetime().optional(),
  delayBetweenEmailsMs: z.coerce
    .number()
    .int()
    .nonnegative()
    .max(86_400_000)
    .default(env.MIN_DELAY_BETWEEN_EMAILS_MS),
  hourlyLimit: z.coerce
    .number()
    .int()
    .positive()
    .max(100_000)
    .default(env.MAX_EMAILS_PER_HOUR_PER_SENDER),
  senderId: z.string().uuid().optional(),
  recipients: z.union([z.array(z.string()), z.string()]).optional(),
  idempotencyPrefix: z.string().trim().max(128).optional(),
});

interface InsertedEmailRow {
  id: string;
  campaign_id: string;
  user_id: string;
  sender_id: string;
  recipient_email: string;
  subject: string;
  body: string;
  scheduled_at: Date;
  sent_at: Date | null;
  status: string;
  bullmq_job_id: string | null;
  idempotency_key: string;
  ethereal_preview_url: string | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * POST /api/emails/schedule
 * Supports JSON or multipart/form-data with a CSV/TXT file upload.
 */
emailsRouter.post('/schedule', upload.single('file'), async (req: Request, res: Response) => {
  const userId = req.user!.id;

  const parsed = schedulePayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid schedule request', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const startDate = data.startTime ? new Date(data.startTime) : new Date();
  if (Number.isNaN(startDate.getTime())) {
    res.status(400).json({ error: 'Invalid startTime ISO timestamp' });
    return;
  }

  // Collect recipients from uploaded CSV/TXT file and/or JSON recipients field
  let collectedEmails: string[] = [];
  let invalidCount = 0;

  if (req.file) {
    const fileText = req.file.buffer.toString('utf-8');
    const fileParsed = extractEmailsFromText(fileText);
    collectedEmails.push(...fileParsed.emails);
    invalidCount += fileParsed.invalidCount;
  }

  if (data.recipients) {
    let rawList: string[] = [];
    if (Array.isArray(data.recipients)) {
      rawList = data.recipients;
    } else {
      try {
        const jsonParsed = JSON.parse(data.recipients);
        rawList = Array.isArray(jsonParsed)
          ? jsonParsed.map(String)
          : extractEmailsFromText(data.recipients).emails;
      } catch {
        rawList = extractEmailsFromText(data.recipients).emails;
      }
    }

    const listParsed = normalizeRecipientList(rawList);
    collectedEmails.push(...listParsed.emails);
    invalidCount += listParsed.invalidCount;
  }

  // Deduplicate across both sources
  const uniqueRecipients = Array.from(new Set(collectedEmails));

  if (uniqueRecipients.length === 0) {
    res.status(400).json({
      error: 'No valid email addresses detected in payload or uploaded file',
      invalidCount,
    });
    return;
  }

  // Resolve sender (explicit senderId or user's default Ethereal sender)
  const sender = data.senderId
    ? await getSenderByIdForUser(data.senderId, userId)
    : await getOrCreateDefaultSender(userId);

  if (!sender) {
    res.status(404).json({ error: 'Selected sender not found for current user' });
    return;
  }

  const effectiveDelayMs = Math.max(env.MIN_DELAY_BETWEEN_EMAILS_MS, data.delayBetweenEmailsMs);
  const campaignId = crypto.randomUUID();

  const { insertedRows } = await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO email_campaigns (
         id, user_id, sender_id, subject, body, start_time,
         delay_between_emails_ms, hourly_limit, total_recipients, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'scheduled')`,
      [
        campaignId,
        userId,
        sender.id,
        data.subject,
        data.body,
        startDate,
        effectiveDelayMs,
        data.hourlyLimit,
        uniqueRecipients.length,
      ],
    );

    const allInserted: InsertedEmailRow[] = [];
    const CHUNK_SIZE = 500;

    for (let offset = 0; offset < uniqueRecipients.length; offset += CHUNK_SIZE) {
      const chunk = uniqueRecipients.slice(offset, offset + CHUNK_SIZE);
      const ids: string[] = [];
      const recipients: string[] = [];
      const scheduledAts: Date[] = [];
      const bullJobIds: string[] = [];
      const idempotencyKeys: string[] = [];

      chunk.forEach((recipient, idx) => {
        const globalIndex = offset + idx;
        const emailId = crypto.randomUUID();
        const scheduledAt = new Date(startDate.getTime() + globalIndex * effectiveDelayMs);
        const idempotencyKey = data.idempotencyPrefix
          ? `${data.idempotencyPrefix}:${recipient}`
          : `${campaignId}:${recipient}`;

        ids.push(emailId);
        recipients.push(recipient);
        scheduledAts.push(scheduledAt);
        bullJobIds.push(`email-${emailId}`);
        idempotencyKeys.push(idempotencyKey);
      });

      const insertedChunk = await client.query<InsertedEmailRow>(
        `INSERT INTO emails (
           id, campaign_id, user_id, sender_id, recipient_email,
           subject, body, scheduled_at, status, bullmq_job_id, idempotency_key
         )
         SELECT
           u.id, $1::uuid, $2::uuid, $3::uuid, u.recipient_email,
           $4, $5, u.scheduled_at, 'scheduled', u.bullmq_job_id, u.idempotency_key
         FROM UNNEST(
           $6::uuid[],
           $7::text[],
           $8::timestamptz[],
           $9::text[],
           $10::text[]
         ) AS u(id, recipient_email, scheduled_at, bullmq_job_id, idempotency_key)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING *`,
        [
          campaignId,
          userId,
          sender.id,
          data.subject,
          data.body,
          ids,
          recipients,
          scheduledAts,
          bullJobIds,
          idempotencyKeys,
        ],
      );

      allInserted.push(...insertedChunk.rows);
    }

    return { insertedRows: allInserted };
  });

  // Bulk enqueue persistent BullMQ delayed jobs
  if (insertedRows.length > 0) {
    const nowMs = Date.now();
    const bulkJobs = insertedRows.map((row) => {
      const jobData: EmailJobData = {
        emailId: row.id,
        campaignId: row.campaign_id,
        userId: row.user_id,
        senderId: row.sender_id,
        recipientEmail: row.recipient_email,
        subject: row.subject,
        body: row.body,
        delayBetweenEmailsMs: effectiveDelayMs,
        hourlyLimit: data.hourlyLimit,
      };

      const delay = Math.max(0, new Date(row.scheduled_at).getTime() - nowMs);

      return {
        name: 'send-email',
        data: jobData,
        opts: {
          jobId: row.bullmq_job_id ?? `email-${row.id}`,
          delay,
        },
      };
    });

    await emailQueue.addBulk(bulkJobs);

    // Bulk index in Elasticsearch so scheduled emails are immediately searchable
    const esDocs: EmailSearchDocument[] = insertedRows.map((row) => ({
      id: row.id,
      campaignId: row.campaign_id,
      userId: row.user_id,
      senderId: row.sender_id,
      senderEmail: sender.email,
      recipientEmail: row.recipient_email,
      subject: row.subject,
      body: row.body,
      status: row.status,
      scheduledAt: new Date(row.scheduled_at).toISOString(),
      sentAt: null,
      etherealPreviewUrl: null,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    }));

    await bulkIndexEmailDocuments(esDocs);
  }

  res.status(201).json({
    campaignId,
    sender: { id: sender.id, email: sender.email, name: sender.name },
    scheduledCount: insertedRows.length,
    invalidCount,
    startTime: startDate.toISOString(),
    delayBetweenEmailsMs: effectiveDelayMs,
    hourlyLimit: data.hourlyLimit,
  });
});

/**
 * POST /api/emails/parse-recipients
 * Helper endpoint for previewing detected emails in an uploaded CSV/TXT file.
 */
emailsRouter.post(
  '/parse-recipients',
  upload.single('file'),
  async (req: Request, res: Response) => {
    const raw = req.file ? req.file.buffer.toString('utf-8') : String(req.body?.text ?? '');
    const parsed = extractEmailsFromText(raw);
    res.json({
      count: parsed.emails.length,
      invalidCount: parsed.invalidCount,
      emails: parsed.emails.slice(0, 200), // preview cap
    });
  },
);

/**
 * GET /api/emails?tab=scheduled|sent&q=...&page=1&limit=25
 * Uses Elasticsearch when `q` is provided, and PostgreSQL for fast tabular pagination.
 */
emailsRouter.get('/', async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const tab = String(req.query.tab ?? 'scheduled');
  const searchQuery = String(req.query.q ?? '').trim();
  const page = Math.max(1, Number(req.query.page ?? 1) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25) || 25));

  const statuses =
    tab === 'sent'
      ? ['sent', 'failed']
      : tab === 'all'
        ? ['scheduled', 'processing', 'rate_limited', 'sent', 'failed']
        : ['scheduled', 'processing', 'rate_limited'];

  // Use Elasticsearch when a search query is present and ES is not in cooldown
  if (searchQuery.length > 0 && !isEsCooldownActive()) {
    try {
      const esResult = await searchEmailsInElasticsearch({
        userId,
        query: searchQuery,
        statuses,
        page,
        limit,
      });

      res.json({
        source: 'elasticsearch',
        page,
        limit,
        total: esResult.total,
        emails: esResult.hits.map((doc) => ({
          id: doc.id,
          campaignId: doc.campaignId,
          senderId: doc.senderId,
          senderEmail: doc.senderEmail,
          recipientEmail: doc.recipientEmail,
          subject: doc.subject,
          body: doc.body,
          status: doc.status,
          scheduledAt: doc.scheduledAt,
          sentAt: doc.sentAt,
          etherealPreviewUrl: doc.etherealPreviewUrl,
          createdAt: doc.createdAt,
        })),
      });
      return;
    } catch (error) {
      console.warn(
        'Elasticsearch query failed, falling back to PostgreSQL:',
        error instanceof Error ? error.message : error,
      );
    }
  }

  const offset = (page - 1) * limit;
  const orderClause = tab === 'sent' ? 'e.sent_at DESC NULLS LAST, e.updated_at DESC' : 'e.scheduled_at ASC';

  const [rowsRes, countRes] = await Promise.all([
    query<{
      id: string;
      campaign_id: string | null;
      sender_id: string;
      sender_email: string;
      recipient_email: string;
      subject: string;
      body: string;
      status: string;
      scheduled_at: Date;
      sent_at: Date | null;
      last_error: string | null;
      ethereal_preview_url: string | null;
      created_at: Date;
    }>(
      `SELECT e.id, e.campaign_id, e.sender_id, s.email AS sender_email,
              e.recipient_email, e.subject, e.body, e.status,
              e.scheduled_at, e.sent_at, e.last_error, e.ethereal_preview_url, e.created_at
       FROM emails e
       JOIN senders s ON s.id = e.sender_id
       WHERE e.user_id = $1
         AND e.status = ANY($2::text[])
         AND ($3 = '' OR e.recipient_email ILIKE '%' || $3 || '%' OR e.subject ILIKE '%' || $3 || '%' OR e.body ILIKE '%' || $3 || '%')
       ORDER BY ${orderClause}
       LIMIT $4 OFFSET $5`,
      [userId, statuses, searchQuery, limit, offset],
    ),
    query<{ total: string }>(
      `SELECT COUNT(*) AS total
       FROM emails e
       WHERE e.user_id = $1
         AND e.status = ANY($2::text[])
         AND ($3 = '' OR e.recipient_email ILIKE '%' || $3 || '%' OR e.subject ILIKE '%' || $3 || '%' OR e.body ILIKE '%' || $3 || '%')`,
      [userId, statuses, searchQuery],
    ),
  ]);

  res.json({
    source: 'postgres',
    page,
    limit,
    total: Number(countRes.rows[0]?.total ?? 0),
    emails: rowsRes.rows.map((row) => ({
      id: row.id,
      campaignId: row.campaign_id,
      senderId: row.sender_id,
      senderEmail: row.sender_email,
      recipientEmail: row.recipient_email,
      subject: row.subject,
      body: row.body,
      status: row.status,
      scheduledAt: row.scheduled_at,
      sentAt: row.sent_at,
      lastError: row.last_error,
      etherealPreviewUrl: row.ethereal_preview_url,
      createdAt: row.created_at,
    })),
  });
});

emailsRouter.get('/stats', async (req: Request, res: Response) => {
  const userId = req.user!.id;

  const [dbStats, queueCounts] = await Promise.all([
    query<{
      scheduled: string;
      rate_limited: string;
      processing: string;
      sent: string;
      failed: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'scheduled') AS scheduled,
         COUNT(*) FILTER (WHERE status = 'rate_limited') AS rate_limited,
         COUNT(*) FILTER (WHERE status = 'processing') AS processing,
         COUNT(*) FILTER (WHERE status = 'sent') AS sent,
         COUNT(*) FILTER (WHERE status = 'failed') AS failed
       FROM emails
       WHERE user_id = $1`,
      [userId],
    ),
    emailQueue.getJobCounts('wait', 'active', 'delayed', 'completed', 'failed'),
  ]);

  const row = dbStats.rows[0];
  res.json({
    emails: {
      scheduled: Number(row?.scheduled ?? 0),
      rateLimited: Number(row?.rate_limited ?? 0),
      processing: Number(row?.processing ?? 0),
      sent: Number(row?.sent ?? 0),
      failed: Number(row?.failed ?? 0),
    },
    queue: queueCounts,
  });
});

emailsRouter.get('/rate-limits', async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const result = await query<{
    id: string;
    sender_id: string;
    sender_email: string;
    hour_window: string;
    limit_value: number;
    current_count: number;
    slack_notified: boolean;
    slack_error: string | null;
    created_at: Date;
  }>(
    `SELECT r.id, r.sender_id, s.email AS sender_email, r.hour_window,
            r.limit_value, r.current_count, r.slack_notified, r.slack_error, r.created_at
     FROM rate_limit_events r
     JOIN senders s ON s.id = r.sender_id
     WHERE r.user_id = $1
     ORDER BY r.created_at DESC
     LIMIT 50`,
    [userId],
  );

  res.json({ events: result.rows });
});

emailsRouter.delete('/:id', async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const emailId = req.params.id;

  const existing = await query<{
    id: string;
    bullmq_job_id: string | null;
    status: string;
  }>(
    `SELECT id, bullmq_job_id, status FROM emails WHERE id = $1 AND user_id = $2`,
    [emailId, userId],
  );

  const row = existing.rows[0];
  if (!row) {
    res.status(404).json({ error: 'Email not found' });
    return;
  }

  if (row.status === 'sent') {
    res.status(400).json({ error: 'Cannot cancel an email that has already been sent' });
    return;
  }

  const jobId = row.bullmq_job_id ?? `email-${row.id}`;
  const job = await emailQueue.getJob(jobId);
  if (job) {
    await job.remove();
  }

  await query(`DELETE FROM emails WHERE id = $1 AND user_id = $2`, [emailId, userId]);
  await deleteEmailDocument(row.id);

  res.json({ cancelled: true, id: emailId });
});
