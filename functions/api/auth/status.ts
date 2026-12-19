interface Env {
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  STACKEDIT_NEO_CLIENT_ID?: string;
  STACKEDIT_NEO_CLIENT_SECRET?: string;
  STACKEDIT_NEO?: string;
  [key: string]: unknown;
}

interface PagesContext {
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

export const onRequestGet = async (context: PagesContext): Promise<Response> => {
  const { clientId, clientSecret } = resolveOAuthCreds(context.env);
  const configured = Boolean(clientId && clientSecret);
  return new Response(JSON.stringify({ configured }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
};
