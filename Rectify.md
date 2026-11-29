# UniTax Pro — Security, UI/UX Audit and Rectification Plan

Audit date: 2026-11-28  
Scope: `D:\Workplace\open code\v5` (static client app, Firebase Realtime Database rules, Apps Script mail gateway, help center, deployment/config).  
Method: five manual code-review streams (auth/authz, RTDB/data model, mail gateway, client-side injection/hygiene, UI/UX), dependency advisory lookup (OSV), and a local runtime browser/server audit. No live exploitation was performed.

> Status: Complete. All audit streams have returned and are consolidated below. Sections A–D and F cover security; Section E covers UI/UX glitches and errors; Section G is the prioritized remediation order.

> GitHub public-domain note: a static GitHub Pages app necessarily exposes the HTML, JS, browser API key, RTDB URL and gateway URL to anyone who opens it. These are public identifiers, not secrets; they are safe only because the browser key is HTTP-referrer restricted, RTDB rules deny by default, and the gateway requires a verified Firebase ID token plus an active server session. Real secrets — master credentials, static PINs, Apps Script tokens, service-account private keys — must live in Apps Script Script Properties, never in this repository. `scripts/secret-scan.js` now fails the build if they are committed. Any credential that was previously published must be rotated. Duplicate observations from multiple streams are recorded once and cross-referenced.

## Severity legend

- **Critical** — directly exploitable for full data compromise, account takeover, or unauthorized mail/system action.
- **High** — serious bypass, data exposure, or code execution risk with modest effort.
- **Medium** — meaningful weakening of defenses; exploitation requires conditions or user interaction.
- **Low** — hardening / defense-in-depth issue.

---

## A. Infrastructure, configuration and supply-chain findings

### A1. Public read/write Firebase Realtime Database rules — **Critical**

`database.rules.json:2-4`

```json
"rules": {
  ".read": true,
  ".write": true,
```

**Problem:** Every node in the database can be read and written by anyone who knows the project URL. This includes users, workspaces, trial/license records, permissions, audits, email queues/logs, and help articles.

**Attack:** Any visitor could run `fetch('<FIREBASE_DB_URL>/Users.json')` to dump all user records, or `PUT` to grant themselves `administrator`, set `trial.status = 'granted'`, alter permission matrices, inject help content, or tamper with mail queue rows.

**Remediation:**
1. Replace `.read: true` / `.write: true` with authenticated, path-scoped rules. Example starting point:
   ```json
   {
     "rules": {
       "Utilities": {
         ".read": "auth != null && root.child('Utilities/PlatformMaster/Admins/'+auth.uid).exists()",
         ".write": "auth != null && root.child('Utilities/PlatformMaster/Admins/'+auth.uid).exists()"
       },
       "Workspaces": {
         "$workspaceId": {
           ".read": "auth != null && (root.child('Workspaces/'+$workspaceId+'/Members/'+auth.uid).exists() || root.child('Utilities/Users/'+auth.uid+'/workspaceId').val() === $workspaceId)",
           ".write": "auth != null && root.child('Workspaces/'+$workspaceId+'/Members/'+auth.uid+'/role').val() === 'administrator'"
         }
       },
       "System": {
         ".read": false,
         ".write": false,
         "EmailQueue": { ".indexOn": ["status"], ".write": "auth != null" }
       }
     }
   }
   ```
2. Move authorization decisions to a trusted backend/Cloud Function; do not rely on client-side checks.
3. Keep public read only for explicitly public help content, e.g. `Utilities/HelpCenter/Articles`, and validate writes to that path server-side.

**DONE — server-issued Firebase session rules.** `database.rules.json` is now deny-by-default. It accepts only a Firebase Auth identity whose `auth.token.sessionId` matches an active, unexpired `System/ActiveSessions/{uid}/{sessionId}` record, and workspace reads/writes are confined to the `workspaceUserId` stored by the gateway. `System/ActiveSessions`, OTP state, dedupe and mail-secret state remain server-only; public reads are limited to Help Center articles/knowledge base, with master-only write validation. The canonical Apps Script gateway (`2026-11-28-id-token-auth-v22`) verifies the existing password + OTP flow, writes the active session, and returns a signed Firebase custom token; `assets/js/server-session.js` silently signs the browser in with that token. `login.html`, `app.html`, `admin.html`, `trial-service.js` and the mail client now use gateway-backed identity instead of public database lookups. Tokens are never logged. The rules file was corrected to valid RTDB syntax: Realtime Database does not accept a `functions` helper block, so every session/master/workspace check is inlined. Validators `unitax-validate.js` and `unitax-page-check.js` pass.

Deployment prerequisites were: enable Firebase Auth, set `FIREBASE_SECRET`, `FIREBASE_SERVICE_ACCOUNT_EMAIL`, `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY` and `FIREBASE_API_KEY` through `runA1Setup()`, publish clients, deploy gateway v22, then publish the rules. The health endpoint reports `firebaseSecretConfigured`, `sessionTokensConfigured`, `idTokenVerificationConfigured` and `sessionDays` for verification.

### A2. Apps Script Web App URL is a public bearer capability — **Critical**

`email-templates/webapp-mail-client.js:20`, `email-templates/README.md:155`, `README.md:487,958`, `PROJECT_ANALYSIS.md:256,573`

```js
'https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec';
```

**Problem:** The Web App URL is embedded in client code and documentation. If the deployed Web App accepts actions without a server-validated secret, anyone who copies the URL can call `health`, `queue_status`, `send`, `enqueue`, `otp_send`, etc. The URL is not a secret.

**Remediation:** Require a per-request HMAC/token issued by a trusted backend and verified in Apps Script using Script Properties, or convert to a Cloud Function with Firebase Authentication. Never treat the WebApp URL as access control.

**DONE — Firebase ID token authorization + endpoint externalization.** Gateway v22 (`2026-11-28-id-token-auth-v22`) no longer treats `appKey` or the Web App URL as authorization. Pre-auth/proof-bound actions (`otp_*`, `login_check`, `account_exists`, `master_login_check`, `signup_create`, `password_reset`, `trial_*`, `license_status`) still use the public app key. Every other action requires a verified Firebase ID token (`identitytoolkit.googleapis.com/v1/accounts:lookup`) whose `uid`/`sessionId` claims match an active, unexpired `System/ActiveSessions/{uid}/{sessionId}` record, or the Apps Script-only token for server triggers. The client obtains the ID token from the signed-in Firebase user, sends it in a POST body, and never logs it. The hardcoded gateway fallback token was removed; Script Properties are set through `runA1Setup()` in the gateway itself.

The deployment URL is now present only in `assets/js/mail-config.js` and is loaded before `webapp-mail-client.js`; it was removed from `webapp-mail-client.js`, `README.md`, `PROJECT_ANALYSIS.md`, `email-templates/README.md` and this audit file. A statically served browser app cannot cryptographically hide a URL it must call, so the URL is treated as public routing metadata only — copying it no longer authorizes mail, queue, preview or automation actions. Validators `unitax-validate.js` and `unitax-page-check.js` pass with A2 checks.

### A3. Firebase API key and database URL embedded in many clients — **Medium**

`app.html:473`, `admin.html:2714`, `api.js:9`, `login.html:317`, `trial.html:259`, `help/help-client.js:12`, `modules/reports/approvalmanagementsystem.html:1715`

**Problem:** The Firebase Web API key is intentionally public, but it becomes powerful when combined with finding A1. It also makes automated enumeration trivial.

**Remediation:** Restrict the API key by HTTP referrer and API in Google Cloud Console; fix RTDB rules (A1). Use environment-specific config injected at build time where possible.

**DONE — two-key split and centralized browser config.** A new HTTP-referrer-restricted browser key was created in Google Cloud for `unitax-8d2e2`, with `Identity Toolkit API` selected and website referrers limited to the deployed GitHub Pages domain plus localhost/127.0.0.1 for local development. That key and the other browser-safe Firebase identifiers now live only in `assets/js/firebase-config.js`, which is loaded before every Firebase client. All browser consumers (`app.html`, `admin.html`, `login.html`, `trial.html`, `help/index.html`, `assets/js/api.js`, `help/help-client.js`, and the modular approval page) now read `window.UNITAX_FIREBASE_CONFIG`; no other client file repeats the key, RTDB URL, or auth domain. The original key remains only in Apps Script Script Properties as `FIREBASE_API_KEY`, where it is used server-side for Firebase ID-token verification and is not referrer-restricted. Because A1 rules are live and deny public access, the public nature of the browser key no longer grants data access. `scripts/secret-scan.js` enforces one approved copy of each public identifier; validators `unitax-validate.js` and `unitax-page-check.js` pass with A3 checks.

### A4. Outdated/vulnerable client dependencies — **High**

