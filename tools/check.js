#!/usr/bin/env node
// Project guardrails – zero dependencies, runs anywhere Node runs (pre-commit, CI, Firebase predeploy).
//   node tools/check.js            all checks
//   node tools/check.js --staged   also require a version bump when staged app files changed (pre-commit)
//   node tools/check.js --fix      rewrite derived data (CSP script hashes, service-worker precache list)
// Rules and budgets live in tools/check.config.json. Each failure says how to fix it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const CFG = JSON.parse(fs.readFileSync(path.join(__dirname, 'check.config.json'), 'utf8'));
const APP = path.join(REPO, CFG.appDir);
const FIX = process.argv.includes('--fix');
const STAGED = process.argv.includes('--staged');
const problems = [];
const warnings = [];
const fail = (rule, msg) => problems.push(`[${rule}] ${msg}`);
const warn = (rule, msg) => warnings.push(`[${rule}] ${msg}`);
const read = (p) => fs.readFileSync(p, 'utf8');
const relApp = (p) => path.relative(APP, p).split(path.sep).join('/');

function walk(dir, ext, skip = []) {
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) { if (!skip.includes(f)) out.push(...walk(p, ext, skip)); } else if (f.endsWith(ext)) out.push(p);
  }
  return out.sort();
}

// Strip comments and string/template contents so regexes only see code (keeps line numbers).
function codeOnly(src) {
  let out = '', i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); const chunk = src.slice(i, e < 0 ? n : e + 2); out += chunk.replace(/[^\n]/g, ' '); i += chunk.length; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; out += q; i++;
      let depth = 0;
      while (i < n) {
        const ch = src[i];
        if (ch === '\\') { out += '  '; i += 2; continue; }
        if (q === '`' && ch === '$' && src[i + 1] === '{' ) { depth++; out += '${'; i += 2; continue; }
        if (q === '`' && depth && ch === '}') { depth--; out += '}'; i++; continue; }
        if (q === '`' && depth) { out += ch; i++; continue; }
        if (ch === q) { out += q; i++; break; }
        out += ch === '\n' ? '\n' : ' '; i++;
      }
      continue;
    }
    out += c; i++;
  }
  return out;
}

// ---------------------------------------------------------------- module graph
const jsFiles = walk(path.join(APP, 'js'), '.js', ['vendor']);
const mods = jsFiles.map((file) => {
  const src = read(file);
  const code = codeOnly(src);
  const rel = relApp(file);
  const imports = [];
  for (const m of src.matchAll(/^import\s+(?:([\w$]+)|\{([^}]*)\}|\*\s+as\s+[\w$]+)?\s*(?:from\s+)?'([^']+)';?$/gm)) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[3]));
    const names = (m[2] || '').split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean);
    imports.push({ target, names, line: src.slice(0, m.index).split('\n').length });
  }
  for (const m of src.matchAll(/import\(\s*'([^']+)'\s*\)/g)) imports.push({ target: path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])), names: ['*'], dynamic: true });
  const decls = [];
  for (const m of code.matchAll(/^(export\s+)?(?:async\s+)?(?:function\s*\*?\s*([\w$]+)|(?:const|let|var|class)\s+([\w$]+))/gm)) {
    decls.push({ name: m[2] || m[3], exported: !!m[1], line: code.slice(0, m.index).split('\n').length });
  }
  return { file, rel, src, code, imports, decls, lines: src.split('\n').length };
});
const byRel = Object.fromEntries(mods.map((m) => [m.rel, m]));
const layerOf = (rel) => (CFG.entries.includes(rel) ? 'entry' : rel.startsWith('js/vendor/') ? 'vendor' : Object.keys(CFG.layers).find((l) => rel.startsWith(`js/${l}/`)) || 'unknown');

