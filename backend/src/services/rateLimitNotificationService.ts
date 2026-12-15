import { query } from '../db/pool';

export interface RateLimitHitContext {
  userId: string;
  senderId: string;
  senderEmail: string;
  hourWindow: string;
  limitValue: number;
  currentCount: number;
  rescheduledTo: Date;
}

export type SlackNotifyHandler = (ctx: RateLimitHitContext) => Promise<{
  notified: boolean;
  error?: string;
}>;

let slackNotifyHandler: SlackNotifyHandler | null = null;

/**
 * Allows Step 4's Slack integration service to register its live Slack notifier
 * without introducing circular dependencies.
 */
export function registerSlackRateLimitNotifier(handler: SlackNotifyHandler): void {
  slackNotifyHandler = handler;
}

/**
 * Records a rate-limit hit once per (sender_id, hour_window) using PostgreSQL's
 * UNIQUE constraint, preventing duplicate Slack alerts when a batch hits the cap.
 */
export async function handleRateLimitHit(ctx: RateLimitHitContext): Promise<void> {
  const inserted = await query<{ id: string }>(
    `INSERT INTO rate_limit_events (user_id, sender_id, hour_window, limit_value, current_count)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (sender_id, hour_window) DO NOTHING
     RETURNING id`,
    [ctx.userId, ctx.senderId, ctx.hourWindow, ctx.limitValue, ctx.currentCount],
  );

  // Already recorded & handled for this sender in this hour window
  if (inserted.rows.length === 0) {
    return;
  }

  const eventId = inserted.rows[0].id;

  if (!slackNotifyHandler) {
    return;
  }

  try {
    const result = await slackNotifyHandler(ctx);
    await query(
      `UPDATE rate_limit_events
       SET slack_notified = $2, slack_error = $3
       WHERE id = $1`,
      [eventId, result.notified, result.error ?? null],
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown Slack error';
    await query(
      `UPDATE rate_limit_events
       SET slack_notified = FALSE, slack_error = $2
       WHERE id = $1`,
      [eventId, message],
    );
  }
}
