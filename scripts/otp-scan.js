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

check('OTP secret is server-only',
  gateway.includes("otpSecret: p.getProperty('OTP_SECRET') || ''") &&
  gateway.includes('function requireOtpSecret()') &&
  gateway.includes('OTP_SECRET: generatedOtpSecret') &&
  gateway.includes("otpSecret: !!p.getProperty('OTP_SECRET')"));

check('OTP state is never written to RTDB',
  !/fb(?:Put|Patch|Post)\(\s*['"]\/System\/(?:OtpRequests|OtpCooldown|OtpVerifications)/.test(gateway) &&
  !/fbGet\(\s*['"]\/System\/(?:OtpRequests|OtpCooldown|OtpVerifications)/.test(gateway));

check('OTP state uses Apps Script cache and lock',
  gateway.includes('CacheService.getScriptCache()') &&
  gateway.includes('LockService.getScriptLock()') &&
  gateway.includes('function otpStateKey(email, purpose)') &&
  gateway.includes('function otpCooldownKey(email)'));

check('OTP hashes use HMAC and constant-time comparison',
  gateway.includes('computeHmacSha256Signature') &&
  gateway.includes('function safeEqual(a, b)') &&
  gateway.includes('safeEqual(String(rec.otpHash || \'\'), otpHash(code, email, purpose))'));

check('OTP lifetime and attempts are bounded',
  gateway.includes('otpMinutes: 5') &&
  gateway.includes('otpMaxAttempts: 5') &&
  gateway.includes('otpRateCheck(cache,') &&
  gateway.includes('a code can never be replayed'));

check('Verification proofs are single-use cache records',
  gateway.includes("cachePutJson(otpCache(), 'proof2|' + proofId") &&
  gateway.includes("var key = 'proof2|' + clean") &&
  gateway.includes('cache.remove(key);'));

check('Gateway version advertises current server auth',
  gateway.includes('mail-gateway-api.gs|2026-11-28-session-only-auth-v24'));

check('OTP scan is wired into verify',
  pkg.scripts['scan:otp'] === 'node scripts/otp-scan.js' &&
  String(pkg.scripts.verify || '').includes('scan:otp'));

if (errors.length) {
  console.error(`OTP SCAN FAILED (${errors.length})`);
  for (const error of errors) console.error('ERR  ' + error);
  process.exit(1);
}

console.log('OTP SCAN PASSED');