`app.html:67` (`chart.js@4.4.3`), `app.html:468-469` and `login.html:302-303` / `help/index.html:137-138` (Firebase JS SDK 8.10.x), `gstr1.html:2` and `reconcilation.html:1` (`xlsx@0.18.5`), `bootstrap@5.3.2` across pages.

OSV advisories confirmed:
- `xlsx@0.18.5`: **GHSA-4r6h-8v6p-xvw6 / CVE-2023-30533** prototype pollution (High) and **GHSA-5pgg-2g8v-p4x9 / CVE-2024-22363** ReDoS (High).
- `firebase@8.10.0/8.10.1`: **GHSA-3wf4-68gx-mph8 / CVE-2024-11023** auth token sync URL manipulation (Moderate). v8 is also long past its support window.

**Remediation:** Upgrade Firebase Web SDK to a supported v10/v11 modular build; replace the unmaintained npm `xlsx` package with the current SheetJS CDN build from `https://cdn.sheetjs.com/` or avoid client-side parsing of untrusted files; pin all CDN versions and add an automated dependency scan.

**DONE — all client dependencies upgraded and pinned.** Legacy clients now use the Firebase `11.10.0` `-compat.js` builds (`firebase-app-compat.js`, `firebase-auth-compat.js`, `firebase-database-compat.js`) so the global `firebase.*` API keeps working; the modular approval page uses the `11.10.0` ESM files and loads the centralized browser config before Firebase initialization. `xlsx@0.18.5` was replaced with SheetJS `0.20.3` from `cdn.sheetjs.com` in both report pages. Bootstrap was upgraded to `5.3.9`, Bootstrap Icons to `1.13.2`, Chart.js to `4.6.2`, and Font Awesome to `@fortawesome/fontawesome-free@7.3.1`. `package.json` declares the approved versions and exposes `npm run scan:dependencies` plus `npm run verify`; `scripts/dependency-scan.js` fails on vulnerable/outdated versions, unpinned CDN URLs, undeclared packages, and missing version references. `npm run verify`, `unitax-validate.js` (including new A4 checks), `unitax-page-check.js`, and `node --check` all pass.

### A5. CDN scripts loaded without Subresource Integrity — **Medium**

47 script tags were found; none include `integrity` / `crossorigin`. Examples: `login.html:302-304`, `app.html:67,468-469,483`, `help/index.html:137-138`, `gstr1.html:2`, `reconcilation.html:1`.

**Problem:** A compromised CDN, MITM, or DNS hijack can replace Bootstrap/Firebase/XLSX/Chart.js with attacker code running in the app origin, with access to localStorage and the Web App endpoint.

**Remediation:** Add `integrity="sha384-..."` and `crossorigin="anonymous"` to every external script/style, or self-host audited copies and serve them from the same origin.

**DONE — SRI applied to every pinned external resource.** SHA-384 hashes were computed from the live pinned CDN responses and stored in `package.json` under `clientIntegrity`. All 35 external `<script src>` / `<link rel="stylesheet">` tags now carry the exact `integrity` value and `crossorigin="anonymous"`. The two Firebase ESM imports in the modular approval page are covered by verified `<link rel="modulepreload">` entries in `app.html` and `admin.html`. Dynamic Google Fonts CSS is intentionally excluded because its response is generated per request and cannot have a stable hash. `scripts/dependency-scan.js` now rejects missing, incorrect, or unused SRI values and requires a verified `modulepreload` for every external module import; `npm run verify`, `unitax-validate.js` (new A5 checks), `unitax-page-check.js`, and `node --check` all pass.

### A6. No Content Security Policy or security headers — **Medium**

No `Content-Security-Policy`, `Referrer-Policy`, `X-Content-Type-Options`, `Permissions-Policy`, or `Strict-Transport-Security` configuration exists in the repository. `package.json` has no build/deploy tooling and no GitHub Actions workflow was found.

**Problem:** GitHub Pages cannot set custom HTTP headers, so the app relies entirely on inline scripts and open CDNs. Any injected HTML/JS executes with full privileges.

**Remediation:** Move deployment behind a host that supports headers (Cloudflare Pages, Netlify, Firebase Hosting), then enforce a strict CSP with nonces/hashes for first-party inline scripts and explicit `script-src`/`connect-src` allowlists. Add at minimum:
```text
Content-Security-Policy: default-src 'self'; script-src 'self' https://www.gstatic.com https://cdn.jsdelivr.net; connect-src 'self' <FIREBASE_DB_URL> https://script.google.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'
Referrer-Policy: strict-origin-when-cross-origin
X-Content-Type-Options: nosniff
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

**DONE — pragmatic meta-level policy on every full page.** All 14 full HTML pages now carry a canonical `Content-Security-Policy` meta tag and `Referrer-Policy: strict-origin-when-cross-origin`. The CSP explicitly allows only the audited CDN/module origins, Google Fonts, the Apps Script gateway, Firebase Auth/Database, and local assets; it sets `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, and `form-action 'self'`. `unsafe-inline` and `unsafe-eval` remain because the existing app shell relies on inline scripts/styles and legacy handlers; removing them requires the inline-script refactor described above. `script-src` also permits `https://*.firebasedatabase.app` because the Firebase RTDB compat SDK injects a long-poll script from the database host, and `connect-src` permits `https://free.freeipapi.com` because the OTP IP-lookup provider redirects there. `frame-ancestors`, HSTS, `X-Content-Type-Options`, and `Permissions-Policy` cannot be delivered via meta tags on GitHub Pages and remain a host-header hardening item. `scripts/security-scan.js` is wired into `npm run verify` and fails if any full page is missing the canonical policy or the required transport hosts; `unitax-validate.js` (new A6 checks), `unitax-page-check.js`, and `node --check` all pass.

### A7. No dependency lockfile / no automated security testing — **Low**

`package.json:6-8` only contains a placeholder `test` script. No `package-lock.json`, lockfile, CI workflow, or SCA tool is present.

**Remediation:** Add a lockfile, real test/lint scripts, `npm audit`/OSV scanning in CI, and a documented release process.

**DONE — locked and continuously verified.** `package-lock.json` was generated, and `.github/workflows/verify.yml` runs on every push and pull request using the free GitHub Actions tier. The workflow uses `actions/checkout@v4` and `actions/setup-node@v4` with npm caching, then runs `npm ci`, `npm run verify` (dependency scan, CSP/SRI/security scan, secret scan, placeholder test), and `npm audit --audit-level=high`. No commit or push has been performed locally; the workflow takes effect only after the repository is published.

---

## B. Authentication and authorization findings

### B-01. RTDB is the "server" that client-side authorization trusts — **Critical**

`database.rules.json:2-4`; `assets/js/authz.js:39-53,304-318,411-428`

This is the root cause behind A1. `AuthZ.Fetch()` builds an admin envelope from RTDB records and from IDs in `localStorage`, then `UniTaxAuthZ.Require()` accepts it. Because the RTDB is world-writable, there is no trusted server authority.

**Attack:** Write `Users/<id>/role = "administrator"` and `status = "active"`, set `userloginid`/`workspaceUserId` in localStorage, and every guarded action passes.

**Fix:** Authenticate with Firebase Auth or a trusted backend; derive identity from a verified token, never localStorage; enforce role/status/license in security rules or backend code.

**DONE — identity and authority are now server-verified.** `UniTaxAuthZ.VerifiedIdentity()` and `ServerSession.verified()` require the current Firebase Auth user, the Apps Script-issued session record, and matching signed token claims (`sessionId`, `workspaceUserId`, `master`). `Ids()`, `BuildPermissions()`, `Require()`, and `RequireApproval()` derive identity, role, email, and name only from that verified identity plus the RTDB server record; localStorage is restored for display only. The writable `unitax_authz_snapshot_v2` cache, degraded reuse, and localStorage approval matching were removed. `app.js` restores identity from the verified session before boot, `router.js` calls `CanAccessModule(cleanPath, true)` so storage cannot open a restricted module, and `admin.html` requires `verified.master === true` with no 2FA storage bypass. `api.js` now fails closed when the verifier is unavailable and has no `UniTaxAuth.CanPerformAction` fallback. `scripts/authz-scan.js` enforces these invariants in `npm run verify`. Trial/paid owner promotion still happens from `Workspaces/{id}/Settings/trial` before tamper detection, and `database.rules.json` remains deny-by-default with active-session checks.

### B-02. Unsigned permission snapshot is trusted for 20 seconds / 5 minutes degraded — **Critical**

`assets/js/authz.js:25-27,245-272,361-371,394-403,448`

```js
CACHE_KEY: 'unitax_authz_snapshot_v2',
FRESH_MS: 20000,
DEGRADED_MS: 300000,
```

`Fetch(false)` can return a fresh or degraded cached snapshot without contacting the server. `API._AssertWriteAllowed()` and the User Admin guard rely on that snapshot.

**Attack:** Set `localStorage.unitax_authz_snapshot_v2` to a fabricated admin envelope with a current `fetchedAt`; privileged writes are accepted.

