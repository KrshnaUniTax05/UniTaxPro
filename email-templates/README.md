# UniTax Pro — Professional Email System

One consistent, formal business-letter design for every transactional, account, security, lifecycle, and promotional email. Templates live in Google Sheets, are rendered by Google Apps Script, and are delivered with `MailApp` / `GmailApp` — no paid email provider.

## Files

| File | Use |
|---|---|
| `UniTax_Email_Templates.no-logo.csv` | **Import this into Google Sheets** (34 templates, no in-body logo). |
| `templates.json` | Template metadata, `requiredKeys`, and backup source. |
| `mail-gateway-api.gs` | **The ONLY Apps Script file to paste.** Renders, sends, generates/verifies OTP, processes the queue, checks license milestones, trial reminders and automation rules. |
| `webapp-mail-client.js` | Browser handler: `window.UnitaxMail`. Queues events, calls OTP/preview, tracks campaigns. |
| `generate-templates.js` | Regenerates the CSV + JSON. Run `node email-templates/generate-templates.js`. |

## Design rules

- Formal letter structure: `Dear {{userName}},` -> body -> `Sincerely,` / `The UniTax Pro Team`.
- ASCII-only content: no curly quotes, em dashes, bullets, emoji, or copyright sign. This prevents `Â` mojibake after CSV import.
- **No date badge.** Context badges show only Location, IP, and Device / Browser.
- Sender name: `UniTax Pro` for system / account / security / lifecycle / personal mail; `UniTax Pro Notifications` for promotional mail.
- Promotional templates contain a visible **Unsubscribe** button plus a `List-Unsubscribe` header. Promotional sends use `GmailApp` with a `MailApp` fallback; everything else stays on `MailApp`.

---

## 1. Google Sheet

1. Open your existing template Sheet.
2. File -> Import -> Upload -> select `UniTax_Email_Templates.csv`.
3. Choose **Replace spreadsheet**. Keep the tab named `Sheet1` (hardcoded in the script).
4. Re-import whenever you regenerate the CSV. **This build has 27 templates** (was 23).

Headers:

```text
templateId | category | sender | subject | htmlBody | textBody | requiredKeys | active | updatedAt | description
```

Set `active = FALSE` to disable a template without deleting it.

---

## 2. Apps Script deployment

1. Create a new Apps Script project (or clear the old one).
2. Paste **only** `mail-gateway-api.gs`.
3. Run `authorizeGateway()` from the editor and **accept the OAuth prompt**. It must report `urlFetch: ok` and `mailApp: ok`. This grants the `script.external_request` scope. Without it, `send_urgent` fails with `You do not have permission to call UrlFetchApp.fetch`.
4. Run `diagnoseConfig()` to confirm the Sheet ID / tab.
5. Run `installUnitaxTriggers()` once. It installs:
   - `processEmailQueue()` — every 1 minute
   - `checkLicenseExpiry()` — daily at 06:00
   - `checkTrialExpiry()` — daily at 07:00 (7/3/today trial reminders)
   - `processAutomationRules()` — daily at 08:00 (conditional campaigns)
6. Deploy -> Manage deployments -> **edit -> New version** so your existing URL stays the same. Set **Execute as: Me** and **Who has access: Anyone**.
7. Confirm `?action=health` reports `2026-11-28-id-token-auth-v22` before touching Firebase rules.
8. Use the `/exec` URL as `UnitaxMail.endpoint` in `webapp-mail-client.js` (already set to the current deployment).

The priority mail path is now best-effort on Firebase: if `UrlFetchApp` is unauthorized, unavailable, or a query is un-indexed, the email is still sent through MailApp and the browser Console still shows the full request/result trace. Only Firebase-side verification, dedupe and status logs are skipped in that case.

### Promotional email with pasted HTML code

The Admin Email Center compose form is now a pure HTML composer. There is no template selector and no **Dynamic Template Values** form:

