import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { query } from '../db/pool';
import { requireAuth } from '../middleware/auth';
import {
  createEtherealSender,
  getOrCreateDefaultSender,
  listUserSenders,
} from '../services/etherealService';
import { getSenderHourlyUsage } from '../services/rateLimiterService';
import { env } from '../config/env';
import { asyncHandler } from '../utils/asyncHandler';

export const sendersRouter = Router();

sendersRouter.use(requireAuth);

function sanitizeSender(sender: {
  id: string;
  email: string;
  name: string;
  smtp_host: string;
  smtp_port: number;
  hourly_limit: number | null;
  is_active: boolean;
  created_at: Date;
}) {
  return {
    id: sender.id,
    email: sender.email,
    name: sender.name,
    smtpHost: sender.smtp_host,
    smtpPort: sender.smtp_port,
    hourlyLimit: sender.hourly_limit ?? env.MAX_EMAILS_PER_HOUR_PER_SENDER,
    isActive: sender.is_active,
    createdAt: sender.created_at,
  };
}

sendersRouter.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  let senders = await listUserSenders(userId);

  if (senders.length === 0) {
    const defaultSender = await getOrCreateDefaultSender(userId);
    senders = [defaultSender];
  }

  const enriched = await Promise.all(
    senders.map(async (sender) => {
      const usage = await getSenderHourlyUsage(sender.id);
      return {
        ...sanitizeSender(sender),
        currentHourUsage: usage.senderCount,
        hourWindow: usage.hourWindow,
      };
    }),
  );

  res.json({ senders: enriched });
  }),
);

const createSenderSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  hourlyLimit: z.coerce.number().int().positive().max(100_000).optional(),
});

sendersRouter.post(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
  const parsed = createSenderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sender payload', details: parsed.error.flatten() });
    return;
  }

  const sender = await createEtherealSender(
    req.user!.id,
    parsed.data.name,
    parsed.data.hourlyLimit ?? null,
  );

  res.status(201).json({ sender: sanitizeSender(sender) });
  }),
);

const updateSenderSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  hourlyLimit: z.coerce.number().int().positive().max(100_000).nullable().optional(),
});

sendersRouter.patch(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
  const parsed = updateSenderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update payload', details: parsed.error.flatten() });
    return;
  }

  const result = await query<{
    id: string;
    email: string;
    name: string;
    smtp_host: string;
    smtp_port: number;
    hourly_limit: number | null;
    is_active: boolean;
    created_at: Date;
  }>(
    `UPDATE senders
     SET name = COALESCE($3, name),
         hourly_limit = CASE WHEN $4::boolean THEN $5 ELSE hourly_limit END,
         updated_at = NOW()
     WHERE id = $1 AND user_id = $2
     RETURNING id, email, name, smtp_host, smtp_port, hourly_limit, is_active, created_at`,
    [
      req.params.id,
      req.user!.id,
      parsed.data.name ?? null,
      parsed.data.hourlyLimit !== undefined,
      parsed.data.hourlyLimit ?? null,
    ],
  );

  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Sender not found' });
    return;
  }

  res.json({ sender: sanitizeSender(result.rows[0]) });
  }),
);
