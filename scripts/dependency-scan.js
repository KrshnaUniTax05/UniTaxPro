#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const expected = pkg.clientDependencies || {};
const expectedIntegrity = pkg.clientIntegrity || {};

const runtimeExtensions = new Set(['.html', '.js', '.css', '.json']);
const skippedDirectories = new Set(['node_modules', '.git', '.github', 'dist', 'build']);
const skippedFiles = new Set([path.join('scripts', 'dependency-scan.js')]);

const denied = [
  { label: 'vulnerable xlsx@0.18.5 / cdnjs xlsx', re: /(?:xlsx@0\.18\.5|libs\/xlsx\/0\.18\.5|cdnjs\.cloudflare\.com\/ajax\/libs\/xlsx)/i },
  { label: 'out-of-support Firebase 8.x/10.x', re: /firebasejs\/(?:8|10)\.\d+\.\d+/i },
  { label: 'outdated bootstrap@5.3.2', re: /bootstrap@5\.3\.2/i },
  { label: 'outdated bootstrap-icons@1.11.3', re: /bootstrap-icons@1\.11\.3/i },
  { label: 'outdated chart.js@4.4.3', re: /chart\.js@4\.4\.3/i },
  { label: 'outdated Font Awesome 6.5.0', re: /font-awesome\/6\.5\.0/i },
  { label: 'unpinned @latest CDN reference', re: /@latest(?:\/|$)/i }
];

const errors = [];
const counts = {};
const integrityRefs = new Set();
const moduleImports = new Set();
const modulePreloads = new Set();
let sriTags = 0;

function fail(message) {
  errors.push(message);
}

function lineAt(text, index) {
  return text.slice(0, index).split(/\r?\n/).length;
}

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skippedDirectories.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full);
    if (entry.isDirectory()) {
      files.push(...walk(full));
    } else if (runtimeExtensions.has(path.extname(entry.name)) && !skippedFiles.has(rel)) {
      files.push(full);
    }
  }
  return files;
}

function parseCdnUrl(url) {
  let match = url.match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(.+?)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\//i);
  if (match) return { source: 'jsdelivr', name: match[1], version: match[2] };

  match = url.match(/^https:\/\/cdn\.sheetjs\.com\/xlsx-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\//i);
  if (match) return { source: 'sheetjs', name: 'sheetjs-xlsx', version: match[1] };

  match = url.match(/^https:\/\/www\.gstatic\.com\/firebasejs\/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\//i);
  if (match) return { source: 'gstatic', name: 'firebase', version: match[1] };

  if (/^https:\/\/(?:cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|cdn\.sheetjs\.com|www\.gstatic\.com)\//i.test(url)) {
    return { source: 'unpinned-or-unapproved', name: null, version: null };
  }
  return null;
}

const files = walk(root);
let cdnRefs = 0;

for (const file of files) {
  const rel = path.relative(root, file);
  if (rel === 'package.json') continue;
  const text = fs.readFileSync(file, 'utf8');

  for (const rule of denied) {
    rule.re.lastIndex = 0;
    const match = rule.re.exec(text);
    if (match) fail(`${rel}:${lineAt(text, match.index)} contains ${rule.label}`);
  }

  const cdnUrlRe = /https:\/\/(?:cdn\.jsdelivr\.net|cdn\.sheetjs\.com|www\.gstatic\.com|cdnjs\.cloudflare\.com)[^\s"'<>)]+/gi;
  const tagRe = /<(?:script|link)\b[^>]*>/gi;
  let tagMatch;
  while ((tagMatch = tagRe.exec(text))) {
    const tag = tagMatch[0];
    const urlMatch = cdnUrlRe.exec(tag);
    cdnUrlRe.lastIndex = 0;
    if (!urlMatch) continue;
    const url = urlMatch[0];
    const expectedHash = expectedIntegrity[url];
    if (!expectedHash) continue;

    integrityRefs.add(url);
    sriTags++;
    const integrityMatch = tag.match(/\bintegrity="([^"]+)"/);
    if (!integrityMatch) {
      fail(`${rel}:${lineAt(text, tagMatch.index)} external resource has no integrity: ${url}`);
    } else if (integrityMatch[1] !== expectedHash) {
      fail(`${rel}:${lineAt(text, tagMatch.index)} integrity mismatch for ${url}`);
    }
    if (!/\bcrossorigin="anonymous"/.test(tag)) {
      fail(`${rel}:${lineAt(text, tagMatch.index)} external resource has no crossorigin="anonymous": ${url}`);
    }
    if (/\brel="modulepreload"/i.test(tag)) modulePreloads.add(url);
  }

  const importRe = /\bfrom\s+["'](https:\/\/(?:cdn\.jsdelivr\.net|cdn\.sheetjs\.com|www\.gstatic\.com)[^"']+)["']/gi;
  let importMatch;
  while ((importMatch = importRe.exec(text))) moduleImports.add(importMatch[1]);

  const urlRe = /https:\/\/(?:cdn\.jsdelivr\.net|cdn\.sheetjs\.com|www\.gstatic\.com|cdnjs\.cloudflare\.com)[^\s"'<>)]+/gi;
  let urlMatch;
  while ((urlMatch = urlRe.exec(text))) {
    const url = urlMatch[0];
    const parsed = parseCdnUrl(url);
    if (!parsed) continue;
    cdnRefs++;

    if (!parsed.name || !parsed.version) {
      fail(`${rel}:${lineAt(text, urlMatch.index)} ${parsed.source} CDN URL is not pinned: ${url}`);
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(expected, parsed.name)) {
      fail(`${rel}:${lineAt(text, urlMatch.index)} CDN package is not declared in package.json: ${parsed.name}`);
      continue;
    }
    if (parsed.version !== expected[parsed.name]) {
      fail(`${rel}:${lineAt(text, urlMatch.index)} ${parsed.name} is pinned to ${parsed.version}, expected ${expected[parsed.name]}`);
      continue;
    }
    counts[parsed.name] = (counts[parsed.name] || 0) + 1;
  }
}

if (!pkg.scripts || pkg.scripts['scan:dependencies'] !== 'node scripts/dependency-scan.js') {
  fail('package.json must define "scan:dependencies": "node scripts/dependency-scan.js"');
}
if (!pkg.scripts || !pkg.scripts.verify || !pkg.scripts.verify.includes('scan:dependencies')) {
  fail('package.json "verify" script must run scan:dependencies');
}

for (const [name, version] of Object.entries(expected)) {
  if (!counts[name]) fail(`declared dependency ${name}@${version} is not referenced by any runtime file`);
}
for (const url of moduleImports) {
  if (!expectedIntegrity[url]) fail(`module import has no declared integrity: ${url}`);
  if (!modulePreloads.has(url)) fail(`module import has no verified modulepreload: ${url}`);
}
for (const url of Object.keys(expectedIntegrity)) {
  if (!integrityRefs.has(url)) fail(`declared SRI hash is unused: ${url}`);
}

if (errors.length) {
  console.error(`DEPENDENCY SCAN FAILED (${errors.length})`);
  for (const error of errors) console.error('ERR  ' + error);
  process.exit(1);
}

console.log(`OK   scanned ${files.length} runtime files, ${cdnRefs} pinned CDN references`);
console.log(`OK   ${sriTags} external tags protected by SRI, ${moduleImports.size} module imports verified by modulepreload`);
for (const [name, version] of Object.entries(expected)) {
  console.log(`OK   ${name}@${version} (${counts[name] || 0} refs)`);
}
console.log('DEPENDENCY SCAN PASSED');