1. Choose **Send as** — `Promotional` uses `UniTax Pro Notifications`; `Personal message` uses `UniTax Pro`. This only picks the sender identity; it does not load a stored template body.
2. Fill **Campaign Title** and **Subject**. Both the HTML body and subject are required.
3. Paste the complete HTML email into **Email HTML Code**. This is the entire message; no system email formatting is applied.
4. Supply token values in **Token values JSON**, for example `{"userName":"Owner","actionUrl":"https://...","headline":"New release"}`. Any `{{token}}` in the pasted HTML is replaced. Built-in tokens such as `{{userName}}`, `{{userEmail}}`, `{{appName}}`, `{{supportEmail}}`, `{{year}}`, `{{loginUrl}}`, `{{actionUrl}}` and `{{unsubscribeUrl}}` are always available. Missing values render as empty.
5. Click **Preview Rendered Email** — the preview shows the pasted HTML with tokens filled and the entered subject.
6. Click **Queue Campaign**. The pasted HTML is carried in the queue job and sent by the gateway. Large bodies use a plain-text POST so browser URL limits do not truncate them.

For compatibility with older deployed gateways, client v25 sends `promotion_release` (marketing sender) or `custom_message` (personal sender) as metadata-only IDs. Those real Sheet rows supply only sender identity; the pasted HTML is always used as the body. Gateway v17 additionally supports `promotion_html` as a metadata-only ID, so it is not required for pasted HTML sends.

### Why a queued campaign does not send (and how to fix it)

`System/EmailQueue` is drained **only** by the Apps Script trigger `processEmailQueue`, which runs every 1 minute. A healthy `?action=health` response does **not** mean the trigger exists. On every new Apps Script project or deployment you must:

1. Open the Apps Script editor.
2. Run `authorizeGateway()` once and accept the OAuth prompt.
3. Run `installUnitaxTriggers()` once. Confirm under **Triggers** that `processEmailQueue` (every 1 minute), `checkLicenseExpiry` (daily 06:00), `checkTrialExpiry` (daily 07:00) and `processAutomationRules` (daily 08:00) are present.
4. Deploy → Manage deployments → New version, then hard-refresh the admin page.

If a job stays in the queue:

- Open **Email Center → Mail Queue**. The **Audience** cell now lists the actual recipient emails stored in the job, so you can confirm the right recipients are queued.
- Click **Process Now** while signed in. This calls `action=process_queue_now` with a verified Firebase ID token and drains one job immediately. It is rate-limited to one call per 5 seconds and cannot create jobs or inject recipients.
- `action=queue_status` is read-only and returns the queued jobs with recipients, attempts and errors for diagnosis.
- Check the **Email Delivery Log** table. Each individual recipient is logged there with `status: sent` or `status: failed`.
- If the result says `daily-cap-reached`, the 90-mail daily guard stopped processing. Wait for the next IST day or raise `CONFIG.dailyCap`.
- If the job shows `skipped` with `No recipients matched`, it is an older job that stored only an audience label. Click **Retry**: the browser now re-resolves the audience and writes the explicit email list into the fresh queue job.
- Skipped jobs are **not hidden** by the Email Center; they stay in the table with a **Retry** button. Retrying creates a fresh `queued` job with `attempts: 0`, so an old campaign can be recovered without re-typing it. Only `sent` jobs are cleared from the table.
- `Process Now` reports `Queued jobs found`. A result of `0 job(s)` means the jobs are no longer `queued` — look for them as `skipped`/`failed` and use **Retry**, or queue a new campaign.
- **Count Matching Recipients** and **Queue Campaign** now use the same browser-side resolver. It reads `/Users`, `/Utilities/Users`, `/Utilities/PlatformMaster/Admins` and workspace members under `/Workspaces/{id}/Members`, merges duplicates, and preserves administrator roles. The matched emails are materialized into the queue job, so delivery no longer depends on the gateway resolving the audience again. This fixes the case where the count showed the right people but the gateway skipped the job with `No recipients matched`.
- Gateway v16 still includes the same resolver plus `audiencePaths: true` in `?action=health`; deploying it is recommended, but it is no longer a hard requirement for group campaigns because the browser supplies the recipient list.

The processor now uses best-effort Firebase reads for quota stats and counters (`sentTodaySafe()` / `bumpSentSafe()`), so a missing `EmailStats` node cannot silently stop delivery. The indexed queue query still falls back to a full scan when `.indexOn: "status"` is not published.