// 1. layers: imports only point "down"
for (const m of mods) {
  const from = layerOf(m.rel);
  if (from === 'unknown') fail('layers', `${m.rel}: put the module in one of js/${Object.keys(CFG.layers).join('/, js/')}/ (or list it in entries)`);
  for (const imp of m.imports) {
    if (!fs.existsSync(path.join(APP, imp.target))) { fail('imports', `${m.rel}:${imp.line || ''} imports missing file ${imp.target}`); continue; }
    const to = layerOf(imp.target);
    if (from === 'entry' || to === 'vendor') continue;
    if (to === 'entry' || !(CFG.layers[from] || []).includes(to)) fail('layers', `${m.rel} (${from}) must not import ${imp.target} (${to}). Allowed for ${from}: ${(CFG.layers[from] || []).join(', ')}`);
  }
}

// 2. one definition per name across the app (no copy-paste "double functions")
const defs = {};
for (const m of mods) for (const d of m.decls) (defs[d.name] ||= []).push(`${m.rel}:${d.line}`);
for (const [name, where] of Object.entries(defs)) {
  if (where.length > 1 && !CFG.allowDuplicateNames.includes(name)) fail('duplicate-name', `"${name}" is defined ${where.length}×: ${where.join(', ')}. Keep one and import it.`);
}

// 3. dead code: exports nobody imports, modules nobody imports
const importedNames = new Map();
for (const m of mods) for (const imp of m.imports) { const s = importedNames.get(imp.target) || new Set(); imp.names.forEach((n) => s.add(n)); importedNames.set(imp.target, s); }
// e2e specs reach modules through __m('name') (tests/e2e/modules.json): their usage counts too
const testMap = fs.existsSync(path.join(REPO, CFG.e2eModules)) ? JSON.parse(read(path.join(REPO, CFG.e2eModules))) : {};
const specs = fs.existsSync(path.join(REPO, CFG.e2eSpecs)) ? walk(path.join(REPO, CFG.e2eSpecs), '.js').map(read).join('\n') : '';
for (const [name, file] of Object.entries(testMap)) {
  if (!specs.includes(`__m('${name}')`)) continue;
  const s = importedNames.get(file) || new Set();
  for (const d of (byRel[file] || { decls: [] }).decls) if (new RegExp(`\\b${d.name.replace(/\$/g, '\\$')}\\b`).test(specs)) s.add(d.name);
  importedNames.set(file, s);
}
for (const m of mods) {
  if (CFG.entries.includes(m.rel)) continue;
  const used = importedNames.get(m.rel);
  if (!used) { fail('unused-module', `${m.rel} is never imported – delete it or import it`); continue; }
  if (used.has('*')) continue;
  for (const d of m.decls) {
    if (!d.exported || used.has(d.name)) continue;
    const internal = new RegExp(`\\b${d.name.replace(/\$/g, '\\$')}\\b`, 'g');
    const usesInside = (m.code.match(internal) || []).length - 1;
    fail('unused-export', `${m.rel}:${d.line} exports "${d.name}" but no module imports it – ${usesInside ? 'drop the export keyword' : 'delete it'}`);
  }
}

// 4. copy-paste detection: identical runs of code tokens (strings compared by content, comments ignored)
function tokens(src) {
  const out = []; let i = 0, line = 1;
  const n = src.length;
  const push = (t) => out.push([t, line]);
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2) + 2 || n; line += (src.slice(i, e).match(/\n/g) || []).length; i = e; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && src[j] !== c) { if (src[j] === '\\') j++; j++; }
      const lit = src.slice(i, j + 1);
      push(lit.length > 40 ? 'S:' + crypto.createHash('md5').update(lit).digest('hex').slice(0, 8) : lit);
      line += (lit.match(/\n/g) || []).length; i = j + 1; continue;
    }
    const m = src.slice(i).match(/^[\w$]+/);
    if (m) { push(m[0]); i += m[0].length; continue; }
    push(c); i++;
  }
  return out;
}
const MIN = CFG.cloneMinTokens;
const seen = new Map();
const clones = new Map();
for (const m of mods) {
  const toks = tokens(m.src.replace(/^import .*$/gm, ''));
  for (let i = 0; i + MIN <= toks.length; i++) {
    const key = toks.slice(i, i + MIN).map((t) => t[0]).join('\u0001');
    const prev = seen.get(key);
    if (!prev) { seen.set(key, { rel: m.rel, idx: i, line: toks[i][1] }); continue; }
    if (prev.rel === m.rel && i - prev.idx < MIN) continue; // repetition inside one statement run
    const id = `${prev.rel}:${prev.line}|${m.rel}`;
    const near = [...clones.keys()].find((k) => k.startsWith(`${prev.rel}:`) && k.endsWith(`|${m.rel}`) && Math.abs(Number(k.split('|')[0].split(':')[1]) - prev.line) < 15);
    if (!near && !clones.has(id)) clones.set(id, `${prev.rel}:${prev.line} ≈ ${m.rel}:${toks[i][1]}`);
  }
}
for (const c of clones.values()) fail('clone', `${c}: ${MIN}+ identical tokens – extract a shared function`);