**Fix:** Never hydrate authorization from writable storage. Use short-lived server-signed tokens verified on every privileged request; fail closed when no fresh server proof exists. Remove the degraded 5-minute reuse for privileged actions.

**DONE — no client-writable or degraded authorization cache remains.** `CACHE_KEY`, `Hydrate()`, `Persist()`, and `DEGRADED_MS` were removed; the snapshot is memory-only and bound to the signed `sessionId` from the Apps Script-issued Firebase token. `UniTaxAuthZ.Require()` now calls `Fetch(true)` for every guarded write, so role, status, and license are re-read from RTDB under the verified identity instead of being trusted for 20 seconds. The remaining `FRESH_MS` window applies only to synchronous UI hints and route display, never to privileged actions. When verification fails, writes fail closed with the server-verification message. `scripts/authz-scan.js` enforces both the cache removal and fresh-proof rule.

### B-03. Master console has localStorage backdoor, hardcoded credentials, and static PIN — **Critical**

`login.html:328-329,1126-1138`; `admin.html:666-667,2809,2890-2892,2934-2939,2963-2964,3021-3056`

```text
ROOT_MASTER_EMAIL / ROOT_MASTER_PASSWORD / MASTER_PIN were previously hardcoded here.
The literal values were removed from the repository and must be rotated outside GitHub.
```

`admin.html` previously unlocked from `unitax_master_2fa_verified` / `unitax_admin_2fa_pass` and accepted a static PIN at verification.

**Attack:** Set the localStorage flag and reload, or use published credentials/PIN. The master console can then provision admins and mutate platform data.

**DONE — public credential material removed from the repository.** The unused root credential constants in `login.html` were deleted, the legacy client-side master-login/2FA block in `admin.html` was removed, the static PIN is gone, and the Apps Script root-login fallback now reads `MASTER_EMAIL` / `MASTER_PASSWORD_HASH` only from Script Properties. The master console still requires a server-issued session with `master: true` from the OTP gateway before it unlocks; client storage flags alone cannot open it. `scripts/secret-scan.js` fails the build if hardcoded credentials, static PINs, root-login fallbacks, private keys, or extra API keys/deployment IDs are reintroduced. Deployed credentials must be rotated, because previously published values must be treated as compromised.

### B-04. OTP records are public, brute-forceable, and enable password-reset takeover — **Critical**

`email-templates/mail-gateway-api.gs:629-647,675-720,750-777`; `login.html:1195-1244`; `email-templates/webapp-mail-client.js:892-928`

The OTP key is `SHA256(purpose|email|unitax-web-v5)`, and the stored hash is `SHA256(code|email)`. Both inputs are public, and the record lives in world-readable/writable RTDB.

**Attack:** Derive the key, read the OTP record, brute-force 10^6 codes offline, then use the forgot-password flow to set a new password. The 5-attempt counter and expiry can be rewritten directly.

**Fix:** Keep OTP state in a private server store with CSPRNG codes, server-secret HMAC/salt, ≤5-minute TTL, atomic single-use consumption, constant-time comparison, and per-email/per-IP rate limits. Return a server-issued assertion, not bare `verified:true`.

**DONE — OTP state moved into the Apps Script server.** Codes are generated from UUID/time entropy through HMAC-SHA-256 using `OTP_SECRET` from Script Properties (generated by `runA1Setup()` when blank, never written to the repository). OTP records, cooldowns, rate counters, and verification proofs now live in `CacheService`, not RTDB; no path writes `/System/OtpRequests`, `/System/OtpCooldown`, or `/System/OtpVerifications` anymore. `LockService` serializes send/verify and makes consumption atomic: a correct code is removed before any session or proof is issued, so it cannot be replayed. Hashes use HMAC with the server secret, comparison is constant-time, TTL is 5 minutes, attempts cap at 5, and per-email/per-IP send and verify limits are enforced. Only redacted OTP events are written to `System/OtpLogs`; no code, hash, or token is logged. `scripts/otp-scan.js` enforces these invariants in `npm run verify`. The gateway version is now `v23`; after publishing, run `runA1Setup()` once, confirm `showA1SetupStatus().otpSecret === true`, reload the editor, and create a new Web App deployment version.

### B-05. Password hashing uses a global static salt, fast SHA-256, and plaintext fallback — **High**

`login.html:371-376,1176`; `assets/js/utils.js:11-30`; `admin.html:2755-2760,2840-2845`

```js
const ok = stored ? (stored === hash) : (found.user.password === password);
```

All users share `_unitax_enterprise_salt_2026`; legacy plaintext fields are accepted; comparisons happen in the browser.

**Fix:** Use Firebase Auth or Argon2id/bcrypt with unique per-user salts, verify server-side, and remove plaintext fallback fields.

### B-06. Route guard has an admin-role bypass, a help substring bypass, path traversal, and script re-execution — **High**

`assets/js/auth.js:249-293`; `assets/js/router.js:392-408,440-475`; `assets/js/app.js:1096-1102`

`CanAccessModule()` returns `true` before paid/admin checks when the role is not in a fixed non-admin list and `masterControl === 'administration'`. `router.js` treats any path containing `help` as unauthenticated and fetches an unvalidated `modules/${routePath}.html`, then re-executes inline scripts.

**Attack:** Set `localStorage.masterControl='administration'`, or navigate to `#/help/../../admin.html` to load the master console without passing guards.

**Fix:** Use a fixed route allowlist, reject `..` and encoded separators, remove substring checks, and enforce authorization at the data/backend layer for every module and API call.

### B-07. Trial/paid gating is client-controlled and fails open — **High**

`assets/js/trial-service.js:158-201,395-457,499-547`; `assets/js/app.js:234-326`; `login.html:862-975`; `trial.html:432-450`

`requestTrial()` resolves the workspace by email only and writes both the trial node and `premiumPatch()` (`role: administrator`, `multiUserLicensed: true`) directly to RTDB. `app.js` returns early on license-check errors, preserving stale premium state, and does not revalidate members.

**Fix:** Authenticate the requester, verify ownership server-side, enforce one trial per verified identity server-side, evaluate entitlements on every privileged operation, and fail closed when entitlement checks fail.

### B-08. SecureSession is browser-self-signed and can be bypassed — **High**

`assets/js/secure-session.js:60-99,107-141`; `login.html:1286-1317`; `assets/js/app.js:37-86`

The ECDSA key is generated and used in the same browser, so any script/DevTools call can sign an arbitrary admin payload. `login.html` also redirects to the app when raw `userloginid`/`useremail_we` exist, and `app.js` accepts those keys directly when "remember me" is off.

**Fix:** Use server-issued, server-verifiable tokens with expiry/revocation; never derive authentication from client-signed data or raw localStorage keys.

### B-09. Suspension/deactivation enforcement fails open — **High**

`assets/js/auth.js:487-499,504-510,580-654,678-690`; `assets/js/app.js:160-194`

`_hydrate()` marks the local state as loaded from localStorage, and `EnforceAccountAccess()` returns `true` on transient read errors.

**Attack:** Edit `localStorage.unitax_operations_state` or block the RTDB read; suspended users keep writing until a realtime listener overwrites the cache.

**Fix:** Enforce suspension in the trusted data layer; fail closed on verification errors; do not persist authorization state in writable storage.

### B-10. Approval/role-rank checks use display names and fail open — **Medium (High with B-01/B-02)**

`assets/js/authz.js:674-736`; `modules/utilities/useradmincontrolpanel.html:1565-1569`

Approval identity is matched against `localStorage.userName` and other display names. `_adminCanManageRole()` returns `true` when the permission snapshot is null.

**Fix:** Compare stable IDs from a verified server session; fail closed on missing snapshots in every helper.

### B-11. OTP rate-limit counters live in the writable database — **Medium**

`email-templates/mail-gateway-api.gs:683-690,763-775,1938-1945`; `login.html:1252-1265`

Cooldowns and attempt counters can be deleted or reset through open RTDB; the client resend button is only a UI busy state.

**Fix:** Keep rate limits server-side, keyed by email + IP + purpose, with exponential backoff and daily caps that clients cannot alter.

### B-12. Hardcoded gateway fallback token and public app key — **Medium (Critical in the mail gateway, see M-01)**

`email-templates/mail-gateway-api.gs:37-55,1921-1935`; `email-templates/webapp-mail-client.js:1-10`

```js
token: p.getProperty('MAIL_GATEWAY_TOKEN') || '9fdce5adf40993f9ecad643960d1deac6e04289c40c0bf1d',
appKey: 'unitax-web-v5',
```

The fallback token is committed to source; the health endpoint discloses configuration.

**Fix:** Remove fallback secrets, fail closed when Script Properties are missing, rotate exposed values, and restrict health output.

### B-13. Insecure randomness for IDs and generated passwords — **Low–Medium**

`login.html:378-382`; `modules/utilities/useradmincontrolpanel.html:2072,2157-2158`