> Do not publish the Firebase `.indexOn` rule while the old gateway is still live. Its 1-minute trigger would finally read and send stale system/security jobs left in `System/EmailQueue`. Clear that old queue node first or deploy v10 first; v10 skips stale system/security jobs instead of sending them.

### Browser console tracing

Every mail request is printed in the browser DevTools Console with a `[UniTax Mail]` prefix:

```text
[UniTax Mail] BOOT
[UniTax Mail] REQUEST ->        { action, templateId, event, to, recipients, purpose }
[UniTax Mail] RESPONSE <-      { status, sent, queued, queueKey, campaignId }
[UniTax Mail] GATEWAY ERROR <- { message }
[UniTax Mail] PRIORITY PREPARE / RESULT / FAILED
[UniTax Mail] QUEUE WRITE / KEY / WRITE FAILED
[UniTax Mail] OTP SEND / OTP VERIFY
[UniTax Mail Hook] user_status_changed / workspace_status_changed / license_changed / account_deleted / ...
```

Hook lines are printed by `admin.html` and `login.html` before a mail helper is called. They show the exact recipient email and `willSend`, so a skipped action is distinguishable from a gateway failure.

One-click delivery test from the browser Console (recipient must be a registered user):

```js
UnitaxMail.selfTest('registered-user@example.com').then(console.log)
```

OTP codes, gateway tokens, and full URLs are never logged. Disable with `UnitaxMail.setDebug(false)`.

Apps Script also writes matching lines to **Executions**: `UniTax mail request`, `UniTax mail error`, `Priority send`, and `Queue send`.

### Failed mail and Admin tables

The Email Center places Campaign History and Mail Queue side by side below the compose form, with Email Delivery Log underneath. Each table has its own search box and 50 rows per page.

A failed delivery keeps status `failed` and shows a **Retry** button. There is no automatic retry on page load and no silent change back to `queued`. Clicking **Retry** resends only that record. On success its status becomes `log` and the delivery appears in Email Delivery Log with a `log` badge.

Rows marked `sent` or `skipped` by the gateway disappear from Mail Queue and Campaign History on the next refresh because their status log is already in Email Delivery Log. Failed, partial, queued, scheduled and processing rows stay visible.

### If lifecycle emails do not arrive

System, security, account, license and alert emails are **high priority**. They are sent immediately and never queued.

After a suspend / reactivate / delete action, check Firebase:

```text
System/EmailLogs    -> immediate "sent" record with priority: "high"
System/EmailQueue   -> NO new record for this action
```

- No `System/EmailLogs` record: the browser is still running an old `admin.html` or `webapp-mail-client.js`. Upload both and hard-refresh.
- Log status is `failed`: check the `error` field and the Gmail quota.
- Log is `sent` but no email arrives: check spam and the sending account's Gmail profile.

Promotional campaigns are the only jobs that use `System/EmailQueue`. Those jobs are processed one at a time and their status is marked `sent` / `partial` / `failed`.

### Confirm the correct code is deployed

Open this URL (no token needed):

```text
https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec?action=health
```

Expected response contains:

```text
"version": "mail-gateway-api.gs|2026-11-28-session-only-auth-v24"
```

If it reports an older version (for example `2026-11-27-queue-fix-v14`) or a deprecated-gateway message, the Web App is still running the old script. Replace the script code with `mail-gateway-api.gs` and create a **New version** in Deploy -> Manage deployments. The old `?mode=send` OTP format is still accepted by the new script so cached pages do not break, but the new client already uses `otp_send` / `otp_verify`.

Script Properties:

| Property | Required for locked RTDB rules | Default in code |
|---|---|---|
| `FIREBASE_SECRET` | **Yes** | empty (gateway cannot write when rules are locked) |
| `FIREBASE_SERVICE_ACCOUNT_EMAIL` | **Yes** for sign-in | empty (signed Firebase sessions cannot be minted) |
| `FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY` | **Yes** for sign-in | empty (PEM private key from the service account JSON) |
| `FIREBASE_API_KEY` | **Yes** for protected actions | empty (ID tokens cannot be verified) |
| `UNITAX_SESSION_DAYS` | No | `7` (clamped to 1-30) |
| `FIREBASE_DB_URL` | **Yes** | empty (set to your Firebase RTDB URL in Script Properties) |
| `UNSUB_ONE_CLICK` | No | unset (do not advertise one-click POST unless you have a real endpoint) |

