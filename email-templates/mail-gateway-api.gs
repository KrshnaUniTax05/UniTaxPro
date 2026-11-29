/**
 * UniTax Pro - CANONICAL Google Apps Script mail gateway
 * ======================================================
 * Paste ONLY this file into the Apps Script project. The older
 * legacy gateway has been removed from this repository.
 *
 * What it does
 *  - Reads 34 templates from Google Sheet tab "Sheet1" (built-in fallbacks included).
 *  - Replaces {{tokens}} with escaped dynamic values.
 *  - Sends system / account / security mail with MailApp as "UniTax Pro".
 *  - Sends promotional mail with GmailApp as "UniTax Pro Notifications" and
 *    a List-Unsubscribe header for Gmail's native unsubscribe button.
 *  - Generates and verifies OTP server-side (login, signup, forgot, master 2FA).
 *  - Processes Firebase System/EmailQueue (lifecycle events + admin campaigns).
 *  - Enforces per-send idempotency, attempt limits, a daily quota guard and
 *    structured logs in System/EmailLogs / System/EmailCampaigns.
 *  - Checks expiring licenses daily and queues renewal / expiry notices.
 *
 * Sheet columns:
 *   templateId, category, sender, subject, htmlBody, textBody,
 *   requiredKeys, active, updatedAt, description
 *
 * Script Properties (required for locked RTDB rules and signed sessions):
 *   FIREBASE_SECRET, FIREBASE_API_KEY, FIREBASE_SERVICE_ACCOUNT_EMAIL,
 *   FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY, OTP_SECRET, UNSUB_ONE_CLICK
 * There is no shared gateway token: protected web actions require a verified
 * Firebase ID token plus an active server session.
 *
 * Run once from the editor: installUnitaxTriggers()
 * Deploy: Web app, Execute as Me, Access Anyone.
 */

/* ------------------------------------------------------------------ *
 * 1. CONFIG
 * ------------------------------------------------------------------ */

var HARDCODED_SHEET_ID = '1W_gdvBtS8oeQBvMvboMrq10Xa932O5K6I96o8o5n50E';
var CONFIG = (function () {
  var p = PropertiesService.getScriptProperties();
  return {
    sheetId: HARDCODED_SHEET_ID || p.getProperty('EMAIL_TEMPLATE_SHEET_ID'),
    sheetName: 'Sheet1',
    appKey: 'unitax-web-v5',
    dbUrl: String(p.getProperty('FIREBASE_DB_URL') || '').replace(/\/$/, ''),
    dbSecret: p.getProperty('FIREBASE_SECRET') || '',
    serviceAccountEmail: p.getProperty('FIREBASE_SERVICE_ACCOUNT_EMAIL') || '',
    serviceAccountKey: p.getProperty('FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY') || '',
    // Used only by Apps Script to verify the Firebase ID token minted after a
    // successful password + OTP login. This key must not be referrer-restricted.
    firebaseApiKey: p.getProperty('FIREBASE_API_KEY') || p.getProperty('FIREBASE_WEB_API_KEY') || '',
    sessionDays: Math.max(1, Math.min(30, Number(p.getProperty('UNITAX_SESSION_DAYS') || '7'))),
    appName: 'UniTax Pro',
    supportEmail: 'prounitax@gmail.com',
    loginUrl: 'https://krshnaunitax05.github.io/UniTaxPro/login.html',
    adminUrl: 'https://krshnaunitax05.github.io/UniTaxPro/admin.html',
    transactionalFrom: 'prounitax@gmail.com',
    marketingFrom: 'prounitax@gmail.com',
    otpSecret: p.getProperty('OTP_SECRET') || '',
    otpMinutes: 5,
    otpMaxAttempts: 5,
    otpCooldownMs: 45000,
    otpResendCooldownMs: 15000,
    maxAttempts: 3,
    dailyCap: 90
  };
})();

/* ------------------------------------------------------------------ *
 * 1b. ONE-TIME A1 SETUP FROM THE APPS SCRIPT EDITOR
 * ------------------------------------------------------------------ *
 * Fill in the values below, run runA1Setup() once, then reload the editor
 * and create a New version of the Web App deployment. Nothing here is logged.
 *
 * You still need the values from Firebase, but you do not need to add each
 * Script Property manually in the Google UI.
 */
var A1_SETUP = {
  firebaseSecret: '',                   // RTDB legacy database secret
  serviceAccountEmail: '',              // service-account JSON: client_email
  serviceAccountPrivateKey: '',         // service-account JSON: private_key
  firebaseApiKey: '',                   // Firebase Web API key, not referrer-restricted
  sessionDays: 7,
  otpSecret: '',                        // blank = generate a secure server-only secret
  dbUrl: ''                             // blank = use the hardcoded default
};

function runA1Setup() {
  var p = PropertiesService.getScriptProperties();
  var generatedOtpSecret = !String(A1_SETUP.otpSecret || '').trim() && !p.getProperty('OTP_SECRET');
  var values = {
    FIREBASE_SECRET: String(A1_SETUP.firebaseSecret || '').trim(),
    FIREBASE_SERVICE_ACCOUNT_EMAIL: String(A1_SETUP.serviceAccountEmail || '').trim(),
    FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY: String(A1_SETUP.serviceAccountPrivateKey || ''),
    FIREBASE_API_KEY: String(A1_SETUP.firebaseApiKey || '').trim(),
    UNITAX_SESSION_DAYS: String(A1_SETUP.sessionDays || 7),
    OTP_SECRET: generatedOtpSecret
      ? (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '')
      : String(A1_SETUP.otpSecret || '').trim()
  };
  if (String(A1_SETUP.dbUrl || '').trim()) {
    values.FIREBASE_DB_URL = String(A1_SETUP.dbUrl).trim();
  }
  Object.keys(values).forEach(function (k) {
    if (values[k] === '') delete values[k];
  });
  p.setProperties(values, false);
  // Remove the retired shared-token property if an older setup wrote it.
  p.deleteProperty('MAIL_GATEWAY_TOKEN');
  Logger.log('A1 properties saved. Reload the Apps Script editor before deploying the new version.');
  return {
    status: 'success',
    otpSecretGenerated: generatedOtpSecret,
    propertiesWritten: Object.keys(values),
    note: 'Reload the editor, then Deploy -> Manage deployments -> New version.'
  };
}

function showA1SetupStatus() {
  var p = PropertiesService.getScriptProperties();
  return {
    webTokenAccepted: false,
    legacyGatewayTokenRemoved: !p.getProperty('MAIL_GATEWAY_TOKEN'),
    firebaseSecret: !!p.getProperty('FIREBASE_SECRET'),
    serviceAccountEmail: !!p.getProperty('FIREBASE_SERVICE_ACCOUNT_EMAIL'),
    serviceAccountPrivateKey: /-----BEGIN PRIVATE KEY-----/.test(p.getProperty('FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY') || ''),
    firebaseApiKey: !!p.getProperty('FIREBASE_API_KEY'),
    sessionDays: p.getProperty('UNITAX_SESSION_DAYS') || '7',
    otpSecret: !!p.getProperty('OTP_SECRET')
  };
}

var CONTEXT_KEYS = ['ipAddress', 'approxLocation', 'device', 'browser'];
var BREAK_KEYS = ['featureList', 'announcementMessage', 'updateMessage', 'reason',
  'impactMessage', 'actionRequired', 'securitySummary', 'alertMessage', 'updateTitle',
  'messageBody', 'announcementDetails'];

var CONTROL_KEYS = [
  'action', 'mode', 'token', 'appKey', 'templateId', 'to', 'cc', 'bcc', 'replyTo',
  'subjectOverride', 'previewOnly', 'strict', 'vars', 'requestedBy', 'email',
  'purpose', 'name', 'otp', 'ipAddress', 'approxLocation', 'device', 'browser',
  'recipients', 'event', 'priority', 'htmlCode',
  'idToken', 'accessToken', 'firebaseToken', 'authToken', 'passwordHash', 'proofId'
];

/**
 * High-priority templates. These are always sent immediately and never queued.
 * Promotional, custom_message and OTP templates are intentionally excluded.
 */
var URGENT_TEMPLATES = {
  account_created: true,
  account_deleted: true,
  account_suspended: true,
  account_reactivated: true,
  password_changed: true,
  password_reset: true,
  security_update: true,
  security_alert: true,
  suspicious_login_attempt: true,
  account_security: true,
  workspace_licensed: true,
  license_renewed: true,
  workspace_license_revoked: true,
  license_expiring: true,
  license_expiring_7day: true,
  license_expiring_3day: true,
  license_expiring_today: true,
  license_expired: true,
  trial_granted: true,
  trial_revoked: true,
  trial_expiring_7day: true,
  trial_expiring_3day: true,
  trial_expiring_today: true,
  system_alert: true
};

function diagnoseConfig() {
  Logger.log('Effective sheet ID: [' + CONFIG.sheetId + ']');
  Logger.log('Sheet tab: [' + CONFIG.sheetName + ']');
  Logger.log('Firebase: [' + CONFIG.dbUrl + ']');
  Logger.log('Shared gateway tokens accepted: false');
}

/**
 * Run this from the Apps Script editor FIRST. If UrlFetchApp or MailApp is not
 * authorized, the editor will show the OAuth consent prompt. Accept it, then
 * create a New version of the web app deployment so the new scope is used.
 */
function authorizeGateway() {
  var out = { urlFetch: 'unknown', mailApp: 'unknown', quota: 0 };
  try {
    var res = UrlFetchApp.fetch(CONFIG.dbUrl + '/.json?limitToFirst=1', { muteHttpExceptions: true });
    out.urlFetch = 'ok (HTTP ' + res.getResponseCode() + ')';
  } catch (e) {
    out.urlFetch = 'FAILED: ' + (e && e.message ? e.message : e);
  }
  try {
    out.quota = MailApp.getRemainingDailyQuota();
    out.mailApp = 'ok';
  } catch (e) {
    out.mailApp = 'FAILED: ' + (e && e.message ? e.message : e);
  }
  Logger.log('UniTax authorization check | ' + JSON.stringify(out));
  return out;
}

/** Alias kept for convenience. */
function diagnosePermissions() { return authorizeGateway(); }

/* ------------------------------------------------------------------ *
 * 2. FIREBASE REST (uses FIREBASE_SECRET so the gateway can write through
 *    the locked RTDB rules that clients cannot bypass)
 * ------------------------------------------------------------------ */

function fbUrl(path, params) {
  var parts = [];
  if (CONFIG.dbSecret) parts.push('auth=' + encodeURIComponent(CONFIG.dbSecret));
  if (params) {
    Object.keys(params).forEach(function (k) {
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
    });
  }
  return CONFIG.dbUrl + path + '.json' + (parts.length ? '?' + parts.join('&') : '');
}

function fbRequest(method, path, payload, params) {
  var options = {
    method: method,
    contentType: 'application/json',
    muteHttpExceptions: true
  };
  if (payload != null) options.payload = JSON.stringify(payload);
  var res = UrlFetchApp.fetch(fbUrl(path, params), options);
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code < 200 || code >= 300) throw new Error('Firebase ' + code + ': ' + text);
  return text && text !== 'null' ? JSON.parse(text) : null;
}

function fbGet(path, params) { return fbRequest('get', path, null, params); }
function fbPut(path, value) { return fbRequest('put', path, value); }
function fbPatch(path, value) { return fbRequest('patch', path, value); }
function fbPost(path, value) { return fbRequest('post', path, value); }
function fbDelete(path) { return fbRequest('delete', path, null); }

/**
 * Best-effort Firebase wrappers.
 * Priority mail must never be blocked by a Firebase outage, a missing
 * UrlFetchApp scope, or an un-indexed query. The email itself is sent with
 * MailApp/GmailApp; these calls are only for verification, dedupe and logs.
 */
function fbGetSafe(path, params) {
  try { return fbGet(path, params); } catch (e) { return null; }
}
function fbPostSafe(path, value) {
  try { return fbPost(path, value); } catch (e) { return ''; }
}
function fbPutSafe(path, value) {
  try { return fbPut(path, value); } catch (e) { return null; }
}
function fbPatchSafe(path, value) {
  try { return fbPatch(path, value); } catch (e) { return null; }
}
function fbDeleteSafe(path) {
  try { return fbDelete(path); } catch (e) { return null; }
}

function fireKey(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text || ''))
    .map(function (b) { return ('0' + ((b & 0xff).toString(16))).slice(-2); })
    .join('');
}

/* ------------------------------------------------------------------ *
 * 2b. SERVER-ONLY OTP STORAGE
 * ------------------------------------------------------------------ *
 * OTP state, cooldowns, rate counters and verification proofs live in the
 * Apps Script cache, not in RTDB. Keys and hashes use an HMAC secret held only
 * in Script Properties, so a browser cannot derive, read, rewrite or replay
 * them. LockService makes consume-once verification atomic.
 */
function otpCache() {
  return CacheService.getScriptCache();
}

function requireOtpSecret() {
  var secret = String(CONFIG.otpSecret || '');
  if (!secret) throw new Error('Secure OTP is not configured. Ask the administrator to run A1 setup and redeploy the gateway.');
  return secret;
}

function hmacHex(value, secret) {
  return Utilities.computeHmacSha256Signature(String(value || ''), String(secret || ''))
    .map(function (b) { return ('0' + ((b & 0xff).toString(16))).slice(-2); })
    .join('');
}

function secureKey(value) {
  return hmacHex(value, requireOtpSecret());
}