`Math.random()` is used for user IDs and initial passwords.

**Fix:** Use `crypto.randomUUID()` / `crypto.getRandomValues()` with sufficient entropy.

---

## C. Mail gateway and mail client findings

### M-01. Hardcoded fallback gateway token makes admin actions public — **Critical**

`email-templates/mail-gateway-api.gs:42-43,1997-2045`

Admin-only actions are gated only by `CONFIG.token`, whose fallback is committed in source. Anyone can call `send`, `enqueue`, `process_queue`, and `check_licenses` with that token.

**Fix:** Remove the fallback, rotate the token, require Script Properties, and use short-lived server-issued credentials or a trusted backend.

**DONE — shared-token authorization removed completely.** `CONFIG.token`, `MAIL_GATEWAY_TOKEN`, the `serverToken` master identity, and the `tokenConfigured` health flag are gone from the gateway. `runA1Setup()` no longer writes the property and explicitly deletes any legacy value; `showA1SetupStatus()` reports `webTokenAccepted: false` and `legacyGatewayTokenRemoved`. `handleRequest()` rejects any request containing `token`, `gatewayToken`, `mailGatewayToken`, or `mail_gateway_token`, and every protected action now calls `requireGatewayIdentity(p)`, which requires a verified Firebase ID token plus a matching active `System/ActiveSessions` record. Workspace and master privileges come only from that active server record, so stale token claims cannot restore revoked access. Time-driven jobs call Apps Script functions directly. `scripts/gateway-auth-scan.js` enforces these invariants in `npm run verify`. Gateway version is now `v24`; republish and run `runA1Setup()` once after deployment.

### M-02. `send_urgent` is an unauthenticated open relay for trusted-looking security mail — **Critical**

`email-templates/mail-gateway-api.gs:1940-1967,1304-1310,1405-1426`

Only the public `appKey` is required. Attacker-controlled `vars` are rendered into trusted templates such as account deletion, suspension, or password change. `isKnownEmail()` creates a recipient-enumeration oracle and fails open if Firebase is unavailable.

**Fix:** Require server-authenticated authorization, derive recipients and values server-side, use strict per-template schemas, fail closed, and return generic errors.

### M-03. Promotional/custom mail queue is an unauthenticated open relay — **Critical**

`email-templates/webapp-mail-client.js:399-421,1170-1282`; `email-templates/mail-gateway-api.gs:1975-1979`; `database.rules.json:2-4`

Any visitor can call `UnitaxMail.campaign()` or write directly to `System/EmailQueue` with arbitrary recipients, HTML, subject, reply-to, and a spoofed `requestedBy: 'Master Administrator'`. The trigger or `process_queue_now` sends it from the UniTax identity.

**Fix:** Deny client writes to `System/**`; accept jobs only from an authenticated backend that resolves recipients and validates content; authenticate queue processing; derive actor server-side.

### M-04. OTP sends bypass quotas; cooldown, attempts, and daily stats are writable — **Critical**

`email-templates/mail-gateway-api.gs:675-711,1343,1437-1439,1513`

`handleOtpSend()` never counts against `CONFIG.dailyCap`; clients can delete `System/OtpCooldown/<key>` and reset `System/EmailStats/<date>` through open RTDB.

**Fix:** Count every outbound message server-side; apply per-email/IP/device/global limits in non-writable storage.

### M-05. Master OTP purpose is available for arbitrary emails — **High**

`email-templates/mail-gateway-api.gs:679,740-744,750-771`

The gateway does not verify that a `master-admin` purpose email belongs to an authorized admin; it returns `verified:true` for any valid email.

**Fix:** Validate admin membership server-side before send/verify and bind verification to the same challenge context.

### M-06. OTP is sent in a GET URL and exposed in email subjects — **High**

`email-templates/webapp-mail-client.js:474-482,922-927`; `email-templates/generate-templates.js:217,242,254,327`

`otp_verify` uses a short query string, so the OTP travels in the URL; subjects also contain `{{otp}}`.

**Fix:** Force POST for OTP verification; remove OTP from subjects and URLs; keep the code only in the body with server-side HMAC.

### M-07. Client-supplied IP/location/device context is trusted in security mail — **High**

`email-templates/webapp-mail-client.js:199-224`; `email-templates/mail-gateway-api.gs:701-704,1839-1842`; `email-templates/generate-templates.js:31-45`

Any script can override `window.getOtpContext()`; direct callers can pass `ipAddress`/`approxLocation`. Values are rendered into security emails and logs (HTML-escaped, but integrity is forged).

**Fix:** Derive context server-side; ignore client-supplied values for decisions and logs.

### M-08. Header and URL injection via send parameters — **High**

`email-templates/mail-gateway-api.gs:575,602-612`; `email-templates/webapp-mail-client.js:970,1155-1156,1227-1229`

`escapeHtml()` does not reject CR/LF, comma-separated addresses, or non-HTTPS URL schemes in `subjectOverride`, `replyTo`, `cc`, `bcc`, `actionUrl`, `releaseUrl`, and `unsubscribeUrl`.

**Fix:** Validate/canonicalize addresses; reject CR/LF in all header values; allow only `https:` URLs; construct headers through safe APIs.

### M-09. Mail endpoint can be redirected by any page script — **High**

`email-templates/webapp-mail-client.js:19-20,861-864,464-482`

`UnitaxMail.setEndpoint()` can point all mail traffic, including OTPs and campaigns, to an attacker host.

**Fix:** Pin the endpoint as an immutable constant; allow build-time override only; enforce exact HTTPS host allowlist; freeze the API surface.

### M-10. Health/queue/audience endpoints disclose configuration and PII — **High**

`email-templates/mail-gateway-api.gs:1921-1935,1972-1973,1682-1700`; `email-templates/webapp-mail-client.js:1308-1368`; `admin.html:6454-6479`

Public responses include `sheetId`, `appKey`, action inventory, and up to 50 queue jobs with recipient emails/errors; client audience helpers expose full directory rows.

**Fix:** Authenticate status endpoints; return minimal version data; remove PII/errors; lock `System/**` reads.

### M-11. Dedupe/idempotency bypass and legitimate retry suppression — **High**

`email-templates/mail-gateway-api.gs:1328-1330,1424,1548-1550`; `email-templates/webapp-mail-client.js:1263-1276`; `admin.html:6523-6550`

Keys are client-supplied or deletable from open RTDB, so spam is possible; manual retries reuse the original key and are wrongly marked "Duplicate."

**Fix:** Derive keys server-side from immutable business identity; keep dedupe private; rotate/clear markers under server control on legitimate retry.

### M-12. Admin authorization is forgeable; `requestedBy` is spoofable — **High**

`admin.html:2890-2892,3046,3788-5180,6103-6243`; `email-templates/webapp-mail-client.js:950-1229`; `email-templates/mail-gateway-api.gs:2036`

Client-side flags unlock the console, and actor fields are literal strings, so malicious actions are falsely attributed to "Master Administrator."

**Fix:** Authenticate every action server-side; set actor fields from the verified session only.

### M-13. Arbitrary HTML mail, unsandboxed preview, and CSV formula injection — **Medium**

`email-templates/mail-gateway-api.gs:512-535`; `email-templates/webapp-mail-client.js:1217`; `admin.html:1407,6198-6199`; `email-templates/generate-templates.js:103-159,760`

`htmlCode` is trusted HTML; the preview iframe has no `sandbox`; `csvCell()` does not neutralize leading `= + - @`.

**Fix:** Sanitize/allowlist email HTML; set `sandbox=""` on the preview iframe; escape generator interpolations; prefix dangerous CSV cells with `'`.

### M-14. Script Property / secret misuse and fail-open cooldowns — **Medium**

`email-templates/mail-gateway-api.gs:139-141,576-577,1654-1678`

Database secrets are placed in URL query strings; one-click unsubscribe is advertised against client-controlled URLs; cooldown helpers return `true` on property errors.

**Fix:** Avoid long-lived secrets in URLs; validate unsubscribe endpoints; fail closed when state cannot be read/written.

### M-15. Debug logging and localStorage retain recipient PII — **Medium**

`email-templates/webapp-mail-client.js:32,63-96,283,301`; `admin.html`

`MAIL_DEBUG = true`, and mail logs plus up to 100 outbox items / 200 log rows are kept in localStorage, including recipient emails and the Web App endpoint.

**Fix:** Disable debug in production, redact PII, avoid persistent full payloads, and set short retention.

### M-16. Raw errors and legacy parameters broaden the attack surface — **Low**

`email-templates/mail-gateway-api.gs:1851-1858,1908-1915,2050-2053`

Raw exception messages are returned, and legacy `app_key`, `ip`, `location`, `mode=send/verify` aliases are accepted.

**Fix:** Return generic errors; log details server-side only; remove legacy aliases after migration.

### Positive controls observed

