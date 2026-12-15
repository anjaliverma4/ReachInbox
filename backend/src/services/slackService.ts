import { query } from '../db/pool';
import { RateLimitHitContext } from './rateLimitNotificationService';

export interface SlackIntegrationRecord {
  id: string;
  user_id: string;
  team_id: string;
  team_name: string | null;
  channel_id: string | null;
  channel_name: string | null;
  access_token: string;
  webhook_url: string | null;
  bot_user_id: string | null;
  connected_at: Date;
  updated_at: Date;
}

export async function getSlackIntegrationByUserId(
  userId: string,
): Promise<SlackIntegrationRecord | null> {
  const result = await query<SlackIntegrationRecord>(
    `SELECT * FROM slack_integrations WHERE user_id = $1`,
    [userId],
  );
  return result.rows[0] ?? null;
}

export async function upsertSlackIntegration(data: {
  userId: string;
  teamId: string;
  teamName: string | null;
  channelId: string | null;
  channelName: string | null;
  accessToken: string;
  webhookUrl: string | null;
  botUserId: string | null;
}): Promise<SlackIntegrationRecord> {
  const result = await query<SlackIntegrationRecord>(
    `INSERT INTO slack_integrations (
       user_id, team_id, team_name, channel_id, channel_name,
       access_token, webhook_url, bot_user_id, connected_at, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
     ON CONFLICT (user_id)
     DO UPDATE SET
       team_id = EXCLUDED.team_id,
       team_name = EXCLUDED.team_name,
       channel_id = EXCLUDED.channel_id,
       channel_name = EXCLUDED.channel_name,
       access_token = EXCLUDED.access_token,
       webhook_url = EXCLUDED.webhook_url,
       bot_user_id = EXCLUDED.bot_user_id,
       connected_at = NOW(),
       updated_at = NOW()
     RETURNING *`,
    [
      data.userId,
      data.teamId,
      data.teamName,
      data.channelId,
      data.channelName,
      data.accessToken,
      data.webhookUrl,
      data.botUserId,
    ],
  );

  return result.rows[0];
}

export async function disconnectSlackIntegration(userId: string): Promise<boolean> {
  const result = await query(`DELETE FROM slack_integrations WHERE user_id = $1`, [userId]);
  return (result.rowCount ?? 0) > 0;
}

interface SlackMessagePayload {
  text: string;
  blocks?: Record<string, unknown>[];
}

async function deliverSlackMessage(
  integration: SlackIntegrationRecord,
  payload: SlackMessagePayload,
): Promise<{ ok: boolean; error?: string }> {
  // Prefer Incoming Webhook URL granted during OAuth (posts directly to the user-selected channel)
  if (integration.webhook_url) {
    const response = await fetch(integration.webhook_url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      return { ok: true };
    }

    const bodyText = await response.text();
    if (!integration.channel_id || !integration.access_token) {
      return { ok: false, error: `Slack webhook failed (${response.status}): ${bodyText}` };
    }
  }

  // Fallback to Slack Web API chat.postMessage
  if (integration.access_token && integration.channel_id) {
    const response = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Authorization: `Bearer ${integration.access_token}`,
      },
      body: JSON.stringify({
        channel: integration.channel_id,
        text: payload.text,
        blocks: payload.blocks,
      }),
    });

    const data = (await response.json()) as { ok: boolean; error?: string };
    if (data.ok) {
      return { ok: true };
    }

    return { ok: false, error: `Slack chat.postMessage failed: ${data.error ?? 'unknown_error'}` };
  }

  return { ok: false, error: 'Slack integration missing webhook_url and channel_id' };
}

/**
 * Sends a live Slack alert the moment a sender hits its hourly rate limit.
 * Always reads current DB integration state so connect/disconnect takes effect without redeploy.
 */
export async function sendSlackRateLimitAlert(
  ctx: RateLimitHitContext,
): Promise<{ notified: boolean; error?: string }> {
  const integration = await getSlackIntegrationByUserId(ctx.userId);
  if (!integration) {
    // Graceful no-op when Slack is not connected
    return { notified: false };
  }

  const summaryText =
    `Rate Limit Hit: Sender ${ctx.senderEmail} reached ${ctx.currentCount}/${ctx.limitValue} ` +
    `emails in window ${ctx.hourWindow}. Remaining emails rescheduled to ${ctx.rescheduledTo.toISOString()}.`;

  const result = await deliverSlackMessage(integration, {
    text: summaryText,
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: 'Email Hourly Rate Limit Reached',
        },
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: `*Sender:*\n\`${ctx.senderEmail}\`` },
          { type: 'mrkdwn', text: `*Usage:*\n${ctx.currentCount} / ${ctx.limitValue} emails` },
          { type: 'mrkdwn', text: `*Hour Window (UTC):*\n\`${ctx.hourWindow}\`` },
          {
            type: 'mrkdwn',
            text: `*Rescheduled To:*\n${ctx.rescheduledTo.toISOString()}`,
          },
        ],
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: 'Queued emails were automatically delayed into the next available hour window with zero drops.',
          },
        ],
      },
    ],
  });

  return {
    notified: result.ok,
    error: result.error,
  };
}

export async function sendSlackTestMessage(
  userId: string,
): Promise<{ ok: boolean; error?: string }> {
  const integration = await getSlackIntegrationByUserId(userId);
  if (!integration) {
    return { ok: false, error: 'Slack is not connected for this user' };
  }

  return deliverSlackMessage(integration, {
    text: 'ReachInbox Scheduler connected! You will receive live alerts here whenever an hourly email rate limit is reached.',
  });
}
