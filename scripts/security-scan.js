#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const expectedCsp = (pkg.security && pkg.security.csp) || '';
const expectedReferrer = (pkg.security && pkg.security.referrerPolicy) || '';
const scriptSrc = (expectedCsp.match(/\bscript-src\s+([^;]+)/) || [])[1] || '';
const connectSrc = (expectedCsp.match(/\bconnect-src\s+([^;]+)/) || [])[1] || '';
const skipDirs = new Set(['node_modules', '.git', '.github', 'dist', 'build', 'scripts']);
const errors = [];

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (path.extname(entry.name) === '.html') files.push(full);
  }
  return files;
}

if (!expectedCsp || !expectedReferrer) {
  errors.push('package.json must declare security.csp and security.referrerPolicy');
}
if (expectedCsp && !scriptSrc.includes('https://*.firebasedatabase.app')) {
  errors.push('CSP script-src must allow the Firebase RTDB long-poll transport');
}
if (expectedCsp && !scriptSrc.includes('https://script.google.com')) {
  errors.push('CSP script-src must allow Google-hosted scripts');
}
if (expectedCsp && !connectSrc.includes('https://free.freeipapi.com')) {
  errors.push('CSP connect-src must allow the freeipapi redirect host');
}

const pages = walk(root).filter((file) => /<!DOCTYPE html>/i.test(fs.readFileSync(file, 'utf8')));
for (const file of pages) {
  const rel = path.relative(root, file);
  const text = fs.readFileSync(file, 'utf8');
  const cspMatch = text.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"\s*\/?>/i);
  const referrerMatch = text.match(/<meta\s+name="referrer"\s+content="([^"]+)"\s*\/?>/i);

  if (!cspMatch) {
    errors.push(`${rel} has no Content-Security-Policy meta tag`);
  } else if (cspMatch[1] !== expectedCsp) {
    errors.push(`${rel} CSP does not match package.json security.csp`);
  }
  if (!referrerMatch) {
    errors.push(`${rel} has no Referrer-Policy meta tag`);
  } else if (referrerMatch[1] !== expectedReferrer) {
    errors.push(`${rel} Referrer-Policy is ${referrerMatch[1]}, expected ${expectedReferrer}`);
  }
  if (cspMatch && /frame-ancestors/i.test(cspMatch[1])) {
    errors.push(`${rel} uses frame-ancestors, which is ignored in a meta CSP`);
  }
}

if (!pkg.scripts || pkg.scripts['scan:security'] !== 'node scripts/security-scan.js') {
  errors.push('package.json must define "scan:security": "node scripts/security-scan.js"');
}
if (!pkg.scripts || !pkg.scripts.verify || !pkg.scripts.verify.includes('scan:security')) {
  errors.push('package.json "verify" script must run scan:security');
}

if (errors.length) {
  console.error(`SECURITY SCAN FAILED (${errors.length})`);
  for (const error of errors) console.error('ERR  ' + error);
  process.exit(1);
}

console.log(`OK   ${pages.length} full HTML pages carry the canonical CSP and Referrer-Policy`);
console.log('OK   no meta CSP directives are silently ignored');
console.log('OK   Firebase RTDB transport and OTP lookup hosts are allowed');
console.log('SECURITY SCAN PASSED');
