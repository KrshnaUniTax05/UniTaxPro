/**
 * UniTax Pro — Server-issued workload session
 *
 * The Apps Script gateway verifies the existing password + OTP flow, writes an
 * ActiveSessions record in Firebase, and returns a signed Firebase custom token.
 * This module silently signs the browser in with that token so RTDB rules can
 * enforce auth.uid + the stored active session on every CRUD operation.
 *
 * The token is a bearer credential: never log it and never send it to mail.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'unitax.server.session.v1';

  function readStore() {
    try {
      return localStorage.getItem(STORAGE_KEY) || sessionStorage.getItem(STORAGE_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function clear() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) {}
  }

  function load() {
    var raw = readStore();
    if (!raw) return null;
    var s;
    try { s = JSON.parse(raw); } catch (e) { clear(); return null; }
    if (!s || !s.token || !s.sessionId || !s.userId) { clear(); return null; }
    if (Number(s.expiresAt || 0) <= Date.now()) { clear(); return null; }
    return s;
  }

  /**
   * Return the identity only when the Firebase Auth user and the signed token
   * claims agree with the local server-session pointer. Browser storage alone
   * is never enough to establish who is signed in.
   */
  async function verified() {
    var rec = load();
    if (!rec || !window.firebase || !firebase.auth) return null;
    var auth = firebase.auth();
    var user = auth.currentUser;
    if (!user || String(user.uid) !== String(rec.userId)) return null;
    if (typeof user.getIdTokenResult !== 'function') return null;

    var claims;
    try {
      var result = await user.getIdTokenResult(false);
      claims = (result && result.claims) || {};
    } catch (e) {
      return null;
    }

    var sessionId = String(claims.sessionId || '').replace(/[^A-Za-z0-9_-]/g, '');
    if (!sessionId || sessionId !== String(rec.sessionId || '')) return null;

    var clean = function (v) { return String(v || '').trim().replace(/^#/, ''); };
    var master = claims.master === true;
    var claimWs = clean(claims.workspaceUserId);
    var storedWs = clean(rec.workspaceUserId);
    if (!master && claimWs && storedWs && claimWs !== storedWs) return null;

    return {
      userId: clean(rec.userId),
      workspaceUserId: claimWs || storedWs || clean(rec.userId),
      master: master,
      sessionId: sessionId,
      email: clean(claims.email || user.email || ''),
      expiresAt: Number(rec.expiresAt || 0)
    };
  }

  function save(session, remember) {
    var rec = {
      token: String(session.token || ''),
      sessionId: String(session.sessionId || ''),
      userId: String(session.userId || ''),
      workspaceUserId: String(session.workspaceUserId || ''),
      master: session.master === true,
      issuedAt: Number(session.issuedAt || Date.now()),
      expiresAt: Number(session.expiresAt || Date.now())
    };
    if (!rec.token || !rec.sessionId || !rec.userId) throw new Error('Invalid server session response.');
    var packed = JSON.stringify(rec);
    try {
      if (remember !== false) localStorage.setItem(STORAGE_KEY, packed);
      else sessionStorage.setItem(STORAGE_KEY, packed);
      localStorage.setItem('unitaxSessionId', rec.sessionId);
      localStorage.setItem('unitaxSessionUserId', rec.userId);
    } catch (e) {
      throw new Error('Could not store the secure session. Please allow browser storage.');
    }
    return rec;
  }

  function waitForAuth() {
    return new Promise(function (resolve, reject) {
      var tries = 0;
      (function check() {
        if (window.firebase && firebase.auth) return resolve(firebase.auth());
        if (++tries > 80) return reject(new Error('Firebase Auth SDK did not load. Refresh and retry.'));
        setTimeout(check, 50);
      })();
    });
  }

  async function activate(session, remember) {
    var rec = save(session, remember);
    var auth = await waitForAuth();
    await auth.signInWithCustomToken(rec.token);
    if (!auth.currentUser || String(auth.currentUser.uid) !== rec.userId) {
      clear();
      throw new Error('Server session identity did not match the signed-in user.');
    }
    return rec;
  }

  async function activateSaved() {
    var rec = load();
    if (!rec) return null;
    var auth = await waitForAuth();
    if (auth.currentUser && String(auth.currentUser.uid) === rec.userId) return rec;
    await auth.signInWithCustomToken(rec.token);
    if (!auth.currentUser || String(auth.currentUser.uid) !== rec.userId) {
      clear();
      throw new Error('Saved session is invalid. Please sign in again.');
    }
    return rec;
  }

  async function revoke() {
    var rec = load();
    if (rec) {
      try {
        var mail = window.UnitaxMail;
        if ((!mail || !mail.session) && typeof window.loadUnitaxMail === 'function') {
          mail = await window.loadUnitaxMail();
        }
        if (mail && mail.session) await mail.session.revoke(rec.userId, rec.sessionId);
      } catch (e) {}
    }
    clear();
    try {
      var auth = await waitForAuth();
      await auth.signOut();
    } catch (e) {}
  }

  window.ServerSession = {
    save: save,
    load: load,
    verified: verified,
    clear: clear,
    activate: activate,
    activateSaved: activateSaved,
    revoke: revoke
  };
})();