There is no shared gateway token. Every protected web action requires a verified Firebase ID token whose `sessionId` matches an active server-issued session. Time-driven jobs call Apps Script functions directly and never use a web token. `runA1Setup()` deletes the retired `MAIL_GATEWAY_TOKEN` property if an older setup wrote it, and the health response now reports `webTokenAccepted: false`.

Before deploying `database.rules.json`, confirm the health response reports `firebaseSecretConfigured: true`, `sessionTokensConfigured: true` and `idTokenVerificationConfigured: true`. Firebase Auth must be enabled for the project. The `FIREBASE_API_KEY` used by Apps Script must not be HTTP-referrer restricted; the browser uses the normal public Firebase config key. Do not paste the service-account private key, ID token, or OTP into client code, HTML, email templates, or logs.

The deployment URL is routing metadata, not a secret. It is supplied only by `assets/js/mail-config.js`; do not paste it into README, PROJECT_ANALYSIS or other public docs. Protected actions require a short-lived Firebase ID token plus the active session written by the gateway, so a copied URL cannot authorize mail, queue or automation calls.

Deployment order is important: publish all client files first (`mail-config.js`, `server-session.js`, `webapp-mail-client.js`, `trial-service.js`, signed-in `login.html`, `app.html` and `admin.html`), then paste and deploy gateway v22, then publish `database.rules.json`. Publishing the rules before the gateway or clients are live will lock the app out.

Quota guard: the queue processor stops at 90 sends/day (Gmail `MailApp` free allowance is about 100/day), leaving the rest queued for the next day.

### Sender avatar / DP

The avatar shown next to emails in Gmail is controlled by the sending Google account, not by Apps Script or the email HTML. To replace a personal DP with your app DP:

1. Sign in to `prounitax@gmail.com`.
2. Open `myaccount.google.com` -> **Personal info** -> **Profile picture**.
3. Upload the UniTax Pro app DP.
4. Wait a few hours for Gmail clients to refresh the cached avatar.

For the cleanest branding, use a dedicated Google Workspace user with the UniTax Pro DP and set `transactionalFrom` / `marketingFrom` in `mail-gateway-api.gs` to that address. A verified Gmail "Send mail as" alias changes the From name/address, but Gmail can still show the underlying account's profile photo.

---

## 3. Who sends what (important)

### Fully automatic — never composed by an admin

| Event | Template |
|---|---|
| Login / signup / forgot / resend / master 2FA OTP | `otp_login`, `otp_signup`, `forgot_password`, `otp_resend`, `otp_master_2fa` |
| Account created / deleted / suspended / reactivated | `account_created`, `account_deleted`, `account_suspended`, `account_reactivated` |
| Password changed / suspicious login | `password_changed`, `suspicious_login_attempt` |
| Security update / alert / overview | `security_update`, `security_alert`, `account_security` |
| License purchased / renewed / revoked | `workspace_licensed`, `license_renewed`, `workspace_license_revoked` |
| License 7-day / 3-day / today / expired | `license_expiring_7day`, `license_expiring_3day`, `license_expiring_today`, `license_expired`, `license_expiring` |
| Premium trial activated / ended | `trial_granted`, `trial_revoked` |
| Failed system check fallback | `system_alert` |

Activity-driven system emails (OTP, account, security, license, expiry) are generated automatically and sent immediately through `action=send_urgent`. They are **not** composed or queued from the admin activity screens.

The admin **Email Center** queues only:

- promotional / announcement campaigns
- `custom_message` personal messages

System broadcasts from the **System Broadcasts** tab remain in-app only.

### Admin-composable — only these two kinds

| Category | Templates |
|---|---|
| Promotional | `promotion_release`, `system_maintenance`, `broadcast_announcement` |
| Personal message | `custom_message` |

The **Email Center** loads only these categories from `templates.json`. Promotions created in the Promotions tab are also delivered through `UnitaxMail.promotion`.

