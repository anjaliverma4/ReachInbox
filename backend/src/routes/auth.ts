import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import { env } from '../config/env';
import { query } from '../db/pool';
import { AUTH_COOKIE_NAME, requireAuth, signAuthToken } from '../middleware/auth';
import { getOrCreateDefaultSender } from '../services/etherealService';

export const authRouter = Router();

const OAUTH_STATE_COOKIE = 'reachinbox_google_oauth_state';

function createGoogleOAuthClient() {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return null;
  }
  return new OAuth2Client(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    env.GOOGLE_CALLBACK_URL,
  );
}

interface UserRow {
  id: string;
  google_id: string;
  email: string;
  name: string;
  avatar_url: string | null;
}

async function upsertGoogleUser(payload: {
  googleId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
}): Promise<UserRow> {
  const result = await query<UserRow>(
    `INSERT INTO users (google_id, email, name, avatar_url)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (google_id)
     DO UPDATE SET
       email = EXCLUDED.email,
       name = EXCLUDED.name,
       avatar_url = EXCLUDED.avatar_url,
       updated_at = NOW()
     RETURNING id, google_id, email, name, avatar_url`,
    [payload.googleId, payload.email, payload.name, payload.avatarUrl],
  );

  const user = result.rows[0];

  // Provision a default Ethereal SMTP sender account asynchronously if needed
  try {
    await getOrCreateDefaultSender(user.id);
  } catch (err) {
    console.warn(
      'Could not pre-create default Ethereal sender during login:',
      err instanceof Error ? err.message : err,
    );
  }

  return user;
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  return req.secure || forwardedProto === 'https' || env.BACKEND_URL.startsWith('https://');
}

function getSessionCookieOptions(req: Request) {
  const isHttps = isHttpsRequest(req);
  const frontendHost = new URL(env.FRONTEND_URL).hostname;
  const requestHost = req.hostname || new URL(env.BACKEND_URL).hostname;
  const isCrossOriginHttps = isHttps && frontendHost !== requestHost;

  return {
    httpOnly: true,
    sameSite: (isCrossOriginHttps ? 'none' : 'lax') as 'none' | 'lax',
    secure: isHttps,
    path: '/',
  };
}

function setSessionCookie(req: Request, res: Response, user: UserRow): string {
  const token = signAuthToken({
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatar_url,
  });

  res.cookie(AUTH_COOKIE_NAME, token, {
    ...getSessionCookieOptions(req),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  return token;
}

/**
 * GET /api/auth/google
 * Starts the real Google OAuth 2.0 Authorization Code flow.
 */
authRouter.get('/google', (req: Request, res: Response) => {
  const client = createGoogleOAuthClient();
  if (!client) {
    res.status(500).json({
      error: 'Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env',
    });
    return;
  }

  const state = crypto.randomBytes(24).toString('hex');
  res.cookie(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    maxAge: 10 * 60 * 1000,
    path: '/',
  });

  const authUrl = client.generateAuthUrl({
    access_type: 'offline',
    scope: ['openid', 'profile', 'email'],
    prompt: 'select_account',
    state,
  });

  res.redirect(authUrl);
});

/**
 * GET /api/auth/google/callback
 * Handles Google's OAuth callback, exchanges code, verifies ID token, sets session cookie.
 */
authRouter.get('/google/callback', async (req: Request, res: Response) => {
  const errorParam = req.query.error ? String(req.query.error) : null;
  if (errorParam) {
    res.redirect(`${env.FRONTEND_URL}/login?error=${encodeURIComponent(errorParam)}`);
    return;
  }

  const client = createGoogleOAuthClient();
  if (!client) {
    res.redirect(`${env.FRONTEND_URL}/login?error=google_oauth_not_configured`);
    return;
  }

  const code = req.query.code ? String(req.query.code) : '';
  const state = req.query.state ? String(req.query.state) : '';
  const storedState = req.cookies?.[OAUTH_STATE_COOKIE] as string | undefined;

  res.clearCookie(OAUTH_STATE_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
  });

  if (!code || !state || !storedState || state !== storedState) {
    res.redirect(`${env.FRONTEND_URL}/login?error=invalid_oauth_state`);
    return;
  }

  try {
    const { tokens } = await client.getToken(code);
    if (!tokens.id_token) {
      res.redirect(`${env.FRONTEND_URL}/login?error=missing_id_token`);
      return;
    }

    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();

    if (!payload || !payload.sub || !payload.email) {
      res.redirect(`${env.FRONTEND_URL}/login?error=invalid_google_profile`);
      return;
    }

    const user = await upsertGoogleUser({
      googleId: payload.sub,
      email: payload.email,
      name: payload.name ?? payload.email.split('@')[0],
      avatarUrl: payload.picture ?? null,
    });

    setSessionCookie(req, res, user);
    res.redirect(`${env.FRONTEND_URL}/dashboard`);
  } catch (error) {
    console.error('Google OAuth callback error:', error);
    res.redirect(`${env.FRONTEND_URL}/login?error=google_auth_failed`);
  }
});

const credentialSchema = z.object({
  credential: z.string().min(1),
});

/**
 * POST /api/auth/google/credential
 * Verifies a real Google Sign-In ID token sent from Google Identity Services.
 */
authRouter.post('/google/credential', async (req: Request, res: Response) => {
  const client = createGoogleOAuthClient();
  if (!client) {
    res.status(500).json({ error: 'Google OAuth is not configured' });
    return;
  }

  const parsed = credentialSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Missing Google credential token' });
    return;
  }

  try {
    const ticket = await client.verifyIdToken({
      idToken: parsed.data.credential,
      audience: env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();

    if (!payload || !payload.sub || !payload.email) {
      res.status(401).json({ error: 'Invalid Google token payload' });
      return;
    }

    const user = await upsertGoogleUser({
      googleId: payload.sub,
      email: payload.email,
      name: payload.name ?? payload.email.split('@')[0],
      avatarUrl: payload.picture ?? null,
    });

    setSessionCookie(req, res, user);

    res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        avatarUrl: user.avatar_url,
      },
    });
  } catch (error) {
    console.error('Google credential verification failed:', error);
    res.status(401).json({ error: 'Failed to verify Google ID token' });
  }
});

authRouter.get('/me', requireAuth, async (req: Request, res: Response) => {
  const userResult = await query<UserRow>(
    `SELECT id, google_id, email, name, avatar_url FROM users WHERE id = $1`,
    [req.user!.id],
  );

  const user = userResult.rows[0];
  if (!user) {
    res.status(401).json({ error: 'User not found' });
    return;
  }

  const slackResult = await query<{
    team_name: string | null;
    channel_name: string | null;
    connected_at: Date;
  }>(
    `SELECT team_name, channel_name, connected_at
     FROM slack_integrations
     WHERE user_id = $1`,
    [user.id],
  );

  const slack = slackResult.rows[0];

  res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatar_url,
    },
    slack: slack
      ? {
          connected: true,
          teamName: slack.team_name,
          channelName: slack.channel_name,
          connectedAt: slack.connected_at,
        }
      : { connected: false },
  });
});

authRouter.post('/logout', (req: Request, res: Response) => {
  res.clearCookie(AUTH_COOKIE_NAME, getSessionCookieOptions(req));
  res.json({ ok: true });
});
