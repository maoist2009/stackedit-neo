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

function fromBase64Url(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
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

async function hmacVerify(secret: string, message: string, sig: string): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedBuf = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  );
  const expected = toBase64Url(expectedBuf);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  }
  return diff === 0;
}

function readCookie(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

function renderCallbackHtml(payload: Record<string, unknown>, statusText: string): string {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>GitHub OAuth Callback</title></head>
  <body style="background:#0f172a;color:#e2e8f0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  const reqUrl = new URL(context.request.url);
  const error = reqUrl.searchParams.get('error');
  const code = reqUrl.searchParams.get('code');
  const state = reqUrl.searchParams.get('state');
  const cookieNonce = readCookie(context.request.headers.get('Cookie'), 'oauth_state_nonce');

  const clearHeaders = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  clearHeaders.append(
    'Set-Cookie',
    'oauth_state_nonce=; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=0'
  );

  const { clientId, clientSecret } = resolveOAuthCreds(context.env);
  if (!clientId || !clientSecret) {
    return new Response(
      renderCallbackHtml(
        { type: 'OAUTH_AUTH_ERROR', error: 'OAuth secrets not configured on Cloudflare Pages' },
        'OAuth 环境变量未配置。'
      ),
      { status: 500, headers: clearHeaders }
    );
  }

  let stateValid = false;
  if (!error && code && state && cookieNonce && state.includes('.')) {
    const [payload, sig] = state.split('.');
    if (payload && sig && (await hmacVerify(clientSecret, payload, sig))) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as {
          exp?: number;
          nh?: string;
        };
        const expectedHash = await sha256Hex(cookieNonce);
        if (parsed.exp && parsed.exp > Date.now() && parsed.nh === expectedHash) {
          stateValid = true;
        }
      } catch {
        stateValid = false;
      }
    }
  }

  if (!stateValid || !code) {
    return new Response(
      renderCallbackHtml(
        { type: 'OAUTH_AUTH_ERROR', error: error || 'Invalid or expired OAuth state' },
        'GitHub 授权校验失败，请关闭窗口重试。'
      ),
      { status: 400, headers: clearHeaders }
    );
  }

  try {
    const appUrl = (context.env.APP_URL || reqUrl.origin).replace(/\/+$/, '');
    const redirectUri = `${appUrl}/auth/callback`;

    const tokenResp = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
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

    return new Response(
      renderCallbackHtml(
        { type: 'OAUTH_AUTH_SUCCESS', token: tokenData.access_token },
        'GitHub 授权成功，正在自动关闭窗口...'
      ),
      { status: 200, headers: clearHeaders }
    );
  } catch (err) {
    return new Response(
      renderCallbackHtml(
        {
          type: 'OAUTH_AUTH_ERROR',
          error: err instanceof Error ? err.message : 'Token exchange failed',
        },
        'GitHub Token 换取失败，请关闭窗口重试。'
      ),
      { status: 500, headers: clearHeaders }
    );
  }
};
