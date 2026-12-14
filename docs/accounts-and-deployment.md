# Accounts and hosted deployment

Orderblock 3 uses server-owned accounts. A user ID/password account must be created by an administrator. Google sign-in creates a normal user account on first successful authorization. There is no public password signup and the browser cannot assign a role.

## First administrator

Install the locked dependency with `npm ci`. Node.js 22.13 or later is required; accounts use Node's built-in SQLite API, which is experimental in Node 22. No separate database service is needed.

Generate a bootstrap file outside the repository:

```bash
node scripts/create-admin.mjs --output /private/orderblock/initial-admin.json
```

On Windows, choose a private directory under your user profile, restrict its ACL to your user and SYSTEM, and use its absolute path. The generator refuses to overwrite an existing file and does not print the password. Open that private JSON yourself to obtain the initial credentials.

Set `ORDERBOOK_BOOTSTRAP_ADMIN` to the file path before the **first** server start. The server creates the admin only when the account database has no users. Keep the local credential file securely; after successful bootstrap the server no longer needs the plaintext file. Change the generated password from **Account → Change password** if desired.

## Google sign-in

1. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), configure Branding and Audience, then create a **Web application** OAuth client. Use only `openid`, `email` and `profile`; no Drive or Gmail access is requested.
2. Add the hosted origin, for example `https://orderblock.duckdns.org`, to **Authorized JavaScript origins**.
3. Add `https://orderblock.duckdns.org/auth/google/callback` to **Authorized redirect URIs**. Scheme, hostname, port and path must match exactly.
4. Download the Web client JSON. Store it outside the checkout, readable only by the service account and administrators. Set `ORDERBOOK_GOOGLE_CONFIG` to its absolute path. Alternatively supply `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` privately in the server environment.
5. Set `ORDERBOOK_PUBLIC_ORIGIN=https://orderblock.duckdns.org` and restart Orderblock. The login page enables Google when both credentials are configured. This indicates configuration availability, not a completed Google consent test.
6. For an External app in Testing, add the intended users as test users. Publish the consent configuration when ready to allow its intended audience; Google controls any verification requirements.

For local Google testing, create/register the actual local callback and use the matching `ORDERBOOK_PUBLIC_ORIGIN`. A production callback cannot be replaced by localhost during a sign-in attempt.

The server uses authorization-code flow, PKCE S256, expiring cookie-bound state and a nonce. It verifies the ID token signature against Google's keys, issuer, audience and timestamps, and checks the userinfo subject. Access and refresh tokens are never persisted or returned to the application UI. The stored profile contains the basic claims Google actually supplied; it does not include all data from the Google account.

## Roles and private workspaces

Open the account icon, then **Administration**. Administrators can view signup totals/history, inspect users and their consented basic Google profiles, create password accounts, change roles, suspend/delete accounts, reset password accounts, review reported issues and manage Google identity blocks. At least one active administrator must remain.

Suspending an account immediately revokes its sessions. Deleting an account deletes its journal, watchlist and sessions; reports remain for review without the deleted profile. For a Google account, the deletion control can block its verified subject and email from re-registering. This does not identify a person who uses a different Google identity. Removing a block is an explicit administrator action.

Journals, watchlists, preferences and scanner choices sync to the account's server workspace. Browser caches are namespaced by account ID, including the terminal iframe. Updates use optimistic revisions: conflicting changes require a choice, and local pending edits remain available for export. Legacy unscoped browser records are preserved but are not automatically copied into a newly signed-in account. Use a previously exported workspace backup to import your own records explicitly.

## Persistence and backup

Keep `.cache/` outside release directories through a persistent symlink or volume. Account data is under `.cache/auth/`: `accounts.sqlite`, its WAL/SHM companions, and `server.key`. Back up the database with SQLite's backup API, or stop **only Orderblock** before copying the database and key. Copying a live database without its WAL can lose recent writes. The server key is needed to validate retained session/ban identifiers. Credentials, account stores, private exports and provider tokens must never be committed.

Recorded observed boards are in `.cache/sessions/`. Historical Yahoo candles retained from five-day responses are in `.cache/historical/`. The session calendar distinguishes captured boards from historical candles recalculated at review time; historical membership is based on the current eligible universe and is labelled accordingly. Dates that were neither recorded nor retained remain unavailable.

## Reverse proxy

The app binds to loopback. Terminate HTTPS at nginx and proxy to `127.0.0.1:5173`. Set the public origin explicitly. Forward `Host`, `X-Real-IP` (overwritten from nginx's `$remote_addr`) and `X-Forwarded-Proto`. Permit the app's GET/POST/PUT/PATCH/DELETE requests; the previous read-only `limit_except GET HEAD` rule blocks login and must be removed when deploying this authenticated version.

The application protects market APIs with a session and all account/provider writes with role checks where applicable, same-origin checks and per-session CSRF tokens. Production cookies use `Secure`, `HttpOnly`, `SameSite=Lax` and the `__Host-` prefix. Do not expose the loopback port directly or use proxy-wide allow rules to bypass application authorization.

Keep other applications in separate nginx `server_name` blocks. The existing IP default server can continue serving CSQuest while Orderblock uses its domain; they do not need to share application routes or account databases. HTTPS certificates and renewal are managed by the existing host/certbot setup, independently of Google OAuth.

## Verification scope

Automated tests exercise password hashes, session revocation, account isolation, optimistic conflicts, role/CSRF/origin guards, identity bans, OAuth state/nonce/PKCE and signed RSA ID tokens with a local test key. Browser checks cover password login and admin/user interactions. A real Google consent interaction must still be verified with the configured project's allowed audience; a mocked provider test does not establish that external consent configuration.


## Workspace tools and provider access

See [the workspace guide](workspace.md) for saved views, comparisons, completed-candle indicators, chart notes, private alerts, genuine-capture replay and Kotak sharing. Configure Kotak tokens in Administration (linked from Settings). Token presence is separate from authenticated connection readiness; the live adapter remains pending. Existing Yahoo session paths and account databases are preserved.