Template token values are HTML-escaped (`mail-gateway-api.gs:359-366`); urgent templates are allowlisted (lines 74-99, 1405-1409); queue processing skips urgent templates (1538-1546); OTP values are not written to `OtpLogs` or browser console by reviewed code; a daily cap exists for urgent/queue sends (bypassable per M-04).

---

## D. Firebase RTDB data-model and access findings

### D-01. No tenant isolation — **High**

`assets/js/paths.js:32-39`; `assets/js/crud.js:186-198`; `assets/js/trial-service.js:174-201,203-249`; `admin.html:3524-3539`; `login.html:640-670`; `assets/js/app.js:1265-1325`

The workspace ID is chosen by the browser (`localStorage.workspaceUserId` / `userloginid` / `workspaceId`, falling back to `default-workspace`), and CRUD paths are rewritten with that value. Rules never verify that the authenticated user belongs to that workspace. `trial-service.js` scans all workspaces to resolve a user, and `admin.html` loads all users/workspaces.

**Attack:** Change `localStorage.workspaceUserId` to a victim workspace ID; public rules accept reads/writes to that tenant. Global approval/broadcast/notification feeds are also read by ordinary clients.

**Fix:** Derive the tenant from `auth.uid` and a server-maintained membership record. Enforce tenant checks in rules or trusted server code. Remove global fan-out reads from ordinary clients.

### D-02. Path mapping is ambiguous and bypassable ("split-brain") — **High**

`assets/js/paths.js:41-85,87-126`; `assets/js/schema.js:99-123`; `assets/js/api.js:1641-1665`; `modules/utilities/useradmincontrolpanel.html:3999-4008`; `modules/reports/approvalmanagementsystem.html:4719-4721`; `assets/js/app.js:1265`

`paths.js` monkey-patches only `firebase.database().ref()`. Modular calls such as `ref(db, path)`, `set(ref(db, path))`, and multi-path `update({...})` keys are not rewritten. `schema.js` and `paths.js` also disagree on `Users/{id}/workspace/WorkspaceSettings` and `Utilities/Notifications`.

**Attack / symptom:** Approval requests written by `approvalmanagementsystem.html:4719-4721` go to raw global `Utilities/Requests` and legacy `${wsId}/Utilities/Requests`, while listeners using patched `.ref('Utilities/Requests')` read `Workspaces/{localWs}/Requests`. Records can be written but never seen by the intended UI, or read from the wrong tenant.

**Fix:** Remove the monkey patch; adopt one canonical path library used everywhere; migrate legacy data once with a server-side mapping table; ban modular `ref(db, ...)` for paths that require rewriting; normalize multi-path update keys.

### D-03. Unbounded reads and missing indexes — **High**

`database.rules.json:5-24`; `admin.html:2838,2862,3527-3528,4999,5013`; `login.html:645,654,1145`; `modules/reports/approvalmanagementsystem.html:4353,1944-1952,3583-3587`; `modules/utilities/notification.html:324-325`; `assets/js/crud.js:367-370`; `assets/js/trial-service.js:191,207`; `assets/js/app.js:1265-1325`

Only four index groups exist (`EmailQueue.status`, `EmailLogs.event/timestamp`, `LicensePurchases.email/ownerId/workspaceId`, `trial.status/expiresAt/firstTime`). Queries such as `PlatformMaster/Admins.orderByChild('email')`, `Users.orderByChild('email')`, `Users.orderByChild('workspaceId')`, `Utilities/Tasks.orderByChild('assignedTo'/'assignedBy')`, and arbitrary `orderByChild(options.orderBy)` have no index. Several paths are read in full.

**Impact:** Query rejection, expensive full scans, client memory pressure, and denial-of-service opportunities from unauthenticated clients.

**Fix:** Add the missing `.indexOn` declarations; replace full snapshots with scoped, bounded queries; allowlist `orderBy` values; enforce maximum page sizes.

### D-04. Audit logs are forgeable — **High**

`assets/js/auth.js:326-388`; `admin.html:6610-6648`

Audit entries are written directly by browsers with client-controlled actor fields, and public rules allow reading/writing/deleting them. The master audit hardcodes `actor: "Master Administrator"`.

**Attack:** Forge an `UPDATE_USER_RIGHTS` entry attributed to another user, then delete or rewrite the real evidence.

**Fix:** Make logs append-only and server-written only; deny client access; derive actor from authenticated identity.

### D-05. Trial/license state and global counters have race conditions — **High**

`assets/js/trial-service.js:395-458,499-535`; `modules/reports/approvalmanagementsystem.html:4505-4526,4719-4722`

Eligibility check and grant are separate non-transactional operations; reconciliation is last-writer-wins; the global request counter is publicly writable; request IDs are set client-side and can overwrite existing records.

**Attack:** Run two simultaneous trial activations, or reset `System/Counters/GlobalRequestSequence` and overwrite an existing request.

**Fix:** Make trial/license decisions transactional in trusted server code; use CAS/idempotency; keep counters server-owned; use server-generated unique IDs.

### D-06. User-controlled path/key interpolation and weak IDs — **Medium**

`assets/js/crud.js:186-198,496-500,579-583`; `admin.html:5095,5155,5161-5163`; `login.html:378-382,757`

Record IDs and promotion workspace targets are interpolated into paths with only non-emptiness checks; IDs use `Math.random()`; duplicate checks happen before OTP verification and final ID generation.

**Fix:** Validate every path segment against `^[A-Za-z0-9_-]{1,64}$`; use `crypto.randomUUID()` or server IDs; make uniqueness checks and creation atomic server-side.

### D-07. Fail-open status/license checks — **Medium**

`assets/js/app.js:184-187`; `assets/js/authz.js:394-403,445-451`; `login.html:913-916`

Suspension checks return `true` on read errors, authorization reuses a degraded snapshot for up to five minutes, and license failures fall back to stored browser state.

**Fix:** Fail closed for all authorization/suspension/license checks; revoke sessions server-side on role/status/license changes. (Also covered by B-07/B-09/B-13.)

### D-08. Client-side RTDB read/write inventory — **Informational**

A static scan found **311 RTDB call sites across 22 JS/HTML files**:

| File | Call sites |
|---|---:|
| `admin.html` | 100 |
| `modules/utilities/useradmincontrolpanel.html` | 50 |
| `modules/reports/approvalmanagementsystem.html` | 34 |
| `assets/js/app.js` | 31 |
| `login.html` | 17 |
| `assets/js/api.js` | 15 |
| `modules/utilities/notification.html` | 10 |
| `modules/help/article.html` | 8 |
| `modules/utilities/profile.html` | 7 |
| `assets/js/auth.js` | 6 |
| `assets/js/accounting-engine.js` | 5 |
| `assets/js/approval-engine.js` | 5 |
| `assets/js/crud.js` | 5 |
| `assets/js/authz.js` | 3 |
| `modules/settings.html` | 3 |
| `modules/transactions/edit.html` | 3 |
| `assets/js/bulk-validate.js` | 2 |
| `modules/reports/reconcilation.html` | 2 |
| `modules/transactions/mgrtaskassignment.html` | 2 |
| `assets/js/paths.js` | 1 |
| `help/help-client.js` | 1 |
| `modules/dashboard.html` | 1 |

Sensitive classes reached from the browser include user directories/passwords, workspace trial/license records, transactions/masters, approvals/notifications/broadcasts, audit/session-like records, system email/OTP queues/logs, and help articles. With A1/B-01 unfixed, every one of these is effectively public.

---

## E. UI/UX glitches and errors

### E-01. Direct module links throw JavaScript errors and show blank titles — **Medium**

Runtime browser check, 2026-11-28:

- `modules/reports/gstr1.html:168,186,196` — `ReferenceError: API is not defined` when opened directly.
- `modules/reports/reconcilation.html:201` — `Error loading reconciliation data: ReferenceError: API is not defined` when opened directly.
- `modules/masters/bulk-upload.html:138` — `GET modules/masters/assets/js/bulk-validate.js` returns **404** when opened directly.
- All three direct module pages have an empty `<title>`.

These module fragments work when loaded inside `app.html` (verified: `window.API` is available and titles are set by the router), but bookmarks, crawlers, or shared direct links produce broken/untitled pages.

**Fix:** Either redirect bare module URLs to `app.html#/<route>`, or make each module self-sufficient by loading shared scripts and declaring a title. Better: block direct access with a clear message and canonical link to the app route.

### E-02. Stale document title on restricted routes — **Low**

Runtime check: navigating to `app.html#/reports/reconcilation` with an unauthorized role displays **"Access Restricted"** in the content, but `document.title` remains **"GSTR-1 Outward Supplies | UniTax Pro"** from the previous route.

**Fix:** Set a consistent title in the router's access-denied branch, e.g. `Access Restricted | UniTax Pro`.

### E-03. Runtime baseline — **Passed**

