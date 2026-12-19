interface Env {
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  STACKEDIT_NEO_CLIENT_ID?: string;
  STACKEDIT_NEO_CLIENT_SECRET?: string;
  STACKEDIT_NEO?: string;
  APP_URL?: string;
  [key: string]: unknown;
}

interface PagesContext {
  request: Request;
  env: Env;
}

function getStr(env: Env, key: string): string {
  const val = env[key];
  return typeof val === 'string' ? val.trim() : '';
}

function resolveOAuthCreds(env: Env): { clientId: string; clientSecret: string } {
  let clientId =
    getStr(env, 'GITHUB_CLIENT_ID') ||
    getStr(env, 'STACKEDIT_NEO_CLIENT_ID') ||
    getStr(env, 'STACKEDIT-NEO_CLIENT_ID');
  let clientSecret =
    getStr(env, 'GITHUB_CLIENT_SECRET') ||
    getStr(env, 'STACKEDIT_NEO_CLIENT_SECRET') ||
    getStr(env, 'STACKEDIT-NEO_CLIENT_SECRET');

  const combined = getStr(env, 'STACKEDIT-NEO') || getStr(env, 'STACKEDIT_NEO');
  if (combined) {
    if (combined.startsWith('{')) {
      try {
        const parsed = JSON.parse(combined) as Record<string, unknown>;
        if (!clientId) {
          clientId = String(
            parsed['clientId'] ||
              parsed['client_id'] ||
              parsed['GITHUB_CLIENT_ID'] ||
              parsed['id'] ||
              ''
          ).trim();
        }
        if (!clientSecret) {
          clientSecret = String(
            parsed['clientSecret'] ||
              parsed['client_secret'] ||
              parsed['GITHUB_CLIENT_SECRET'] ||
              parsed['secret'] ||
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

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacSign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return toBase64Url(new Uint8Array(sig));
}

export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  const { clientId, clientSecret } = resolveOAuthCreds(context.env);

  if (!clientId || !clientSecret) {
    return new Response(
      JSON.stringify({
        error:
          'Cloudflare Pages 环境变量中尚未配置 GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET（或 STACKEDIT-NEO），你也可以直接粘贴 Fine-Grained PAT 连接。',
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }
    );
  }

  const reqUrl = new URL(context.request.url);
  const appUrl = (context.env.APP_URL || reqUrl.origin).replace(/\/+$/, '');
  const redirectUri = `${appUrl}/auth/callback`;

  const nonceBytes = new Uint8Array(32);
  crypto.getRandomValues(nonceBytes);
  const nonce = toBase64Url(nonceBytes);
  const nonceHash = await sha256Hex(nonce);

  const payloadObj = {
    exp: Date.now() + 10 * 60 * 1000,
    nh: nonceHash,
  };
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const sig = await hmacSign(clientSecret, payload);
  const state = `${payload}.${sig}`;

  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'repo read:user',
    state,
  });

  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  headers.append(
    'Set-Cookie',
    `oauth_state_nonce=${nonce}; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=600`
  );

  return new Response(
    JSON.stringify({ url: `https://github.com/login/oauth/authorize?${authParams.toString()}` }),
    { status: 200, headers }
  );
};
