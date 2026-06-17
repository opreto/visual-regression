// Builds the inventory of every routable page the build produced.
//
// This is what catches pages that silently STOP being generated — e.g. when
// pagination breaks and /blog/page2/, /blog/page3/ ... disappear. Those have no
// "broken link" to detect (the nav linking to them vanishes too), so we instead
// diff the full page set against the default-branch baseline.

const fs = require('fs');
const path = require('path');

// Returns a sorted, deduped list of page URLs found under siteDir.
//   _site/index.html              -> '/'
//   dist/blog/page2/index.html    -> '/blog/page2/'
//   dist/404.html                 -> '/404.html'
function buildInventory(siteDir) {
  const root = path.resolve(siteDir);
  const pages = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && full.endsWith('.html')) {
        let rel = '/' + path.relative(root, full).split(path.sep).join('/');
        if (rel.endsWith('/index.html')) rel = rel.slice(0, -'index.html'.length);
        pages.push(rel);
      }
    }
  })(root);
  return [...new Set(pages)].sort();
}

module.exports = { buildInventory };