OTP is generated and verified **server-side** in Apps Script (SHA-256 hash stored in `System/OtpRequests`, 10-minute expiry, 45-second resend cooldown, 5 attempt limit). Nothing OTP-related trusts the browser.

All browser writes go to `System/EmailQueue` — **the Apps Script token is never exposed in client code**. If Firebase is unreachable, jobs are cached in `localStorage` (`unitax_mail_outbox_v1`) and retried on the next page load.

---

## 4. License activation and expiry

### Admin activation flow

Admin console -> **Paid & Multi-User Licensed Workspaces** -> **Grant Multi-User**.

A modal asks for the period:

- 1 month (30 days)
- 3 months (90 days)
- 6 months (180 days)
- 1 year (365 days, default)
- Custom — enter number of days

On activation the following are written to both `Users/<ownerId>` and
`Users/<ownerId>/workspace/WorkspaceSettings`:

```text
multiUserLicensed: true
workspacePlan: "multi_user"
multiUserQuota: 25
role: "administrator"              (top-level owner record only)
masterControl: "administration"    (top-level owner record only)
licenseValidUntil: <epoch ms>
licenseValidityDays: <number>
periodLabel: "1 year" / "45 days (custom)"
licenseAutoRevoked: false
```

The workspace table shows the expiry date and a color-coded days-remaining badge. The activation email includes the selected period and expiry date.

### Automatic reminder schedule

`checkLicenseExpiry()` runs daily at 06:00 IST and computes the difference in **IST calendar days** (so an expiry at any time on the same date is handled correctly).

| Days remaining | Template | Action |
|---|---|---|
| 7 | `license_expiring_7day` | One first reminder |
| 3 | `license_expiring_3day` | One second reminder |
| 0 (expiry date) | `license_expiring_today` | Final reminder |
| < 0 | `license_expired` | Expiry notice + automatic downgrade |
| 1-6 but not 3/0 (missed trigger) | `license_expiring` | Catch-up reminder |

Rules:

- One email job per **workspace**, sent to the owner and all workspace members (max 25 recipients, deduplicated by email).
- Idempotency key: `license|<workspaceId>|<milestone>|<yyyy-MM-dd>`. A second manual run on the same day will not duplicate the email.
- At expiry the owner is downgraded once to `standard_user` / `masterControl: "operations"` / `multiUserLicensed: false` / `multiUserQuota: 1`, with `licenseAutoRevoked: true` so it happens only once.
- To restore access, grant a new license period; this clears `licenseAutoRevoked` and starts a fresh reminder cycle.

Manual triggers are internal only. Run `checkLicenseExpiry()` or `processEmailQueue()` from the Apps Script editor, or let the installed time triggers call them. There is no token-bearing web URL; a request containing `token`, `gatewayToken`, `mailGatewayToken`, or `mail_gateway_token` is rejected.

### Trial lifecycle (Firebase RTDB only)

`index.html` has one quiet link to `trial.html`. Trial checks, consent, activation dates and expiry live only in `Workspaces/{workspaceId}/Settings/trial`. Apps Script does not grant, check or revoke trials.

1. Signup or admin creation writes a `not_started` trial object with the owner email.
2. `UniTaxTrial.checkTrialEligibility()` reads the workspace trial object and shows first-time or already-used status in the page.
3. `UniTaxTrial.requestTrial()` writes dates and consent inside the trial object, grants premium access in workspace settings and sends the `trial_granted` email.
4. `UniTaxTrial.licenseStatus()` runs on sign-in and app boot, then downgrades expired trials to standard access and sends the `trial_revoked` email once per account.
5. Purchased licenses are permanent and block trial.
6. Both trial emails are automatic priority mail, have built-in gateway templates, and are deduplicated by email plus trial dates.

Manual check:

```text
Firebase: Workspaces/{workspaceId}/Settings/trial
Apps Script health: ?action=health
```

---

## 5. Admin Email Center

Admin console -> **Platform Communications -> Email Center**.

- Template list is restricted to promotional + `custom_message`.
- Recipients: individual addresses, audience group, or conditions (license, status, role, days-to-expiry, workspace, user).
- Preview the fully rendered HTML before queueing.
- Count matching recipients before sending.
- Optional subject override, reply-to, and scheduled send time.
- Campaign history, queue status, attempts, and errors are visible in the same tab.

