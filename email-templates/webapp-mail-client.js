/**
 * UniTax Pro - Web App Mail Client (industry-grade handlers)
 * ----------------------------------------------------------
 * Browser code NEVER contains the Apps Script MAIL_GATEWAY_TOKEN. The endpoint
 * is routing metadata only; protected actions carry a short-lived Firebase ID
 * token that the gateway verifies against the active server session.
 *
 * - System, security, account, license and alert emails are HIGH PRIORITY.
 *   They are sent immediately through `action=send_urgent` and are NEVER queued.
 * - OTP send / verify call the Apps Script Web App directly because OTP must be
 *   generated and verified server-side. No secret is required for those actions.
 * - Preview is read-only and also needs no secret.
 * - Only promotional campaigns and custom_message are queued to Firebase. The
 *   Apps Script time trigger drains those bulk jobs one by one and marks status.
 */
(function () {
  'use strict';

  // Deployment URL is supplied by assets/js/mail-config.js at deploy time.
  // It is routing metadata only: every protected action is authorized with a
  // verified Firebase ID token plus the active session stored by the gateway.
  var ENDPOINT = String(window.UNITAX_MAIL_ENDPOINT || '').replace(/\/$/, '');
  // Public app identifier (NOT a secret). Only gates pre-auth/proof-bound actions.
  var APP_KEY = 'unitax-web-v5';
  var CLIENT_VERSION = '2026-11-28-id-token-auth-v31';
  var OUTBOX_KEY = 'unitax_mail_outbox_v1';
  var LOG_KEY = 'unitax_mail_log_v1';
  var SUPPORT_EMAIL = 'prounitax@gmail.com';
  var LOGIN_URL = 'https://krshnaunitax05.github.io/UniTaxPro/login.html';
  var ADMIN_URL = 'https://krshnaunitax05.github.io/UniTaxPro/admin.html';

  // Console tracing. Set UnitaxMail.setDebug(false) to silence it.
  // Never logs OTP codes, tokens, or full request URLs.
  var MAIL_DEBUG = true;

  function mailLog(direction, detail) {
    if (!MAIL_DEBUG || typeof console === 'undefined') return;
    var clean = {};
    Object.keys(detail || {}).forEach(function (k) {
      if (['otp', 'token', 'idToken', 'accessToken', 'firebaseToken', 'authToken',
        'passwordHash', 'proofId', 'MAIL_GATEWAY_TOKEN'].indexOf(k) !== -1) {
        clean[k] = '[redacted]';
      } else if (detail[k] !== undefined) {
        clean[k] = detail[k];
      }
    });
    var prefix = '%c[UniTax Mail] ' + direction;
    try {
      console.log(prefix, 'color:#0b5fff;font-weight:bold', new Date().toISOString(), clean);
    } catch (e) {
      console.log('[UniTax Mail] ' + direction, new Date().toISOString(), clean);
    }
  }

  function mailRecipients(value) {
    var list = value;
    if (typeof value === 'string' && value.trim()) {
      try { list = JSON.parse(value); } catch (e) { return [String(value)]; }
    }
    if (!Array.isArray(list)) list = list && list.email ? [list] : [];
    return list.map(function (r) {
      return typeof r === 'string' ? r : (r && r.email) || String(r);
    }).filter(Boolean);
  }

  function mailRequestSummary(params) {
    params = params || {};
    return {
      action: params.action,
      templateId: params.templateId,
      event: params.event,
      purpose: params.purpose,
      to: params.to || params.email || null,
      recipients: mailRecipients(params.recipients),
      campaignId: params.campaignId,
      clientVersion: params.clientVersion || CLIENT_VERSION
    };
  }

  function mailResponseSummary(data) {
    data = data || {};
    return {
      status: data.status,
      sent: data.sent,
      queued: data.queued,
      queueKey: data.queueKey,
      campaignId: data.campaignId,
      skipped: data.skipped,
      verified: data.verified,
      result: data.result || null,
      jobsFound: data.jobs ? data.jobs.length : null,
      message: data.message || data.error || ''
    };
  }

  if (MAIL_DEBUG && typeof console !== 'undefined') {
    try {
      console.debug('[UniTax Mail] ready', { clientVersion: CLIENT_VERSION, endpointConfigured: !!ENDPOINT });
    } catch (e) {}
  }

  function db() {
    if (typeof window.db !== 'undefined' && window.db) return window.db;
    if (typeof firebase !== 'undefined' && firebase.database) return firebase.database();
    throw new Error('Firebase database is not available.');
  }

  function nowIst() {
    return new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  }

  function browserName(ua) {
    ua = ua || navigator.userAgent;
    if (/Edg\//.test(ua)) return 'Microsoft Edge';
    if (/OPR\//.test(ua)) return 'Opera';
    if (/Firefox\//.test(ua)) return 'Firefox';
    if (/Chrome\//.test(ua)) return 'Chrome';
    if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return 'Safari';
    return 'Browser';
  }

  function deviceName(ua) {
    ua = ua || navigator.userAgent;
    if (/ipad|tablet/i.test(ua)) return 'Tablet';
    if (/mobile|android|iphone|ipod/i.test(ua)) return 'Mobile';
    return 'Desktop';
  }

  var IP_CACHE_KEY = 'unitax_ip_context_v1';

  function readGeoCache() {
    try {
      var raw = sessionStorage.getItem(IP_CACHE_KEY);
      if (!raw) return null;
      var cached = JSON.parse(raw);
      if (cached && cached.ip && cached.cachedAt && Date.now() - cached.cachedAt < 6 * 60 * 60 * 1000) {
        return cached;
      }
    } catch (e) { /* storage may be disabled */ }
    return null;
  }

  function saveGeoCache(ctx) {
    try {
      sessionStorage.setItem(IP_CACHE_KEY, JSON.stringify(Object.assign({ cachedAt: Date.now() }, ctx)));
    } catch (e) { /* storage may be disabled */ }
  }

  function fetchGeoJson(url, timeoutMs) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, timeoutMs || 2500);
    return fetch(url, { signal: controller.signal, cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .finally(function () { clearTimeout(timer); });
  }

  function normaliseGeo(geo, source) {
    if (!geo) return null;
    var ip = geo.ip || geo.ipAddress || '';
    if (!ip) return null;
    var city = geo.city || geo.cityName || '';
    var region = geo.region || geo.state || geo.regionName || '';
    var country = geo.country || geo.country_name || geo.countryName || '';
    var lat = geo.latitude != null ? String(geo.latitude) : (geo.lat != null ? String(geo.lat) : '');
    var lon = geo.longitude != null ? String(geo.longitude) : (geo.lon != null ? String(geo.lon) : '');
    return {
      ip: String(ip),
      location: [city, region, country].filter(Boolean).join(', ') ||
        (lat && lon ? lat + ', ' + lon : ''),
      source: source || 'geo'
    };
  }

  async function lookupIpWho() {
    var g = await fetchGeoJson('https://ipwho.is/', 2500);
    if (g.success === false || !g.ip) throw new Error(g.message || 'ipwho.is lookup failed');
    return normaliseGeo(g, 'ipwho.is');
  }

  async function lookupIpApi() {
    var g = await fetchGeoJson('https://ipapi.co/json/', 2500);
    if (g.error || !g.ip) throw new Error(g.reason || 'ipapi.co lookup failed');
    return normaliseGeo(g, 'ipapi.co');
  }

  async function lookupFreeIpApi() {
    var g = await fetchGeoJson('https://freeipapi.com/api/json', 2500);
    if (!g.ipAddress) throw new Error('freeipapi lookup failed');
    return normaliseGeo(g, 'freeipapi.com');
  }

  async function lookupIpify() {
    var g = await fetchGeoJson('https://api.ipify.org?format=json', 2500);
    if (!g.ip) throw new Error('ipify lookup failed');
    return normaliseGeo(g, 'ipify');
  }

  async function context() {
    var c = null;
    if (typeof window.getOtpContext === 'function') {
      try { c = await window.getOtpContext(); } catch (e) { /* ignore */ }
    }
    if (!c || !c.ip) c = readGeoCache();
    if (!c || !c.ip) {
      var providers = [lookupIpWho, lookupIpApi, lookupFreeIpApi, lookupIpify];
      for (var i = 0; i < providers.length; i++) {
        try {
          var found = await providers[i]();
          if (found && found.ip) {
            saveGeoCache(found);
            c = found;
            break;
          }
        } catch (e) { /* never block mail on a failed lookup */ }
      }
    }
    // Empty values let the gateway remove the whole context block instead of
    // printing a "Not available" badge. A failed lookup never blocks OTP/mail.
    return {
      ipAddress: (c && c.ip) || '',
      approxLocation: (c && c.location) || '',
      device: deviceName(),
      browser: browserName()
    };
  }

  async function baseVars(extra) {
    var ctx = await context();
    return Object.assign({
      appName: 'UniTax Pro',
      supportEmail: SUPPORT_EMAIL,
      year: new Date().getFullYear(),
      loginUrl: LOGIN_URL,
      // Placeholder link until each scenario gets its final destination.
      actionUrl: LOGIN_URL,
      unsubscribeUrl: LOGIN_URL,
      ipAddress: ctx.ipAddress,
      approxLocation: ctx.approxLocation,
      device: ctx.device,
      browser: ctx.browser
    }, extra || {});
  }

  function hashKey(text) {
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    text = String(text || '');
    for (var i = 0; i < text.length; i++) {
      h1 ^= text.charCodeAt(i); h1 = (h1 * 16777619) >>> 0;
      h2 ^= text.charCodeAt(i); h2 = (h2 * 65599 + 7) >>> 0;
    }
    return h1.toString(36) + '-' + h2.toString(36);
  }

  function outboxId(item) {
    if (item && item.id) return String(item.id);
    return hashKey(JSON.stringify(item || {})) + '-' + Date.now().toString(36);
  }

  function readOutbox() {
    var items;
    try { items = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); }
    catch (e) { items = []; }
    if (!Array.isArray(items)) items = [];
    // Legacy records were marked "queued" and retried on every page load.
    // They are failed deliveries now and are only retried from the Retry button.
    // A successful retry is kept as status "log" so it stays visible in the table.
    return items.map(function (item) {
      var rec = Object.assign({}, item || {});
      rec.id = String(rec.id || outboxId(rec));
      var status = String(rec.status || '').toLowerCase();
      rec.status = (status === 'log' || status === 'sent') ? 'log' : 'failed';
      if (rec.status === 'log') {
        rec.sentAt = rec.sentAt || Date.now();
      } else {
        rec.error = rec.error || rec.errorMessage || 'Delivery failed; retry manually from the admin Email Center.';
      }
      if (!rec.createdAt) rec.createdAt = Date.now();
      return rec;
    });
  }

  function writeOutbox(items) {
    try { localStorage.setItem(OUTBOX_KEY, JSON.stringify((items || []).slice(0, 100))); }
    catch (e) { /* storage full / disabled */ }
  }

  function readLocalLogs() {
    try {
      var rows = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
      return Array.isArray(rows) ? rows : [];
    } catch (e) { return []; }
  }

  function saveLocalLog(entry) {
    var rows = readLocalLogs();
    rows.unshift(Object.assign({}, entry || {}, {
      id: outboxId(entry),
      status: 'log',
      createdAt: Date.now()
    }));
    try { localStorage.setItem(LOG_KEY, JSON.stringify(rows.slice(0, 200))); }
    catch (e) { /* storage full / disabled */ }
  }

  function saveToOutbox(entry) {
    var box = readOutbox();
    var rec = Object.assign({}, entry || {}, {
      id: outboxId(entry),
      status: 'failed',
      createdAt: Date.now(),
      error: (entry && entry.error) || 'Delivery failed; retry manually from the admin Email Center.'
    });
    box.push(rec);
    writeOutbox(box);
    return rec;
  }

  function outboxJobPayload(item) {
    var payload = Object.assign({}, item || {});
    ['id', 'status', 'error', 'errorMessage', 'createdAt', 'lastAttemptAt', 'localFailedAt'].forEach(function (k) {
      delete payload[k];
    });
    return payload;
  }

  function outboxSummary(item) {
    return {
      id: item && item.id,
      action: item && item.action,
      templateId: (item && item.templateId) || (item && item.params && item.params.templateId),
      event: (item && item.event) || (item && item.params && item.params.event),
      error: item && item.error
    };
  }

  /**
   * Manual-only retry of one failed delivery. Nothing calls this automatically.
   * On success the record is kept and marked "log"; on failure it stays failed.
   */
  async function retryOutboxItem(id) {
    var box = readOutbox();
    var index = -1;
    for (var i = 0; i < box.length; i++) {
      if (String(box[i].id) === String(id)) { index = i; break; }
    }
    if (index === -1) return { success: false, error: 'Failed mail record not found.' };

    var item = box[index];
    if (String(item.status || '').toLowerCase() === 'log') {
      return { success: true, id: String(item.id), alreadyLogged: true };
    }
    mailLog('MANUAL RETRY START', outboxSummary(item));
    try {
      if (item.action === 'send_urgent') {
        await gatewayCall(item.params);
      } else {
        await db().ref('System/EmailQueue').push(outboxJobPayload(item));
      }
      box[index] = Object.assign({}, item, {
        status: 'log',
        sentAt: Date.now(),
        lastAttemptAt: Date.now(),
        error: ''
      });
      writeOutbox(box);
      mailLog('MANUAL RETRY SUCCESS', Object.assign(outboxSummary(box[index]), { status: 'log' }));
      return { success: true, id: String(item.id), status: 'log' };
    } catch (e) {
      var message = e && e.message ? e.message : String(e);
      box[index] = Object.assign({}, item, {
        status: 'failed',
        error: message,
        lastAttemptAt: Date.now()
      });
      writeOutbox(box);
      mailLog('MANUAL RETRY FAILED', Object.assign(outboxSummary(box[index]), { message: message }));
      return { success: false, id: String(item.id), error: message };
    }
  }

  /** Manual bulk retry for an operator. Never called on page load. */
  async function flushOutbox() {
    var items = readOutbox().filter(function (item) {
      return String(item.status || '').toLowerCase() !== 'log';
    });
    if (!items.length) return { retried: 0, remaining: 0 };
    mailLog('OUTBOX FLUSH START', { count: items.length });
    var retried = 0;
    for (var i = 0; i < items.length; i++) {
      var result = await retryOutboxItem(items[i].id);
      if (result.success) retried++;
    }
    var remaining = readOutbox().length;
    mailLog('OUTBOX FLUSH DONE', { retried: retried, remaining: remaining });
    return { retried: retried, remaining: remaining };
  }

  /** Write a queue job; keep a local copy if Firebase is unreachable. */
  async function enqueue(job) {
    var record = Object.assign({
      status: 'queued',
      attempts: 0,
      createdAt: Date.now(),
      requestedBy: 'system',
      category: 'transactional'
    }, job);
    if (!record.idempotencyKey) {
      record.idempotencyKey = hashKey((record.event || record.templateId) + '|' +
        (record.to || '') + '|' + (record.vars && record.vars.userEmail || '') + '|' + Date.now());
    }
    mailLog('QUEUE WRITE', {
      templateId: record.templateId,
      event: record.event,
      category: record.category,
      campaignId: record.campaignId,
      recipients: mailRecipients(record.recipients),
      audience: record.audience,
      status: record.status
    });
    try {
      var ref = await db().ref('System/EmailQueue').push(record);
      mailLog('QUEUE KEY', {
        templateId: record.templateId,
        campaignId: record.campaignId,
        queueKey: ref.key,
        recipients: mailRecipients(record.recipients)
      });
      return { queued: true, key: ref.key };
    } catch (e) {
      var failed = saveToOutbox(Object.assign({}, record, {
        action: 'enqueue',
        error: e.message,
        localFailedAt: Date.now()
      }));
      mailLog('QUEUE WRITE FAILED', {
        templateId: record.templateId,
        recipients: mailRecipients(record.recipients),
        error: e.message,
        savedToOutbox: true,
        status: 'failed',
        autoRetry: false,
        outboxId: failed.id
      });
      return { queued: false, local: true, failed: true, outboxId: failed.id, error: e.message };
    }
  }

  function friendlyGatewayError(message) {
    var m = String(message || '').toLowerCase();
    if (m.indexOf('unauthorized') !== -1 || m.indexOf('invalid app key') !== -1) {
      return new Error('The deployed Apps Script is still using the OLD gateway. ' +
        'Paste mail-gateway-api.gs into the script, save, then Deploy -> Manage deployments -> New version. ' +
        'Then hard-refresh this page. (' + message + ')');
    }
    return new Error(message || 'Mail gateway request failed.');
  }

  /** Short-lived Firebase ID token for the active server session, if any. */
  async function currentGatewayIdToken() {
    if (!window.ServerSession || typeof ServerSession.load !== 'function') return '';
    var saved = ServerSession.load();
    if (!saved) return '';
    var auth = window.firebase && firebase.auth ? firebase.auth() : null;
    var user = auth && auth.currentUser;
    if (!user || String(user.uid) !== String(saved.userId)) return '';
    try { return await user.getIdToken(); }
    catch (e) { return ''; }
  }

  async function gatewayCall(params) {
    params = params || {};
    if (!ENDPOINT) {
      throw new Error('Mail gateway endpoint is not configured. Load assets/js/mail-config.js before this client.');
    }
    var summary = mailRequestSummary(Object.assign({ clientVersion: CLIENT_VERSION }, params));
    mailLog('REQUEST ->', summary);

    var clean = {};
    Object.keys(Object.assign({ appKey: APP_KEY, clientVersion: CLIENT_VERSION }, params))
      .forEach(function (k) {
        var v = params[k];
        if (v !== undefined && v !== null) clean[k] = v;
        else if (k === 'appKey') clean[k] = APP_KEY;
        else if (k === 'clientVersion') clean[k] = CLIENT_VERSION;
      });
    var idToken = await currentGatewayIdToken();
    if (idToken) clean.idToken = idToken;
    var query = new URLSearchParams(clean);
    // Never put a bearer token in a URL. Pasted HTML can also exceed browser
    // URL limits, so authenticated calls use a plain text POST body (a CORS
    // simple request, no preflight needed).
    var usePost = !!idToken || !!params.htmlCode || query.toString().length > 6000;
    var request = usePost
      ? fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify(clean),
          cache: 'no-store'
        })
      : fetch(ENDPOINT + '?' + query.toString(), { cache: 'no-store' });

    var data;
    try {
      var r = await request;
      if (!r.ok) throw new Error('Mail gateway returned HTTP ' + r.status);
      data = await r.json();
    } catch (err) {
      mailLog('NETWORK ERROR <-', Object.assign(summary, {
        endpointConfigured: true,
        message: err && err.message ? err.message : String(err)
      }));
      throw err;
    }
    var result = Object.assign(mailResponseSummary(data), {
      action: summary.action,
      templateId: summary.templateId,
      recipients: summary.recipients
    });
    if (!data || data.status === 'error') {
      var message = (data && data.message) || 'Mail gateway request failed.';
      mailLog('GATEWAY ERROR <-', Object.assign(result, { message: message }));
      throw friendlyGatewayError(message);
    }
    mailLog('RESPONSE <-', result);
    return data;
  }

  /* ------------------------------------------------------------------ *
   * EVENT HELPERS
   * ------------------------------------------------------------------ */

  /** Send a high-priority system/security/license email immediately, never queued. */
  async function sendUrgent(templateId, payload, event, recipients, options) {
    payload = payload || {};
    options = options || {};
    var list = recipients || (payload.email ? [{
      email: payload.email,
      name: payload.name || 'User',
      vars: payload
    }] : []);
    list = list.filter(function (r) { return r && r.email; });
    if (!list.length) {
      mailLog('PRIORITY SKIPPED', { templateId: templateId, event: event, reason: 'no recipient email' });
      return Promise.resolve({ sent: 0, skipped: 'no recipient email' });
    }

    var params = {
      action: 'send_urgent',
      templateId: templateId,
      recipients: JSON.stringify(list),
      event: event || templateId,
      vars: JSON.stringify(payload),
      replyTo: payload.replyTo || SUPPORT_EMAIL
    };
    if (options.dedupeKey) params.dedupeKey = options.dedupeKey;
    if (options.cooldownSeconds) params.cooldownSeconds = options.cooldownSeconds;

    mailLog('PRIORITY PREPARE', {
      templateId: templateId,
      event: event || templateId,
      recipients: mailRecipients(params.recipients),
      delivery: 'direct-immediate',
      queued: false
    });

    try {
      var result = await gatewayCall(params);
      var out = Object.assign({ sent: Number(result.sent || 0) }, result);
      mailLog('PRIORITY RESULT', {
        templateId: templateId,
        event: event || templateId,
        recipients: mailRecipients(params.recipients),
        sent: out.sent,
        status: out.status
      });
      saveLocalLog({
        templateId: templateId,
        event: event || templateId,
        recipients: mailRecipients(params.recipients),
        sent: out.sent,
        source: 'direct-urgent',
        result: out.status || 'success'
      });
      return out;
    } catch (e) {
      var failed = saveToOutbox({
        action: 'send_urgent',
        templateId: templateId,
        event: event || templateId,
        params: params,
        error: e.message,
        localFailedAt: Date.now()
      });
      mailLog('PRIORITY FAILED', {
        templateId: templateId,
        event: event || templateId,
        recipients: mailRecipients(params.recipients),
        error: e.message,
        savedToOutbox: true,
        status: 'failed',
        autoRetry: false,
        outboxId: failed.id,
        outboxCount: readOutbox().length
      });
      return { sent: 0, failed: true, offline: true, outboxId: failed.id, error: e.message };
    }
  }

  function oneRecipient(templateId, payload, event) {
    return sendUrgent(templateId, payload, event);
  }

  function resolvePurposeTemplate(purpose) {
    switch (String(purpose || '').toLowerCase()) {
      case 'signup': return 'otp_signup';
      case 'forgot': return 'forgot_password';
      case 'master-admin': return 'otp_master_2fa';
      case 'resend': return 'otp_resend';
      case 'login':
      default: return 'otp_login';
    }
  }

  /**
   * Resolve a group audience from the live Firebase directories. This is the
   * same function used by "Count matching recipients", so the count and the
   * queued recipients can never disagree. The result is materialised into the
   * queue job, which means delivery no longer depends on a gateway-side
   * audience resolver being deployed.
   */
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

  function trialRecord(u) {
    return (u && u._trial && typeof u._trial === 'object') ? u._trial : {};
  }

  function trialState(u) {
    var trial = trialRecord(u);
    var status = String(trial.status || '').toLowerCase();
    var expiryMs = new Date(trial.expiresAt || trial.endDate || '').getTime();
    expiryMs = isFinite(expiryMs) ? expiryMs : 0;
    if (status === 'not_started' || (!status && !expiryMs)) return 'not_started';
    if (status === 'expired' || (expiryMs && expiryMs <= Date.now())) return 'expired';
    if (['trial', 'granted', 'active'].indexOf(status) !== -1 || expiryMs) return 'active';
    return status || 'unknown';
  }

  function istDayNumberClient(ms) {
    // Shift to IST, then read UTC calendar parts. Avoids locale-dependent date strings.
    var d = new Date(Number(ms) + (5.5 * 3600000));
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }

  function trialDays(u) {
    var ms = new Date(trialRecord(u).expiresAt || trialRecord(u).endDate || '').getTime();
    if (!isFinite(ms) || !ms) return null;
    return Math.round((istDayNumberClient(ms) - istDayNumberClient(Date.now())) / 86400000);
  }

  function isOwnerRow(u) {
    return !!(u && (u._isOwner === true || !u.workspaceOwnerId || u.workspaceOwnerId === u.userId));
  }

  function matchesClientConditions(u, c) {
    var email = String(u.email || '').toLowerCase();
    var name = String(u.name || u.userName || '').toLowerCase();
    var licensed = u.multiUserLicensed === true ||
      ['multi_user', 'enterprise'].indexOf(String(u.workspacePlan || u._workspacePlan || '').toLowerCase()) !== -1;

    var license = String(c.license || '').toLowerCase();
    if (license === 'licensed' && !licensed) return false;
    if (license === 'free' && licensed) return false;
    var status = String(c.status || '').toLowerCase();
    if (status && String(u.status || u._workspaceStatus || 'active').toLowerCase() !== status) return false;
    var role = String(c.role || '').toLowerCase();
    if (role && String(u.role || '').toLowerCase() !== role) return false;
    var plan = String(c.workspacePlan || '').toLowerCase();
    if (plan && String(u._workspacePlan || u.workspacePlan || '').toLowerCase() !== plan) return false;
    var wsId = String(c.workspaceId || '').trim();
    if (wsId && u._workspaceId !== wsId && u.workspaceOwnerId !== wsId && u.userId !== wsId) return false;
    if (c.userId && u.userId !== c.userId) return false;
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
      var days = trialDays(u);
      if (days == null) return false;
      if (exact != null && days !== exact) return false;
      if (lte != null && days > lte) return false;
      if (gte != null && days < gte) return false;
      if (milestones.length && milestones.indexOf(days) === -1) return false;
    }

    if (c.daysToExpiry) {
      var until = u.licenseValidUntil || u.licenseExpiresAt || u.workspaceLicenseExpiry;
      if (!until) return false;
      var licenseDays = (new Date(until).getTime() - Date.now()) / 86400000;
      if (licenseDays < 0 || licenseDays > Number(c.daysToExpiry)) return false;
    }
    return true;
  }

  async function resolveAudienceClient(conditions, audience) {
    conditions = conditions || {};
    var byEmail = {};
    var rows = [];
    function addUser(id, u, ownerId) {
      if (!u || typeof u !== 'object' || !u.email) return;
      var key = String(u.email).toLowerCase();
      if (byEmail[key]) {
        // Merge duplicates. A workspace member can also exist in Utilities/Users
        // with a free role while the workspace record marks them administrator.
        var cur = byEmail[key];
        ['name', 'role', 'masterControl', 'status', 'workspaceName', 'workspaceId',
          'workspaceOwnerId', 'workspacePlan', 'licenseValidUntil'].forEach(function (k) {
          if (!cur[k] && u[k]) cur[k] = u[k];
        });
        if (['administrator', 'super_administrator'].indexOf(String(u.role || '').toLowerCase()) !== -1) {
          cur.role = u.role;
        }
        if (u.multiUserLicensed === true) cur.multiUserLicensed = true;
        return;
      }
      var rec = Object.assign({ userId: u.userId || id, workspaceOwnerId: ownerId || u.workspaceOwnerId || '' }, u);
      byEmail[key] = rec;
      rows.push(rec);
    }
    for (const path of ['Users', 'Utilities/Users', 'Utilities/PlatformMaster/Admins']) {
      var snap = await db().ref(path).once('value');
      var data = snap.val() || {};
      Object.keys(data).forEach(function (id) { addUser(id, data[id], ''); });
    }
    var wsSnap = await db().ref('Workspaces').once('value');
    var workspaces = wsSnap.val() || {};
    var settingsById = {};
    await Promise.all(Object.keys(workspaces).map(async function (id) {
      var s = await db().ref('Workspaces/' + id + '/Settings').once('value');
      settingsById[id] = s.val() || {};
    }));

    Object.keys(workspaces).forEach(function (id) {
      var ws = workspaces[id] || {};
      var settings = settingsById[id] || {};
      var trial = settings.trial || {};
      var ownerEmail = String(settings.ownerEmail || ws.ownerEmail || '').toLowerCase();
      var owner = rows.find(function (r) {
        return r.userId === id || (ownerEmail && String(r.email).toLowerCase() === ownerEmail);
      });
      if (!owner && ownerEmail) {
        owner = {
          userId: id,
          email: ownerEmail,
          name: settings.ownerName || 'User',
          role: 'administrator',
          workspaceOwnerId: ''
        };
        rows.push(owner);
      }
      function decorate(rec, isOwner) {
        rec._workspaceId = id;
        rec._workspacePlan = settings.workspacePlan || rec.workspacePlan || '';
        rec._workspaceStatus = ws.status || settings.status || rec.status || '';
        // In-memory only. Never written to a user node, rule, queue or storage.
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
        var member = rows.find(function (r) {
          return r.userId === mid && (r.workspaceOwnerId === id || r.workspaceOwnerId === '');
        });
        if (!member) {
          member = Object.assign({ userId: mid, workspaceOwnerId: id }, data);
          rows.push(member);
        }
        decorate(member, false);
        member.workspaceOwnerId = id;
      });
    });

    var aud = String(audience || '').toLowerCase();
    var includeMembers = conditions.includeMembers === true ||
      String(conditions.includeMembers).toLowerCase() === 'true';
    return rows.filter(function (u) {
      if (!u.email) return false;
      if (aud === 'trial_expiring') {
        var ms = parseList(conditions.milestones || conditions.trialMilestones || '7,3,0')
          .map(Number).filter(function (n) { return isFinite(n); });
        if (!ms.length) ms = [7, 3, 0];
        if (trialState(u) !== 'active' || ms.indexOf(trialDays(u)) === -1) return false;
      } else if (aud === 'owners') {
        if (['administrator', 'super_administrator'].indexOf(String(u.role || '').toLowerCase()) === -1) return false;
      } else if (aud === 'licensed') {
        var licensed = u.multiUserLicensed === true ||
          ['multi_user', 'enterprise'].indexOf(String(u.workspacePlan || u._workspacePlan || '').toLowerCase()) !== -1;
        if (!licensed) return false;
      } else if (aud === 'standard') {
        var stdLicensed = u.multiUserLicensed === true ||
          ['multi_user', 'enterprise'].indexOf(String(u.workspacePlan || u._workspacePlan || '').toLowerCase()) !== -1;
        if (stdLicensed) return false;
      } else if (aud === 'operators') {
        if (String(u.role || '').toLowerCase() !== 'operator') return false;
      } else if (aud === 'inactive') {
        if (String(u.status || 'active').toLowerCase() !== 'suspended') return false;
      }
      var ownerOnly = ['conditions', 'trial_expiring', 'owners'].indexOf(aud) !== -1;
      if (ownerOnly && !includeMembers && !isOwnerRow(u)) return false;
      return matchesClientConditions(u, conditions);
    });
  }

  /** Convert a counted audience into queue-ready recipient records. */
  async function materializeAudience(conditions, audience) {
    var users = await resolveAudienceClient(conditions, audience);
    return users.map(function (u) {
      return {
        email: u.email,
        name: u.name || 'User',
        vars: {
          userName: u.name || 'User',
          userEmail: u.email,
          workspaceName: u.workspaceName || '',
          workspaceId: u.workspaceId || u.workspaceOwnerId || u.userId || '',
          roleName: u.role || 'Standard User'
        }
      };
    });
  }

  var UnitaxMail = {
    endpoint: ENDPOINT,
    version: CLIENT_VERSION,
    htmlTemplateIds: {
      // Real sheet rows are used only for sender identity and subject fallback.
      // This keeps pasted-HTML sends compatible with gateways before v16.
      promotional: 'promotion_release',
      personal: 'custom_message'
    },

    /** Verify which Apps Script version is actually deployed. */
    health: function () {
      return gatewayCall({ action: 'health' });
    },

    /** Change the Web App URL without editing this file. */
    setEndpoint: function (url) {
      if (!url) throw new Error('Endpoint URL is required.');
      ENDPOINT = String(url).replace(/\/$/, '');
      UnitaxMail.endpoint = ENDPOINT;
      mailLog('ENDPOINT CHANGED', { endpointConfigured: true });
      return ENDPOINT;
    },

    /** Enable or disable browser console mail tracing. */
    setDebug: function (enabled) {
      MAIL_DEBUG = enabled !== false;
      mailLog('DEBUG TOGGLE', { enabled: MAIL_DEBUG });
      return MAIL_DEBUG;
    },

    /** One-click priority delivery test. Recipient must be a registered user. */
    selfTest: function (email) {
      if (!email) throw new Error('Provide a registered user email for the mail self-test.');
      mailLog('SELF TEST', { email: email, templateId: 'system_alert', delivery: 'direct-immediate' });
      return UnitaxMail.systemAlert({
        email: email,
        name: 'Mail Self Test',
        alertTitle: 'Mail delivery test',
        alertMessage: 'This confirms priority system mail is working.',
        actionRequired: 'No action is required.',
        detailsUrl: LOGIN_URL
      });
    },

    /* --- OTP: generated and verified server-side by Apps Script --- */
    otp: {
      send: async function (email, purpose, extra) {
        var vars = await baseVars(extra || {});
        var templateId = (extra && extra.templateId) || resolvePurposeTemplate(purpose);
        mailLog('OTP SEND', {
          email: email,
          purpose: purpose || 'login',
          templateId: templateId,
          ipAddress: vars.ipAddress,
          approxLocation: vars.approxLocation,
          note: 'OTP value is generated server-side and is never logged.'
        });
        return gatewayCall({
          action: 'otp_send',
          templateId: templateId,
          email: email,
          purpose: purpose || 'login',
          name: vars.userName || 'User',
          ipAddress: vars.ipAddress,
          approxLocation: vars.approxLocation,
          device: vars.device,
          browser: vars.browser
        });
      },
      verify: function (email, otp, purpose) {
        mailLog('OTP VERIFY', {
          email: email,
          purpose: purpose || 'login',
          note: 'OTP value is redacted from console logs.'
        });
        return gatewayCall({
          action: 'otp_verify',
          email: email,
          otp: otp,
          purpose: purpose || 'login'
        });
      }
    },

    /* --- Server-issued workload sessions (secure RTDB CRUD identity) --- */
    session: {
      revoke: function (userId, sessionId) {
        return gatewayCall({
          action: 'session_revoke',
          userId: userId,
          sessionId: sessionId
        });
      }
    },

    /* --- Pre-auth account actions. Passwords are sent only as the existing browser hash. --- */
    auth: {
      loginCheck: function (email, passwordHash) {
        return gatewayCall({ action: 'login_check', email: email, passwordHash: passwordHash });
      },
      accountExists: function (email) {
        return gatewayCall({ action: 'account_exists', email: email });
      },
      masterLoginCheck: function (email, passwordHash) {
        return gatewayCall({ action: 'master_login_check', email: email, passwordHash: passwordHash });
      },
      signupCreate: function (input) {
        input = input || {};
        return gatewayCall({
          action: 'signup_create',
          proofId: input.proofId,
          name: input.name,
          email: input.email,
          passwordHash: input.passwordHash,
          consentAcceptedAt: input.consentAcceptedAt || Date.now()
        });
      },
      passwordReset: function (input) {
        input = input || {};
        return gatewayCall({
          action: 'password_reset',
          proofId: input.proofId,
          email: input.email,
          passwordHash: input.passwordHash
        });
      }
    },

    /* --- Trial state is resolved server-side so public pages need no DB read access. --- */
    trial: {
      status: function (email) {
        return gatewayCall({ action: 'trial_status', email: email });
      },
      activate: function (input) {
        input = input || {};
        return gatewayCall({
          action: 'trial_activate',
          email: input.email,
          consent: JSON.stringify(input.consent || {})
        });
      },
      licenseStatus: function (email) {
        return gatewayCall({ action: 'license_status', email: email });
      }
    },

    /* --- Read-only preview for the admin Email Center --- */
    preview: function (templateId, vars, htmlCode, subjectOverride) {
      var payload = {
        action: 'preview',
        templateId: templateId,
        vars: JSON.stringify(vars || {})
      };
      if (htmlCode && String(htmlCode).trim()) payload.htmlCode = String(htmlCode);
      if (subjectOverride && String(subjectOverride).trim()) payload.subjectOverride = String(subjectOverride);
      return gatewayCall(payload);
    },

    /** Test send: queued (never exposes the Apps Script token in the browser). */
    testSend: function (templateId, to, vars) {
      return UnitaxMail.campaign({
        templateId: templateId,
        category: 'transactional',
        recipients: [{ email: to, name: (vars && vars.userName) || 'Test User', vars: vars || {} }],
        campaignTitle: 'Test send: ' + templateId,
        requestedBy: 'Master Administrator'
      });
    },

    /** Admin-authored personal message (the only non-promotional manual send). */
    customMessage: function (p) {
      p = p || {};
      return UnitaxMail.campaign({
        templateId: 'custom_message',
        category: 'custom',
        recipients: p.recipients || null,
        audience: p.audience || 'all',
        conditions: p.conditions || null,
        varMap: {
          userName: p.userName || 'User',
          messageTitle: p.messageTitle || 'A message from UniTax Pro',
          messageBody: p.messageBody || '',
          actionRequired: p.actionRequired || 'You may reply to this email if you need any assistance.',
          detailsUrl: p.detailsUrl || LOGIN_URL
        },
        subjectOverride: p.subjectOverride || p.messageTitle || '',
        replyTo: p.replyTo || SUPPORT_EMAIL,
        campaignTitle: p.campaignTitle || 'Personal message from UniTax Pro',
        requestedBy: p.requestedBy || 'Master Administrator',
        scheduledAt: p.scheduledAt || null
      });
    },

    /* --- Lifecycle events --- */
    accountCreated: function (p) {
      return oneRecipient('account_created', Object.assign({
        roleName: 'Standard User',
        createdBy: 'system',
        createdAt: nowIst()
      }, p), 'account_created');
    },

    accountDeleted: function (p) {
      return oneRecipient('account_deleted', Object.assign({
        deletedBy: 'Master Administrator',
        deletedAt: nowIst(),
        reason: 'Account removed by administrator'
      }, p), 'account_deleted');
    },

    userStatusChanged: function (p) {
      var suspended = String(p.status || '').toLowerCase() === 'suspended';
      return oneRecipient(suspended ? 'account_suspended' : 'account_reactivated', Object.assign({
        changedBy: 'Master Administrator',
        changedAt: nowIst(),
        reason: 'Changed by administrator',
        suspendedAt: nowIst(),
        suspendedBy: p.changedBy || 'Master Administrator',
        reactivatedAt: nowIst(),
        reactivatedBy: p.changedBy || 'Master Administrator',
        reactivationUrl: LOGIN_URL
      }, p), 'user_status_changed');
    },

    /** Workspace-wide suspension / reactivation: notify owner and all members immediately. */
    workspaceStatusChanged: function (p) {
      p = p || {};
      var suspended = String(p.status || '').toLowerCase() === 'suspended';
      var stamp = nowIst();
      var changedBy = p.changedBy || 'Master Administrator';
      var recipients = (p.recipients || []).filter(function (r) {
        return r && r.email;
      });
      if (!recipients.length) {
        return Promise.resolve({ sent: 0, skipped: 'no workspace recipients' });
      }
      var vars = Object.assign({
        changedBy: changedBy,
        changedAt: stamp,
        reason: suspended
          ? 'Workspace suspended by Master Administrator'
          : 'Workspace access restored by Master Administrator',
        suspendedAt: stamp,
        suspendedBy: changedBy,
        reactivatedAt: stamp,
        reactivatedBy: changedBy,
        reactivationUrl: LOGIN_URL,
        workspaceName: p.workspaceName || '',
        workspaceId: p.workspaceId || '',
        securityUrl: LOGIN_URL
      }, p.vars || {});
      return sendUrgent(
        suspended ? 'account_suspended' : 'account_reactivated',
        vars,
        'workspace_status_changed',
        recipients
      );
    },

    licenseChanged: function (p) {
      p = p || {};
      var renewed = p.renewal === true;
      var templateId = renewed
        ? 'license_renewed'
        : (p.grant ? 'workspace_licensed' : 'workspace_license_revoked');
      var stamp = nowIst();
      return oneRecipient(templateId, Object.assign({
        changedBy: 'Master Administrator',
        changedAt: stamp,
        planName: p.grant ? 'Multi-User Enterprise' : 'Standard User',
        memberLimit: p.grant ? 25 : 1,
        licensedAt: stamp,
        periodLabel: p.periodLabel || (p.grant ? 'Standard license period' : ''),
        expiryDate: p.expiryDate || '',
        daysValid: p.daysValid || p.licenseValidityDays || 0,
        previousExpiryDate: p.previousExpiryDate || '',
        renewedAt: stamp,
        renewalUrl: p.renewalUrl || LOGIN_URL + '#/utilities/aboutus',
        adminUrl: ADMIN_URL,
        revokedAt: stamp,
        revokedBy: p.changedBy || 'Master Administrator',
        impactMessage: p.impactMessage || 'Team provisioning is now unavailable until a license is granted again.'
      }, p), 'license_changed');
    },

    licenseExpiring: function (p) {
      return oneRecipient('license_expiring', Object.assign({
        planName: 'Multi-User Enterprise',
        renewalUrl: p.renewalUrl || LOGIN_URL + '#/utilities/aboutus'
      }, p), 'license_expiring');
    },

    licenseExpired: function (p) {
      return oneRecipient('license_expired', Object.assign({
        expiredAt: nowIst(),
        impactMessage: 'Team provisioning is disabled until the license is restored.',
        renewalUrl: p.renewalUrl || LOGIN_URL + '#/utilities/aboutus'
      }, p), 'license_expired');
    },

    /** Automatic confirmation when a workspace premium trial is activated. */
    trialActivated: function (p) {
      p = p || {};
      var stamp = p.startedAt || nowIst();
      return sendUrgent('trial_granted', Object.assign({
        workspaceName: p.workspaceName || '',
        workspaceId: p.workspaceId || '',
        startedAt: stamp,
        expiresAt: p.expiresAt || '',
        renewalUrl: p.renewalUrl || LOGIN_URL + '#/utilities/aboutus'
      }, p), 'trial_activated', null, {
        dedupeKey: p.dedupeKey || ('trial-activated|' + (p.email || '') + '|' + stamp)
      });
    },

    /** Automatic notice when a workspace premium trial ends. */
    trialRevoked: function (p) {
      p = p || {};
      var stamp = p.expiredAt || nowIst();
      return sendUrgent('trial_revoked', Object.assign({
        workspaceName: p.workspaceName || '',
        workspaceId: p.workspaceId || '',
        expiredAt: stamp,
        impactMessage: p.impactMessage || 'Premium modules and team provisioning are now paused. Your standard account and data remain safe.',
        renewalUrl: p.renewalUrl || LOGIN_URL + '#/utilities/aboutus'
      }, p), 'trial_revoked', null, {
        dedupeKey: p.dedupeKey || ('trial-revoked|' + (p.email || '') + '|' + stamp)
      });
    },

    passwordChanged: function (p) {
      return oneRecipient('password_changed', Object.assign({
        changedAt: nowIst(),
        securityUrl: LOGIN_URL + '#/utilities/profile'
      }, p), 'password_changed');
    },

    securityUpdate: function (p) {
      return oneRecipient(p.urgent ? 'security_alert' : 'security_update', Object.assign({
        actionRequired: 'No action is required.',
        securityUrl: LOGIN_URL + '#/utilities/profile'
      }, p), 'security_update');
    },

    suspiciousLogin: function (p) {
      return oneRecipient('suspicious_login_attempt', Object.assign({
        attemptedAt: nowIst(),
        blocked: 'Blocked',
        secureAccountUrl: LOGIN_URL + '#/utilities/profile'
      }, p), 'suspicious_login_attempt');
    },

    systemAlert: function (p) {
      return oneRecipient('system_alert', Object.assign({
        actionRequired: 'No action is required.',
        detailsUrl: LOGIN_URL + '#/utilities/aboutus'
      }, p), 'system_alert');
    },

    /* --- Promotional handler (admin-composable) --- */
    promotion: function (p) {
      return UnitaxMail.campaign({
        templateId: 'promotion_release',
        category: 'promotional',
        audience: p.audience || 'licensed',
        conditions: p.conditions || null,
        varMap: {
          version: p.version,
          headline: p.headline,
          featureList: p.featureList,
          releaseUrl: p.releaseUrl || LOGIN_URL,
          unsubscribeUrl: p.unsubscribeUrl || LOGIN_URL + 'unsubscribe.html'
        },
        requestedBy: p.requestedBy || 'Master Administrator'
      });
    },

    /**
     * Admin Email Center entry point.
     * payload = {
     *   templateId, category, recipients:[{email,name,vars}],
     *   audience, conditions, varMap, subjectOverride, replyTo, requestedBy,
     *   scheduledAt, campaignTitle
     * }
     */
    campaign: async function (payload) {
      payload = payload || {};
      if (!payload.templateId) throw new Error('templateId is required.');
      var SYSTEM_ONLY = {
        account_created: true, account_deleted: true, account_suspended: true,
        account_reactivated: true, password_changed: true, password_reset: true,
        security_update: true, security_alert: true, suspicious_login_attempt: true,
        account_security: true, workspace_licensed: true, license_renewed: true,
        workspace_license_revoked: true, license_expiring: true,
        license_expiring_7day: true, license_expiring_3day: true,
        license_expiring_today: true, license_expired: true,
        trial_granted: true, trial_revoked: true,
        trial_expiring_7day: true, trial_expiring_3day: true,
        trial_expiring_today: true, system_alert: true
      };
      if (SYSTEM_ONLY[payload.templateId]) {
        mailLog('CAMPAIGN BLOCKED', {
          templateId: payload.templateId,
          reason: 'system/security/license template cannot be queued',
          recipients: mailRecipients(payload.recipients)
        });
        throw new Error('System, security and license emails are high priority and are sent immediately. They cannot be queued as campaigns.');
      }
      var recipients = Array.isArray(payload.recipients) && payload.recipients.length > 0
        ? payload.recipients.slice()
        : null;
      var audienceLabel = payload.audience || (payload.conditions ? 'conditions' : 'custom');
      var recipientSource = 'list';
      if (!recipients && (payload.audience || payload.conditions)) {
        recipientSource = 'client-resolved';
        recipients = await materializeAudience(payload.conditions || {}, payload.audience);
        mailLog('AUDIENCE RESOLVED', {
          audience: audienceLabel,
          conditions: payload.conditions || null,
          recipients: mailRecipients(recipients)
        });
        if (!recipients.length) {
          throw new Error('No recipients matched the selected group. Change the group or use Individual email addresses.');
        }
      }
      if (!recipients) {
        throw new Error('Provide recipients, an audience, or audience conditions.');
      }
      var campaignId = payload.campaignId || ('CMP-' + Date.now() + '-' + hashKey(payload.templateId + (payload.campaignTitle || '')).slice(0, 6));
      var vars = await baseVars(payload.varMap || {});
      var baseJob = {
        templateId: payload.templateId,
        htmlCode: payload.htmlCode && String(payload.htmlCode).trim() ? String(payload.htmlCode) : '',
        event: 'campaign',
        category: payload.category || 'transactional',
        campaignId: campaignId,
        campaignTitle: payload.campaignTitle || payload.templateId,
        recipients: recipients,
        audience: audienceLabel,
        conditions: recipientSource === 'client-resolved' ? null : (payload.conditions || null),
        recipientSource: recipientSource,
        vars: vars,
        subjectOverride: payload.subjectOverride || '',
        replyTo: payload.replyTo || SUPPORT_EMAIL,
        requestedBy: payload.requestedBy || 'Master Administrator',
        scheduledAt: payload.scheduledAt || null,
        status: payload.scheduledAt ? 'scheduled' : 'queued',
        createdAt: Date.now(),
        attempts: 0
      };

      await db().ref('System/EmailCampaigns/' + campaignId).set({
        id: campaignId,
        title: baseJob.campaignTitle,
        templateId: baseJob.templateId,
        audience: baseJob.audience,
        requestedBy: baseJob.requestedBy,
        status: baseJob.status,
        scheduledAt: baseJob.scheduledAt,
        createdAt: baseJob.createdAt,
        recipientCount: recipients.length
      });

      mailLog('CAMPAIGN CREATE', {
        campaignId: campaignId,
        templateId: baseJob.templateId,
        category: baseJob.category,
        audience: baseJob.audience,
        recipients: mailRecipients(recipients),
        status: baseJob.status
      });

      /*
       * Automation rules use one queue job per person. The stable key makes a
       * repeated manual queue or a repeated daily cycle a no-op for that
       * recipient, so the same email type is delivered only once per day.
       */
      var jobs = [];
      if (payload.idempotentPerRecipient) {
        var istDate = new Date(Date.now() + (5.5 * 3600000)).toISOString().slice(0, 10);
        var dedupeBase = payload.idempotencyKey ||
          ('campaign|' + hashKey(payload.templateId + '|' + (payload.campaignTitle || '')).slice(0, 12) + '|' + istDate);
        jobs = recipients.map(function (rec) {
          return Object.assign({}, baseJob, {
            recipients: [rec],
            recipientCount: 1,
            idempotencyKey: dedupeBase + '|' + String(rec.email || '').toLowerCase()
          });
        });
      } else {
        baseJob.recipientCount = recipients.length;
        baseJob.idempotencyKey = payload.idempotencyKey || '';
        jobs = [baseJob];
      }

      var result = { queued: false, local: false, failed: false, key: null, queueKeys: [], outboxIds: [] };
      for (var i = 0; i < jobs.length; i++) {
        var one = await enqueue(jobs[i]);
        if (one.key) result.queueKeys.push(one.key);
        if (one.outboxId) result.outboxIds.push(one.outboxId);
        if (one.queued) result.queued = true;
        if (one.local) result.local = true;
        if (one.failed) result.failed = true;
      }
      result.key = result.queueKeys[0] || null;
      await db().ref('System/EmailCampaigns/' + campaignId).update({
        queueKey: result.key,
        queueKeys: result.queueKeys
      });
      mailLog('CAMPAIGN RESULT', {
        campaignId: campaignId,
        templateId: baseJob.templateId,
        recipients: mailRecipients(recipients),
        queued: result.queued,
        queueKey: result.key,
        queueJobs: jobs.length,
        deduped: !!payload.idempotentPerRecipient,
        local: result.local
      });
      return Object.assign({ campaignId: campaignId, queueKeys: result.queueKeys }, result);
    },

    /* --- Queue monitoring for the admin Email Center --- */
    queueStats: async function () {
      var snap = await db().ref('System/EmailQueue').once('value');
      var all = snap.val() || {};
      var stats = { total: 0, queued: 0, processing: 0, sent: 0, partial: 0, failed: 0, skipped: 0, scheduled: 0 };
      Object.keys(all).forEach(function (k) {
        var s = String(all[k].status || 'queued');
        stats.total++;
        if (stats[s] != null) stats[s]++;
      });
      return stats;
    },

    /** Public health/version probe used by the Email Center before queueing. */
    gatewayHealth: function () {
      return gatewayCall({ action: 'health' });
    },

    /** Read-only gateway diagnostic: confirms what is actually queued. */
    queueStatus: function () {
      return gatewayCall({ action: 'queue_status' });
    },

    /** Drain one queued promotional job immediately ( Apps Script side ). */
    processQueueNow: function () {
      mailLog('PROCESS QUEUE NOW', { hint: 'Drains one queued job immediately.' });
      return gatewayCall({ action: 'process_queue_now' });
    },

    /** Run the daily 7/3/0-day trial reminder cycle on demand. Deduped. */
    checkTrialExpiry: function () {
      mailLog('TRIAL REMINDER CHECK', { hint: 'One notice per workspace, milestone and day.' });
      return gatewayCall({ action: 'check_trial_expiry' });
    },

    /** Run the daily conditional campaign cycle on demand. Deduped. */
    runAutomationRules: function () {
      mailLog('AUTOMATION RULE CHECK', { hint: 'One queue job per rule, recipient and day.' });
      return gatewayCall({ action: 'process_automation_rules' });
    },

    watchQueue: function (callback) {
      return db().ref('System/EmailQueue').on('value', function (snap) {
        var all = snap.val() || {};
        var stats = { total: 0, queued: 0, processing: 0, sent: 0, partial: 0, failed: 0, skipped: 0, scheduled: 0 };
        Object.keys(all).forEach(function (k) {
          var s = String(all[k].status || 'queued');
          stats.total++;
          if (stats[s] != null) stats[s]++;
        });
        callback(stats);
      });
    },

    /** Same resolver used by Count matching recipients and by campaign(). */
    previewAudience: function (conditions, audience) {
      return resolveAudienceClient(conditions, audience);
    },

    /** Queue-ready version of the audience used by Count matching recipients. */
    resolveRecipients: function (conditions, audience) {
      return materializeAudience(conditions, audience);
    },

    listOutbox: function () { return readOutbox(); },
    listLocalLogs: function () { return readLocalLogs(); },
    retryOutboxItem: retryOutboxItem,
    flushOutbox: flushOutbox
  };

  window.UnitaxMail = UnitaxMail;
  // Kept for an operator-triggered bulk retry. Nothing calls it on page load.
  window.flushUnitaxMailOutbox = flushOutbox;
})();
