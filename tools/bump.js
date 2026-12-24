// Bump the app version everywhere it lives, so installed apps pick up the new files.
//   node tools/bump.js          1.3.0 → 1.3.1
//   node tools/bump.js minor    1.3.0 → 1.4.0
//   node tools/bump.js 2.0.0
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');
const CFG = require('./check.config.json');
const files = {
  sw: path.join(REPO, CFG.appDir, 'sw.js'),
  app: path.join(REPO, CFG.appDir, CFG.appVersionFile),
  pkg: path.join(REPO, 'package.json'),
};
const read = (f) => fs.readFileSync(f, 'utf8');

const current = read(files.app).match(/APP_VERSION = '([\d.]+)'/)[1];
const arg = process.argv[2] || 'patch';
const [maj, min, pat] = current.split('.').map(Number);
const next = /^\d+\.\d+\.\d+$/.test(arg) ? arg
  : arg === 'major' ? `${maj + 1}.0.0` : arg === 'minor' ? `${maj}.${min + 1}.0` : arg === 'patch' ? `${maj}.${min}.${pat + 1}` : null;
if (!next) { console.error(`Unknown version "${arg}" – use patch, minor, major or x.y.z`); process.exit(1); }

const edits = [
  [files.sw, /(VERSION = '[\w-]*?v)[\d.]+(')/, `$1${next}$2`],
  [files.app, /(APP_VERSION = ')[\d.]+(')/, `$1${next}$2`],
  [files.pkg, /("version": ")[\d.]+(")/, `$1${next}$2`],
];
for (const [f, re, rep] of edits) {
  const src = read(f);
  if (!re.test(src)) { console.error(`No version found in ${path.relative(REPO, f)}`); process.exit(1); }
  fs.writeFileSync(f, src.replace(re, rep));
}
console.log(`${current} → ${next}  (sw.js, ${CFG.appVersionFile}, package.json)`);
