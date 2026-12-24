#!/usr/bin/env node
// Local server that behaves like Firebase Hosting for this app: serves firebase.json's "public"
// folder at "/" with the same headers (CSP, caching). Used by `npm run dev` and the e2e tests.
// Usage: node tools/serve.js [port]          (default 8080)
const http = require('http');
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(REPO, 'firebase.json'), 'utf8')).hosting;
// SERVE_DIR serves another copy of the site (e.g. an old version to compare screenshots against)
const PUBLIC = process.env.SERVE_DIR ? path.resolve(process.env.SERVE_DIR) : path.join(REPO, config.public);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain' };

// Firebase "source" globs: ** any depth, * one path segment, ? one char, @(a|b) alternatives
function globRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { re += '.*'; i += glob[i + 2] === '/' ? 2 : 1; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '@' && glob[i + 1] === '(') { const end = glob.indexOf(')', i); re += `(?:${glob.slice(i + 2, end)})`; i = end; }
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^/' + re.replace(/^\//, '') + '$');
}
const rules = config.headers.map((h) => ({ re: h.regex ? new RegExp(h.regex) : globRe(h.source), headers: h.headers }));

function headersFor(urlPath) {
  const out = {};
  for (const r of rules) if (r.re.test(urlPath)) for (const { key, value } of r.headers) out[key] = value;
  return out;
}

function createServer() {
  return http.createServer((req, res) => {
    const urlPath = decodeURIComponent(req.url.split('?')[0]);
    let file = path.normalize(path.join(PUBLIC, urlPath));
    if (!file.startsWith(PUBLIC)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', ...headersFor(urlPath) });
      res.end(data);
    });
  });
}

module.exports = { createServer, headersFor, PUBLIC, REPO };

if (require.main === module) {
  const port = Number(process.argv[2]) || 8080;
  createServer().listen(port, '127.0.0.1', () => console.log(`Studio Desk → http://localhost:${port}/  (serving ${config.public}/ with Firebase headers)`));
}
