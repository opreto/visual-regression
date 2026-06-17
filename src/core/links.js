// Internal link checker for the built site.
//
// Crawls every HTML file, extracts href/src targets, and verifies that each
// internal link resolves to a real file (honoring pretty permalinks) and that
// in-page #anchors point at an existing id/name. External hosts are skipped.
//
// Writes <output>/links.json and returns exit code 1 when any internal link is
// broken (the CLI propagates it to the process).

const fs = require('fs');
const path = require('path');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && full.endsWith('.html')) out.push(full);
  }
  return out;
}

// Pull href/src values out of a chunk of HTML. <script>/<style> bodies are
// stripped first so client-side template strings don't get mistaken for links.
function extractTargets(html) {
  const cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const targets = [];
  const re = /\b(?:href|src)\s*=\s*("([^"]*)"|'([^']*)')/gi;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const val = (m[2] !== undefined ? m[2] : m[3]).trim();
    // Skip unrendered template placeholders (Liquid {{}}, JS ${}, handlebars {}).
    if (!val || /[{}]/.test(val) || val.includes('${')) continue;
    targets.push(val);
  }
  return targets;
}

// Cache of id/name anchors present in each file so we only parse it once.
const anchorCache = new Map();
function anchorsFor(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  let set = new Set();
  try {
    const html = fs.readFileSync(file, 'utf8');
    for (const m of html.matchAll(/\b(?:id|name)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
      const v = (m[2] !== undefined ? m[2] : m[3]).trim();
      if (v) set.add(v);
    }
  } catch (_) {
    /* unreadable -> empty */
  }
  anchorCache.set(file, set);
  return set;
}

// Classify a raw link value relative to the file it appears in.
function classify(raw, fileDirRel, internalHosts) {
  const val = raw.trim();
  if (!val || val.startsWith('#')) {
    return { kind: val.startsWith('#') ? 'anchor-self' : 'skip', hash: val.slice(1) };
  }
  // Any explicit URL scheme that isn't http(s) is not a site-internal link:
  // mailto:, tel:, javascript:, data:, plus custom/app schemes like meetiq://,
  // intent://, etc. (Protocol-relative //host starts with '/', handled below.)
  const scheme = val.match(/^([a-z][a-z0-9+.-]*):/i);
  if (scheme && !/^https?$/i.test(scheme[1]) && !val.startsWith('//')) {
    return { kind: 'skip' };
  }

  let host = null;
  let pathname = val;
  let hash = '';

  if (/^https?:\/\//i.test(val) || val.startsWith('//')) {
    let u;
    try {
      u = new URL(val.startsWith('//') ? `https:${val}` : val);
    } catch (_) {
      return { kind: 'skip' };
    }
    host = u.host;
    pathname = u.pathname;
    hash = u.hash.slice(1);
    if (!internalHosts.has(host)) return { kind: 'external', host };
  } else {
    // Relative or root-relative. Split off query + hash.
    const hashIdx = val.indexOf('#');
    if (hashIdx >= 0) {
      hash = val.slice(hashIdx + 1);
      pathname = val.slice(0, hashIdx);
    }
    const qIdx = pathname.indexOf('?');
    if (qIdx >= 0) pathname = pathname.slice(0, qIdx);

    if (pathname === '') {
      return { kind: hash ? 'anchor-self' : 'skip', hash };
    }
    if (!pathname.startsWith('/')) {
      pathname = path.posix.normalize(path.posix.join(fileDirRel, pathname));
    }
  }

  pathname = pathname.split('?')[0];
  return { kind: 'internal', path: pathname, hash };
}

// Resolve an internal site path to a real file on disk, or null.
function resolveSitePath(siteDir, p) {
  const clean = decodeURIComponent(p);
  const full = path.join(siteDir, clean);
  const candidates = clean.endsWith('/')
    ? [path.join(full, 'index.html')]
    : [full, path.join(full, 'index.html'), `${full}.html`];
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isFile()) return c;
    } catch (_) {
      /* keep trying */
    }
  }
  return null;
}

function record(broken, seen, source, target, reason) {
  const key = `${source}|${target}|${reason}`;
  if (seen.has(key)) return;
  seen.add(key);
  broken.push({ source, target, reason });
}

function scan(cfg) {
  const { siteDir, internalHosts, linksPath, outputDir } = cfg;
  const files = walk(siteDir);
  console.log(`[links] scanning ${files.length} html files in ${siteDir}`);

  const broken = [];
  const seen = new Set();
  let checked = 0;

  for (const file of files) {
    const relFile = '/' + path.relative(siteDir, file).split(path.sep).join('/');
    const fileDirRel = path.posix.dirname(relFile);
    let html;
    try {
      html = fs.readFileSync(file, 'utf8');
    } catch (err) {
      record(broken, seen, relFile, relFile, `unreadable file: ${err.message}`);
      continue;
    }

    for (const raw of extractTargets(html)) {
      const c = classify(raw, fileDirRel, internalHosts);
      if (c.kind === 'skip' || c.kind === 'external') continue;
      checked += 1;

      if (c.kind === 'anchor-self') {
        if (c.hash && !anchorsFor(file).has(c.hash)) {
          record(broken, seen, relFile, raw, `missing anchor #${c.hash}`);
        }
        continue;
      }

      const target = resolveSitePath(siteDir, c.path);
      if (!target) {
        record(broken, seen, relFile, raw, `target not found: ${c.path}`);
        continue;
      }
      if (c.hash && target.endsWith('.html')) {
        if (!anchorsFor(target).has(c.hash)) {
          record(broken, seen, relFile, raw, `missing anchor #${c.hash} in ${c.path}`);
        }
      }
    }
  }

  fs.mkdirSync(outputDir, { recursive: true });
  const report = { checked, files: files.length, brokenCount: broken.length, broken };
  fs.writeFileSync(linksPath, JSON.stringify(report, null, 2));

  if (broken.length) {
    console.error(`[links] ${broken.length} broken internal link(s):`);
    for (const b of broken.slice(0, 100)) {
      console.error(`  ${b.source}  ->  ${b.target}  (${b.reason})`);
    }
    if (broken.length > 100) console.error(`  ...and ${broken.length - 100} more`);
    return 1;
  }
  console.log(`[links] OK — checked ${checked} internal links, 0 broken`);
  return 0;
}

// Always leave a links.json behind, even on an unexpected crash, so the gate
// (enforce) can report a clear "link check errored" instead of "file missing".
function run(cfg) {
  if (!fs.existsSync(cfg.siteDir)) {
    console.error(`[links] site dir not found: ${cfg.siteDir}`);
    return 1;
  }
  try {
    return scan(cfg);
  } catch (err) {
    console.error(`[links] check failed: ${err.message}`);
    try {
      fs.mkdirSync(cfg.outputDir, { recursive: true });
      fs.writeFileSync(
        cfg.linksPath,
        JSON.stringify({ error: err.message, brokenCount: 0, broken: [] }, null, 2),
      );
    } catch (_) {
      /* best effort */
    }
    return 1;
  }
}

module.exports = { run, classify, extractTargets, resolveSitePath };