function safeEqual(a, b) {
  var left = String(a || '');
  var right = String(b || '');
  if (left.length !== right.length) return false;
  var diff = 0;
  for (var i = 0; i < left.length; i++) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

function cacheGetJson(cache, key) {
  var raw = cache.get(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function cachePutJson(cache, key, value, ttlSeconds) {
  cache.put(key, JSON.stringify(value), Math.max(1, Math.ceil(Number(ttlSeconds))));
}

function otpStateKey(email, purpose) {
  return 'otp2|' + secureKey(String(purpose || 'login') + '|' + String(email || '').toLowerCase());
}

function otpCooldownKey(email) {
  return 'otpcooldown2|' + secureKey(String(email || '').toLowerCase());
}

function otpRateKey(kind, value, windowSeconds) {
  var bucket = Math.floor(Date.now() / (Number(windowSeconds) * 1000));
  return 'otprate|' + String(kind || '') + '|' + secureKey(String(value || '').toLowerCase()) + '|' + bucket;
}

function otpRateCheck(cache, kind, value, limit, windowSeconds) {
  var key = otpRateKey(kind, value, windowSeconds);
  var count = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(count), Number(windowSeconds));
  if (count > Number(limit)) throw new Error('Too many verification requests. Please try again later.');
}

/* ------------------------------------------------------------------ *
 * 2a. FIREBASE ID TOKEN VERIFICATION (gateway authorization)
 * ------------------------------------------------------------------ *
 * The Web App URL and appKey are routing metadata, never access control.
 * After password + OTP login the client signs in with the custom token issued
 * by issueFirebaseSession(), then attaches the resulting short-lived Firebase
 * ID token to protected gateway calls. Google verifies the signature first;
 * only then do we trust the uid/sessionId claims in the JWT payload.
 */

function decodeJwtPayload(idToken) {
  var parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Secure session token is malformed.');
  try {
    var bytes = Utilities.base64DecodeWebSafe(parts[1]);
    return JSON.parse(Utilities.newBlob(bytes).getDataAsString('UTF-8'));
  } catch (e) {
    throw new Error('Secure session token could not be read.');
  }
}

function verifyFirebaseIdToken(idToken) {
  var token = String(idToken || '').trim();
  if (!token) throw new Error('A secure session is required. Please sign in again.');
  if (!CONFIG.firebaseApiKey) {
    throw new Error('Firebase ID token verification is not configured. Add FIREBASE_API_KEY to Script Properties.');
  }
  var url = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' +
    encodeURIComponent(CONFIG.firebaseApiKey);
  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ idToken: token }),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Your secure session is invalid or expired. Please sign in again.');
  }
  var body;
  try { body = JSON.parse(text); }
  catch (e) { throw new Error('Secure session verification failed.'); }
  var user = body && body.users && body.users[0];
  if (!user || !user.localId) throw new Error('Your secure session is invalid. Please sign in again.');

  var payload = decodeJwtPayload(token);
  var tokenUid = String(payload.sub || payload.user_id || '');
  if (tokenUid !== String(user.localId)) {
    throw new Error('Secure session identity did not match your account.');
  }
  var claims = payload.claims || {};
  var sessionId = String(claims.sessionId || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!sessionId) throw new Error('Secure session is missing its server proof. Please sign in again.');
  return {
    uid: String(user.localId),
    sessionId: sessionId,
    workspaceUserId: String(claims.workspaceUserId || ''),
    master: claims.master === true
  };
}

/** Authorize a protected gateway action with an active server session only. */
function requireGatewayIdentity(p) {
  p = p || {};
  var identity = verifyFirebaseIdToken(p.idToken);
  var active = fbGetSafe('/System/ActiveSessions/' + identity.uid + '/' + identity.sessionId);
  if (!active || active.active !== true || Number(active.expiresAt || 0) <= Date.now()) {
    throw new Error('Your secure session is no longer active. Please sign in again.');
  }
  if (String(active.userId || identity.uid) !== identity.uid) {
    throw new Error('Secure session identity did not match your account.');
  }
  // The active server record is the only authority for workspace and master
  // access. Stale token claims must never restore revoked or changed access.
  identity.workspaceUserId = String(active.workspaceUserId || '');
  identity.master = active.master === true;
  return identity;
}

/* ------------------------------------------------------------------ *
 * 2b. SERVER-ISSUED SESSIONS + PRE-AUTH ACCOUNT ACTIONS
 * ------------------------------------------------------------------ *
 * RTDB Security Rules cannot trust a userId supplied by the browser.
 * After the existing password + OTP checks succeed, the Apps Script gateway
 * (which owns FIREBASE_SECRET) writes a short-lived ActiveSessions record and
 * mints a signed Firebase custom token containing that sessionId. The browser
 * silently signs in with that token; rules then enforce auth.uid and the
 * stored active session on every CRUD operation.
 */

var SESSION_TTL_MS = CONFIG.sessionDays * 24 * 60 * 60 * 1000;
var PROOF_TTL_MS = 5 * 60 * 1000;

function normalizeEmailServer(value) {
  return String(value || '').trim().toLowerCase();
}

function isBlockedStatusServer(value) {
  var s = String(value || 'active').toLowerCase().trim();
  return ['suspended', 'inactive', 'deactivated', 'disabled', 'locked', 'blocked', 'deleted', 'terminated'].indexOf(s) !== -1;
}

function safeUserForClient(user) {
  var u = Object.assign({}, user || {});
  ['passwordHash', 'password', 'resetToken', 'sessionId', 'authToken'].forEach(function (k) { delete u[k]; });
  return u;
}

function hashPasswordServer(password) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(password || '') + '_unitax_enterprise_salt_2026',
    Utilities.Charset.UTF_8
  );
  return bytes.map(function (b) { return ('0' + ((b & 0xff).toString(16))).slice(-2); }).join('');
}

function findUserRecordByEmail(email) {
  var clean = normalizeEmailServer(email);
  if (!clean) return null;

  var bases = ['Users', 'Utilities/Users'];
  for (var b = 0; b < bases.length; b++) {
    var map = fbGetSafe('/' + bases[b]) || {};
    var keys = Object.keys(map);
    for (var i = 0; i < keys.length; i++) {
      var id = keys[i];
      var u = map[id];
      if (!u || typeof u !== 'object') continue;
      if (normalizeEmailServer(u.email) === clean) {
        return { userId: id, user: u, source: 'users', workspaceOwnerId: u.workspaceOwnerId || u.workspaceId || id };
      }
      var members = (u.workspace && u.workspace.Members) || u.Members || {};
      var memberIds = Object.keys(members);
      for (var m = 0; m < memberIds.length; m++) {
        var mid = memberIds[m];
        var member = members[mid];
        if (member && normalizeEmailServer(member.email) === clean) {
          return {
            userId: mid,
            user: Object.assign({}, member, { workspaceOwnerId: id, workspaceId: id }),
            source: 'workspace_member',
            workspaceOwnerId: id
          };
        }
      }
    }
  }

  var workspaces = fbGetSafe('/Workspaces') || {};
  var wsIds = Object.keys(workspaces);
  for (var w = 0; w < wsIds.length; w++) {
    var ownerId = wsIds[w];
    var ws = workspaces[ownerId] || {};
    var settings = ws.Settings || {};
    var nested = (settings.Workspace || {});
    var trial = settings.trial || {};
    var ownerEmail = normalizeEmailServer(settings.ownerEmail || settings.email || settings.userEmail || nested.ownerEmail || nested.email);
    var trialEmail = normalizeEmailServer(trial.email || (trial.consent && trial.consent.email));
    if (ownerEmail === clean || trialEmail === clean) {
      var owner = Object.assign({}, settings, {
        userId: ownerId,
        email: clean,
        name: settings.ownerName || nested.ownerName || settings.workspaceName || 'User',
        role: settings.ownerRole || settings.role || 'standard_user',
        workspaceOwnerId: ownerId,
        workspaceId: ownerId
      });
      return { userId: ownerId, user: owner, source: 'workspace_owner', workspaceOwnerId: ownerId };
    }
    var wsMembers = ws.Members || {};
    var wmIds = Object.keys(wsMembers);
    for (var k = 0; k < wmIds.length; k++) {
      var memberRec = wsMembers[wmIds[k]];
      if (memberRec && normalizeEmailServer(memberRec.email || memberRec.Email || memberRec.userEmail) === clean) {
        return {
          userId: wmIds[k],
          user: Object.assign({}, memberRec, { workspaceOwnerId: ownerId, workspaceId: ownerId }),
          source: 'workspace_member',
          workspaceOwnerId: ownerId
        };
      }
    }
  }
  return null;
}

function assertAccountCanLoginServer(rec) {
  if (!rec) throw new Error('No account found for that email.');
  if (isBlockedStatusServer(rec.user.status || rec.user.accountStatus)) {
    throw new Error('Your account has been suspended or deactivated. Please contact your administrator.');
  }
  var ownerId = rec.workspaceOwnerId || rec.userId;
  var settings = fbGetSafe('/Workspaces/' + ownerId + '/Settings') || {};
  if (isBlockedStatusServer(settings.workspaceStatus || settings.status)) {
    throw new Error('This workspace is currently suspended. Please contact the master administrator.');
  }
  if (rec.source === 'workspace_member') {
    var memberStatus = fbGetSafe('/Users/' + ownerId + '/workspace/Members/' + rec.userId + '/status');
    if (memberStatus && isBlockedStatusServer(memberStatus)) {
      throw new Error('Your account has been suspended or deactivated. Please contact your administrator.');
    }
  }
  return true;
}

function b64urlString(value) {
  return Utilities.base64EncodeWebSafe(String(value), Utilities.Charset.UTF_8).replace(/=+$/, '');
}

function b64urlBytes(bytes) {
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}

function mintFirebaseCustomToken(uid, claims) {
  if (!CONFIG.serviceAccountEmail || !CONFIG.serviceAccountKey) {
    throw new Error('Firebase Auth server key is not configured. Add FIREBASE_SERVICE_ACCOUNT_EMAIL and FIREBASE_SERVICE_ACCOUNT_PRIVATE_KEY to Script Properties.');
  }
  var iat = Math.floor(Date.now() / 1000);
  var header = { alg: 'RS256', typ: 'JWT' };
  var payload = {
    iss: CONFIG.serviceAccountEmail,
    sub: CONFIG.serviceAccountEmail,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: iat,
    exp: iat + 3600,
    uid: String(uid),
    claims: claims || {}
  };
  var signingInput = b64urlString(JSON.stringify(header)) + '.' + b64urlString(JSON.stringify(payload));
  var privateKey = String(CONFIG.serviceAccountKey).replace(/\\n/g, '\n');
  var signature = Utilities.computeRsaSha256Signature(signingInput, privateKey, Utilities.Charset.UTF_8);
  return signingInput + '.' + b64urlBytes(signature);
}

function issueFirebaseSession(uid, data) {
  uid = String(uid || '').replace(/[^A-Za-z0-9_-]/g, '_');
  if (!uid) throw new Error('A valid user identity is required to create a session.');
  var sessionId = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  var issuedAt = Date.now();
  var expiresAt = issuedAt + SESSION_TTL_MS;
  var workspaceUserId = String(data.workspaceUserId || data.userId || '');

  fbPut('/System/ActiveSessions/' + uid + '/' + sessionId, {
    active: true,
    userId: uid,
    workspaceUserId: workspaceUserId,
    master: data.master === true,
    purpose: String(data.purpose || 'login'),
    issuedAt: issuedAt,
    expiresAt: expiresAt,
    revokedAt: null
  });

  var token = mintFirebaseCustomToken(uid, {
    sessionId: sessionId,
    workspaceUserId: workspaceUserId,
    master: data.master === true
  });

  return {
    token: token,
    sessionId: sessionId,
    userId: uid,
    workspaceUserId: workspaceUserId,
    issuedAt: issuedAt,
    expiresAt: expiresAt
  };
}

function createVerificationProof(email, purpose) {
  var proofId = Utilities.getUuid().replace(/-/g, '');
  cachePutJson(otpCache(), 'proof2|' + proofId, {
    email: normalizeEmailServer(email),
    purpose: String(purpose || ''),
    verifiedAt: Date.now(),
    expiresAt: Date.now() + PROOF_TTL_MS,
    consumed: false
  }, Math.ceil(PROOF_TTL_MS / 1000));
  return proofId;
}

function consumeVerificationProof(proofId, email, purpose) {
  var clean = String(proofId || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!clean) throw new Error('The verification is missing. Please verify again.');
  var cache = otpCache();
  var key = 'proof2|' + clean;
  var lock = LockService.getScriptLock();
  var rec = null;
  try {
    lock.waitLock(5000);
    rec = cacheGetJson(cache, key);
    if (!rec || rec.consumed === true) throw new Error('The verification has already been used. Please verify again.');
    if (Number(rec.expiresAt || 0) <= Date.now()) throw new Error('The verification expired. Please verify again.');
    if (normalizeEmailServer(rec.email) !== normalizeEmailServer(email)) throw new Error('The verification belongs to another email.');
    if (String(rec.purpose || '') !== String(purpose || '')) throw new Error('The verification purpose is invalid.');
    cache.remove(key);
  } finally {
    lock.releaseLock();
  }
  return true;
}

function masterUidForEmail(email) {
  return 'master_' + fireKey(normalizeEmailServer(email)).slice(0, 24);
}

function findMasterRecordByEmail(email) {
  var clean = normalizeEmailServer(email);
  var paths = ['/PlatformMaster/Admins', '/Utilities/PlatformMaster/Admins'];
  for (var p = 0; p < paths.length; p++) {
    var admins = fbGetSafe(paths[p]) || {};
    var ids = Object.keys(admins);
    for (var i = 0; i < ids.length; i++) {
      var a = admins[ids[i]];
      if (a && normalizeEmailServer(a.email) === clean) {
        return { adminId: ids[i], admin: a, source: 'directory' };
      }
    }
  }
  return null;
}

function handleLoginCheck(p) {
  var email = normalizeEmailServer(p.email);
  var hash = String(p.passwordHash || '');
  if (!email || !hash) throw new Error('Email and password are required.');
  var rec = findUserRecordByEmail(email);
  if (!rec) throw new Error('No account found for that email.');
  if (rec.user.passwordHash && String(rec.user.passwordHash) !== hash) throw new Error('Incorrect password.');
  assertAccountCanLoginServer(rec);
  return {
    status: 'success',
    userId: rec.userId,
    source: rec.source,
    workspaceOwnerId: rec.workspaceOwnerId,
    userData: safeUserForClient(rec.user)
  };
}

function handleAccountExists(p) {
  var email = normalizeEmailServer(p.email);
  if (!email) return { status: 'error', message: 'Email is required.' };
  var rec = findUserRecordByEmail(email);
  return {
    status: 'success',
    exists: !!rec,
    userId: rec ? rec.userId : '',
    name: rec ? (rec.user.name || 'User') : 'User'
  };
}

function handleMasterLoginCheck(p) {
  var email = normalizeEmailServer(p.email);
  var hash = String(p.passwordHash || '');
  var props = PropertiesService.getScriptProperties();
  var rootEmail = normalizeEmailServer(props.getProperty('MASTER_EMAIL') || '');
  var rootHash = props.getProperty('MASTER_PASSWORD_HASH') || '';

  if (rootEmail && rootHash && email === rootEmail && hash === rootHash) {
    return {
      status: 'success',
      admin: { adminId: 'root', email: rootEmail, name: 'Master Administrator', isRoot: true, isCoPilot: false, source: 'root' }
    };
  }

  var found = findMasterRecordByEmail(email);
  if (found && found.admin.passwordHash && String(found.admin.passwordHash) === hash) {
    return {
      status: 'success',
      admin: {
        adminId: found.adminId,
        email: email,
        name: found.admin.name || 'Master Admin',
        isRoot: found.admin.isRoot === true,
        isCoPilot: !!found.admin.isMasterCoPilot,
        source: found.source
      }
    };
  }
  throw new Error('Incorrect master credentials.');
}

