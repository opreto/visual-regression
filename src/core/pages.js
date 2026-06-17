// Derives the list of page paths to screenshot from the BUILT FILESYSTEM
// (not a sitemap). Driving capture from the inventory is SSG-agnostic and, for
// Astro, captures pages a sitemap may deliberately exclude (e.g. /privacy/).
//
// Strategy: capture every routable HTML page, minus `ignorePaths`, with each
// `sampleCollections` rule thinning a templated set (e.g. blog posts that all
// share one layout) down to a few representatives.

const { buildInventory } = require('./inventory');

// Pure transform: shape a raw inventory into the capture list per the config.
// Separated from disk I/O so it's straightforward to unit-test.
//   cfg.ignorePaths       — paths never captured
//   cfg.extraPaths        — paths force-added (rare; e.g. not on disk as .html)
//   cfg.sampleCollections — [{ match, exclude?, sample }] templated-set thinning
function applyCapture(inventory, cfg) {
  const ignore = new Set(cfg.ignorePaths || []);
  let pages = inventory.filter((p) => !ignore.has(p));

  for (const rule of cfg.sampleCollections || []) {
    const re = new RegExp(rule.match);
    const exclude = new Set(rule.exclude || []);

    // A "member" of the collection: matches the rule and its discriminating
    // segment (capture group 1, if any) is not in `exclude` (excluded segments
    // are structural pages like /blog/authors/, kept in full).
    const isMember = (p) => {
      const m = re.exec(p);
      if (!m) return false;
      const seg = m[1];
      return !(seg && exclude.has(seg));
    };

    const members = pages.filter(isMember).sort();
    const keep = new Set(members.slice(0, rule.sample));
    pages = pages.filter((p) => !isMember(p) || keep.has(p));
  }

  const result = [...new Set([...pages, ...(cfg.extraPaths || [])])].filter(
    (p) => !ignore.has(p),
  );
  return result.sort();
}

// Returns the deduped, sorted list of paths to capture for a built site.
function getCapturePaths(siteDir, cfg) {
  return applyCapture(buildInventory(siteDir), cfg);
}

// Turns a path into a filesystem-safe slug used for screenshot filenames.
//   '/'                          -> 'home'
//   '/services/cloud-dev-ops/'   -> 'services__cloud-dev-ops'
function slugify(p) {
  const trimmed = p.replace(/^\/+|\/+$/g, '');
  if (!trimmed) return 'home';
  return trimmed.replace(/\//g, '__').replace(/[^a-zA-Z0-9_-]/g, '-');
}

module.exports = { getCapturePaths, applyCapture, slugify };
