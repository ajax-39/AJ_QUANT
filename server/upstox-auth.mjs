import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const UPSTOX_API_BASE = 'https://api.upstox.com';

export function normalizeBearerToken(raw) {
  let token = String(raw || '').trim();
  if (/^bearer\s+/i.test(token)) token = token.replace(/^bearer\s+/i, '').trim();
  return token;
}

export function decodeJwtClaims(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64.padEnd(Math.ceil(b64.length / 4) * 4, '=');
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

export function isJwtExpired(token, skewSec = 30) {
  const claims = decodeJwtClaims(token);
  if (!claims || typeof claims.exp !== 'number') return false;
  return claims.exp * 1000 <= Date.now() + skewSec * 1000;
}

export class UpstoxError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'UpstoxError';
    this.status = status;
  }
}

export class UpstoxAuth {
  constructor({ credentialsDir, env = process.env, fetchImpl = fetch } = {}) {
    this.file = credentialsDir ? path.join(path.resolve(credentialsDir), 'upstox.json') : null;
    this.fetchImpl = fetchImpl;
    this.queue = Promise.resolve();

    this.apiKey = String(env.UPSTOX_API_KEY || '').trim();
    this.apiSecret = String(env.UPSTOX_API_SECRET || '').trim();
    this.redirectUri = String(env.UPSTOX_REDIRECT_URI || `http://localhost:${env.PORT || 5173}/api/providers/upstox/callback`).trim();
    this.analyticsToken = normalizeBearerToken(env.UPSTOX_ANALYTICS_TOKEN || '');
    this.accessToken = normalizeBearerToken(env.UPSTOX_ACCESS_TOKEN || '');
    this.tokenSource = this.analyticsToken ? 'analytics' : (this.accessToken ? 'environment' : '');
    this.userProfile = null;
    this.savedAt = null;
    this.authFailed = false;
    this.lastError = null;

    this._loadSync();
  }