At 1000px viewport width, `index.html`, `landing.html`, `trial.html`, `login.html`, `app.html`, `admin.html`, `help/index.html`, `terms.html`, and `privacy.html` showed:
- no console errors,
- no failed requests,
- no broken images,
- no duplicate IDs,
- no horizontal overflow.

`app.html#/settings` and `app.html#/masters/bulk-upload` also rendered with no console errors, confirming the settings full-height scroll fix and the in-app module loading path.

### E-04. Missing favicon — **Low**

Runtime server log shows repeated `GET /favicon.ico → 404` on `index.html`, `landing.html`, and direct module pages. No `favicon.ico` or `<link rel="icon">` fallback is present for those routes (`help/index.html` correctly points to `../assets/img/logo.png`, but the main pages do not).

**Fix:** Add a real `favicon.ico` at the site root or add `<link rel="icon" href="assets/img/logo.png">` to every public page.

### E-05. Static UI/UX findings by area

Severity key for this section: **High** = blocks or badly degrades a primary task/layout; **Medium** = noticeable usability, accessibility, or consistency defect; **Low** = polish/maintainability issue. No UI-only Critical blockers were found.

#### Global app shell, router and shared CSS

- **U1 — Startup loader can disappear before the app is ready — High.** `app.html:82-109` uses `setTimeout(purgeLoader, 600)`; cleanup is in `app.js:379-392`. Users can see/interact with an empty or partially initialized shell on slow auth/module loads. **Fix:** hide `#app-loader` only in `App.Init()`’s `finally` path; render a persistent retry/error state on failure.
- **U2 — Global `body { overflow: hidden; }` can clip content — High.** `assets/css/style.css:1235`. At short viewport heights, large modals, long forms and nested scroll panes become unreachable. **Fix:** scope overflow to `.main-wrapper`/`.content-viewport`; allow `body { overflow: auto; }` on small screens and print.
- **U3 — Mobile navbar search CSS conflict — High.** `assets/css/style.css:844-854` hides `.search-box` below 768px, but `1361-1363` forces `display: flex !important`. At 320/375px the search input reappears and crowds the brand/toggle/profile, while `.dropdown:has(#notificationDropdown)` keeps notifications hidden. **Fix:** consolidate navbar visibility in one responsive block, remove the later `!important`, use an explicit `.notification-menu` class, and size search as `width: min(200px, 34vw)`.
- **U4 — Dynamic viewport height overwritten — Medium.** `assets/css/style.css:137-138` sets `100dvh` then `100vh`; the latter wins and mobile browser chrome can cover the footer/breadcrumb. **Fix:** put `vh` first, `dvh` second.
- **U5 — Invalid notification list markup — Medium.** `app.html:187-203` puts `<div id="notificationList">` directly inside `<ul>`; `app.js:1638-1643` injects another `<div>` into the `<ul>`. **Fix:** use `<li><div id="notificationList">…</div></li>` or move the scroll container outside the list.
- **U6 — Profile menu trigger is not keyboard-accessible — Medium.** `app.html:208` uses `<div role="button" data-bs-toggle="dropdown">` with no `tabindex`. **Fix:** use a real `<button type="button">`, or add `tabindex="0"` plus Enter/Space handling.
- **U7 — Error notification bar is not announced — Medium.** `app.html:418-426` has no `role`/`aria-live`; `App.UI.Notify()` updates text visually only. **Fix:** add `role="alert" aria-live="assertive" aria-atomic="true"` and focus the container for `danger`.
- **U8 — Validation feedback order is disruptive — Medium.** `assets/js/app.js:699-712` notifies/alerts before focusing the invalid field; native `alert()` blocks focus management. **Fix:** focus/scroll first, set `aria-invalid` and `aria-describedby`, then show a non-blocking banner. Remove the `alert()` fallback.
- **U9 — Route changes do not move focus or announce the new view — Medium.** `assets/js/router.js:454-545` replaces `viewport.innerHTML` and updates title/breadcrumbs only. **Fix:** give `#main-content` `tabindex="-1"`, set `aria-busy` during load, then focus it and announce `routeDef.title` via a polite live region.
- **U10 — Login redirect loses the intended destination — Medium.** `assets/js/router.js:392-398` redirects to `login.html` without a return URL, so deep links land on Dashboard. **Fix:** redirect to `login.html?next=#/<route>` and honor it after login.
- **U11 — Technical 404 copy is exposed — Low.** `assets/js/router.js:548-565` renders raw `Module file not found: … (HTTP 404)`. **Fix:** show a generic “page unavailable” message; log details to console only.
- **U12 — Dead top-breadcrumb update code — Low.** `assets/js/router.js:523-530` targets `topNavBreadcrumb`, which does not exist (`app.html` only has `bottomNavBreadcrumb` at 362-366). **Fix:** remove the block or add the intended element.
- **U13 — No skip links on major pages — Medium.** None in `index.html`, `login.html`, `trial.html`, `admin.html`, `app.html`, `help/index.html`, `privacy.html`, `terms.html`, `landing.html`. **Fix:** add a first-focusable `<a class="skip-link" href="#main-content">Skip to main content</a>` visible on focus.

#### Marketing pages

- **U14 — Index navigation disappears with no replacement — High.** `index.html:277-290,313-323`: `.nav-links` hidden below 991px and `.nav-actions .btn-ghost` hidden below 640px; there is no hamburger menu, so at 320/375px there is no header Sign in link. **Fix:** add an accessible offcanvas/mobile menu or a compact horizontally scrollable nav.
- **U15 — Sticky nav covers hash-link targets — Medium.** `index.html:109-111,314-319` has no `scroll-padding-top`/`scroll-margin-top`. **Fix:** add `html { scroll-padding-top: 76px; }` and apply to sections in `index.html` and `trial.html`.
- **U16 — Reveal animation leaves content invisible if JS fails — Medium.** `index.html:274-275` sets `.reveal { opacity: 0; }` and JS adds `.in` at `672-681`. **Fix:** default to visible; apply hidden state only under `html.js` set by an inline head script.
- **U17 — Missing intrinsic image dimensions — Medium.** `index.html:310,331,349,610`, `trial.html:116`, `login.html:156`, `help/index.html:41`, `admin.html:681`, `modules/utilities/aboutus.html:32`. **Fix:** add `width`/`height` or CSS `aspect-ratio`.
- **U18 — Trial header overflows at 320/375px — High.** `trial.html:29-40,119-122`: fixed 68px sticky nav with two large buttons; only a 900px grid rule at `107`. **Fix:** below 480px hide/compact labels, reduce padding, and allow `flex-wrap`.
- **U19 — Trial wizard steps are visual-only — Medium.** `trial.html:138-142,284-291` toggles classes only. **Fix:** add `role="tablist"`/`role="tab"`/`aria-controls`, set `aria-current="step"`, and focus the active panel heading.
- **U20 — Trial alerts go stale on back navigation — Medium.** `trial.html:169,207` calls `goTrialStep()` only; `showAlert/hideAlert()` at `270-277`. **Fix:** call `hideAlert()` inside `goTrialStep()` or store alerts per step.
- **U21 — Artificial waits slow trial activation — Medium.** `trial.html:481-484` has two `await wait(900)` calls (~1.8s) before the real request. **Fix:** remove them; show one `aria-busy` state tied to `UniTaxTrial.requestTrial()`.

#### Login

- **U22 — Authentication tabs lack ARIA tab semantics — Medium.** `login.html:172-177` has `role="tablist"` but buttons lack `role="tab"`, `aria-selected`, `aria-controls`; panels are not `role="tabpanel"`. **Fix:** complete the tab pattern with arrow-key handling.
- **U23 — Alerts may not be announced or focused — Medium.** `login.html:297-298,385-387` unhides alerts but does not focus them. **Fix:** add `aria-live="assertive"` to error and `aria-live="polite"` to info; focus after display.
- **U24 — Forgot-password fields have unassociated labels — Medium.** `login.html:286-291`: label and input are not linked by `for`/`id`. **Fix:** add `id="resetOtp"`/`id="resetPassword"` with matching `for`, or wrap inputs.
- **U25 — Timeout message is immediately hidden — Medium.** `login.html:1332-1335` calls `showError(...)` then `hideAlerts()`. **Fix:** call `hideAlerts()` before `showError()`, or skip cleanup when `timeout=1`.

#### Help Center

