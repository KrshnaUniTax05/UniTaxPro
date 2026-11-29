#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const errors = [];
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const check = (name, ok) => {
  if (!ok) errors.push(name);
  else console.log('OK   ' + name);
};

const authz = read('assets/js/authz.js');
const session = read('assets/js/server-session.js');
const app = read('assets/js/app.js');
const router = read('assets/js/router.js');
const admin = read('admin.html');
const auth = read('assets/js/auth.js');
const api = read('assets/js/api.js');
const pkg = JSON.parse(read('package.json'));

check('AuthZ verifies Firebase token claims',
  authz.includes('async VerifiedIdentity()') &&
  authz.includes('getIdTokenResult(false)') &&
  authz.includes('claims.sessionId'));

check('AuthZ has no writable snapshot cache or degraded reuse',
  !authz.includes('CACHE_KEY') &&
  !authz.includes('Hydrate()') &&
  !authz.includes('Persist()') &&
  !authz.includes('DEGRADED_MS'));

check('Privileged actions force a fresh server proof',
  authz.includes('snap = await this.Fetch(true);') &&
  !authz.includes('snap = await this.Fetch(ctx.force === true);'));

check('AuthZ identity never comes from localStorage',
  !/localStorage\.getItem\(['"](?:userloginid|userId|workspaceUserId|useremail_we|useremail|userName|username)['"]\)/.test(authz));

check('Approval identity comes from verified token/server record',
  authz.includes('perms.email') &&
  authz.includes('perms.name') &&
  !authz.includes("localStorage.getItem('useremail_we')"));

check('ServerSession exposes token-verified identity',
  session.includes('async function verified()') &&
  session.includes('getIdTokenResult(false)') &&
  session.includes('verified: verified'));

check('App boot restores identity from verified server session',
  app.includes('ServerSession.activateSaved()') &&
  app.includes('ServerSession.verified()') &&
  !app.includes('expectedUserId'));

check('Router requires verified module permission',
  router.includes('CanAccessModule(cleanPath, true)') &&
  !/localStorage\.getItem\(['"]workspaceUserId['"]\)/.test(router));

check('Auth routes have a verified-only mode',
  auth.includes('IsUniversalRoute(clean)') &&
  auth.includes('CanAccessModule(routePath, requireVerified = false)') &&
  /requireVerified\s*\?\s*perms\.licenseActive\s*===\s*true/.test(auth));

check('Master console has no localStorage 2FA bypass',
  admin.includes('verified.master !== true') &&
  !admin.includes("unitax_master_2fa_verified === 'true'") &&
  !admin.includes('is2faPassed'));

check('Writes fail closed with no client-side RBAC fallback',
  api.includes("!window.UniTaxAuthZ || typeof UniTaxAuthZ.Require !== 'function'") &&
  api.includes('Authorization Unavailable') &&
  !api.includes('UniTaxAuth.CanPerformAction'));

check('AuthZ scan is wired into verify',
  pkg.scripts['scan:authz'] === 'node scripts/authz-scan.js' &&
  String(pkg.scripts.verify || '').includes('scan:authz'));

if (errors.length) {
  console.error(`AUTHZ SCAN FAILED (${errors.length})`);
  for (const error of errors) console.error('ERR  ' + error);
  process.exit(1);
}

console.log('AUTHZ SCAN PASSED');