function handleSignupCreate(p) {
  var email = normalizeEmailServer(p.email);
  var proofId = String(p.proofId || '');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('A valid email is required.');
  consumeVerificationProof(proofId, email, 'signup');
  if (findUserRecordByEmail(email)) throw new Error('An account already exists for this email.');

  var name = String(p.name || 'User').trim() || 'User';
  var passHash = String(p.passwordHash || '');
  if (!passHash) throw new Error('Password verifier is missing.');
  var userId = Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase();
  var ownerEmail = email;
  var createdAt = Date.now();

  var trialPlaceholder = {
    status: 'not_started',
    firstTime: true,
    eligible: true,
    email: ownerEmail,
    createdAt: new Date().toISOString(),
    activatedAt: null,
    joiningDate: null,
    joinedAt: null,
    startDate: null,
    endDate: null,
    expiresAt: null,
    consent: null
  };

  var payload = {
    userId: userId,
    name: name,
    email: email,
    passwordHash: passHash,
    role: 'standard_user',
    designation: 'owner',
    status: 'active',
    masterControl: 'operations',
    multiUserLicensed: false,
    workspacePlan: 'single_user',
    workspaceId: userId,
    workspaceOwnerId: userId,
    canPostDirect: true,
    canBackdate: true,
    allowedProfitCenter: '*',
    allowedLedger: '*',
    postingLimit: 0,
    created_at: createdAt,
    userType: 'standalone',
    privacyAccepted: true,
    termsAccepted: true,
    consentAcceptedAt: Number(p.consentAcceptedAt || createdAt),
    consentVersion: '2026-11-15'
  };

  fbPut('/Users/' + userId, payload);
  fbPut('/Users/' + userId + '/workspace/WorkspaceSettings', {
    workspaceName: name + "'s Workspace",
    workspaceStatus: 'active',
    created_at: createdAt,
    ownerEmail: ownerEmail,
    ownerName: name
  });
  fbPut('/Workspaces/' + userId + '/Settings', {
    workspaceName: name + "'s Workspace",
    workspaceStatus: 'active',
    created_at: createdAt,
    ownerEmail: ownerEmail,
    ownerName: name,
    trial: trialPlaceholder
  });

  return {
    status: 'success',
    userId: userId,
    userData: safeUserForClient(payload),
    session: issueFirebaseSession(userId, { userId: userId, workspaceUserId: userId, purpose: 'signup' })
  };
}

function handlePasswordReset(p) {
  var email = normalizeEmailServer(p.email);
  var proofId = String(p.proofId || '');
  var hash = String(p.passwordHash || '');
  if (!email || !hash) throw new Error('Email and new password are required.');
  consumeVerificationProof(proofId, email, 'forgot');
  var rec = findUserRecordByEmail(email);
  if (!rec) throw new Error('No account found for that email.');
  var target = rec.source === 'workspace_member'
    ? '/Users/' + rec.workspaceOwnerId + '/workspace/Members/' + rec.userId
    : '/Users/' + rec.userId;
  fbPatch(target, { passwordHash: hash, updated_at: Date.now() });
  return { status: 'success', reset: true };
}

function handleSessionRevoke(p) {
  var uid = String(p.userId || '').replace(/[^A-Za-z0-9_-]/g, '_');
  var sid = String(p.sessionId || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!uid || !sid) return { status: 'success', revoked: false };
  var identity = p.gatewayIdentity || {};
  if (String(identity.uid || '') !== uid || String(identity.sessionId || '') !== sid) {
    throw new Error('You cannot revoke another session.');
  }
  fbPatch('/System/ActiveSessions/' + uid + '/' + sid, {
    active: false,
    revokedAt: Date.now()
  });
  return { status: 'success', revoked: true };
}

function trialInfoServer(trial) {
  var t = trial && typeof trial === 'object' ? trial : {};
  return {
    startedAt: String(t.joiningDate || t.joinedAt || t.startDate || t.activatedAt || ''),
    expiresAt: String(t.endDate || t.expiresAt || ''),
    status: String(t.status || '').toLowerCase()
  };
}

function trialIsActiveServer(trial) {
  var info = trialInfoServer(trial);
  var ms = info.expiresAt ? new Date(info.expiresAt).getTime() : NaN;
  if (isNaN(ms) || ms <= Date.now()) return false;
  return ['trial', 'granted', 'active'].indexOf(info.status) !== -1;
}

function hasUsedTrialServer(trial) {
  var t = trial && typeof trial === 'object' ? trial : {};
  var status = String(t.status || '').toLowerCase();
  var placeholder = ['', 'none', 'available', 'eligible', 'not_started'].indexOf(status) !== -1;
  var hasDates = !!(t.expiresAt || t.endDate || t.joiningDate || t.joinedAt || t.startDate || t.activatedAt);
  if (placeholder && !hasDates && !t.consent) return false;
  return !!(t.status || t.expiresAt || t.endDate || t.joiningDate || t.joinedAt || t.activatedAt || t.consent);
}

function paidLicenseMarkerServer(obj) {
  var o = obj && typeof obj === 'object' ? obj : {};
  var kind = String(o.licenseKind || o.workspacePlan || o.plan || '').toLowerCase();
  var status = String(o.licenseStatus || '').toLowerCase();
  var isTrialKind = kind.indexOf('trial') !== -1;
  var paid = !isTrialKind && (
    o.multiUserLicensed === true || kind.indexOf('paid') !== -1 ||
    kind.indexOf('licensed') !== -1 || kind.indexOf('enterprise') !== -1 ||
    kind.indexOf('multi_user') !== -1 || kind.indexOf('multi-user') !== -1 ||
    status === 'licensed' || status === 'paid' || status === 'active_license'
  );
  var historical = !!(o.licensedAt || o.licenseGrantedAt || o.purchasedAt || o.licensePurchasedAt) ||
    Number(o.licenseValidityDays || 0) > 0 || Number(o.multiUserQuota || 0) > 1;
  return paid || (historical && !isTrialKind);
}

function hasPurchasedLicenseServer(email, rec) {
  var clean = normalizeEmailServer(email);
  var ownerId = rec.workspaceOwnerId || rec.userId;
  var settings = fbGetSafe('/Workspaces/' + ownerId + '/Settings') || {};
  if (paidLicenseMarkerServer(rec.user) || paidLicenseMarkerServer(settings)) return true;
  var purchases = fbGetSafe('/System/LicensePurchases') || {};
  var ids = Object.keys(purchases);
  for (var i = 0; i < ids.length; i++) {
    var p = purchases[ids[i]] || {};
    var recEmail = normalizeEmailServer(p.email || p.userEmail);
    if ((clean && recEmail === clean) || p.userId === rec.userId || p.ownerId === ownerId || p.workspaceId === ownerId) return true;
  }
  return false;
}

function patchAccessServer(ownerId, premium, revokedAt) {
  var patch = premium ? {
    workspacePlan: 'multi_user',
    multiUserLicensed: true,
    multiUserQuota: 3,
    licenseAutoRevoked: false,
    permissionRevokedAt: null
  } : {
    workspacePlan: 'single_user',
    multiUserLicensed: false,
    multiUserQuota: 1,
    licenseAutoRevoked: true,
    permissionRevokedAt: revokedAt || new Date().toISOString(),
    licenseStatus: 'standard',
    licenseKind: 'standard',
    licenseValidUntil: null
  };
  fbPatch('/Workspaces/' + ownerId + '/Settings', patch);
}

function trialEligibilityServer(email) {
  var rec = findUserRecordByEmail(email);
  if (!rec) return { found: false, allowed: false, reason: 'account_not_found', firstTime: false, trial: { status: 'none' } };
  var ownerId = rec.workspaceOwnerId || rec.userId;
  var trial = fbGetSafe('/Workspaces/' + ownerId + '/Settings/trial') || {};
  var used = hasUsedTrialServer(trial);
  var active = trialIsActiveServer(trial);
  var info = trialInfoServer(trial);
  var eligible = !used;
  if (eligible && hasPurchasedLicenseServer(email, rec)) {
    return { found: true, allowed: false, reason: 'already_licensed', firstTime: true, trial: { status: 'none' }, user: rec };
  }
  return {
    found: true,
    allowed: eligible,
    reason: !used ? 'first_time' : (active ? 'active' : 'already_used'),
    firstTime: eligible,
    active: active,
    expired: used && !active,
    trial: {
      status: !used ? 'first_time' : (active ? 'active' : 'expired'),
      startedAt: info.startedAt,
      expiresAt: info.expiresAt,
      email: normalizeEmailServer(email)
    },
    user: rec,
    ownerId: ownerId,
    rawTrial: trial
  };
}

function handleTrialStatus(p) {
  var e = trialEligibilityServer(p.email);
  var user = e.user;
  delete e.user;
  if (user) e.userData = safeUserForClient(user.user);
  e.status = 'success';
  e.email = normalizeEmailServer(p.email);
  return e;
}

function handleTrialActivate(p) {
  var email = normalizeEmailServer(p.email);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Please enter a valid email address.');
  var consent = p.consent;
  if (typeof consent === 'string') {
    try { consent = JSON.parse(consent); } catch (e) { consent = {}; }
  }
  if (!consent || typeof consent !== 'object') consent = {};
  if (consent.accepted !== true) throw new Error('Please approve the trial consent before activating your trial.');
  var eligibility = trialEligibilityServer(email);
  if (!eligibility.found) throw new Error('No account found for this email in the system. Please create your account first, then request a trial.');
  if (!eligibility.allowed) {
    return {
      status: 'success',
      allowed: false,
      reason: eligibility.reason,
      message: eligibility.reason === 'already_licensed'
        ? 'This workspace has already purchased a license. Trial is not available.'
        : (eligibility.expired
          ? 'Your 30-day trial has already been used and has expired. Trial is available only once.'
          : 'Your 30-day trial is already active for this account.'),
      trial: eligibility.trial
    };
  }

  var ownerId = eligibility.ownerId;
  var rec = eligibility.user;
  var role = String(rec.user.role || '').toLowerCase();
  var isOwner = rec.userId === ownerId || (!rec.user.workspaceOwnerId && !rec.user.isWorkspaceMember);
  var isAdmin = ['administrator', 'super_administrator', 'user_admin', 'workspace_owner', 'co_admin'].indexOf(role) !== -1;
  if (!isOwner && !isAdmin) throw new Error('Only the workspace owner or administrator account can request a trial for this workspace.');

  var startedAt = new Date().toISOString();
  var expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  var features = Array.isArray(consent.features) && consent.features.length
    ? consent.features.slice(0, 30).map(String)
    : ['Team member logins and shared workspace access', 'Paid-only modules and approvals'];
  var node = {
    status: 'trial',
    joiningDate: startedAt,
    joinedAt: startedAt,
    startDate: startedAt,
    endDate: expiresAt,
    expiresAt: expiresAt,
    activatedAt: startedAt,
    firstTime: true,
    email: email,
    consent: {
      email: email,
      accepted: true,
      acceptedAt: startedAt,
      version: String(consent.version || 'trial-consent-v1'),
      text: String(consent.text || 'I accept the 30-day premium trial terms.'),
      features: features
    },
    updatedAt: startedAt
  };

  fbPut('/Workspaces/' + ownerId + '/Settings/trial', node);
  patchAccessServer(ownerId, true);
  return {
    status: 'success',
    allowed: true,
    reason: 'granted',
    message: 'Your 30-day premium trial is active.',
    trial: { status: 'granted', startedAt: startedAt, expiresAt: expiresAt, email: email },
    workspaceId: ownerId,
    name: rec.user.name || 'User'
  };
}

function handleLicenseStatus(p) {
  var email = normalizeEmailServer(p.email);
  if (!email) throw new Error('Email is required.');
  var e = trialEligibilityServer(email);
  if (!e.found) {
    return { status: 'success', access: false, reason: 'account_not_found', trial: { status: 'none' }, firstTime: false, email: email };
  }
  if (!hasUsedTrialServer(e.rawTrial)) {
    return { status: 'success', access: false, reason: 'not_found', trial: { status: 'none' }, firstTime: true, email: email };
  }

  var info = trialInfoServer(e.rawTrial);
  var expiresMs = info.expiresAt ? new Date(info.expiresAt).getTime() : NaN;
  if (!info.startedAt || isNaN(expiresMs)) {
    return {
      status: 'success',
      access: false,
      reason: 'invalid_date',
      firstTime: false,
      email: email,
      trial: { status: 'expired', startedAt: info.startedAt, expiresAt: info.expiresAt, consent: e.rawTrial.consent }
    };
  }

  var expired = expiresMs <= Date.now();
  var node = {
    status: expired ? 'expired' : 'granted',
    joiningDate: info.startedAt,
    joinedAt: info.startedAt,
    startDate: info.startedAt,
    endDate: info.expiresAt,
    expiresAt: info.expiresAt,
    activatedAt: e.rawTrial.activatedAt || info.startedAt,
    firstTime: e.rawTrial.firstTime === true,
    consent: e.rawTrial.consent || null,
    email: email,
    updatedAt: new Date().toISOString()
  };
  fbPatch('/Workspaces/' + e.ownerId + '/Settings/trial', node);
  patchAccessServer(e.ownerId, !expired, expired ? node.updatedAt : null);

  return {
    status: 'success',
    access: !expired,
    reason: expired ? 'expired' : 'trial',
    firstTime: false,
    email: email,
    trial: node
  };
}

/* ------------------------------------------------------------------ *
 * 3. TEMPLATE STORAGE + RENDERING
 * ------------------------------------------------------------------ */

function getTemplateRows() {
  if (!CONFIG.sheetId) throw new Error('EMAIL_TEMPLATE_SHEET_ID is not configured.');
  var ss = SpreadsheetApp.openById(CONFIG.sheetId);
  var sheet = ss.getSheetByName(CONFIG.sheetName);
  if (!sheet) throw new Error('Sheet tab "' + CONFIG.sheetName + '" was not found.');
  var values = sheet.getDataRange().getValues();
  if (!values.length) throw new Error('Template sheet is empty.');
  var headers = values[0].map(function (h) { return String(h).trim(); });
  return values.slice(1).map(function (row) {
    var obj = {};
    headers.forEach(function (h, i) { obj[h] = row[i]; });
    return obj;
  });
}

/**
 * Trial lifecycle mail must work even before the template sheet is reimported.
 * These two built-in rows are transactional, ASCII-only and contain no logo.
 */
