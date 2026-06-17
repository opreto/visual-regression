// Posts (or updates) the visual-regression report as a comment on the PR/MR.
//
// Host-neutral: it asks the provider to resolve the PR, publish images (each
// host uses its own mechanism — see providers/), and create/update the comment.
// Idempotent via a hidden marker so re-pushing a branch updates one comment.

const fs = require('fs');
const path = require('path');

const MARKER = '<!-- visual-regression-report -->';
const THUMB_W = 240;

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

// file -> "/services/x/" for display (reverse of slugify; we kept the slug).
function fileToLabel(file) {
  const slug = file.replace(/\.png$/, '');
  if (slug === 'home') return '/';
  return '/' + slug.replace(/__/g, '/') + '/';
}

// Build the list of images the comment needs, so the provider can publish them
// all in one batch. Each entry: { localPath, name }.
function collectImages(cfg, report) {
  const { baselineShotsDir, shotsDir, diffDir, maxCommentRows, viewports } = cfg;
  const out = [];
  const add = (localPath, name) => {
    if (fs.existsSync(localPath)) out.push({ localPath, name });
  };

  const changed = (report.changed || []).slice(0, maxCommentRows);
  for (const c of changed) {
    add(path.join(baselineShotsDir, c.viewport, c.file), `before-${c.viewport}-${c.file}`);
    add(path.join(shotsDir, c.viewport, c.file), `after-${c.viewport}-${c.file}`);
    add(path.join(diffDir, c.viewport, c.file), `diff-${c.viewport}-${c.file}`);
  }

  // New pages: one row per file, a column per viewport.
  const added = report.new || [];
  const byFile = new Map();
  for (const a of added) {
    if (!byFile.has(a.file)) byFile.set(a.file, new Set());
    byFile.get(a.file).add(a.viewport);
  }
  const files = [...byFile.keys()].sort().slice(0, maxCommentRows);
  for (const file of files) {
    for (const v of viewports) {
      if (byFile.get(file).has(v.name)) {
        add(path.join(shotsDir, v.name, file), `new-${v.name}-${file}`);
      }
    }
  }
  return out;
}

// Render an image cell from the published-URL map.
function imgCell(localPath, urls, link = true) {
  if (!fs.existsSync(localPath)) return '—';
  const url = urls.get(localPath);
  if (!url) return '⚠️'; // existed but failed to publish
  const img = `<img src="${url}" width="${THUMB_W}">`;
  return link ? `<a href="${url}">${img}</a>` : img;
}

function pagesSection(report, allowedMissingName) {
  const missing = report.missingPages || [];
  const allowed = report.allowedMissing || [];
  const out = [];
  if (missing.length) {
    const list = missing.map((p) => `  - \`${p}\``).join('\n');
    out.push(`❌ **${missing.length} page(s) no longer generated — pipeline failed**`);
    out.push(list);
    out.push(`  _If intentional, add the path(s) to \`${allowedMissingName}\`._`);
  } else if (!report.firstRun) {
    out.push('✅ **Pages:** all expected pages still generated');
  }
  if (allowed.length) {
    out.push(`ℹ️ Acknowledged removals: ${allowed.map((p) => `\`${p}\``).join(', ')}`);
  }
  return out.join('\n') + (out.length ? '\n' : '');
}

function renderSection(shotFailures) {
  const failures = (shotFailures && shotFailures.failures) || [];
  if (!failures.length) return '';
  const lines = failures
    .slice(0, 15)
    .map((f) => `  - \`${f.path}\` (${f.viewport}) — ${f.error}`)
    .join('\n');
  const more = failures.length > 15 ? `\n  - …and ${failures.length - 15} more` : '';
  return `❌ **${failures.length} page(s) failed to render — pipeline failed**\n${lines}${more}\n`;
}

function linkSection(links) {
  if (!links) return '';
  if (links.brokenCount === 0) {
    return `✅ **Internal links:** all ${links.checked} OK\n`;
  }
  const lines = links.broken
    .slice(0, 20)
    .map((b) => `  - \`${b.source}\` → \`${b.target}\` (${b.reason})`)
    .join('\n');
  const more = links.brokenCount > 20 ? `\n  - …and ${links.brokenCount - 20} more` : '';
  return `❌ **Internal links: ${links.brokenCount} broken — pipeline failed**\n${lines}${more}\n`;
}