// 5. small files
for (const m of mods) if (m.lines > CFG.maxModuleLines) fail('file-size', `${m.rel} has ${m.lines} lines (max ${CFG.maxModuleLines}) – split it by responsibility`);

// 6. styling: no new inline styles (budget only goes down) and no duplicate CSS rules
const inline = mods.reduce((n, m) => n + (m.src.match(/style="/g) || []).length, 0);
if (inline > CFG.inlineStyleBudget) fail('inline-style', `${inline} inline style="" attributes (budget ${CFG.inlineStyleBudget}). Use a class from css/ instead.`);
else if (inline < CFG.inlineStyleBudget) warn('inline-style', `only ${inline} inline styles now – lower inlineStyleBudget in tools/check.config.json to ${inline}`);
const cssFiles = walk(path.join(APP, 'css'), '.css');
const cssSeen = new Map();
for (const f of cssFiles) {
  const css = read(f).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')); // keep line numbers
  let media = '';
  let depth = 0;
  for (const m of css.matchAll(/([^{}]+)\{|\}/g)) {
    if (m[0] === '}') { depth--; if (depth === 0) media = ''; continue; }
    const sel = m[1].trim().replace(/\s+/g, ' ');
    depth++;
    if (sel.startsWith('@media') || sel.startsWith('@supports')) { media = sel; continue; }
    if (sel.startsWith('@')) continue;
    // A selector standing alone in two rules is a duplicate (or two components sharing a name).
    // A group rule (`input, select, textarea`) plus one member's own extras is normal CSS.
    const list = sel.split(',').map((s) => s.trim());
    if (list.length > 1) continue;
    const key = `${media}|${sel}`;
    const where = `${relApp(f)}:${css.slice(0, m.index + m[0].search(/\S/)).split('\n').length}`;
    if (cssSeen.has(key) && !CFG.allowDuplicateSelectors.includes(sel)) fail('css-duplicate', `selector "${sel}"${media ? ` in ${media}` : ''} has two rules: ${cssSeen.get(key)} and ${where} – merge them (or rename if they are different components)`);
    else cssSeen.set(key, where);
  }
}
const linked = [...read(path.join(APP, 'index.html')).matchAll(/href="(css\/[^"]+)"/g)].map((m) => m[1]);
for (const f of cssFiles) if (!linked.includes(relApp(f)) && !read(path.join(APP, 'book.html')).includes(relApp(f))) fail('css-unlinked', `${relApp(f)} is not linked from index.html`);

// 7. service worker precache = every app file; version kept in one place
const swPath = path.join(APP, 'sw.js');
let sw = read(swPath);
const shipped = [...jsFiles, ...walk(path.join(APP, 'js', 'vendor'), '.js'), ...cssFiles].map(relApp).sort();
const assetsBlock = sw.match(/const ASSETS = \[([\s\S]*?)\];/);
const listedAll = [...assetsBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const listed = listedAll.filter((f) => /^(js|css)\//.test(f));
const dupes = listedAll.filter((f, i) => listedAll.indexOf(f) !== i);
const missing = shipped.filter((f) => !listed.includes(f));
const stale = listed.filter((f) => !shipped.includes(f));
if (missing.length || stale.length || dupes.length) {
  if (FIX) {
    const keep = [...new Set(listedAll.filter((f) => !/^(js|css)\//.test(f)))]; // pages, manifest, icons
    const items = [...keep, ...shipped].map((f) => `'${f}',`);
    const lines = []; let cur = ' ';
    for (const it of items) { if (cur.length + it.length + 1 > 118) { lines.push(cur); cur = ' '; } cur += ' ' + it; }
    lines.push(cur);
    sw = sw.replace(assetsBlock[0], `const ASSETS = [\n${lines.join('\n')}\n];`);
    fs.writeFileSync(swPath, sw);
    console.log('fixed: sw.js precache list');
  } else fail('precache', `sw.js ASSETS ${[missing.length && `misses ${missing.join(', ')}`, stale.length && `lists deleted ${stale.join(', ')}`, dupes.length && `lists ${dupes.join(', ')} twice (cache.addAll fails on duplicates)`].filter(Boolean).join('; ')} – run: node tools/check.js --fix`);
}
const swVersion = (sw.match(/VERSION = '[\w-]*?v([\d.]+)'/) || [])[1];
const appVersionFile = path.join(APP, CFG.appVersionFile);
const appVersion = (read(appVersionFile).match(/APP_VERSION = '([\d.]+)'/) || [])[1];
if (swVersion !== appVersion) fail('version', `sw.js VERSION (${swVersion}) and APP_VERSION (${appVersion}) differ – run: node tools/bump.js`);
if (STAGED) {
  const staged = execSync('git diff --cached --name-only', { cwd: REPO }).toString().split('\n').filter((f) => f.startsWith(CFG.appDir + '/') && !f.endsWith('.md'));
  const bumped = execSync(`git diff --cached -U0 -- ${CFG.appDir}/sw.js`, { cwd: REPO }).toString().includes('VERSION =');
  if (staged.length && !bumped) fail('version', `app files changed (${staged.length}) but the version was not bumped – installed apps would not update. Run: node tools/bump.js && git add -A`);
}

// 8. Content-Security-Policy allows exactly the inline scripts we ship – in every hosting config (Firebase, Vercel)
const hashes = [];
for (const html of walk(APP, '.html')) for (const m of read(html).matchAll(/<script>([\s\S]*?)<\/script>/g)) hashes.push(`'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
const scriptSrc = `script-src 'self'${hashes.length ? ' ' + hashes.sort().join(' ') : ''}`;
for (const name of ['firebase.json', 'vercel.json']) {
  const file = path.join(REPO, name);
  if (!fs.existsSync(file)) continue;
  const text = read(file);
  const current = (text.match(/Content-Security-Policy"[^}]*?script-src [^;"]+/) || [''])[0];
  const inCsp = current.match(/'sha256-[^']+'/g) || [];
  if (!current) fail('csp', `${name} has no Content-Security-Policy header with script-src`);
  else if (inCsp.sort().join() !== hashes.join()) {
    if (FIX) {
      fs.writeFileSync(file, text.replace(current, current.replace(/script-src [^;"]+$/, scriptSrc)));
      console.log(`fixed: CSP script hashes in ${name}`);
    } else fail('csp', `${name}: inline <script> hashes changed – the browser would block them. Run: node tools/check.js --fix`);
  }
}

// 9. GitHub Pages (this repo is a github.io site) publishes only what is meant to be public there
const pagesCfg = path.join(REPO, '_config.yml');
if (fs.existsSync(pagesCfg)) {
  const excluded = [...read(pagesCfg).matchAll(/^\s*-\s*(\S+)\s*$/gm)].map((m) => m[1].replace(/\/$/, ''));
  const publish = CFG.pagesPublish || [];
  for (const name of fs.readdirSync(REPO)) {
    if (name.startsWith('.') || name.startsWith('_') || publish.includes(name) || excluded.includes(name)) continue;
    fail('pages', `"${name}" at the repo root would be published on GitHub Pages – add it to the exclude list in _config.yml`);
  }
}

// ---------------------------------------------------------------- report
for (const w of warnings) console.log('⚠️  ' + w);
if (problems.length) {
  console.log(problems.map((p) => '❌ ' + p).join('\n'));
  console.log(`\n${problems.length} problem(s). See docs/ARCHITECTURE.md for where code belongs.`);
  process.exit(1);
}
console.log(`✓ checks passed: ${mods.length} modules, ${Object.keys(defs).length} names defined once, layers clean, no clones ≥ ${MIN} tokens, ${inline} inline styles, precache + CSP in sync`);
