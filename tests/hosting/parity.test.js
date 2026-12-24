// Firebase Hosting and Vercel must serve the app identically: same folder, same security and cache headers.
// firebase.json is the reference (the dev server and e2e tests use it); vercel.json is checked against it
// with Vercel's own routing library, for every file the app ships.
//   node tests/hosting/parity.test.js
const fs = require('fs');
const path = require('path');
const { getTransformedRoutes } = require('@vercel/routing-utils');
const { headersFor, REPO } = require('../../tools/serve');

const firebase = JSON.parse(fs.readFileSync(path.join(REPO, 'firebase.json'), 'utf8')).hosting;
const vercel = JSON.parse(fs.readFileSync(path.join(REPO, 'vercel.json'), 'utf8'));
const failures = [];
const expect = (ok, msg) => { if (!ok) failures.push(msg); };

// 1. same folder, and Vercel runs the same gate as Firebase's predeploy
expect(vercel.outputDirectory === firebase.public, `vercel.json outputDirectory "${vercel.outputDirectory}" ≠ firebase.json public "${firebase.public}"`);
for (const cmd of firebase.predeploy || []) expect((vercel.buildCommand || '').includes(cmd), `vercel.json buildCommand must run "${cmd}" like Firebase predeploy`);
expect(/rm -f [^&]*\*\.md/.test(vercel.buildCommand || ''), 'vercel.json buildCommand must drop *.md files (Firebase ignores them)');

// 2. same headers for every shipped path
const { routes, error } = getTransformedRoutes(vercel);
if (error) { console.error('vercel.json is invalid:', error.message || error); process.exit(1); }
const vercelHeaders = (p) => {
  const out = {};
  for (const r of routes) if (r.headers && new RegExp(r.src).test(p)) Object.assign(out, r.headers);
  return out;
};
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.name.startsWith('.')) return [];
  const p = path.join(dir, e.name);
  return e.isDirectory() ? walk(p) : [p];
});
const shipped = walk(path.join(REPO, firebase.public)).filter((f) => !f.endsWith('.md')).map((f) => '/' + path.relative(path.join(REPO, firebase.public), f).split(path.sep).join('/'));
const paths = ['/', ...shipped, '/no-such-page'];
const norm = (h) => JSON.stringify(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]).sort());
for (const p of paths) {
  const a = headersFor(p), b = vercelHeaders(p);
  if (norm(a) !== norm(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
    failures.push(`${p}: ${keys.map((k) => `${k} firebase=${JSON.stringify(a[k])} vercel=${JSON.stringify(b[k])}`).join('; ')}`);
  }
}

if (failures.length) { console.error(`❌ hosting configs differ:\n  ${failures.join('\n  ')}`); process.exit(1); }
console.log(`✓ Firebase and Vercel serve ${paths.length} paths with identical headers`);