- **U26 — Server status is not a live region — Medium.** `help/index.html:63`; `help/help-client.js:121,236-237`. **Fix:** add `role="status" aria-live="polite" aria-atomic="true"` to `#helpStatus`.
- **U27 — Breadcrumbs lack list/current-page semantics — Medium.** `help/index.html:55,85-89`; `help-client.js:172-174`. **Fix:** use `<ol class="breadcrumb">` with `<li>` items and `aria-current="page"` on the final span.
- **U28 — Article route changes reset scroll without focus or announcement — Medium.** `help-client.js:149-200`. **Fix:** focus `#articleTitle` with `tabindex="-1"` and announce the title in a live region.
- **U29 — Copy-link button fails silently — Low.** `help-client.js:207-211` has an empty `.catch()`. **Fix:** show “Copied” in `#helpStatus`; on failure display the URL for manual copy.
- **U30 — Deep links depend entirely on server publication — Low.** `index.html:639-642` points to slugs in `help/articles-seed.json`; lookup/404 in `help-client.js:39-55,149-168`. **Fix:** keep a small fallback card with retry/support actions or verify publication in CI.
- **U31 — Article tables are not scroll-wrapped — Low.** `help/help.css:97` sets table width but no overflow container. **Fix:** wrap generated tables in `<div class="table-responsive">` or apply `display:block; overflow-x:auto`.

#### Admin console

- **U32 — Duplicate IDs — High.** `admin.html:810` and `1718` both use `statTotalWorkspaces`; `2150` and generated `3290` both use `btnPublishUpdateText`. `getElementById()` updates only the first, leaving stale values. **Fix:** use unique IDs or update the existing span via class/`textContent`.
- **U33 — JS-only tab navigation without ARIA/focus — Medium.** `admin.html:691-714,3137-3177` uses `href="javascript:void(0)"` and toggles `.d-none`/`.active`. **Fix:** use `<button role="tab" aria-selected aria-controls>`, panels with `role="tabpanel"`, arrow keys, and focus the active heading.
- **U34 — Icon-only buttons without accessible names — Medium.** `admin.html:1312,1333,1353,1614,1814` contain only `<i class="bi …">`. **Fix:** add specific `aria-label` values.
- **U35 — Fixed-width filters and tables — Medium.** `admin.html:910,914,961,1311,1331,1352,1613,1946,1950,1967-1972` use `width:190px/220px`, fixed `<col>` widths and wide tables. **Fix:** use `max-width:100%; min-width:0; flex:1 1 160px`, wrap tables in `.table-responsive`, stack filters below 576px.
- **U36 — Missing image dimensions — Low.** `admin.html:681`. **Fix:** add intrinsic dimensions or CSS `aspect-ratio`.

#### Approval management module

- **U37 — Wide fixed table columns — Medium.** `modules/reports/approvalmanagementsystem.html:1331-1339,1409-1415,1558-1563`; tables scroll horizontally even at 1024px inside the app shell. **Fix:** hide low-priority columns below 992px and keep Action/Status sticky-right inside `.table-responsive`.
- **U38 — Sticky action panel obscures content — Medium.** `approvalmanagementsystem.html:1205` (`#action-panel.aw-actionbar.sticky-bottom`), adjustment at `1033`. At 320/375px it wraps and covers audit trail/footer. **Fix:** add bottom padding to the scroll pane equal to panel height; make it `position: static` below 576px.
- **U39 — Wizard tabs have incomplete ARIA — Medium.** `approvalmanagementsystem.html:1449-1472,1480,1543`. **Fix:** add matching IDs, `aria-controls`, `aria-selected`, `aria-labelledby`, and focus the active panel heading.
- **U40 — Unassociated wizard field labels — Medium.** `approvalmanagementsystem.html:1484,1496,1517,1525`. **Fix:** add `for="reqCategory"`, `for="reqPriority"`, `for="reqProfitCenter"`, `for="reqNeededDate"`, etc.
- **U41 — Empty-state copy is CSS pseudo-content — Low.** `approvalmanagementsystem.html:934-935` uses `#fieldsContainer:empty::before`. **Fix:** render a real `<p class="text-muted">` element and toggle it in JS.
- **U42 — Icon-only header actions rely on `title` — Low.** `approvalmanagementsystem.html:1090-1095`. **Fix:** add `aria-label="Back to previous module"` and `aria-label="Print current document"`.

#### Forms, masters and transactions

- **U43 — Unassociated labels across high-density forms — High.** Counts: `admin.html` 86, `useradmincontrolpanel.html` 71, `purchase-inv.html` 60, `purchaseret-inv.html` 60, `salesret-inv.html` 60, `sales-inv.html` 57, `transactions/edit.html` 47, `project-cw.html` 25, `company-cw.html` 17, `profile.html` 17. Examples include `modules/transactions/sales-inv.html:74-81`, `purchase-inv.html:74-77`, `transactions/edit.html:32-33`, `useradmincontrolpanel.html:364-368`, `admin.html:1799-1804`. Label clicks do not focus inputs and accessible names are unreliable. **Fix:** generate an `id` from each control’s `name` and add matching `for`, or wrap controls in `<label>`; implement once in a shared form-renderer helper.
- **U44 — Bulk upload validation script path — High.** `modules/masters/bulk-upload.html:138` (same defect recorded at runtime in E-01). **Fix:** change to `<script src="../../assets/js/bulk-validate.js"></script>`.
- **U45 — About Us has broken relative assets and dead links — High.** `modules/utilities/aboutus.html:46` (`assets/img/founder.png` → `../../assets/img/founder.png`), `:201` (logo), `:181-193` (`href="#"`), `:70,73,170-172` (external links without `rel`). **Fix:** correct paths, replace `#` with real routes/actions, and add `rel="noopener noreferrer"`.
  - **DONE — page redesigned around the existing founder photo and blue theme.** `modules/utilities/aboutus.html` now uses root-relative `assets/img/founder.png` and `assets/img/logo.png`, real in-app routes, real privacy/terms pages, and `rel="noopener noreferrer"` on every external link. New matching styles are in `assets/css/modules.css`. Browser render check: both images load at natural size, no dead `#` links, no external link missing `noopener`, and no horizontal overflow.
- **U46 — Nested fixed-height panes in bulk upload — Medium.** `modules/masters/bulk-upload.html:45,101,126` uses `max-height:340px/300px/220px; overflow-y:auto`. **Fix:** use `max-height: min(340px, 45vh)` and stack panes below 576px.

#### Dark mode, branding and print

- **U47 — Dark mode is workspace-only and ignores OS preference — Medium.** Toggle only at `modules/settings.html:271,374-387,453-454`; state in `assets/js/app.js:970-979`; no `prefers-color-scheme` anywhere. **Fix:** add `@media (prefers-color-scheme: dark)` token defaults with a user override and apply across public/app pages.
- **U48 — Dark-mode switch has no programmatic label — Medium.** `modules/settings.html:265-272`. **Fix:** add `<label for="darkModeToggleset">Midnight Dark Mode</label>` or `aria-labelledby`.
- **U49 — Brand color conflict — Medium.** `assets/css/variables.css:7-8` defines `--brand-primary/#0052ea`; `assets/css/style.css:9-10` later redefines `--primary-color/--primary-dark: #4f46e5`; `app.html:48-50` loads variables first. Marketing/help/admin are blue while workspace controls are indigo. **Fix:** derive `--primary-color: var(--brand-primary)` in `style.css`.
- **U50 — Typography system is split — Medium.** Plus Jakarta Sans in `index.html:68`, `trial.html:25`, `login.html:30`, `admin.html:31`, `help/help.css:11`; Inter/JetBrains Mono in `app.html:45`, `style.css:6`, `variables.css:46-47`, `modules.css:24`, `print.css:11,14`. **Fix:** choose one primary brand font globally, or document `--font-brand` vs `--font-ui`.
- **U51 — `print.css` is orphaned but globally destructive if linked — Medium.** No HTML references `assets/css/print.css`; it contains global screen resets at `13-21,111-117,220-243,581-604` and conflicting `@page` blocks at `92-95,149-155,568-574,1031-1039`. **Fix:** delete/archive it, or scope rules under a unique class and keep one global `@page`.
- **U52 — Print margins conflict across stylesheets — Medium.** `style.css:1369-1373` uses `margin: 8mm`; `print.css` uses `15mm`, `10mm`, `0mm`; `modules.css` also has print resets. **Fix:** consolidate print rules in one stylesheet with one `@page`.

#### Responsive outcome summary

| Width | Observed outcome |
|---|---|
| 320px | Trial header overflows (U18); index has no nav/Sign in (U14); app search reappears and notifications hidden (U3); admin/approval filters and tables scroll heavily (U35/U37); bulk upload has nested scroll panes (U46). |
| 375px | Same as 320px, slightly more room but cramped sticky bars and fixed-width filters/tables. |
| 768px | Index nav hidden but Sign in visible; app switches to offcanvas sidebar but navbar crowded; help sidebar stacks; admin/approval tables still scroll. |
| 1024px | App desktop sidebar and index nav return; approval fixed widths still exceed content area; brand color/typography split most visible. |
| 1440px | Layouts mostly settle; remaining issues are loader timing (U1), theme inconsistency (U47/U49/U50), About assets (U45), sticky action panel (U38), and a11y semantics. |

#### Verified acceptable

