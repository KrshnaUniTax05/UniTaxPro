#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const skipDirs = new Set(['node_modules', '.git', '.github', 'dist', 'build', 'scripts']);
const textExtensions = new Set(['.html', '.js', '.gs', '.css', '.json', '.md', '.csv', '.txt', '.yml', '.yaml']);
const errors = [];

const rules = [
  {
    name: 'Firebase Web API key',
    re: /AIza[0-9A-Za-z_-]{30,}/g,
    allowedFile: path.join('assets', 'js', 'firebase-config.js'),
    max: 1
  },
  {
    name: 'Apps Script deployment ID',
    re: /AKfycb[0-9A-Za-z_-]{20,}/g,
    allowedFile: path.join('assets', 'js', 'mail-config.js'),
    max: 1
  },
  {
    name: 'Firebase RTDB URL',
    re: /https:\/\/[a-z0-9-]+-default-rtdb\.[a-z0-9-]+\.firebasedatabase\.app/gi,
    allowedFile: path.join('assets', 'js', 'firebase-config.js'),
    max: 1
  },
  {
    name: 'Firebase auth domain',
    re: /[a-z0-9-]+\.firebaseapp\.com/gi,
    allowedFile: path.join('assets', 'js', 'firebase-config.js'),
    max: 1
  }
];

const forbidden = [
  { name: 'hardcoded master credential', re: /(?:ROOT_MASTER_(?:EMAIL|PASSWORD)|MASTER_PIN|MASTER_PASSWORD)\s*[:=]\s*['"][^'"]+['"]/gi },
  { name: 'master Script Property fallback', re: /getProperty\(\s*['"](?:MASTER_EMAIL|MASTER_PASSWORD_HASH)['"]\s*\)\s*\|\|\s*['"][^'"]+['"]/gi },
  { name: 'hardcoded password hash fallback', re: /hashPasswordServer\(\s*['"][^'"]+['"]\s*\)/gi },
  { name: 'hardcoded gateway token', re: /MAIL_GATEWAY_TOKEN\s*[:=]\s*['"][^'"]+['"]/gi },
  { name: 'hardcoded service-account key', re: /serviceAccountPrivateKey\s*[:=]\s*['"][^'"]+['"]/gi },
  { name: 'PEM private key', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\r?\n/g },
  { name: 'service-account JSON private_key', re: /"private_key"\s*:\s*"/g }
];

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(full));
      continue;
    }
    const rel = path.relative(root, full);
    const lower = rel.toLowerCase();
    if (/\.env(?:\.|$)|(?:\.pem|\.key|\.p12)$|service.?account|credential|secret/.test(lower)) {
      errors.push(`${rel} looks like a credential file and must not be committed`);
    }
    if (textExtensions.has(path.extname(entry.name))) files.push(full);
  }
  return files;
}

const counts = new Map();
for (const file of walk(root)) {
  const rel = path.relative(root, file);
  const text = fs.readFileSync(file, 'utf8');

  for (const rule of rules) {
    rule.re.lastIndex = 0;
    let match;
    while ((match = rule.re.exec(text))) {
      const key = file + '|' + rule.name;
      counts.set(key, (counts.get(key) || 0) + 1);
      if (rel !== rule.allowedFile) {
        errors.push(`${rel} contains a ${rule.name}; only ${rule.allowedFile} may contain it`);
      }
    }
  }

  for (const rule of forbidden) {
    rule.re.lastIndex = 0;
    const match = rule.re.exec(text);
    if (match) {
      const line = text.slice(0, match.index).split(/\r?\n/).length;
      errors.push(`${rel}:${line} contains a ${rule.name}`);
    }
  }
}

for (const rule of rules) {
  let total = 0;
  for (const [key, count] of counts) {
    if (key.endsWith('|' + rule.name)) total += count;
  }
  if (total > rule.max) errors.push(`${rule.name} appears ${total} times; maximum is ${rule.max}`);
  if (total === 0) errors.push(`${rule.name} is missing from ${rule.allowedFile}`);
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (!pkg.scripts || pkg.scripts['scan:secrets'] !== 'node scripts/secret-scan.js') {
  errors.push('package.json must define "scan:secrets": "node scripts/secret-scan.js"');
}
if (!pkg.scripts || !pkg.scripts.verify || !pkg.scripts.verify.includes('scan:secrets')) {
  errors.push('package.json "verify" script must run scan:secrets');
}

if (errors.length) {
  console.error(`SECRET SCAN FAILED (${errors.length})`);
  for (const error of errors) console.error('ERR  ' + error);
  process.exit(1);
}

console.log('OK   no hardcoded passwords, PINs, tokens, private keys, or credential files');
console.log('OK   browser key, gateway ID, RTDB URL and auth domain each appear in one approved file only');
console.log('SECRET SCAN PASSED');