var BUILTIN_TEMPLATES = {
  trial_granted: trialBuiltinTemplate({
    id: 'trial_granted',
    subject: '{{appName}} premium trial is active',
    eyebrow: 'Premium trial activated',
    title: 'Your 30-day premium trial is active',
    intro: 'Your premium trial has started. The full UniTax Pro feature set is available to your workspace during the trial period.',
    rows: [
      ['Workspace', '{{workspaceName}}'],
      ['Started', '{{startedAt}}'],
      ['Ends', '{{expiresAt}}']
    ],
    note: 'Premium access stops on the end date unless you purchase a license. Your standard account and data remain safe.',
    ctaLabel: 'Open your workspace',
    text: 'Your UniTax Pro premium trial for {{workspaceName}} started on {{startedAt}} and ends on {{expiresAt}}. Premium access stops on the end date unless you purchase a license. Your standard account and data remain safe.'
  }),
  trial_revoked: trialBuiltinTemplate({
    id: 'trial_revoked',
    subject: '{{appName}} premium trial ended',
    eyebrow: 'Premium trial ended',
    title: 'Your premium trial has ended',
    intro: 'The premium trial for your workspace has ended. The workspace is now on the standard plan.',
    rows: [
      ['Workspace', '{{workspaceName}}'],
      ['Ended', '{{expiredAt}}'],
      ['Current plan', 'Standard plan']
    ],
    note: '{{impactMessage}}',
    ctaLabel: 'Review account options',
    text: 'The UniTax Pro premium trial for {{workspaceName}} ended on {{expiredAt}}. {{impactMessage}}'
  }),
  trial_expiring_7day: trialBuiltinTemplate({
    id: 'trial_expiring_7day',
    subject: '{{appName}} premium trial ends in 7 days',
    eyebrow: 'Premium trial reminder',
    title: 'Your premium trial ends in 7 days',
    intro: 'Your workspace premium trial is still active. You have 7 days left before premium access stops.',
    rows: [
      ['Workspace', '{{workspaceName}}'],
      ['Ends', '{{expiresAt}}'],
      ['Time left', '7 days']
    ],
    note: 'Choose a plan now to keep premium access without a break. Your standard account and data remain safe.',
    ctaLabel: 'Choose a plan',
    text: 'Your UniTax Pro premium trial for {{workspaceName}} ends on {{expiresAt}}. Seven days remain. Choose a plan to keep premium access.'
  }),
  trial_expiring_3day: trialBuiltinTemplate({
    id: 'trial_expiring_3day',
    subject: '{{appName}} premium trial ends in 3 days',
    eyebrow: 'Premium trial reminder',
    title: 'Your premium trial ends in 3 days',
    intro: 'Your workspace premium trial is ending soon. Only 3 days remain before premium access stops.',
    rows: [
      ['Workspace', '{{workspaceName}}'],
      ['Ends', '{{expiresAt}}'],
      ['Time left', '3 days']
    ],
    note: 'Choose a plan now to keep premium access without a break. Your standard account and data remain safe.',
    ctaLabel: 'Choose a plan',
    text: 'Your UniTax Pro premium trial for {{workspaceName}} ends on {{expiresAt}}. Three days remain. Choose a plan to keep premium access.'
  }),
  trial_expiring_today: trialBuiltinTemplate({
    id: 'trial_expiring_today',
    subject: '{{appName}} premium trial ends today',
    eyebrow: 'Final premium trial reminder',
    title: 'Your premium trial ends today',
    intro: 'Today is the last day of your workspace premium trial. Premium access stops at the end of the trial period.',
    rows: [
      ['Workspace', '{{workspaceName}}'],
      ['Ends', '{{expiresAt}}'],
      ['Time left', 'Today']
    ],
    note: 'Choose a plan today to keep premium access. Your standard account and data remain safe.',
    ctaLabel: 'Choose a plan today',
    text: 'Your UniTax Pro premium trial for {{workspaceName}} ends today ({{expiresAt}}). Choose a plan to keep premium access.'
  })
};

function trialBuiltinTemplate(cfg) {
  var rows = cfg.rows.map(function (row) {
    return '<tr><td style="padding:5px 0;color:#6b7280;width:140px;">' + row[0] +
      '</td><td style="padding:5px 0;font-weight:600;color:#1f2937;">' + row[1] + '</td></tr>';
  }).join('');
  var html = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>' + cfg.subject + '</title></head>',
    '<body style="margin:0;padding:0;background:#f4f6f9;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f6f9;padding:24px 10px;">',
    '<tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;">',
    '<tr><td height="4" bgcolor="#2563eb" style="font-size:0;line-height:0;">&nbsp;</td></tr>',
    '<tr><td style="padding:20px 24px 16px 24px;border-bottom:1px solid #e2e8f0;font-family:Arial,sans-serif;">',
    '<div style="font-size:18px;font-weight:700;color:#1e3a5f;">UniTax Pro</div>',
    '<div style="margin-top:9px;font-size:10px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#2563eb;">' + cfg.eyebrow + '</div>',
    '<div style="margin-top:5px;font-size:17px;font-weight:700;color:#1f2937;">' + cfg.title + '</div>',
    '</td></tr>',
    '<tr><td style="padding:22px 24px 26px 24px;font-family:Arial,sans-serif;font-size:14px;line-height:1.7;color:#4b5563;">',
    '<p style="margin:0 0 16px 0;">Dear {{userName}},</p>',
    '<p style="margin:0 0 4px 0;">' + cfg.intro + '</p>',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;padding:16px 18px;background:#f8fafc;border:1px solid #e2e8f0;border-left:3px solid #2563eb;border-radius:5px;font-size:14px;">' + rows + '</table>',
    '<p style="margin:16px 0 0 0;font-size:13px;color:#6b7280;">' + cfg.note + '</p>',
    '<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:22px;"><tr><td bgcolor="#2563eb" style="border-radius:5px;">',
    '<a href="{{actionUrl}}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">' + cfg.ctaLabel + '</a>',
    '</td></tr></table>',
    '<p style="margin:24px 0 3px 0;">Sincerely,</p>',
    '<p style="margin:0;font-weight:700;color:#1f2937;">The UniTax Pro Team</p>',
    '</td></tr>',
    '<tr><td style="border-top:1px solid #e2e8f0;padding:18px 24px 20px 24px;background:#fbfcfe;font-family:Arial,sans-serif;font-size:11px;line-height:1.8;color:#6b7280;">',
    '<div style="font-weight:700;color:#4b5563;">UniTax Pro</div>',
    '<div style="margin-bottom:10px;">This is an automated account notification from UniTax Pro. Please do not reply.</div>',
    '<div>{{appName}} | <a href="mailto:{{supportEmail}}" style="color:#6b7280;text-decoration:underline;">{{supportEmail}}</a></div>',
    '<div>Copyright {{year}} UniTax Pro. All rights reserved.</div>',
    '</td></tr>',
    '</table></td></tr></table></body></html>'
  ].join('');
  return {
    templateId: cfg.id,
    sender: 'transactional',
    subject: cfg.subject,
    htmlBody: html,
    textBody: cfg.text,
    requiredKeys: 'userName,workspaceName',
    active: true
  };
}