For `custom_message`, fill `messageTitle` and `messageBody`. `actionRequired` and `detailsUrl` default automatically. The recipient may reply to the message.

---

## 6. Template IDs (27)

### Automatic

`otp_login`, `otp_signup`, `otp_resend`, `otp_master_2fa`, `account_created`, `account_deleted`, `account_suspended`, `account_reactivated`, `forgot_password`, `password_reset`, `password_changed`, `security_update`, `security_alert`, `suspicious_login_attempt`, `account_security`, `workspace_licensed`, `license_renewed`, `workspace_license_revoked`, `license_expiring`, `license_expiring_7day`, `license_expiring_3day`, `license_expiring_today`, `license_expired`, `trial_granted`, `trial_revoked`, `system_alert`

### Admin-composable

`promotion_release`, `system_maintenance`, `broadcast_announcement`, `custom_message`

---

## 7. Dynamic keys

Injected automatically: `appName`, `supportEmail`, `year`, `loginUrl`, `actionUrl`, `unsubscribeUrl`.

- `actionUrl` is the single placeholder destination behind every scenario action button. It currently opens the sign-in page; set it per event when final links are ready.
- `unsubscribeUrl` powers the promotional unsubscribe button.

Context badges (account/security/license templates): `ipAddress`, `approxLocation`, `device`, `browser`. When no trusted context is available the gateway removes the entire badge block instead of printing `Not available`. The plain-text alternative uses `{{contextLine}}`, which is blank in that case.

Per-template keys are stored in `requiredKeys` and in `templates.json`. Add `&strict=1` to an API call to fail when a required key is missing.

Newline-friendly keys: `featureList`, `announcementMessage`, `updateMessage`, `reason`, `impactMessage`, `actionRequired`, `securitySummary`, `alertMessage`, `updateTitle`, `messageBody`, `announcementDetails`.

---

## 8. API actions

Base URL: `https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec`

| Action | Auth | Purpose |
|---|---|---|
| `otp_send` | `appKey` | Generate + email a server-side OTP |
| `otp_verify` | `appKey` | Verify OTP server-side and issue a signed session |
| `login_check`, `account_exists`, `master_login_check` | `appKey` | Verify existing credentials before OTP |
| `signup_create`, `password_reset` | OTP proof ID | Finish a verified signup/reset server-side |
| `trial_status`, `trial_activate`, `license_status` | `appKey` | Server-authoritative trial/license lookup |
| `preview`, `send_urgent`, `queue_status`, `process_queue_now`, automation runs | Firebase ID token + active session, or Script-Property token | Admin/priority actions |
| `send`, `test_send`, `enqueue`, `process_queue`, `check_licenses` | Script-Property token (server-to-server) | Direct/cron mail actions |

Example OTP send (no secret in browser):

```text
?action=otp_send&appKey=unitax-web-v5&templateId=otp_login&email=user@example.com&purpose=login&name=User&ipAddress=103.24.5.9&approxLocation=New+Delhi,+India&device=Desktop&browser=Chrome
```

Example preview:

```text
?action=preview&appKey=unitax-web-v5&templateId=custom_message&userName=Test+User&messageTitle=Hello&messageBody=This+is+a+personal+message.
```

The browser client adds the Firebase ID token automatically to protected calls and sends them as a POST body. Never paste an ID token or OTP into a URL, screenshot, console log or documentation.

---

## 9. Operational rules

- Do not accept shared tokens. Protected actions require a verified Firebase ID token plus an active server session.
- Promotional templates include unsubscribe; transactional/security/personal templates intentionally do not.
- `{{messageBody}}`, `{{featureList}}`, `{{announcementMessage}}` etc. are HTML-escaped and newlines become `<br>`. Do not pass raw HTML.
- IP + location are approximate, derived from `https://ipwho.is/` public-IP lookup. No browser geolocation permission or click is used. Lookup failure never blocks OTP.
- Gmail may only show its native unsubscribe button for authenticated bulk senders; the in-body button always appears.
