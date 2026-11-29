#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const errors = [];
const gateway = fs.readFileSync(path.join(root, 'email-templates/mail-gateway-api.gs'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const check = (name, ok) => {
  if (!ok) errors.push(name);
  else console.log('OK   ' + name);
};

check('No shared gateway token configured in the gateway',
  !gateway.includes('CONFIG.token') &&
  !gateway.includes("p.getProperty('MAIL_GATEWAY_TOKEN') || ''") &&
  !gateway.includes('MAIL_GATEWAY_TOKEN: generatedToken') &&
  !gateway.includes('tokenGenerated: generatedToken'));

check('No master bearer identity survives',
  !gateway.includes('serverToken') &&
  !gateway.includes("return { uid: 'gateway'") &&
  !gateway.includes('tokenConfigured:'));

check('Web requests explicitly reject shared tokens',
  gateway.includes('if (p.token || p.gatewayToken || p.mailGatewayToken || p.mail_gateway_token)') &&
  gateway.includes('Shared gateway tokens are not accepted. Use a secure Firebase session.'));

check('Protected actions require Firebase ID token and active session',
  gateway.includes('p.gatewayIdentity = requireGatewayIdentity(p);') &&
  gateway.includes('var identity = verifyFirebaseIdToken(p.idToken);') &&
  gateway.includes("fbGetSafe('/System/ActiveSessions/' + identity.uid + '/' + identity.sessionId)"));

check('Active session record is the only authority for access',
  gateway.includes("identity.workspaceUserId = String(active.workspaceUserId || '');") &&
  gateway.includes('identity.master = active.master === true;') &&
  !gateway.includes('identity.master === true ||'));

check('Session revocation cannot be bypassed by a token identity',
  gateway.includes('if (String(identity.uid || \'\') !== uid || String(identity.sessionId || \'\') !== sid)') &&
  !gateway.includes('!identity.serverToken'));

check('Legacy gateway token property is removed during setup',
  gateway.includes("p.deleteProperty('MAIL_GATEWAY_TOKEN');") &&
  gateway.includes('legacyGatewayTokenRemoved: !p.getProperty(\'MAIL_GATEWAY_TOKEN\')') &&
  gateway.includes('webTokenAccepted: false'));

check('Health endpoint reports no web token acceptance',
  gateway.includes('webTokenAccepted: false') &&
  !gateway.includes('tokenConfigured:'));

check('Gateway version advertises session-only auth',
  gateway.includes('mail-gateway-api.gs|2026-11-28-session-only-auth-v24'));

check('Gateway auth scan is wired into verify',
  pkg.scripts['scan:gateway-auth'] === 'node scripts/gateway-auth-scan.js' &&
  String(pkg.scripts.verify || '').includes('scan:gateway-auth'));

if (errors.length) {
  console.error(`GATEWAY AUTH SCAN FAILED (${errors.length})`);
  for (const error of errors) console.error('ERR  ' + error);
  process.exit(1);
}

console.log('GATEWAY AUTH SCAN PASSED');
