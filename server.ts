import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import {
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  getRedirectUri,
  renderOAuthCallbackHtml,
} from './server/oauthHelpers.ts';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_SCOPE = 'repo read:user';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

// Serve Vditor static assets directly from node_modules/vditor/dist
// so both dev and production resolve /vditor/dist/* cleanly.
app.use('/vditor/dist', express.static(path.resolve('node_modules/vditor/dist')));

function resolveLocalOAuthCreds(): { clientId: string; clientSecret: string } {
  let clientId = (
    process.env['GITHUB_CLIENT_ID'] ||
    process.env['STACKEDIT_NEO_CLIENT_ID'] ||
    process.env['STACKEDIT-NEO_CLIENT_ID'] ||
    ''
  ).trim();
  let clientSecret = (
    process.env['GITHUB_CLIENT_SECRET'] ||
    process.env['STACKEDIT_NEO_CLIENT_SECRET'] ||
    process.env['STACKEDIT-NEO_CLIENT_SECRET'] ||
    ''
  ).trim();

  const combined = (process.env['STACKEDIT-NEO'] || process.env['STACKEDIT_NEO'] || '').trim();
  if (combined) {
    if (combined.startsWith('{')) {
      try {
        const parsed = JSON.parse(combined) as Record<string, unknown>;
        if (!clientId) {
          clientId = String(
            parsed['clientId'] || parsed['client_id'] || parsed['GITHUB_CLIENT_ID'] || ''
          ).trim();
        }
        if (!clientSecret) {
          clientSecret = String(
            parsed['clientSecret'] ||
              parsed['client_secret'] ||
              parsed['GITHUB_CLIENT_SECRET'] ||
              ''
          ).trim();
        }
      } catch {
        // ignore invalid JSON
      }
    } else if (combined.includes(':') && !clientId && !clientSecret) {
      const idx = combined.indexOf(':');
      clientId = combined.slice(0, idx).trim();
      clientSecret = combined.slice(idx + 1).trim();
    } else if (clientId && !clientSecret) {
      clientSecret = combined;
    }
  }
  return { clientId, clientSecret };
}

function isOAuthConfigured(): boolean {
  const { clientId, clientSecret } = resolveLocalOAuthCreds();
  return Boolean(clientId && clientSecret);
}

// Local mirror of Cloudflare Pages Function: /api/auth/status
app.get('/api/auth/status', (_req, res) => {
  res.json({ configured: isOAuthConfigured() });
});

// Local mirror of Cloudflare Pages Function: /api/auth/url
app.get('/api/auth/url', (_req, res) => {
  const { clientId, clientSecret } = resolveLocalOAuthCreds();
  if (!clientId || !clientSecret) {
    res.status(500).json({
      error: '请先配置 GITHUB_CLIENT_ID 和 GITHUB_CLIENT_SECRET（或 STACKEDIT-NEO），或直接使用 Fine-Grained PAT 连接。',
    });
    return;
  }

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: GITHUB_SCOPE,
    state,
  });
  res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
});

// Local mirror of Cloudflare Pages Function: /auth/callback
app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res.status(400).type('html').send(renderOAuthCallbackHtml(false, error || 'Invalid OAuth state'));
    return;
  }

  const { clientId, clientSecret } = resolveLocalOAuthCreds();

  try {
    const tokenResp = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
    }

    res.type('html').send(renderOAuthCallbackHtml(true, undefined, tokenData.access_token));
  } catch (err) {
    console.error('GitHub OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(
        renderOAuthCallbackHtml(
          false,
          err instanceof Error ? err.message : 'Token exchange failed'
        )
      );
  }
});

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
