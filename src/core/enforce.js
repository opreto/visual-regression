// Single authoritative gate, run AFTER the PR/MR comment is posted so failures
// are always reported first. Every preceding step in CI is best-effort; this is
// the one that decides pass/fail.
//
// Fails (exit 1) on any of:
//   - link check missing/errored, or broken internal links   (links.json)
//   - the visual report is missing/unparseable               (report.json)
//   - pages that stopped being generated                     (report.missingPages)
//   - pages that failed to render                            (shot-failures.json)

const fs = require('fs');
const path = require('path');

function read(p) {
  try {
    return { ok: true, data: JSON.parse(fs.readFileSync(p, 'utf8')) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function run(cfg) {
  const { linksPath, reportPath, shotFailuresPath, allowedMissingPath } = cfg;
  let failed = false;
  const fail = (msg) => {
    console.error(`[enforce] ❌ ${msg}`);
    failed = true;
  };
  const pass = (msg) => console.log(`[enforce] ✅ ${msg}`);

  // --- Links ---
  const links = read(linksPath);
  if (!links.ok) {
    fail(`link report missing/unreadable (${links.error}) — links step did not complete`);
  } else if (links.data.error) {
    fail(`link check errored: ${links.data.error}`);
  } else if ((links.data.brokenCount || 0) > 0) {
    fail(`${links.data.brokenCount} broken internal link(s) — see report above`);
  } else {
    pass(`links OK (${links.data.checked} checked)`);
  }

  // --- Visual report (also carries missing-page detection) ---
  const report = read(reportPath);
  if (!report.ok) {
    fail(`visual report missing/unreadable (${report.error}) — compare step did not complete`);
  } else {
    const missing = report.data.missingPages || [];
    if (missing.length) {
      fail(`${missing.length} page(s) no longer generated:`);
      missing.forEach((p) => console.error(`        ${p}`));
      console.error(
        `[enforce]   If intentional, add the path(s) to ${path.basename(allowedMissingPath)}`,
      );
    } else if (!report.data.firstRun) {
      pass('no pages disappeared');
    }
  }

  // --- Render failures ---
  const shots = read(shotFailuresPath);
  if (shots.ok && (shots.data.failures || []).length) {
    const f = shots.data.failures;
    fail(`${f.length} page/viewport(s) failed to render:`);
    f.slice(0, 30).forEach((x) => console.error(`        ${x.viewport} ${x.path} — ${x.error}`));
    if (f.length > 30) console.error(`[enforce]   …and ${f.length - 30} more`);
  } else if (shots.ok) {
    pass('all pages rendered');
  }
  // If shot-failures.json is absent we don't fail on it — the shots step may
  // have been skipped (e.g. link-only local run). Links + report are the gates.

  return failed ? 1 : 0;
}

module.exports = { run };
