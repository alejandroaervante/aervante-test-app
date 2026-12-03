// Sign in with Google, using the standard authorization-code flow.
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function loadConfig(env = process.env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
}

function authUrl(cfg, redirectUri, state) {
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `${AUTH_URL}?${params}`;
}

// Swaps the one-time code for the signed-in person's Google profile.
// The ID token comes straight from Google over TLS, so its claims are checked but not re-verified.
async function exchange(cfg, code, redirectUri) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.id_token) throw new Error(`Google sign-in failed: ${data.error || res.status}`);
  const claims = JSON.parse(Buffer.from(data.id_token.split('.')[1], 'base64url').toString());
  const issuerOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  if (!issuerOk || claims.aud !== cfg.clientId || !claims.sub || claims.exp * 1000 < Date.now()) {
    throw new Error('Google sign-in failed: unexpected token');
  }
  return { sub: String(claims.sub), email: String(claims.email || ''), name: String(claims.name || '') };
}

module.exports = { loadConfig, authUrl, exchange };
