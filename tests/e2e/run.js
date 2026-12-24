#!/usr/bin/env node
// Runs every tests/e2e/specs/*.spec.js (or those matching the first argument) against the real app.
// Usage: node tests/e2e/run.js [filter]       Screenshots: tests/e2e/.out/<spec>/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { startServer, runSpec } = require('./harness');

(async () => {
  const filter = process.argv[2] || '';
  const dir = path.join(__dirname, 'specs');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.spec.js') && f.includes(filter)).sort().map((f) => path.join(dir, f));
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const results = { passed: 0, failures: [] };
  const t0 = Date.now();
  for (const f of files) await runSpec(browser, base, f, results);
  await browser.close();
  server.close();
  console.log(`\n${files.length} specs · ${results.passed} checks passed · ${results.failures.length} failed · ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  if (results.failures.length) { console.log('FAILURES:\n  ' + results.failures.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(2); });
