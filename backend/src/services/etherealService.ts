import nodemailer, { Transporter } from 'nodemailer';
import { env } from '../config/env';
import { query } from '../db/pool';

export interface SenderRecord {
  id: string;
  user_id: string;
  email: string;
  name: string;
  smtp_host: string;
  smtp_port: number;
  smtp_user: string;
  smtp_pass: string;
  hourly_limit: number | null;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

const transporterCache = new Map<string, Transporter>();

function getTransporterCacheKey(sender: SenderRecord): string {
  return `${sender.id}:${sender.smtp_host}:${sender.smtp_port}:${sender.smtp_user}`;
}

export function getTransporterForSender(sender: SenderRecord): Transporter {
  const key = getTransporterCacheKey(sender);
  const cached = transporterCache.get(key);
  if (cached) return cached;

  const transporter = nodemailer.createTransport({
    host: sender.smtp_host,
    port: sender.smtp_port,
    secure: sender.smtp_port === 465,
    pool: true,
    maxConnections: 5,
    maxMessages: 100,
    auth: {
      user: sender.smtp_user,
      pass: sender.smtp_pass,
    },
  });

  transporterCache.set(key, transporter);
  return transporter;
}

/**
 * Provisions a new fake SMTP account on Ethereal Email and saves it as a sender for the user.
 */
export async function createEtherealSender(
  userId: string,
  displayName?: string,
  hourlyLimit?: number | null,
): Promise<SenderRecord> {
  // Nodemailer caches testAccount in memory by default (ETHEREAL_CACHE='yes');
  // disable caching so every call provisions a distinct Ethereal mailbox.
  process.env.ETHEREAL_CACHE = 'false';
  const testAccount = await nodemailer.createTestAccount();

  const host = testAccount.smtp?.host ?? env.ETHEREAL_HOST;
  const port = testAccount.smtp?.port ?? env.ETHEREAL_PORT;
  const senderName = displayName?.trim() || `Sender (${testAccount.user.split('@')[0]})`;

  const result = await query<SenderRecord>(
    `INSERT INTO senders (user_id, email, name, smtp_host, smtp_port, smtp_user, smtp_pass, hourly_limit)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (user_id, email)
     DO UPDATE SET
       smtp_pass = EXCLUDED.smtp_pass,
       updated_at = NOW()
     RETURNING *`,
    [
      userId,
      testAccount.user,
      senderName,
      host,
      port,
      testAccount.user,
      testAccount.pass,
      hourlyLimit ?? null,
    ],
  );

  return result.rows[0];
}

/**
 * Ensures the user has at least one active Ethereal sender available.
 */
export async function getOrCreateDefaultSender(userId: string): Promise<SenderRecord> {
  const existing = await query<SenderRecord>(
    `SELECT * FROM senders
     WHERE user_id = $1 AND is_active = TRUE
     ORDER BY created_at ASC
     LIMIT 1`,
    [userId],
  );

  if (existing.rows.length > 0) {
    return existing.rows[0];
  }

  return createEtherealSender(userId, 'Default Ethereal Sender');
}

export async function listUserSenders(userId: string): Promise<SenderRecord[]> {
  const result = await query<SenderRecord>(
    `SELECT * FROM senders
     WHERE user_id = $1 AND is_active = TRUE
     ORDER BY created_at ASC`,
    [userId],
  );
  return result.rows;
}

export async function getSenderByIdForUser(
  senderId: string,
  userId: string,
): Promise<SenderRecord | null> {
  const result = await query<SenderRecord>(
    `SELECT * FROM senders
     WHERE id = $1 AND user_id = $2 AND is_active = TRUE`,
    [senderId, userId],
  );
  return result.rows[0] ?? null;
}

export async function getSenderById(senderId: string): Promise<SenderRecord | null> {
  const result = await query<SenderRecord>(`SELECT * FROM senders WHERE id = $1`, [senderId]);
  return result.rows[0] ?? null;
}

export interface SendEmailPayload {
  to: string;
  subject: string;
  body: string;
}

export interface SendEmailResult {
  messageId: string;
  previewUrl: string | null;
}

export async function sendEmailViaEthereal(
  sender: SenderRecord,
  payload: SendEmailPayload,
): Promise<SendEmailResult> {
  const transporter = getTransporterForSender(sender);

  const info = await transporter.sendMail({
    from: `"${sender.name}" <${sender.email}>`,
    to: payload.to,
    subject: payload.subject,
    text: payload.body,
    html: payload.body.includes('<') ? payload.body : payload.body.replace(/\n/g, '<br/>'),
  });

  const previewUrl = nodemailer.getTestMessageUrl(info) || null;

  return {
    messageId: info.messageId,
    previewUrl,
  };
}