function getTemplate(templateId) {
  var wanted = String(templateId || '').trim();
  if (!wanted) throw new Error('templateId is required.');
  if (BUILTIN_TEMPLATES[wanted]) return BUILTIN_TEMPLATES[wanted];
  var row = getTemplateRows().find(function (r) {
    return String(r.templateId || '').trim() === wanted &&
      String(r.active == null ? 'TRUE' : r.active).toUpperCase() !== 'FALSE';
  });
  if (!row) throw new Error('Unknown or inactive templateId: ' + wanted);
  return row;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Old browser bundles and old sheet rows may still send literal "Not
// available" strings. Treat every known placeholder as an empty value so a
// stale client cannot put that text back into a freshly rendered email.
var NA_VALUES = ['not available', 'n/a', 'na', 'none', 'unavailable', '-', '--', 'unknown'];
function cleanValue(value) {
  var s = String(value == null ? '' : value).trim();
  return NA_VALUES.indexOf(s.toLowerCase()) !== -1 ? '' : s;
}

// Safety net for template rows that have not been re-imported yet: remove
// context badges whose value rendered empty.
function cleanupEmptyContext(html) {
  return String(html || '')
    .replace(/<span[^>]*>\s*Location:\s*<strong[^>]*>\s*<\/strong>\s*<\/span>/gi, '')
    .replace(/<span[^>]*>\s*IP:\s*<strong[^>]*>\s*<\/strong>\s*<\/span>/gi, '')
    .replace(/<span[^>]*>\s*&#47;\s*<\/span>/gi, '')
    .replace(/<span[^>]*>\s*\/\s*<\/span>/gi, '');
}

function resolveVars(vars, depth) {
  depth = depth || 0;
  if (depth > 3) return vars;
  var changed = false;
  var out = {};
  Object.keys(vars || {}).forEach(function (k) {
    var v = vars[k];
    if (typeof v === 'string') {
      v = v.replace(/\{\{\s*([\w.]+)\s*\}\}/g, function (match, key) {
        if (key !== k && vars[key] != null && vars[key] !== '') {
          changed = true;
          return String(vars[key]);
        }
        return match;
      });
    }
    out[k] = v;
  });
  return changed ? resolveVars(out, depth + 1) : out;
}

function fillTokens(str, vars) {
  return String(str || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, function (match, key) {
    // Missing and stale placeholder values render as nothing. Templates use
    // gateway-controlled sentinels to remove whole context blocks, so
    // "Not available" never appears in a delivered email.
    var value = cleanValue(vars[key]);
    var safe = escapeHtml(value);
    if (BREAK_KEYS.indexOf(key) !== -1) safe = safe.replace(/\r?\n/g, '<br>');
    return safe;
  });
}

function renderTemplate(templateId, inputVars, strict) {
  var t = getTemplate(templateId);
  var base = {
    appName: CONFIG.appName,
    supportEmail: CONFIG.supportEmail,
    year: new Date().getFullYear(),
    loginUrl: CONFIG.loginUrl,
    adminUrl: CONFIG.adminUrl,
    // Placeholder action link for every scenario. Callers override per event
    // later; until then each button opens a real, working page.
    actionUrl: CONFIG.loginUrl,
    unsubscribeUrl: CONFIG.loginUrl
  };
  var vars = resolveVars(Object.assign(base, inputVars || {}));

  CONTEXT_KEYS.forEach(function (k) {
    vars[k] = cleanValue(vars[k]);
  });
  var hasContext = !!(vars.ipAddress || vars.approxLocation);
  var hasDevice = !!(vars.device || vars.browser);
  vars.contextLine = hasContext
    ? 'Request context - Location: ' + (vars.approxLocation || 'unrecorded') +
      '; IP: ' + (vars.ipAddress || 'unrecorded') +
      (hasDevice ? '; Device: ' + [vars.device, vars.browser].filter(Boolean).join(' / ') : '')
    : '';

  if (strict === true || strict === 'true' || strict === '1') {
    var required = String(t.requiredKeys || '').split(',').map(function (s) {
      return s.trim();
    }).filter(Boolean);
    var missing = required.filter(function (k) {
      return vars[k] == null || vars[k] === '' || vars[k] === 'Not available';
    });
    if (missing.length) throw new Error('Missing required dynamic keys: ' + missing.join(', '));
  }

  var html = fillTokens(t.htmlBody, vars);
  var text = fillTokens(t.textBody, vars);
  if (!hasContext) {
    html = html.replace(/<!--UNTAX_CONTEXT_START-->[\s\S]*?<!--UNTAX_CONTEXT_END-->/g, '');
  }
  if (!hasDevice) {
    html = html.replace(/<!--UNTAX_DEVICE_START-->[\s\S]*?<!--UNTAX_DEVICE_END-->/g, '');
  }
  html = cleanupEmptyContext(html);

  return {
    templateId: String(t.templateId).trim(),
    sender: String(t.sender || 'transactional'),
    subject: fillTokens(t.subject, vars),
    htmlBody: html,
    textBody: text
  };
}

/** Plain-text fallback generated from admin-pasted HTML. */
function stripHtmlToText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h1|h2|h3|td)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/**
 * Metadata-only compose IDs. These never load a stored template body: the
 * admin supplies the complete HTML, and the sheet is not required at all.
 * They only decide the sender identity and provide a subject token fallback.
 */
var HTML_COMPOSE_META = {
  promotion_html: { sender: 'marketing', subject: '{{subject}}' },
  custom_message: { sender: 'transactional', subject: '{{subject}}' }
};

function htmlComposeMeta(templateId) {
  return HTML_COMPOSE_META[String(templateId || '').trim()] || null;
}

/**
 * Render admin-pasted HTML with the same token filling and context cleanup as
 * stored templates. Used by Email Center preview and queued campaigns.
 */
function renderCustomHtml(htmlCode, inputVars, templateId, subjectOverride) {
  var composeMeta = htmlComposeMeta(templateId);
  var t = composeMeta || getTemplate(templateId);
  var base = {
    appName: CONFIG.appName,
    supportEmail: CONFIG.supportEmail,
    year: new Date().getFullYear(),
    loginUrl: CONFIG.loginUrl,
    adminUrl: CONFIG.adminUrl,
    actionUrl: CONFIG.loginUrl,
    unsubscribeUrl: CONFIG.loginUrl
  };
  var vars = resolveVars(Object.assign(base, inputVars || {}));
  if (composeMeta && !vars.subject) vars.subject = 'UniTax Pro notification';
  CONTEXT_KEYS.forEach(function (k) { vars[k] = cleanValue(vars[k]); });
  var hasContext = !!(vars.ipAddress || vars.approxLocation);
  var hasDevice = !!(vars.device || vars.browser);
  vars.contextLine = hasContext
    ? 'Request context - Location: ' + (vars.approxLocation || 'unrecorded') +
      '; IP: ' + (vars.ipAddress || 'unrecorded') +
      (hasDevice ? '; Device: ' + [vars.device, vars.browser].filter(Boolean).join(' / ') : '')
    : '';

  var html = fillTokens(htmlCode, vars);
  if (!hasContext) {
    html = html.replace(/<!--UNTAX_CONTEXT_START-->[\s\S]*?<!--UNTAX_CONTEXT_END-->/g, '');
  }
  if (!hasDevice) {
    html = html.replace(/<!--UNTAX_DEVICE_START-->[\s\S]*?<!--UNTAX_DEVICE_END-->/g, '');
  }
  html = cleanupEmptyContext(html);

  return {
    templateId: String(templateId || 'custom_message').trim(),
    sender: String(t.sender || 'transactional'),
    subject: subjectOverride
      ? fillTokens(subjectOverride, vars)
      : fillTokens(t.subject, vars),
    htmlBody: html,
    textBody: stripHtmlToText(html)
  };
}

/* ------------------------------------------------------------------ *
 * 4. SENDING
 * ------------------------------------------------------------------ */

function sendViaMailApp(to, subject, body, options) {
  try {
    MailApp.sendEmail(to, subject, body, options);
  } catch (err) {
    var fallback = {};
    Object.keys(options || {}).forEach(function (k) {
      if (k !== 'from') fallback[k] = options[k];
    });
    MailApp.sendEmail(to, subject, body, fallback);
  }
}

function sendViaGmailApp(to, subject, body, options, unsubscribeUrl) {
  var opts = Object.assign({}, options);
  var headersSet = false;
  if (unsubscribeUrl) {
    var headers = { 'List-Unsubscribe': '<' + unsubscribeUrl + '>' };
    if (String(PropertiesService.getScriptProperties().getProperty('UNSUB_ONE_CLICK') || '').toUpperCase() === 'TRUE') {
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }
    opts.headers = headers;
    headersSet = true;
  }
  try {
    GmailApp.sendEmail(to, subject, body, opts);
    return { transport: 'GmailApp', listUnsubscribe: headersSet };
  } catch (err) {
    delete opts.headers;
    MailApp.sendEmail(to, subject, body, opts);
    return {
      transport: 'MailApp (GmailApp fallback)',
      listUnsubscribe: false,
      error: String(err && err.message ? err.message : err)
    };
  }
}

/** Returns structured send information used for logging/auditing. */
function sendRenderedEmail(rendered, params, vars) {
  var isPromo = rendered.sender === 'marketing';
  var defaultName = isPromo ? 'UniTax Pro Notifications' : 'UniTax Pro';
  var options = {
    htmlBody: rendered.htmlBody,
    name: (vars && vars.senderName) || defaultName,
    replyTo: params.replyTo || (vars && vars.replyTo) || CONFIG.supportEmail
  };
  if (params.cc) options.cc = params.cc;
  if (params.bcc) options.bcc = params.bcc;

  var alias = isPromo ? CONFIG.marketingFrom : CONFIG.transactionalFrom;
  if (alias) options.from = alias;

  var unsubscribeUrl = (vars && vars.unsubscribeUrl) || '';
  var subject = params.subjectOverride || rendered.subject;

  if (isPromo && unsubscribeUrl) {
    return sendViaGmailApp(params.to, subject, rendered.textBody, options, unsubscribeUrl);
  }
  sendViaMailApp(params.to, subject, rendered.textBody, options);
  return {
    transport: 'MailApp',
    listUnsubscribe: false,
    skippedBecause: isPromo ? 'unsubscribeUrl was not supplied' : 'template is not promotional'
  };
}

/* ------------------------------------------------------------------ *
 * 5. SERVER-SIDE OTP
 * ------------------------------------------------------------------ */

function generateOtp() {
  var entropy = Utilities.getUuid() + Utilities.getUuid() + Date.now() + Math.random();
  var digest = Utilities.computeHmacSha256Signature(entropy, requireOtpSecret());
  var digits = '';
  for (var i = 0; i < digest.length && digits.length < 6; i++) {
    digits += String((digest[i] & 0xff) % 10);
  }
  while (digits.length < 6) digits += '0';
  return digits.slice(0, 6);
}

function otpHash(code, email, purpose) {
  return hmacHex(String(code) + '|' + String(email || '').toLowerCase() + '|' + String(purpose || 'login') + '|otp-v2', requireOtpSecret());
}

function findUserVars(email) {
  var users = fbGet('/Users') || {};
  var found = null;
  Object.keys(users).forEach(function (id) {
    var u = users[id];
    if (found || !u || typeof u !== 'object') return;
    if (String(u.email || '').toLowerCase() === String(email || '').toLowerCase()) {
      found = Object.assign({ userId: id }, u);
      return;
    }
    var members = (u.workspace && u.workspace.Members) || u.Members || {};
    Object.keys(members).forEach(function (mid) {
      var m = members[mid];
      if (!found && m && String(m.email || '').toLowerCase() === String(email || '').toLowerCase()) {
        found = Object.assign({ userId: mid, workspaceId: id }, m);
      }
    });
  });
  if (!found) return { userName: 'User', workspaceName: '', workspaceId: '' };
  return {
    userName: found.name || 'User',
    workspaceName: found.workspaceName || (found.workspace && found.workspace.WorkspaceSettings && found.workspace.WorkspaceSettings.workspaceName) || '',
    workspaceId: found.workspaceId || found.userId || ''
  };
}

function handleOtpSend(p) {
  var email = String(p.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('A valid email is required.');
  var purpose = String(p.purpose || 'login');
  if (['login', 'signup', 'forgot', 'resend', 'master-admin'].indexOf(purpose) === -1) {
    throw new Error('Unsupported OTP purpose.');
  }
  requireOtpSecret();

  var cache = otpCache();
  var lock = LockService.getScriptLock();
  var ip = cleanValue(p.ipAddress) || 'unknown';
  try {
    lock.waitLock(10000);

    otpRateCheck(cache, 'email', email, 8, 15 * 60);
    otpRateCheck(cache, 'ip', ip, 30, 15 * 60);

    var cooldown = purpose === 'resend' ? CONFIG.otpResendCooldownMs : CONFIG.otpCooldownMs;
    var cooldownKey = otpCooldownKey(email);
    var cooldownRec = cacheGetJson(cache, cooldownKey);
    if (cooldownRec && cooldownRec.lastSentAt && Date.now() - Number(cooldownRec.lastSentAt) < cooldown) {
      var wait = Math.ceil((cooldown - (Date.now() - Number(cooldownRec.lastSentAt))) / 1000);
      throw new Error('Please wait ' + wait + ' seconds before requesting another code.');
    }

    var code = generateOtp();
    var userVars = findUserVars(email);
    var vars = {
      userName: p.name || userVars.userName,
      userEmail: email,
      otp: code,
      expiryMinutes: CONFIG.otpMinutes,
      workspaceName: userVars.workspaceName,
      workspaceId: userVars.workspaceId,
      ipAddress: cleanValue(p.ipAddress),
      approxLocation: cleanValue(p.approxLocation),
      device: cleanValue(p.device),
      browser: cleanValue(p.browser)
    };

    var rendered = renderTemplate(p.templateId || resolveOtpTemplate(purpose), vars);
    var info = sendRenderedEmail(rendered, { to: email, replyTo: CONFIG.supportEmail }, vars);

    cachePutJson(cache, otpStateKey(email, purpose), {
      otpHash: otpHash(code, email, purpose),
      purpose: purpose,
      expiresAt: Date.now() + CONFIG.otpMinutes * 60 * 1000,
      attempts: 0,
      createdAt: Date.now(),
      lastSentAt: Date.now(),
      ipAddress: vars.ipAddress,
      approxLocation: vars.approxLocation
    }, CONFIG.otpMinutes * 60);
    cachePutJson(cache, cooldownKey, {
      lastSentAt: Date.now(),
      purpose: purpose
    }, Math.ceil(cooldown / 1000));

    fbPost('/System/OtpLogs', {
      email: email,
      purpose: purpose,
      event: 'sent',
      ipAddress: vars.ipAddress,
      approxLocation: vars.approxLocation,
      transport: info.transport,
      timestamp: Date.now()
    });

    return {
      status: 'success',
      sent: true,
      purpose: purpose,
      expiresInMinutes: CONFIG.otpMinutes,
      transport: info.transport
    };
  } finally {
    lock.releaseLock();
  }
}

function resolveOtpTemplate(purpose) {
  switch (String(purpose || '').toLowerCase()) {
    case 'signup': return 'otp_signup';
    case 'forgot': return 'forgot_password';
    case 'master-admin': return 'otp_master_2fa';
    case 'resend': return 'otp_resend';
    default: return 'otp_login';
  }
}

function handleOtpVerify(p) {
  var email = String(p.email || '').trim().toLowerCase();
  var code = String(p.otp || '').trim();
  var purpose = String(p.purpose || 'login');
  if (!email || !code) throw new Error('Email and OTP are required.');
  if (!/^\d{6}$/.test(code)) throw new Error('Enter the 6-digit verification code.');
  if (['login', 'signup', 'forgot', 'resend', 'master-admin'].indexOf(purpose) === -1) {
    throw new Error('Unsupported OTP purpose.');
  }
  requireOtpSecret();

  var cache = otpCache();
  var lock = LockService.getScriptLock();
  var ip = cleanValue(p.ipAddress) || 'unknown';
  var matched = false;
  var failureMessage = '';
  try {
    lock.waitLock(10000);
    otpRateCheck(cache, 'verify-email', email, 12, 15 * 60);
    otpRateCheck(cache, 'verify-ip', ip, 40, 15 * 60);

    var key = otpStateKey(email, purpose);
    var rec = cacheGetJson(cache, key);
    if (!rec) {
      failureMessage = 'No active verification code. Request a new one.';
    } else if (Date.now() > Number(rec.expiresAt || 0)) {
      cache.remove(key);
      failureMessage = 'Verification code expired. Request a new one.';
    } else if (Number(rec.attempts || 0) >= CONFIG.otpMaxAttempts) {
      cache.remove(key);
      failureMessage = 'Too many incorrect attempts. Request a new code.';
    } else if (safeEqual(String(rec.otpHash || ''), otpHash(code, email, purpose))) {
      // Consume before doing any downstream work: a code can never be replayed.
      cache.remove(key);
      matched = true;
    } else {
      var attempts = Number(rec.attempts || 0) + 1;
      if (attempts >= CONFIG.otpMaxAttempts) {
        cache.remove(key);
        failureMessage = 'Too many incorrect attempts. Request a new code.';
      } else {
        cachePutJson(cache, key, Object.assign({}, rec, { attempts: attempts }),
          Math.ceil((Number(rec.expiresAt) - Date.now()) / 1000));
        failureMessage = 'Invalid verification code.';
      }
    }

    fbPost('/System/OtpLogs', {
      email: email,
      purpose: purpose,
      event: matched ? 'verified' : 'failed_attempt',
      ipAddress: ip,
      timestamp: Date.now()
    });
  } finally {
    lock.releaseLock();
  }

  if (!matched) throw new Error(failureMessage || 'Invalid verification code.');

  // A one-time proof lets signup/password-reset finish server-side after the
  // user record is created or updated. Login receives a signed session now.
  var out = {
    status: 'success',
    verified: true,
    proofId: createVerificationProof(email, purpose)
  };

  if (purpose === 'login' || purpose === 'signup') {
    var found = findUserRecordByEmail(email);
    if (found) {
      assertAccountCanLoginServer(found);
      out.session = issueFirebaseSession(found.userId, {
        userId: found.userId,
        workspaceUserId: found.workspaceOwnerId,
        purpose: purpose
      });
      out.userId = found.userId;
      out.userData = safeUserForClient(found.user);
      out.source = found.source;
    }
  }

  if (purpose === 'master-admin') {
    var props = PropertiesService.getScriptProperties();
    var rootEmail = normalizeEmailServer(props.getProperty('MASTER_EMAIL') || '');
    var master = findMasterRecordByEmail(email);
    if (rootEmail && email === rootEmail && !master) {
      master = {
        adminId: 'root',
        admin: { email: email, name: 'Master Administrator', isRoot: true }
      };
    }
    if (master) {
      var mUid = masterUidForEmail(email);
      out.masterSession = issueFirebaseSession(mUid, {
        userId: mUid,
        workspaceUserId: '',
        master: true,
        purpose: 'master-admin'
      });
      out.admin = {
        adminId: master.adminId,
        email: email,
        name: master.admin.name || 'Master Admin',
        isRoot: master.admin.isRoot === true,
        isCoPilot: !!master.admin.isMasterCoPilot
      };
    }
  }

  return out;
}

/* ------------------------------------------------------------------ *
 * 6. AUDIENCE RESOLUTION
 * ------------------------------------------------------------------ */

function flattenUsers() {
  var out = [];
  var byEmail = {};

  function addUser(id, u, ownerId) {
    if (!u || typeof u !== 'object') return;
    var rec = Object.assign({ userId: u.userId || id, workspaceOwnerId: ownerId || u.workspaceOwnerId || '' }, u);
    var key = String(rec.email || id || '').toLowerCase();
    if (!key) return;
    if (byEmail[key] == null) {
      byEmail[key] = out.length;
      out.push(rec);
      return;
    }
    // Merge duplicates: a workspace member can also exist in Utilities/Users
    // with a free role, while the workspace record marks them administrator.
    var cur = out[byEmail[key]];
    ['name', 'role', 'masterControl', 'status', 'workspaceName', 'workspaceId',
      'workspaceOwnerId', 'workspacePlan', 'licenseValidUntil'].forEach(function (k) {
      if (!cur[k] && rec[k]) cur[k] = rec[k];
    });
    if (['administrator', 'super_administrator'].indexOf(String(rec.role || '').toLowerCase()) !== -1) {
      cur.role = rec.role;
    }
    if (rec.multiUserLicensed === true) cur.multiUserLicensed = true;
  }

  // The live directory is under Utilities/Users; /Users is kept for older data.
  ['/Users', '/Utilities/Users'].forEach(function (path) {
    var raw = fbGetSafe(path) || {};
    Object.keys(raw).forEach(function (id) {
      var u = raw[id];
      addUser(id, u, '');
      var members = (u && u.workspace && u.workspace.Members) || (u && u.Members) || {};
      Object.keys(members).forEach(function (mid) {
        if (members[mid] && typeof members[mid] === 'object') addUser(mid, members[mid], id);
      });
    });
  });

  var admins = fbGetSafe('/Utilities/PlatformMaster/Admins') || fbGetSafe('/PlatformMaster/Admins') || {};
  Object.keys(admins).forEach(function (id) { addUser(id, admins[id], ''); });

  var workspaces = fbGetSafe('/Workspaces') || {};
  Object.keys(workspaces).forEach(function (id) {
    var w = workspaces[id];
    if (!w || typeof w !== 'object') return;
    var members = w.Members || {};
    Object.keys(members).forEach(function (mid) {
      if (members[mid] && typeof members[mid] === 'object') addUser(mid, members[mid], id);
    });
  });

  return out;
}

function isLicensedUser(u) {
  return u.multiUserLicensed === true ||
    ['multi_user', 'enterprise'].indexOf(String(u.workspacePlan || u._workspacePlan || '').toLowerCase()) !== -1;
}

/* ------------------------------------------------------------------ *
 * 6B. GRANULAR AUDIENCE SEARCH + AUTOMATION RULES
 * ------------------------------------------------------------------ */

function parseList(value) {
  if (Array.isArray(value)) return value;
  return String(value == null ? '' : value).split(/[\n,;]+/).map(function (s) {
    return String(s).trim();
  }).filter(Boolean);
}

function compactNumber(value) {
  if (value === '' || value == null) return null;
  var n = Number(value);
  return isFinite(n) ? n : null;
}

function mailBaseVars(extra) {
  return Object.assign({
    appName: CONFIG.appName,
    supportEmail: CONFIG.supportEmail,
    year: new Date().getFullYear(),
    loginUrl: CONFIG.loginUrl,
    adminUrl: CONFIG.adminUrl,
    actionUrl: CONFIG.loginUrl,
    unsubscribeUrl: CONFIG.loginUrl
  }, extra || {});
}

/**
 * Build the searchable directory. Trial values are attached in memory only
 * from Workspaces/{id}/Settings/trial; they are never copied to a user node,
 * a rule node, a queue node, or browser storage.
 */
function buildConditionRows() {
  var rows = flattenUsers();
  var byUser = {};
  var byEmail = {};
  rows.forEach(function (u) {
    if (!u || !u.email) return;
    byEmail[String(u.email).toLowerCase()] = u;
    if (u.userId) byUser[String(u.userId)] = u;
  });

  var workspaces = fbGetSafe('/Workspaces') || {};
  Object.keys(workspaces).forEach(function (id) {
    var ws = workspaces[id] || {};
    var settings = (ws.Settings && typeof ws.Settings === 'object') ? ws.Settings : {};
    var trial = fbGetSafe('/Workspaces/' + id + '/Settings/trial') || settings.trial || {};
    var ownerEmail = String(settings.ownerEmail || ws.ownerEmail || '').toLowerCase();
    var owner = byUser[String(id)] || (ownerEmail ? byEmail[ownerEmail] : null);
    if (!owner && ownerEmail) {
      owner = {
        userId: String(id),
        email: ownerEmail,
        name: settings.ownerName || 'User',
        role: 'administrator',
        workspaceOwnerId: ''
      };
      rows.push(owner);
      byUser[String(id)] = owner;
      byEmail[ownerEmail] = owner;
    }

    function decorate(rec, isOwner) {
      rec._workspaceId = String(id);
      rec._workspacePlan = settings.workspacePlan || rec.workspacePlan || '';
      rec._workspaceStatus = ws.status || settings.status || rec.status || '';
      rec._trial = trial;
      rec._isOwner = isOwner;
      if (isOwner) {
        rec.workspaceOwnerId = '';
        rec.workspaceName = settings.workspaceName || ws.workspaceName || rec.workspaceName || '';
      }
    }

    if (owner) decorate(owner, true);
    var members = ws.Members || {};
    Object.keys(members).forEach(function (mid) {
      var data = members[mid] || {};
      var key = id + ':' + mid;
      var member = byUser[key];
      if (!member) {
        member = Object.assign({ userId: String(mid), workspaceOwnerId: String(id) }, data);
        rows.push(member);
        byUser[key] = member;
      }
      decorate(member, false);
      member.workspaceOwnerId = String(id);
    });
  });

  return rows.filter(function (u) { return !!(u && u.email); });
}

function trialRecord(u) {
  return (u && u._trial && typeof u._trial === 'object') ? u._trial : {};
}

function trialExpiryMs(trial) {
  var raw = (trial && (trial.expiresAt || trial.endDate)) || '';
  var ms = new Date(raw).getTime();
  return isFinite(ms) ? ms : 0;
}

function trialState(u) {
  var trial = trialRecord(u);
  var status = String(trial.status || '').toLowerCase();
  var ms = trialExpiryMs(trial);
  if (status === 'not_started' || (!status && !ms)) return 'not_started';
  if (status === 'expired' || (ms && ms <= Date.now())) return 'expired';
  if (['trial', 'granted', 'active'].indexOf(status) !== -1 || ms) return 'active';
  return status || 'unknown';
}

function trialDaysLeft(u) {
  var ms = trialExpiryMs(trialRecord(u));
  if (!ms) return null;
  return Math.round((istDayNumber(new Date(ms)) - istDayNumber(new Date())) / 86400000);
}

function isOwnerRow(u) {
  return !!(u && (u._isOwner === true || !u.workspaceOwnerId || u.workspaceOwnerId === u.userId));
}

function matchesGranular(u, c) {
  var email = String(u.email || '').toLowerCase();
  var name = String(u.name || u.userName || '').toLowerCase();
  var licensed = isLicensedUser(u);

  var license = String(c.license || '').toLowerCase();
  if (license === 'licensed' && !licensed) return false;
  if (license === 'free' && licensed) return false;

  var status = String(c.status || '').toLowerCase();
  if (status && String(u.status || u._workspaceStatus || 'active').toLowerCase() !== status) return false;

  var role = String(c.role || '').toLowerCase();
  if (role && String(u.role || '').toLowerCase() !== role) return false;

  var plan = String(c.workspacePlan || '').toLowerCase();
  if (plan && String(u._workspacePlan || u.workspacePlan || '').toLowerCase() !== plan) return false;

  var workspaceId = String(c.workspaceId || '').trim();
  if (workspaceId && u._workspaceId !== workspaceId && u.workspaceOwnerId !== workspaceId && u.userId !== workspaceId) return false;

  var emailContains = String(c.emailContains || '').toLowerCase();
  if (emailContains && email.indexOf(emailContains) === -1) return false;
  var nameContains = String(c.nameContains || '').toLowerCase();
  if (nameContains && name.indexOf(nameContains) === -1) return false;
  var domain = String(c.emailDomain || '').toLowerCase().replace(/^@/, '');
  if (domain && email.split('@')[1] !== domain) return false;

  var trialStatus = String(c.trialStatus || '').toLowerCase();
  if (trialStatus && trialStatus !== 'any') {
    if (trialStatus === 'active') {
      if (trialState(u) !== 'active') return false;
    } else if (trialState(u) !== trialStatus) return false;
  }

  var td = c.trialDays || {};
  var exact = compactNumber(td.exact);
  var lte = compactNumber(td.lte);
  var gte = compactNumber(td.gte);
  var milestones = parseList(td.milestones).map(Number).filter(function (n) { return isFinite(n); });
  if (exact != null || lte != null || gte != null || milestones.length) {
    var days = trialDaysLeft(u);
    if (days == null) return false;
    if (exact != null && days !== exact) return false;
    if (lte != null && days > lte) return false;
    if (gte != null && days < gte) return false;
    if (milestones.length && milestones.indexOf(days) === -1) return false;
  }
  return true;
}

function resolveAudienceByConditions(conditions, audience) {
  var c = conditions || {};
  var aud = String(audience || '').toLowerCase();
  var includeMembers = c.includeMembers === true || String(c.includeMembers).toLowerCase() === 'true';
  var list = buildConditionRows();
  return list.filter(function (u) {
    if (aud === 'trial_expiring') {
      var ms = parseList(c.milestones || c.trialMilestones || '7,3,0').map(Number)
        .filter(function (n) { return isFinite(n); });
      if (!ms.length) ms = [7, 3, 0];
      if (trialState(u) !== 'active' || ms.indexOf(trialDaysLeft(u)) === -1) return false;
    } else if (aud === 'owners') {
      if (!isOwnerRow(u)) return false;
    } else if (aud === 'licensed') {
      if (!isLicensedUser(u)) return false;
    } else if (aud === 'standard') {
      if (isLicensedUser(u)) return false;
    } else if (aud === 'operators') {
      if (String(u.role || '').toLowerCase() !== 'operator') return false;
    } else if (aud === 'inactive') {
      if (String(u.status || 'active').toLowerCase() !== 'suspended') return false;
    }
    var ownerOnly = ['conditions', 'trial_expiring', 'owners'].indexOf(aud) !== -1;
    if (ownerOnly && !includeMembers && !isOwnerRow(u)) return false;
    return matchesGranular(u, c);
  });
}

function trialReminderConfig() {
  var raw = fbGetSafe('/System/EmailAutomationConfig/trialExpiry') || {};
  if (raw.enabled === false) return { enabled: false, days: {} };
  var days = raw.days || {};
  return {
    enabled: true,
    days: {
      7: days[7] !== false && days['7'] !== false,
      3: days[3] !== false && days['3'] !== false,
      0: days[0] !== false && days['0'] !== false
    }
  };
}

function trialMilestone(days, config) {
  if (days === 7 && config.days[7]) return { id: 'trial_expiring_7day', key: '7day', days: 7 };
  if (days === 3 && config.days[3]) return { id: 'trial_expiring_3day', key: '3day', days: 3 };
  if (days === 0 && config.days[0]) return { id: 'trial_expiring_today', key: 'today', days: 0 };
  return null;
}

function plansUrl() {
  return String(CONFIG.loginUrl || '').replace(/login\.html$/, 'index.html') + '#plans';
}

/**
 * Daily automatic trial reminder. One notice per workspace per milestone per
 * day. The dedupe marker is stored in System/EmailDedupe by sendUrgentNow, so
 * a repeated trigger or a manual re-run can never send the same type twice.
 */
function checkTrialExpiry() {
  var config = trialReminderConfig();
  if (!config.enabled) return 'trial-reminders-disabled';
  var today = todayKey();
  var url = plansUrl();
  var seen = {};
  var sent = 0;

  buildConditionRows().forEach(function (owner) {
    if (!isOwnerRow(owner)) return;
    var id = owner._workspaceId || owner.userId;
    if (!id || seen[id]) return;
    seen[id] = true;
    if (trialState(owner) !== 'active') return;
    var days = trialDaysLeft(owner);
    if (days == null) return;
    var milestone = trialMilestone(days, config);
    if (!milestone) return;
    var expiryMs = trialExpiryMs(trialRecord(owner));
    var vars = {
      workspaceName: owner.workspaceName || 'Your workspace',
      workspaceId: id,
      expiresAt: new Date(expiryMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      daysRemaining: Math.max(0, days),
      renewalUrl: url,
      actionUrl: url
    };
    var result = sendUrgentNow(milestone.id, [{
      email: String(owner.email).toLowerCase(),
      name: owner.name || 'User'
    }], vars, {
      replyTo: CONFIG.supportEmail,
      event: 'trial_' + milestone.key,
      source: 'trial-expiry-watcher',
      dedupeKey: 'trial|' + id + '|' + milestone.key + '|' + today
    });
    sent += Number(result.sent || 0);
  });

  return 'trial-notices-sent:' + sent;
}

/**
 * Daily conditional campaign cycle. Admin rules are stored under
 * System/EmailAutomationRules. Each rule runs once per day and every recipient
 * gets a unique idempotency key, so the same email type is shared only once.
 */
function processAutomationRules() {
  var rules = fbGetSafe('/System/EmailAutomationRules') || {};
  var today = todayKey();
  var ran = 0;
  var queued = 0;

  Object.keys(rules).forEach(function (ruleId) {
    var rule = rules[ruleId] || {};
    if (rule.enabled === false) return;
    var templateId = String(rule.templateId || '');
    // Email Center may compose promotional/personal mail only. System, trial,
    // account, security and OTP templates remain automatic and cannot be used.
    if (['promotion_release', 'custom_message'].indexOf(templateId) === -1) return;
    var run = fbGetSafe('/System/AutomationRuleRuns/' + ruleId) || {};
    var cadence = String(rule.frequency || 'daily').toLowerCase();
    if (run.lastRunDate === today) return;
    if (cadence === 'once' && run.sentAt) return;

    var recipients = resolveAudienceByConditions(rule.conditions || {}, rule.audience || 'conditions');
    if (!recipients.length) return;

    var campaignId = 'RULE-' + ruleId + '-' + today.replace(/-/g, '');
    fbPutSafe('/System/EmailCampaigns/' + campaignId, {
      id: campaignId,
      title: rule.name || campaignId,
      templateId: templateId,
      audience: rule.audience || 'conditions',
      requestedBy: rule.requestedBy || 'Automation Rule',
      status: 'queued',
      createdAt: Date.now(),
      recipientCount: recipients.length
    });

    recipients.slice(0, 200).forEach(function (rec) {
      var vars = mailBaseVars(Object.assign({}, rule.varMap || {}, {
        userName: rec.name || 'User',
        userEmail: rec.email,
        workspaceName: rec.workspaceName || '',
        workspaceId: rec._workspaceId || rec.workspaceOwnerId || rec.userId || '',
        roleName: rec.role || 'Standard User'
      }));
      enqueueSystemJob({
        templateId: templateId,
        htmlCode: rule.htmlCode || '',
        event: 'automation_rule',
        category: templateId === 'custom_message' ? 'custom' : 'promotional',
        campaignId: campaignId,
        campaignTitle: rule.name || campaignId,
        recipients: [{ email: rec.email, name: rec.name || 'User', vars: {} }],
        audience: rule.audience || 'conditions',
        vars: vars,
        subjectOverride: rule.subject || '',
        replyTo: rule.replyTo || CONFIG.supportEmail,
        requestedBy: rule.requestedBy || 'Automation Rule',
        scheduledAt: null,
        status: 'queued',
        idempotencyKey: 'rule|' + ruleId + '|' + String(rec.email).toLowerCase() + '|' + today
      });
      queued++;
    });

    fbPatchSafe('/System/AutomationRuleRuns/' + ruleId, {
      lastRunDate: today,
      lastRunAt: Date.now(),
      sentAt: run.sentAt || Date.now(),
      recipientCount: recipients.length
    });
    ran++;
  });

  return 'automation-rules-ran:' + ran + ';queued:' + queued;
}

function resolveAudience(audience, conditions) {
  var all = flattenUsers();
  var c = conditions || {};
  var list = all.filter(function (u) {
    if (!u.email) return false;
    var licensed = isLicensedUser(u);
    switch (String(audience || '').toLowerCase()) {
      case 'owners':
        if (['administrator', 'super_administrator'].indexOf(String(u.role || '').toLowerCase()) === -1) return false;
        break;
      case 'licensed': if (!licensed) return false; break;
      case 'standard': if (licensed) return false; break;
      case 'operators': if (String(u.role || '').toLowerCase() !== 'operator') return false; break;
      default: break;
    }
    if (c.license === 'licensed' && !licensed) return false;
    if (c.license === 'free' && licensed) return false;
    if (c.role && String(u.role || '') !== c.role) return false;
    if (c.status && String(u.status || 'active') !== c.status) return false;
    if (c.workspaceId && u.workspaceOwnerId !== c.workspaceId && u.userId !== c.workspaceId) return false;
    if (c.userId && u.userId !== c.userId) return false;
    if (c.daysToExpiry) {
      var until = u.licenseValidUntil || u.licenseExpiresAt || u.workspaceLicenseExpiry;
      if (!until) return false;
      var days = (new Date(until).getTime() - Date.now()) / 86400000;
      if (days < 0 || days > Number(c.daysToExpiry)) return false;
    }
    return true;
  });

  var seen = {};
  return list.filter(function (u) {
    var key = String(u.email).toLowerCase();
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  }).map(function (u) {
    return {
      email: u.email,
      name: u.name || 'User',
      vars: {
        workspaceName: u.workspaceName || (u.workspace && u.workspace.WorkspaceSettings && u.workspace.WorkspaceSettings.workspaceName) || '',
        workspaceId: u.workspaceId || u.workspaceOwnerId || u.userId,
        roleName: u.role || 'Standard User'
      }
    };
  });
}

/* ------------------------------------------------------------------ *
 * 7. HIGH-PRIORITY DIRECT SEND (never queued)
 * ------------------------------------------------------------------ */

function parseRecipients(value) {
  var list = value;
  if (typeof value === 'string' && value.trim()) {
    try { list = JSON.parse(value); }
    catch (err) { throw new Error('recipients must be valid JSON.'); }
  }
  if (!Array.isArray(list)) {
    list = (list && list.email) ? [list] : [];
  }
  return list.filter(function (r) {
    return r && r.email;
  }).slice(0, 25).map(function (r) {
    return {
      email: String(r.email).trim().toLowerCase(),
      name: r.name || 'User',
      vars: r.vars || {}
    };
  });
}

function isKnownEmail(email, allowWhenDirectoryUnavailable) {
  var target = String(email || '').trim().toLowerCase();
  if (!target) return false;
  var candidates = [];
  var directoryReadable = false;

  try {
    var users = fbGet('/Users');
    if (users != null) {
      directoryReadable = true;
      Object.keys(users).forEach(function (id) {
        var u = users[id];
        if (!u || typeof u !== 'object') return;
        candidates.push(u);
        var members = (u.workspace && u.workspace.Members) || u.Members || {};
        Object.keys(members).forEach(function (mid) {
          if (members[mid]) candidates.push(members[mid]);
        });
      });
    }
  } catch (e) { /* Firebase unavailable - handled below */ }

  try {
    var dir = fbGetSafe('/Utilities/Users') || {};
    Object.keys(dir).forEach(function (k) {
      if (dir[k] && dir[k].email) candidates.push(dir[k]);
    });
    var admins = fbGetSafe('/PlatformMaster/Admins') || {};
    Object.keys(admins).forEach(function (k) {
      if (admins[k] && admins[k].email) candidates.push(admins[k]);
    });
  } catch (e) { /* optional directories */ }

  if (!directoryReadable) {
    // Firebase may be unavailable because the web app was deployed without
    // the external_request scope. Priority mail is already app-key gated,
    // template-allowlisted and cooldown-limited, so do not block delivery.
    Logger.log('Recipient directory unavailable; skipping verification for ' + target);
    return allowWhenDirectoryUnavailable !== false;
  }

  for (var i = 0; i < candidates.length; i++) {
    if (String(candidates[i].email || '').trim().toLowerCase() === target) return true;
  }
  return false;
}

function sendUrgentNow(templateId, recipients, vars, options) {
  options = options || {};
  var list = parseRecipients(recipients);
  if (!list.length) return { sent: 0, skipped: 'no recipients' };

  var probe = renderTemplate(templateId, vars || {});
  if (probe.sender === 'marketing') {
    throw new Error('Promotional templates must use the campaign queue, not priority send.');
  }

  var dedupeKey = options.dedupeKey ? fireKey(options.dedupeKey) : '';
  if (dedupeKey && fbGetSafe('/System/EmailDedupe/' + dedupeKey)) {
    return { sent: 0, skipped: 'duplicate' };
  }

  var cooldownSeconds = Number(options.cooldownSeconds || 0);
  if (cooldownSeconds > 0) {
    var ck = fireKey('urgent|' + templateId + '|' + list.map(function (r) { return r.email; }).join(','));
    var last = Number(fbGetSafe('/System/UrgentMailCooldown/' + ck) || 0);
    if (Date.now() - last < cooldownSeconds * 1000) {
      return { sent: 0, skipped: 'cooldown' };
    }
    fbPutSafe('/System/UrgentMailCooldown/' + ck, Date.now());
  }

  var remaining = CONFIG.dailyCap - sentTodaySafe();
  if (remaining <= 0) throw new Error('Daily MailApp cap reached. Priority email not sent.');

  var sent = 0;
  var errors = [];
  for (var i = 0; i < list.length && remaining > 0; i++) {
    var rec = list[i];
    var merged = Object.assign({}, vars || {}, rec.vars || {}, {
      userName: rec.name || (vars && vars.userName) || 'User',
      userEmail: rec.email
    });
    Logger.log('Priority send | template=' + templateId + ' | to=' + rec.email +
      ' | event=' + (options.event || templateId) +
      ' | source=' + (options.source || 'direct-urgent'));
    try {
      var rendered = renderTemplate(templateId, merged);
      var info = sendRenderedEmail(rendered, {
        to: rec.email,
        replyTo: options.replyTo || (vars && vars.replyTo) || CONFIG.supportEmail
      }, merged);
      fbPostSafe('/System/EmailLogs', {
        jobId: options.jobId || '',
        campaignId: '',
        templateId: templateId,
        to: rec.email,
        subject: rendered.subject,
        sender: rendered.sender,
        transport: info.transport,
        status: 'sent',
        priority: 'high',
        source: options.source || 'direct-urgent',
        event: options.event || templateId,
        timestamp: Date.now()
      });
      sent++;
      remaining--;
    } catch (sendErr) {
      errors.push(String(sendErr && sendErr.message ? sendErr.message : sendErr));
      fbPostSafe('/System/EmailLogs', {
        templateId: templateId,
        to: rec.email,
        status: 'failed',
        priority: 'high',
        source: options.source || 'direct-urgent',
        error: String(sendErr && sendErr.message ? sendErr.message : sendErr),
        timestamp: Date.now()
      });
    }
  }

  if (sent > 0) {
    bumpSentSafe(sent);
    if (dedupeKey) {
      fbPutSafe('/System/EmailDedupe/' + dedupeKey, {
        createdAt: Date.now(),
        source: options.source || 'direct-urgent'
      });
    }
  }
  return { sent: sent, errors: errors };
}

function handleUrgentSend(p, vars) {
  var templateId = String(p.templateId || '').trim();
  if (!URGENT_TEMPLATES[templateId]) {
    throw new Error('Template is not allowed for priority send: ' + templateId);
  }
  var recipients = parseRecipients(p.recipients);
  if (!recipients.length && p.email) {
    recipients = parseRecipients([{ email: p.email, name: p.name || 'User' }]);
  }
  if (!recipients.length) throw new Error('At least one recipient email is required.');
  for (var i = 0; i < recipients.length; i++) {
    if (!isKnownEmail(recipients[i].email, true)) {
      throw new Error('Recipient is not a registered UniTax user: ' + recipients[i].email);
    }
  }
  return sendUrgentNow(templateId, recipients, vars, {
    replyTo: p.replyTo || CONFIG.supportEmail,
    event: p.event || templateId,
    source: 'direct-urgent',
    dedupeKey: p.dedupeKey || '',
    cooldownSeconds: 15
  });
}

/* ------------------------------------------------------------------ *
 * 8. QUEUE PROCESSING
 * ------------------------------------------------------------------ */

function todayKey() {
  return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
}

function sentToday() {
  var stats = fbGet('/System/EmailStats/' + todayKey()) || {};
  return Number(stats.sent || 0);
}

function bumpSent(count) {
  fbPatch('/System/EmailStats/' + todayKey(), { sent: sentToday() + Number(count || 0) });
}

function sentTodaySafe() {
  try { return sentToday(); } catch (e) { return 0; }
}

function bumpSentSafe(count) {
  try { bumpSent(count); } catch (e) { /* quota logging is best-effort */ }
}

function fetchPendingJobs() {
  var queued = null;
  var scheduled = null;

  try {
    queued = fbGet('/System/EmailQueue', {
      orderBy: '"status"', equalTo: '"queued"', limitToFirst: 12
    }) || {};
    scheduled = fbGet('/System/EmailQueue', {
      orderBy: '"status"', equalTo: '"scheduled"', limitToFirst: 8
    }) || {};
  } catch (indexErr) {
    // Firebase only allows orderBy/equalTo when .indexOn is declared in the rules.
    // Fall back to a full scan so a missing index can never block all email.
    Logger.log('Indexed queue query unavailable; using full scan. ' + indexErr.message);
    var all = fbGet('/System/EmailQueue') || {};
    queued = {};
    scheduled = {};
    Object.keys(all).forEach(function (k) {
      var j = all[k];
      if (!j || typeof j !== 'object') return;
      var status = String(j.status || '').toLowerCase();
      if (status === 'queued') queued[k] = j;
      if (status === 'scheduled') scheduled[k] = j;
    });
    queued = limitObject(queued, 12);
    scheduled = limitObject(scheduled, 8);
  }

  var jobs = [];
  Object.keys(queued || {}).forEach(function (k) {
    jobs.push(Object.assign({ id: k }, queued[k]));
  });
  Object.keys(scheduled || {}).forEach(function (k) {
    var j = scheduled[k];
    if (!j.scheduledAt || Number(j.scheduledAt) <= Date.now()) {
      jobs.push(Object.assign({ id: k }, j));
    }
  });
  return jobs;
}

function limitObject(obj, max) {
  var out = {};
  Object.keys(obj || {}).slice(0, max).forEach(function (k) {
    out[k] = obj[k];
  });
  return out;
}

function enqueueSystemJob(job) {
  return fbPost('/System/EmailQueue', Object.assign({
    status: 'queued', attempts: 0, createdAt: Date.now(), requestedBy: 'system'
  }, job));
}

function processEmailQueue(maxJobs) {
  // Stats reads are best-effort: a missing/unreadable EmailStats node must not
  // stop the trigger from delivering the queue.
  var remaining = CONFIG.dailyCap - sentTodaySafe();
  if (remaining <= 0) {
    Logger.log('Daily MailApp cap reached. Queue untouched.');
    return { processed: 0, sent: 0, remainingQuota: 0, reason: 'daily-cap-reached' };
  }

  var jobs = fetchPendingJobs();
  var limit = Math.max(1, Number(maxJobs) || 20);
  var processed = 0;
  var totalSent = 0;

  for (var i = 0; i < jobs.length && remaining > 0 && processed < limit; i++) {
    var job = jobs[i];
    try {
      if (Number(job.attempts || 0) >= CONFIG.maxAttempts) {
        fbPatch('/System/EmailQueue/' + job.id, {
          status: 'failed', error: 'Exceeded maximum attempts', failedAt: Date.now()
        });
        markCampaign(job.campaignId, 'failed', 'Exceeded maximum attempts');
        continue;
      }

      // Old deployments may have left system/security jobs in the bulk queue.
      // Never send those from the queue: priority mail must go through
      // action=send_urgent only. Mark the stale job skipped instead.
      if (URGENT_TEMPLATES[job.templateId]) {
        fbPatch('/System/EmailQueue/' + job.id, {
          status: 'skipped',
          error: 'System/security mail is high priority and cannot be sent from the bulk queue.',
          skippedAt: Date.now()
        });
        markCampaign(job.campaignId, 'skipped', 'System/security mail cannot be queued');
        continue;
      }

      var dedupeKey = job.idempotencyKey ? fireKey(job.idempotencyKey) : '';
      if (dedupeKey && fbGet('/System/EmailDedupe/' + dedupeKey)) {
        fbPatch('/System/EmailQueue/' + job.id, { status: 'skipped', error: 'Duplicate', skippedAt: Date.now() });
        continue;
      }

      fbPatch('/System/EmailQueue/' + job.id, {
        status: 'processing', attempts: Number(job.attempts || 0) + 1, startedAt: Date.now()
      });

      var recipients = (Array.isArray(job.recipients) && job.recipients.length)
        ? job.recipients
        : (Array.isArray(job.to) && job.to.length)
          ? job.to
          : resolveAudience(job.audience, job.conditions);

      if (!recipients.length) {
        fbPatch('/System/EmailQueue/' + job.id, {
          status: 'skipped', error: 'No recipients matched', skippedAt: Date.now()
        });
        markCampaign(job.campaignId, 'skipped', 'No recipients matched');
        continue;
      }

      Logger.log('Queue send | job=' + job.id + ' | template=' + job.templateId +
        ' | to=' + recipients.map(function (x) { return x && x.email ? x.email : ''; })
          .filter(Boolean).slice(0, 25).join(','));

      var sentCount = 0;
      var errors = [];
      for (var r = 0; r < recipients.length && remaining > 0; r++) {
        var rec = recipients[r];
        if (!rec || !rec.email) continue;
        var vars = Object.assign({}, job.vars || {}, rec.vars || {}, {
          userName: rec.name || (job.vars && job.vars.userName) || 'User',
          userEmail: rec.email
        });
        try {
          var rendered = job.htmlCode
            ? renderCustomHtml(job.htmlCode, vars, job.templateId, job.subjectOverride)
            : renderTemplate(job.templateId, vars);
          var info = sendRenderedEmail(rendered, {
            to: rec.email,
            replyTo: job.replyTo,
            subjectOverride: job.subjectOverride
          }, vars);
          fbPostSafe('/System/EmailLogs', {
            jobId: job.id,
            campaignId: job.campaignId || '',
            templateId: job.templateId,
            to: rec.email,
            subject: rendered.subject,
            sender: rendered.sender,
            transport: info.transport,
            listUnsubscribe: !!info.listUnsubscribe,
            status: 'sent',
            timestamp: Date.now()
          });
          sentCount++;
          remaining--;
        } catch (sendErr) {
          errors.push(String(sendErr && sendErr.message ? sendErr.message : sendErr));
          fbPostSafe('/System/EmailLogs', {
            jobId: job.id,
            campaignId: job.campaignId || '',
            templateId: job.templateId,
            to: rec.email,
            status: 'failed',
            error: String(sendErr && sendErr.message ? sendErr.message : sendErr),
            timestamp: Date.now()
          });
        }
      }

      bumpSentSafe(sentCount);
      totalSent += sentCount;
      if (dedupeKey) fbPutSafe('/System/EmailDedupe/' + dedupeKey, { createdAt: Date.now(), jobId: job.id });

      var failed = sentCount < recipients.length;
      fbPatch('/System/EmailQueue/' + job.id, {
        status: failed ? 'partial' : 'sent',
        sentCount: sentCount,
        recipientCount: recipients.length,
        error: errors.length ? errors.slice(0, 3).join(' | ') : null,
        sentAt: Date.now()
      });
      markCampaign(job.campaignId, failed ? 'partial' : 'sent', errors[0] || '', sentCount, recipients.length);
      processed++;
    } catch (jobErr) {
      fbPatch('/System/EmailQueue/' + job.id, {
        status: 'failed',
        error: String(jobErr && jobErr.message ? jobErr.message : jobErr),
        failedAt: Date.now()
      });
      markCampaign(job.campaignId, 'failed', String(jobErr && jobErr.message ? jobErr.message : jobErr));
    }
  }

  return {
    processed: processed,
    sent: totalSent,
    jobsFound: jobs.length,
    remainingQuota: remaining
  };
}

/** Small cooldown so the public "process one job" action cannot be spammed. */
function queueProcessAllowed() {
  try {
    var props = PropertiesService.getScriptProperties();
    var last = Number(props.getProperty('lastQueueProcess') || 0);
    if (Date.now() - last < 5000) return false;
    props.setProperty('lastQueueProcess', String(Date.now()));
    return true;
  } catch (e) {
    return true;
  }
}

/** Separate cooldown for manual trial/rule cycle checks. */
function automationRunAllowed(tag) {
  try {
    var props = PropertiesService.getScriptProperties();
    var key = 'lastAutomationRun_' + String(tag || 'default');
    var last = Number(props.getProperty(key) || 0);
    if (Date.now() - last < 30000) return false;
    props.setProperty(key, String(Date.now()));
    return true;
  } catch (e) {
    return true;
  }
}

/** Read-only queue diagnostic used by the admin Email Center. */
function queueStatus() {
  var all = fbGetSafe('/System/EmailQueue') || {};
  var jobs = [];
  Object.keys(all).forEach(function (k) {
    var j = all[k];
    if (!j || typeof j !== 'object') return;
    jobs.push({
      id: k,
      templateId: j.templateId || '',
      event: j.event || 'campaign',
      status: String(j.status || 'queued'),
      audience: j.audience || 'custom',
      recipients: (Array.isArray(j.recipients) ? j.recipients : []).map(function (r) {
        return r && r.email ? r.email : '';
      }).filter(Boolean),
      attempts: Number(j.attempts || 0),
      sentCount: j.sentCount == null ? null : Number(j.sentCount),
      recipientCount: j.recipientCount == null ? null : Number(j.recipientCount),
      error: j.error || '',
      createdAt: j.createdAt || 0
    });
  });
  return jobs.slice(0, 50);
}

function markCampaign(campaignId, status, error, sentCount, total) {
  if (!campaignId) return;
  var patch = { status: status, error: error || '', updatedAt: Date.now() };
  if (sentCount != null) patch.sentCount = sentCount;
  if (total != null) patch.recipientCount = total;
  try { fbPatch('/System/EmailCampaigns/' + campaignId, patch); } catch (e) { /* non-blocking */ }
}

/* ------------------------------------------------------------------ *
 * 9. LICENSE EXPIRY WATCHER
 * ------------------------------------------------------------------ */

/**
 * License lifecycle engine.
 * Runs daily and sends EXACTLY ONE notice per milestone:
 *   7 days before, 3 days before, on the expiry date, and after expiry.
 * A missed milestone (for example the trigger was paused) falls back to the
 * generic license_expiring template so the user is still informed.
 * On expiry the workspace is also moved back to the free plan once.
 */
function istDayNumber(dateValue) {
  var d = dateValue instanceof Date ? dateValue : new Date(dateValue);
  var ymd = Utilities.formatDate(d, 'Asia/Kolkata', 'yyyy-MM-dd');
  return new Date(ymd + 'T00:00:00Z').getTime();
}

function licenseMilestone(days) {
  if (days < 0) return { id: 'license_expired', key: 'expired', days: days };
  if (days === 7) return { id: 'license_expiring_7day', key: '7day', days: 7 };
  if (days === 3) return { id: 'license_expiring_3day', key: '3day', days: 3 };
  if (days === 0) return { id: 'license_expiring_today', key: 'today', days: 0 };
  if (days > 0 && days < 7) return { id: 'license_expiring', key: 'generic-' + days, days: days };
  return null;
}

function checkLicenseExpiry() {
  var users = flattenUsers();
  var today = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd');
  var renewalUrl = CONFIG.loginUrl + '#/utilities/aboutus';
  var byWorkspace = {};
  var sent = 0;

  users.forEach(function (u) {
    var isOwner = !u.workspaceOwnerId;
    var groupId = isOwner ? u.userId : u.workspaceOwnerId;
    if (!groupId) return;
    if (!isOwner && !u.email) return;

    if (!byWorkspace[groupId]) {
      byWorkspace[groupId] = {
        owner: isOwner ? u : null,
        until: isOwner ? (u.licenseValidUntil || u.licenseExpiresAt || u.workspaceLicenseExpiry) : null,
        recipients: []
      };
    }
    if (u.email) {
      byWorkspace[groupId].recipients.push({
        email: String(u.email).toLowerCase(),
        name: u.name || 'User'
      });
    }
  });

  Object.keys(byWorkspace).forEach(function (groupId) {
    var group = byWorkspace[groupId];
    var owner = group.owner;
    if (!owner || !isLicensedUser(owner)) return;
    if (!group.until) return;

    var days = Math.round((istDayNumber(group.until) - istDayNumber(new Date())) / 86400000);
    var milestone = licenseMilestone(days);
    if (!milestone) return;

    // Deduplicate recipients while keeping the workspace owner first.
    var seen = {};
    var recipients = group.recipients.filter(function (r) {
      if (seen[r.email]) return false;
      seen[r.email] = true;
      return true;
    }).sort(function (a, b) {
      var ao = String(owner.email || '').toLowerCase() === a.email ? -1 : 1;
      var bo = String(owner.email || '').toLowerCase() === b.email ? -1 : 1;
      return ao - bo;
    }).slice(0, 25);
    if (!recipients.length) return;

    var expiryDate = new Date(group.until).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' });
    var vars = {
      workspaceName: owner.workspaceName || (owner.workspace && owner.workspace.WorkspaceSettings && owner.workspace.WorkspaceSettings.workspaceName) || 'Your workspace',
      workspaceId: owner.userId,
      planName: owner.workspacePlan || 'Multi-User Enterprise',
      expiryDate: expiryDate,
      daysRemaining: Math.max(0, days),
      renewalUrl: renewalUrl
    };
    if (milestone.key === 'expired') {
      vars.expiredAt = new Date(group.until).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
      vars.impactMessage = 'Team provisioning is disabled until the license is restored.';
    }

    // License notices are high-priority system mail: send immediately, never queue.
    // Daily dedupe prevents repeat sends if the checker is run manually.
    var result = sendUrgentNow(milestone.id, recipients, vars, {
      replyTo: CONFIG.supportEmail,
      event: 'license_' + milestone.key,
      source: 'license-watcher',
      dedupeKey: 'license|' + groupId + '|' + milestone.key + '|' + today
    });
    sent += Number(result.sent || 0);
  });

  return 'license-notices-sent:' + sent;
}

/* ------------------------------------------------------------------ *
 * 10. WEB APP ENTRY POINTS
 * ------------------------------------------------------------------ */

function parseInput(e) {
  var p = (e && e.parameter) || {};
  var vars = {};
  if (typeof p.vars === 'string' && p.vars.trim()) {
    try { vars = JSON.parse(p.vars); }
    catch (err) { throw new Error('vars must be valid JSON.'); }
  } else if (p.vars && typeof p.vars === 'object') {
    vars = p.vars;
  }
  Object.keys(p).forEach(function (k) {
    if (CONTROL_KEYS.indexOf(k) === -1 && !(k in vars)) vars[k] = p[k];
  });
  // These are control parameters for the gateway but also real {{tokens}} in
  // templates. Keep them available for preview/test rendering.
  ['name', 'email', 'otp', 'purpose', 'ipAddress', 'approxLocation',
    'device', 'browser'].forEach(function (k) {
    if (p[k] != null && p[k] !== '') vars[k] = p[k];
  });
  return { params: p, vars: vars };
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Accept parameter names used by the deprecated OTP endpoint. */
function normalizeLegacyParams(p) {
  p.appKey = p.appKey || p.app_key || '';
  p.ipAddress = p.ipAddress || p.ip || '';
  p.approxLocation = p.approxLocation || p.location ||
    [p.city, p.region, p.country].filter(Boolean).join(', ');
  return p;
}

function gatewayVersion() {
  return 'mail-gateway-api.gs|2026-11-28-session-only-auth-v24';
}

/** Server-side trace. Never logs OTP codes or tokens. */
function logGatewayRequest(action, p) {
  try {
    var emails = [];
    if (p.to) emails.push(String(p.to));
    if (p.email) emails.push(String(p.email));
    if (p.recipients) {
      try {
        var list = typeof p.recipients === 'string' ? JSON.parse(p.recipients) : p.recipients;
        if (Array.isArray(list)) {
          list.forEach(function (r) {
            if (r && r.email) emails.push(String(r.email));
          });
        }
      } catch (e) { emails.push(String(p.recipients)); }
    }
    Logger.log('UniTax mail request | action=' + action +
      ' | template=' + (p.templateId || '') +
      ' | event=' + (p.event || '') +
      ' | to=' + (emails.join(',') || '(audience resolved server-side)') +
      ' | purpose=' + (p.purpose || '') +
      ' | client=' + (p.clientVersion || ''));
  } catch (e) { /* logging must never break mail */ }
}

function logGatewayError(action, err) {
  try {
    Logger.log('UniTax mail error | action=' + action + ' | ' +
      String(err && err.message ? err.message : err));
  } catch (e) { /* logging must never break error response */ }
}

/** Run this in the Apps Script editor to verify the EDITOR has the new code. */
function showGatewayVersion() {
  return gatewayVersion();
}

function handleRequest(e) {
  try {
    var input = parseInput(e);
    var p = normalizeLegacyParams(input.params);
    var action = String(p.action || p.mode || 'send').toLowerCase();
    var legacyMode = String(p.mode || '').toLowerCase();

    // Backward compatibility for browsers still holding the old cached page:
    // old OTP used ?mode=send / ?mode=verify with ip/location parameters.
    if (!p.action && legacyMode === 'send' && p.email && (p.purpose || p.templateId)) {
      action = 'otp_send';
    }
    if (!p.action && legacyMode === 'verify' && p.email && p.otp) {
      action = 'otp_verify';
    }
    if (action === 'sendtemplate') action = 'send';

    logGatewayRequest(action, p);

    // M-01: the retired shared token is never accepted from a web caller.
    // Protected actions must present a verified Firebase ID token whose
    // sessionId matches an active server-issued session record.
    if (p.token || p.gatewayToken || p.mailGatewayToken || p.mail_gateway_token) {
      throw new Error('Shared gateway tokens are not accepted. Use a secure Firebase session.');
    }

    // Public health check: deployment/config confirmation only. No action
    // inventory, sheet identifiers or app key are exposed here.
    if (action === 'health' || action === 'diag' || action === 'version') {
      return jsonResponse({
        status: 'success',
        health: true,
        version: gatewayVersion(),
        authMode: 'firebase-id-token',
        webTokenAccepted: false,
        firebaseSecretConfigured: !!CONFIG.dbSecret,
        idTokenVerificationConfigured: !!CONFIG.firebaseApiKey,
        sessionTokensConfigured: !!(CONFIG.serviceAccountEmail && CONFIG.serviceAccountKey),
        sessionDays: CONFIG.sessionDays,
        audiencePaths: true
      });
    }

    // Only pre-auth/proof-bound actions are reachable with the public app key.
    // Everything else needs a verified Firebase ID token plus an active server
    // session. Time-driven jobs call internal Apps Script functions directly.
    var PUBLIC_ACTIONS = {
      otp_send: true, otp_verify: true,
      login_check: true, account_exists: true, master_login_check: true,
      signup_create: true, password_reset: true,
      trial_status: true, trial_activate: true, license_status: true
    };
    if (PUBLIC_ACTIONS[action]) {
      if (String(p.appKey || '') !== CONFIG.appKey) {
        return jsonResponse({ status: 'error', message: 'Invalid app key.' });
      }
    } else {
      p.gatewayIdentity = requireGatewayIdentity(p);
    }

    if (action === 'otp_send') return jsonResponse(handleOtpSend(p));
    if (action === 'otp_verify') return jsonResponse(handleOtpVerify(p));

    // Server-issued workload sessions. These keep the existing password/OTP
    // screens unchanged while giving RTDB rules a verifiable identity.
    if (action === 'login_check') return jsonResponse(handleLoginCheck(p));
    if (action === 'account_exists') return jsonResponse(handleAccountExists(p));
    if (action === 'master_login_check') return jsonResponse(handleMasterLoginCheck(p));
    if (action === 'signup_create') return jsonResponse(handleSignupCreate(p));
    if (action === 'password_reset') return jsonResponse(handlePasswordReset(p));
    if (action === 'session_revoke') return jsonResponse(handleSessionRevoke(p));
    if (action === 'trial_status') return jsonResponse(handleTrialStatus(p));
    if (action === 'trial_activate') return jsonResponse(handleTrialActivate(p));
    if (action === 'license_status') return jsonResponse(handleLicenseStatus(p));

    if (action === 'preview') {
      var preview = p.htmlCode
        ? renderCustomHtml(p.htmlCode, input.vars, p.templateId, p.subjectOverride)
        : renderTemplate(p.templateId, input.vars, p.strict);
      return jsonResponse({
        status: 'success',
        preview: true,
        templateId: preview.templateId,
        sender: preview.sender,
        subject: preview.subject,
        htmlBody: preview.htmlBody,
        textBody: preview.textBody
      });
    }

    // High-priority system/security/license mail: sent immediately, never queued.
    // Requires a verified Firebase session and is still allowlisted,
    // recipient-verified, cooldown-limited and quota-guarded.
    if (action === 'send_urgent') {
      return jsonResponse(Object.assign({ status: 'success' }, handleUrgentSend(p, input.vars)));
    }

    // Admin Email Center diagnostics and a one-job manual drain. These require
    // a verified Firebase session and are rate-limited by queueProcessAllowed().
    if (action === 'queue_status') {
      return jsonResponse({ status: 'success', jobs: queueStatus() });
    }
    if (action === 'process_queue_now') {
      if (!queueProcessAllowed()) {
        return jsonResponse({ status: 'error', message: 'Queue was just processed. Wait 5 seconds and try again.' });
      }
      return jsonResponse({ status: 'success', result: processEmailQueue(1) });
    }

    // Daily automation cycles. Rate-limited and idempotent: a manual re-run
    // cannot send the same reminder or conditional campaign twice.
    if (action === 'check_trial_expiry' || action === 'check_trial_reminders') {
      if (!automationRunAllowed('trial_expiry')) {
        return jsonResponse({ status: 'error', message: 'Trial reminders were just checked. Wait 30 seconds and try again.' });
      }
      return jsonResponse({ status: 'success', result: checkTrialExpiry() });
    }
    if (action === 'process_automation_rules' || action === 'run_automation_rules') {
      if (!automationRunAllowed('automation_rules')) {
        return jsonResponse({ status: 'error', message: 'Automation rules were just checked. Wait 30 seconds and try again.' });
      }
      return jsonResponse({ status: 'success', result: processAutomationRules() });
    }

    // Remaining send/queue actions were already authorized above by a verified
    // Firebase ID token and an active server session.

    if (action === 'send') {
      var rendered = renderTemplate(p.templateId, input.vars, p.strict);
      if (!p.to) throw new Error('to is required to send email.');
      var info = sendRenderedEmail(rendered, p, input.vars);
      fbPostSafe('/System/EmailLogs', {
        templateId: rendered.templateId,
        to: p.to,
        subject: rendered.subject,
        sender: rendered.sender,
        transport: info.transport,
        status: 'sent',
        source: 'direct-api',
        timestamp: Date.now()
      });
      return jsonResponse({
        status: 'success',
        templateId: rendered.templateId,
        sender: rendered.sender,
        to: p.to,
        subject: rendered.subject,
        transport: info.transport,
        listUnsubscribeHeader: !!info.listUnsubscribe,
        note: info.error || info.skippedBecause || ''
      });
    }

    if (action === 'test_send' || action === 'enqueue') {
      var key = enqueueSystemJob({
        templateId: p.templateId,
        event: action,
        category: String(p.category || 'transactional'),
        recipients: [{ email: p.to, name: (input.vars && input.vars.userName) || 'User' }],
        audience: 'custom',
        vars: input.vars,
        requestedBy: p.requestedBy || 'Master Administrator'
      });
      return jsonResponse({ status: 'success', queued: true, queueKey: key });
    }

    if (action === 'process_queue') {
      return jsonResponse({ status: 'success', result: processEmailQueue() });
    }

    if (action === 'check_licenses') {
      return jsonResponse({ status: 'success', result: checkLicenseExpiry() });
    }

    return jsonResponse({ status: 'error', message: 'Unknown action: ' + action });
  } catch (err) {
    logGatewayError(String((typeof action !== 'undefined' && action) || ''), err);
    return jsonResponse({ status: 'error', message: String(err && err.message ? err.message : err) });
  }
}

function doGet(e) { return handleRequest(e); }

function doPost(e) {
  var body = {};
  try {
    body = e && e.postData && e.postData.contents ? JSON.parse(e.postData.contents) : {};
  } catch (err) {
    return jsonResponse({ status: 'error', message: 'Invalid JSON body.' });
  }
  return handleRequest({ parameter: body });
}

/** Run once from the Apps Script editor to install all time triggers. */
function installUnitaxTriggers() {
  var handlers = ['processEmailQueue', 'checkLicenseExpiry', 'checkTrialExpiry', 'processAutomationRules'];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (handlers.indexOf(t.getHandlerFunction()) !== -1) {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('processEmailQueue').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('checkLicenseExpiry').timeBased().everyDays(1).atHour(6).create();
  ScriptApp.newTrigger('checkTrialExpiry').timeBased().everyDays(1).atHour(7).create();
  ScriptApp.newTrigger('processAutomationRules').timeBased().everyDays(1).atHour(8).create();
  return 'Triggers installed: processEmailQueue (1 min), checkLicenseExpiry (daily 06:00), checkTrialExpiry (daily 07:00), processAutomationRules (daily 08:00).';
}