- All 30 static hash-route references resolve against the 40 route keys in `assets/js/router.js`; no genuinely unknown routes were found.
- `index.html:639-642` deep-link slugs match seeded articles in `help/articles-seed.json`; failures are only due to server publication/unavailability (U30).
- `help/help.css:155-158` correctly hides header/sidebar/footer/actions for article printing.
- `landing.html` redirect (`meta refresh` + `location.replace()`) is functional.
- `app.html:360-366` provides a persistent bottom breadcrumb with `aria-current="page"`; only the dead top-breadcrumb code (U12) is an issue.

---

## F. Client-side injection and code-hygiene findings

### F-01. Unsanitized Firebase HTML rendered with `innerHTML` — **Critical**

`help/help-client.js:184`; `modules/help/article.html:421`; `modules/settings.html:651`

```js
body.innerHTML = a.htmlContent || '<p class="text-muted">No content is published for this guide yet.</p>';
contentEl.innerHTML = data.htmlContent || '<p class="text-muted">No content authored for this article.</p>';
```

With A1 unfixed, an attacker can write `<img src=x onerror=...>` into `HelpCenter/Articles/*/htmlContent` or the platform-updates node. Every visitor to the help article or settings/updates page executes attacker JavaScript in the app origin. `modules/settings.html:651` also interpolates `${u.narration}` without escaping.

**Fix:** Use `textContent` for plain text, or sanitize authored HTML with a maintained allowlist sanitizer (DOMPurify) at render time and server-side before storage. Restrict writes to `htmlContent`.

### F-02. Stored XSS in print engine via unescaped record fields and `doc.write()` — **Critical**

`assets/js/print-engine.js:658-672,773-778,2341`

`name`, `item.remarks`, `h.entity`, `h.billing_address`, and similar fields are interpolated directly into generated HTML, which is then passed to `doc.write()` in an iframe.

**Attack:** Store HTML/JS in a customer or invoice field in RTDB; when a user prints, injected script executes in the document context.

**Fix:** Escape every interpolated value (`Utils.EscapeHTML` exists) or build the print DOM with `textContent`. Render into a sandboxed iframe without `allow-same-origin`, or generate PDFs server-side. Never `doc.write()` untrusted strings.

### F-03. Stored XSS in approval workflow tables — **Critical**

`modules/reports/approvalmanagementsystem.html:2645-2670,2803-2841`

`req.title`, `req.details`, `req.id`, `req.formId`, and `req.transactionKey` are interpolated into HTML and inline `onclick` handlers. Escaping is inconsistent — some cells use `Utils.EscapeHTML()` (`2806-2810`) while others do not.

**Attack:** Write an approval request with a payload in `title`/`details`, or a single quote in an ID to break out of an inline handler; any user opening Approval Center executes it.

**Fix:** Apply `Utils.EscapeHTML()` to every value; remove inline handlers in favor of `addEventListener` with `data-*` attributes, or use a JS-context encoder for handler strings. Enforce a strict schema on writes.

### F-04. URL-derived `articleId` injected into `innerHTML` — **High**

`modules/help/article.html:237-240,398`

`decodeURIComponent(id)` is inserted into an error message with `innerHTML`, so `#/help/article?id=<img src=x onerror=...>` executes when no article matches.

**Fix:** Escape with `Utils.EscapeHTML()` or use `textContent`; validate IDs against a strict allowlist.

### F-05. Inline JavaScript string injection via keys and fields — **High**

`modules/help/article.html:481`; `assets/js/accounting-engine.js:579-589`; `admin.html:3372,5249-5252`; `help/help-client.js:190`

Examples include `onclick="window.navigateToArticle('${targetKey}')"` and `onclick="UniTaxDrilldown.OpenTransaction('${rec.formType}', '${rec.key}')"`. RTDB keys can contain quotes. In `help-client.js:190`, HTML entity escaping does not protect a JavaScript string context because the HTML parser decodes entities before JS parsing.

**Fix:** Remove inline `onclick` handlers; bind listeners in JS and pass identifiers through `data-*` attributes. If unavoidable, use a JS-context encoder (escape `\`, quotes, newlines, `</script>`).

### F-06. Unsafe `window.open` from RTDB-controlled promotion links — **High**

`assets/js/app.js:1155,1416,1439-1442`

```js
if (link && link.startsWith('http')) {
  window.open(link, '_blank');
}
```

A promotion/broadcast record written through open RTDB can point to any external origin; `startsWith('http')` is not an allowlist, and `noopener` is missing.

**Fix:** Parse with `new URL()` and allow only `https:` to approved hosts; use `window.open(url, '_blank', 'noopener,noreferrer')`.

### F-07. Unsafe `href` writes from Firebase data — **High**

`modules/settings.html:653`; `admin.html:3354,5242`

`escapeHTML()` prevents attribute breakout but not `javascript:` schemes; `settings.html:653` has neither escaping nor scheme validation. Links use `target="_blank"` without `rel`.

**Fix:** Parse with `new URL(value, location.origin)`, allow only `https:` or internal relative paths, and add `rel="noopener noreferrer"`.

### F-08. Internal error messages rendered into `innerHTML` — **Medium**

`modules/help/article.html:433`; `modules/utilities/useradmincontrolpanel.html:3216`; `modules/masters/ledger-list.html:321`; `modules/reports/gstr1.html:401,894`

Raw `e.message` / `err.message` strings are shown in the DOM. They can leak internal paths/query details and may become XSS sinks if attacker-controlled values appear in the message.

**Fix:** Show generic messages via `textContent`; log details server-side only. Escape if technical messages must be shown to admins.

### F-09. `target="_blank"` without `rel="noopener noreferrer"` — **Medium**

`admin.html:3354,5242,5666`; `modules/settings.html:653`; `modules/admin.html:17`; `modules/utilities/aboutus.html:70,73,170-172`; `modules/utilities/notification.html:154`

**Fix:** Add `rel="noopener noreferrer"` to every `_blank` anchor.

### F-10. Debug/error logging exposes internals — **Low**

`assets/js/app.js:401-408,499`; `assets/js/router.js:499`; `assets/js/api.js:1649-1672`; `login.html:776-779,819-822,1230-1232`

`window.onerror` logs full error objects and paths; API fallbacks log internal path names.

**Fix:** Strip verbose logging in production; log sanitized event IDs server-side.

### F-11. Trial email retained in `localStorage` — **Low**

`trial.html:357,415,489`

**Fix:** Avoid storing PII in `localStorage`; keep trial state server-side and tie it to a signed session.

### F-12. Duplicate auth/authz root causes — **Informational**

The client audit independently confirmed the public RTDB rules (A1/B-01), hardcoded master credentials and 2FA flag (B-03), unsigned/degraded authorization snapshot (B-02/B-13), static-salt password hashing (B-05), and hash-controlled router script re-execution (B-06). These are recorded once in sections A/B/D; they remain required fixes.

### Positive controls observed

No `eval()`, `new Function()`, or string-timer execution was found. No direct open redirect beyond F-06 was found. `URL.createObjectURL()` for CSV download is safe. `login.html` uses `innerText` for `showError`/`showInfo`, so the `reason` query parameter is not an XSS sink. `index.html` and `trial.html` are largely static.

---

## G. Prioritized remediation order

1. Lock down RTDB rules (A1/B-01) and stop trusting client-supplied role/trial/license values.
2. Remove hardcoded credentials/PIN/gateway token and rotate exposed secrets (B-03, B-12, M-01).
3. Authenticate every Apps Script action; stop treating `appKey`/Web App URL as authorization (A2, M-02, M-03, M-09).
4. Make OTP server-only, salted/HMACed, POST-only, quota-counted, and bound to a server-issued session (B-04, B-11, M-04, M-05, M-06).
5. Replace unsigned session/permission caches and client-only route guards with server-verified tokens (B-02, B-06, B-08, B-09, F-12).
6. Enforce trial/license and suspension server-side with fail-closed behavior (B-07, B-09, D-05, D-07).
7. Derive tenant identity from authenticated membership, not localStorage; unify the path-mapping layer and migrate legacy paths (D-01, D-02).
8. Make audit logs server-written and append-only; add missing indexes and bounded queries (D-03, D-04).
9. Sanitize or avoid all stored-HTML `innerHTML` sinks: help content, print engine, approval tables, article IDs, and inline handlers (F-01 through F-05).
10. Validate URL schemes/hosts and secure all `_blank` links and `window.open` calls (F-06, F-07, F-09).
11. Validate/sanitize mail headers, URLs, HTML previews, and CSV exports (M-08, M-13).
12. Patch/remove vulnerable dependencies (A4), add SRI (A5), and add CSP/security headers (A6).
13. Fix UI defects E-01/E-02/E-04 and the High-impact static items in E-05: loader timing (U1), global overflow (U2), mobile navbar conflict (U3), missing mobile nav (U14), trial header overflow (U18), duplicate admin IDs (U32), unassociated form labels (U43), and broken About Us paths/links (U45).
14. Strip verbose production logging and avoid PII in localStorage (F-10, F-11).
15. Add CI security checks and re-test (A7).