function newPagesTable(cfg, added, urls) {
  if (!added.length) return '';
  const { shotsDir, maxCommentRows, viewports } = cfg;
  const byFile = new Map();
  for (const a of added) {
    if (!byFile.has(a.file)) byFile.set(a.file, new Set());
    byFile.get(a.file).add(a.viewport);
  }
  const files = [...byFile.keys()].sort();
  const shown = files.slice(0, maxCommentRows);
  const cols = viewports.map((v) => v.name);

  const lines = [];
  lines.push('<details open><summary>🆕 New pages (rendered)</summary>', '');
  lines.push(`| Page | ${cols.map((c) => c[0].toUpperCase() + c.slice(1)).join(' | ')} |`);
  lines.push(`|------|${cols.map(() => '------').join('|')}|`);
  for (const file of shown) {
    const vps = byFile.get(file);
    const cells = cols.map((c) =>
      vps.has(c) ? imgCell(path.join(shotsDir, c, file), urls) : '—',
    );
    lines.push(`| \`${fileToLabel(file)}\` | ${cells.join(' | ')} |`);
  }
  if (files.length > shown.length) {
    lines.push('', `_…and ${files.length - shown.length} more new pages — see job artifacts._`);
  }
  lines.push('', '</details>');
  return lines.join('\n');
}

function buildBody(cfg, provider, report, links, shotFailures, urls) {
  const ctx = provider.context();
  const lines = [MARKER];

  const changed = report.changed || [];
  const added = report.new || [];
  const removed = report.removed || [];

  lines.push(
    report.firstRun
      ? '## 🖼️ Visual baseline — first run'
      : `## 🖼️ Visual diff vs \`${ctx.defaultBranch}\``,
  );
  lines.push(
    report.firstRun
      ? `No baseline existed yet; captured ${added.length} page/viewport shots to seed it.`
      : `**${changed.length}** changed · **${added.length}** new · **${removed.length}** removed across ${cfg.viewports.map((v) => v.name).join('/')}.`,
    '',
  );

  lines.push(pagesSection(report, path.basename(cfg.allowedMissingPath)));
  lines.push(renderSection(shotFailures));
  lines.push(linkSection(links));

  if (!report.firstRun && changed.length) {
    lines.push('<details open><summary>Changed pages</summary>', '');
    lines.push('| Page | Viewport | Δ | Before | After | Diff |');
    lines.push('|------|----------|---|--------|-------|------|');
    const rows = changed.slice(0, cfg.maxCommentRows);
    for (const c of rows) {
      const before = imgCell(path.join(cfg.baselineShotsDir, c.viewport, c.file), urls);
      const after = imgCell(path.join(cfg.shotsDir, c.viewport, c.file), urls);
      const diff = imgCell(path.join(cfg.diffDir, c.viewport, c.file), urls);
      const delta = c.dimsChanged ? `${c.pct}% ⚠️size` : `${c.pct}%`;
      lines.push(
        `| \`${fileToLabel(c.file)}\` | ${c.viewport} | ${delta} | ${before} | ${after} | ${diff} |`,
      );
    }
    if (changed.length > rows.length) {
      lines.push('', `_…and ${changed.length - rows.length} more changed shots — see job artifacts for the full set._`);
    }
    lines.push('', '</details>');
  }

  if (added.length) lines.push('', newPagesTable(cfg, added, urls));
  if (removed.length) {
    const list = removed
      .slice(0, 30)
      .map((r) => `\`${fileToLabel(r.file)}\` (${r.viewport})`)
      .join(', ');
    lines.push('', `**🗑️ Removed pages:** ${list}`);
  }

  if (ctx.runUrl) {
    lines.push('', `<sub>[pipeline](${ctx.runUrl}) · full screenshots in job artifacts</sub>`);
  }
  return lines.join('\n');
}

async function run(cfg, provider) {
  const ctx = provider.context();
  const term = provider.prTerm || 'PR';

  // Be resilient: if compare didn't produce a report, still post what we have.
  const report =
    readJson(cfg.reportPath, null) || {
      firstRun: false,
      changed: [],
      new: [],
      removed: [],
      missingPages: [],
      allowedMissing: [],
      incomplete: true,
    };
  const links = readJson(cfg.linksPath, null);
  const shotFailures = readJson(cfg.shotFailuresPath, null);

  // Resolve the PR/MR.
  let prNumber = ctx.prNumber;
  if (!prNumber) {
    const pr = await provider.findOpenPr(ctx.branch);
    if (!pr) {
      console.log(`[comment] no open ${term} for branch ${ctx.branch} — skipping comment`);
      return 0;
    }
    prNumber = pr.number;
  }
  console.log(`[comment] posting to ${term} #${prNumber}`);

  // Publish all images in one batch, then build the body from the URL map.
  const wanted = collectImages(cfg, report);
  let urls = new Map();
  if (wanted.length) {
    try {
      urls = await provider.publishImages(wanted, { prNumber });
    } catch (err) {
      console.warn(`[comment] image publish failed (${err.message}) — posting text-only`);
    }
  }

  const body = buildBody(cfg, provider, report, links, shotFailures, urls);

  const comments = await provider.listComments(prNumber);
  const existing = comments.find((n) => typeof n.body === 'string' && n.body.includes(MARKER));
  if (existing) {
    await provider.updateComment(prNumber, existing.id, body);
    console.log(`[comment] updated comment ${existing.id}`);
  } else {
    const created = await provider.createComment(prNumber, body);
    console.log(`[comment] created comment ${created.id}`);
  }
  return 0;
}

module.exports = { run, buildBody, collectImages, MARKER };
