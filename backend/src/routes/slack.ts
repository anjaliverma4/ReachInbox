import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { requireAuth } from '../middleware/auth';
import {
  disconnectSlackIntegration,
  getSlackIntegrationByUserId,
  sendSlackTestMessage,
  upsertSlackIntegration,
} from '../services/slackService';

export const slackRouter = Router();

interface SlackOAuthState {
  userId: string;
  purpose: 'slack_oauth';
}

function signSlackState(userId: string): string {
  const payload: SlackOAuthState = { userId, purpose: 'slack_oauth' };
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: '10m' });
}

function verifySlackState(state: string): SlackOAuthState {
  const decoded = jwt.verify(state, env.JWT_SECRET) as jwt.JwtPayload & SlackOAuthState;
  if (decoded.purpose !== 'slack_oauth' || !decoded.userId) {
    throw new Error('Invalid Slack OAuth state');
  }
  return decoded;
}

slackRouter.get('/status', requireAuth, async (req: Request, res: Response) => {
  const integration = await getSlackIntegrationByUserId(req.user!.id);

  if (!integration) {
    res.json({ connected: false });
    return;
  }

  res.json({
    connected: true,
    teamId: integration.team_id,
    teamName: integration.team_name,
    channelId: integration.channel_id,
    channelName: integration.channel_name,
    connectedAt: integration.connected_at,
  });
});

/**
 * GET /api/integrations/slack/authorize
 * Redirects authenticated user to Slack's real OAuth v2 authorization screen.
 */
slackRouter.get('/authorize', requireAuth, (req: Request, res: Response) => {
  if (!env.SLACK_CLIENT_ID || !env.SLACK_CLIENT_SECRET) {
    res.status(500).json({
      error: 'Slack OAuth is not configured. Set SLACK_CLIENT_ID and SLACK_CLIENT_SECRET in .env',
    });
    return;
  }

  const state = signSlackState(req.user!.id);
  const params = new URLSearchParams({
    client_id: env.SLACK_CLIENT_ID,
    scope: 'incoming-webhook,chat:write',
    redirect_uri: env.SLACK_REDIRECT_URI,
    state,
  });

  const slackAuthUrl = `https://slack.com/oauth/v2/authorize?${params.toString()}`;

  if (req.query.mode === 'json') {
    res.json({ url: slackAuthUrl });
    return;
  }

  res.redirect(slackAuthUrl);
});

interface SlackOAuthResponse {
  ok: boolean;
  error?: string;
  access_token?: string;
  bot_user_id?: string;
  team?: { id: string; name?: string };
  incoming_webhook?: {
    url?: string;
    channel?: string;
    channel_id?: string;
  };
}

/**
 * GET /api/integrations/slack/callback
 * Exchanges Slack OAuth code for workspace token + webhook and saves it in PostgreSQL.
 */
slackRouter.get('/callback', async (req: Request, res: Response) => {
  const errorParam = req.query.error ? String(req.query.error) : null;
  if (errorParam) {
    res.redirect(`${env.FRONTEND_URL}/dashboard?slack_error=${encodeURIComponent(errorParam)}`);
    return;
  }

  const code = req.query.code ? String(req.query.code) : '';
  const state = req.query.state ? String(req.query.state) : '';

  if (!code || !state) {
    res.redirect(`${env.FRONTEND_URL}/dashboard?slack_error=missing_code_or_state`);
    return;
  }

  let verifiedState: SlackOAuthState;
  try {
    verifiedState = verifySlackState(state);
  } catch {
    res.redirect(`${env.FRONTEND_URL}/dashboard?slack_error=invalid_state`);
    return;
  }

  try {
    const body = new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      client_secret: env.SLACK_CLIENT_SECRET,
      code,
      redirect_uri: env.SLACK_REDIRECT_URI,
    });

    const tokenResponse = await fetch('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const oauthData = (await tokenResponse.json()) as SlackOAuthResponse;

    if (!oauthData.ok || !oauthData.access_token || !oauthData.team?.id) {
      res.redirect(
        `${env.FRONTEND_URL}/dashboard?slack_error=${encodeURIComponent(oauthData.error ?? 'oauth_exchange_failed')}`,
      );
      return;
    }

    await upsertSlackIntegration({
      userId: verifiedState.userId,
      teamId: oauthData.team.id,
      teamName: oauthData.team.name ?? null,
      channelId: oauthData.incoming_webhook?.channel_id ?? null,
      channelName: oauthData.incoming_webhook?.channel ?? null,
      accessToken: oauthData.access_token,
      webhookUrl: oauthData.incoming_webhook?.url ?? null,
      botUserId: oauthData.bot_user_id ?? null,
    });

    res.redirect(`${env.FRONTEND_URL}/dashboard?slack=connected`);
  } catch (error) {
    console.error('Slack OAuth callback error:', error);
    res.redirect(`${env.FRONTEND_URL}/dashboard?slack_error=callback_exception`);
  }
});

slackRouter.post('/disconnect', requireAuth, async (req: Request, res: Response) => {
  const disconnected = await disconnectSlackIntegration(req.user!.id);
  res.json({ disconnected });
});

slackRouter.post('/test', requireAuth, async (req: Request, res: Response) => {
  const result = await sendSlackTestMessage(req.user!.id);
  if (!result.ok) {
    res.status(400).json({ error: result.error ?? 'Failed to send test Slack message' });
    return;
  }
  res.json({ ok: true });
});