  _loadSync() {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8'));
      if (!this.apiKey && raw.apiKey) this.apiKey = String(raw.apiKey).trim();
      if (!this.apiSecret && raw.apiSecret) this.apiSecret = String(raw.apiSecret).trim();
      if (!this.redirectUri && raw.redirectUri) this.redirectUri = String(raw.redirectUri).trim();
      if (!this.analyticsToken && raw.analyticsToken) this.analyticsToken = normalizeBearerToken(raw.analyticsToken);
      if (!this.accessToken && raw.accessToken) this.accessToken = normalizeBearerToken(raw.accessToken);
      if (raw.tokenSource) this.tokenSource = String(raw.tokenSource);
      if (raw.userProfile) this.userProfile = raw.userProfile;
      if (raw.savedAt) this.savedAt = raw.savedAt;
    } catch {
      // Ignore unreadable local credential file; status() reports state
    }
  }

  get activeToken() {
    return this.analyticsToken || this.accessToken || '';
  }

  isTokenExpired() {
    const tok = this.activeToken;
    if (!tok) return true;
    return isJwtExpired(tok);
  }

  isConnected() {
    return Boolean(this.activeToken && !this.authFailed && !this.isTokenExpired());
  }

  status() {
    const tok = this.activeToken;
    const claims = tok ? decodeJwtClaims(tok) : null;
    const expiresAt = typeof claims?.exp === 'number' ? claims.exp * 1000 : null;
    const expired = tok ? isJwtExpired(tok) : false;
    return {
      configured: Boolean(tok),
      connected: this.isConnected(),
      expired,
      expiresAt,
      hasApiKey: Boolean(this.apiKey),
      hasApiSecret: Boolean(this.apiSecret),
      hasAccessToken: Boolean(this.accessToken),
      hasAnalyticsToken: Boolean(this.analyticsToken),
      redirectUri: this.redirectUri,
      tokenSource: this.tokenSource || (this.analyticsToken ? 'analytics' : (this.accessToken ? 'oauth' : null)),
      savedAt: this.savedAt,
      userProfile: this.userProfile ? { userName: this.userProfile.user_name || this.userProfile.userName || null, userId: this.userProfile.user_id || this.userProfile.userId || null } : null,
      lastError: this.lastError,
    };
  }

  async save({ apiKey, apiSecret, redirectUri, accessToken, analyticsToken, tokenSource } = {}) {
    const task = this.queue.then(async () => {
      if (apiKey !== undefined) this.apiKey = String(apiKey).trim();
      if (apiSecret !== undefined && String(apiSecret).trim() !== '') this.apiSecret = String(apiSecret).trim();
      if (redirectUri !== undefined && String(redirectUri).trim() !== '') this.redirectUri = String(redirectUri).trim();
      if (analyticsToken !== undefined) {
        const clean = normalizeBearerToken(analyticsToken);
        if (clean) {
          this.analyticsToken = clean;
          this.authFailed = false;
          this.lastError = null;
        }
      }
      if (accessToken !== undefined) {
        const clean = normalizeBearerToken(accessToken);
        if (clean) {
          this.accessToken = clean;
          this.authFailed = false;
          this.lastError = null;
        }
      }
      if (tokenSource !== undefined) this.tokenSource = String(tokenSource);
      this.savedAt = new Date().toISOString();

      if (this.file) {
        await mkdir(path.dirname(this.file), { recursive: true });
        await writeFile(
          this.file + '.tmp',
          JSON.stringify(
            {
              apiKey: this.apiKey,
              apiSecret: this.apiSecret,
              redirectUri: this.redirectUri,
              analyticsToken: this.analyticsToken,
              accessToken: this.accessToken,
              tokenSource: this.tokenSource,
              userProfile: this.userProfile,
              savedAt: this.savedAt,
            },
            null,
            2
          ),
          { mode: 0o600 }
        );
        await rename(this.file + '.tmp', this.file);
      }
      return this.status();
    });
    this.queue = task.catch(() => {});
    return task;
  }

  async clear() {
    const task = this.queue.then(async () => {
      this.accessToken = '';
      this.analyticsToken = '';
      this.authFailed = false;
      this.lastError = null;
      this.userProfile = null;
      this.savedAt = null;
      if (this.file) {
        try {
          await unlink(this.file);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      return this.status();
    });
    this.queue = task.catch(() => {});
    return task;
  }

  async apiRequest(apiPath, { method = 'GET', body = null, headers = {}, timeoutMs = 20000 } = {}) {
    const token = this.activeToken;
    if (!token) {
      throw new UpstoxError('Upstox access token is not configured. Add it in Settings -> Data providers.', 401);
    }
    if (this.isTokenExpired()) {
      this.lastError = 'Upstox token has expired. Update the token in Settings -> Data providers.';
      throw new UpstoxError(this.lastError, 401);
    }

    const url = apiPath.startsWith('http') ? apiPath : `${UPSTOX_API_BASE}${apiPath}`;
    const res = await this.fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...headers,
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 401 || res.status === 403) {
      this.authFailed = true;
      this.lastError = `Upstox authentication failed (HTTP ${res.status}). Check or refresh your token in Settings.`;
      throw new UpstoxError(this.lastError, 401);
    }
    if (res.status === 429) {
      this.lastError = 'Upstox rate limit reached (HTTP 429). Refresh is paused for 2 minutes.';
      throw new UpstoxError(this.lastError, 429);
    }

    const json = await res.json().catch(() => null);
    if (!res.ok || json?.status === 'error') {
      const msg = json?.errors?.[0]?.message || json?.message || `Upstox API returned HTTP ${res.status}`;
      throw new UpstoxError(msg, res.status || 502);
    }
    this.authFailed = false;
    this.lastError = null;
    return json;
  }

  async verifyConnection() {
    if (!this.activeToken) {
      return { ok: false, ...this.status(), message: 'No Upstox token configured.' };
    }
    if (this.isTokenExpired()) {
      this.lastError = 'Upstox token is expired.';
      return { ok: false, ...this.status(), message: this.lastError };
    }
    try {
      const profile = await this.apiRequest('/v2/user/profile');
      if (profile?.data) {
        this.userProfile = profile.data;
        await this.save({});
      }
      return {
        ok: true,
        ...this.status(),
        message: `Connected to Upstox${this.userProfile?.user_name ? ' as ' + this.userProfile.user_name : ''}.`,
      };
    } catch (error) {
      // Analytics tokens sometimes cannot call /v2/user/profile; fall back to a single quote check.
      if (error.status === 401 || error.status === 403) {
        try {
          await this.apiRequest('/v2/market-quote/quotes?instrument_key=NSE_EQ%7CINE002A01018');
          this.authFailed = false;
          this.lastError = null;
          return { ok: true, ...this.status(), message: 'Connected to Upstox (market-data token verified).' };
        } catch (quoteErr) {
          this.lastError = quoteErr.message;
          return { ok: false, ...this.status(), message: quoteErr.message };
        }
      }
      this.lastError = error.message;
      return { ok: false, ...this.status(), message: error.message };
    }
  }

  getAuthUrl(state = 'orderbook') {
    if (!this.apiKey) throw new UpstoxError('Upstox API Key is required for OAuth login.', 400);
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.apiKey,
      redirect_uri: this.redirectUri,
      state,
    });
    return `${UPSTOX_API_BASE}/v2/login/authorization/dialog?${params}`;
  }

  async exchangeCode(code) {
    if (!this.apiKey || !this.apiSecret) {
      throw new UpstoxError('Upstox API Key and API Secret are required.', 400);
    }
    const res = await this.fetchImpl(`${UPSTOX_API_BASE}/v2/login/authorization/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        code,
        client_id: this.apiKey,
        client_secret: this.apiSecret,
        redirect_uri: this.redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(20000),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.access_token) {
      throw new UpstoxError(json?.errors?.[0]?.message || 'Upstox OAuth token exchange failed.', res.status || 502);
    }
    await this.save({ accessToken: json.access_token, tokenSource: 'oauth' });
    return this.verifyConnection();
  }
}
