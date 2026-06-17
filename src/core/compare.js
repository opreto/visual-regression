// Compares freshly captured screenshots against the baseline (pulled from the
// CI host via the provider), writes per-page diff images, and emits report.json
// describing what changed / is new / was removed / disappeared.
//
// Visual changes never fail here — they are reported. Broken links (links.js),
// disappeared pages, and render failures are what fail the pipeline (enforce.js).

const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const pixelmatch = require('pixelmatch');
const { untarBuffer } = require('./archive');
const { buildInventory } = require('./inventory');

function listPngs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.png'));
}

// Read the allowlist of intentionally-removed paths (one per line, '#' comments).
function readAllowedMissing(allowedMissingPath) {
  try {
    return new Set(
      fs
        .readFileSync(allowedMissingPath, 'utf8')
        .split('\n')
        .map((l) => l.replace(/#.*$/, '').trim())
        .filter(Boolean),
    );
  } catch (_) {
    return new Set();
  }
}

function readPng(file) {
  return PNG.sync.read(fs.readFileSync(file));
}

// Pad a PNG to width/height on a transparent canvas (top-left anchored).
function pad(png, width, height) {
  if (png.width === width && png.height === height) return png;
  const out = new PNG({ width, height });
  PNG.bitblt(png, out, 0, 0, png.width, png.height, 0, 0);
  return out;
}

async function run(cfg, provider) {
  const {
    viewports,
    shotsDir,
    baselineDir,
    baselineShotsDir,
    baselineInventoryPath,
    diffDir,
    reportPath,
    outputDir,
    diffThresholdPct,
    pixelmatchThreshold,
    allowedMissingPath,
    siteDir,
  } = cfg;

  // Pull baseline (null on the very first ever run, before the default branch
  // has published one).
  let firstRun = false;
  const buf = await provider.downloadBaseline();
  if (!buf) {
    firstRun = true;
    console.log('[compare] no baseline found — treating all pages as new');
  } else {
    fs.rmSync(baselineDir, { recursive: true, force: true });
    untarBuffer(buf, baselineDir);
    console.log('[compare] baseline downloaded and extracted');
  }

  const ctx = provider.context();
  const report = {
    firstRun,
    generatedFor: ctx.commitSha || 'local',
    changed: [],
    new: [],
    removed: [],
    unchanged: 0,
    missingPages: [],
    allowedMissing: [],
  };

  // ---- Missing-page detection: diff the full page inventory vs baseline. ----
  let baselinePages = null;
  if (!firstRun && fs.existsSync(baselineInventoryPath)) {
    try {
      baselinePages = JSON.parse(fs.readFileSync(baselineInventoryPath, 'utf8'));
    } catch (err) {
      console.warn(
        `[compare] baseline inventory unreadable (${err.message}) — skipping missing-page check`,
      );
    }
  }
  if (baselinePages) {
    const currentPages = new Set(buildInventory(siteDir));
    const allowed = readAllowedMissing(allowedMissingPath);
    for (const p of baselinePages) {
      if (currentPages.has(p)) continue;
      if (allowed.has(p)) report.allowedMissing.push(p);
      else report.missingPages.push(p);
    }
    report.missingPages.sort();
    if (report.missingPages.length) {
      console.error(`[compare] ${report.missingPages.length} page(s) no longer generated:`);
      report.missingPages.forEach((p) => console.error(`  ${p}`));
    }
  } else if (!firstRun && !fs.existsSync(baselineInventoryPath)) {
    console.warn('[compare] baseline has no inventory.json — skipping missing-page check');
  }

  for (const vp of viewports) {
    const curDir = path.join(shotsDir, vp.name);
    const baseDir = path.join(baselineShotsDir, vp.name);
    const vpDiffDir = path.join(diffDir, vp.name);

    const current = new Set(listPngs(curDir));
    const baseline = new Set(listPngs(baseDir));

    for (const f of baseline) {
      if (!current.has(f)) report.removed.push({ viewport: vp.name, file: f });
    }

    for (const f of current) {
      const curFile = path.join(curDir, f);
      const baseFile = path.join(baseDir, f);

      if (firstRun || !baseline.has(f)) {
        report.new.push({ viewport: vp.name, file: f });
        continue;
      }

      try {
        const curPng = readPng(curFile);
        const basePng = readPng(baseFile);
        const dimsChanged = curPng.width !== basePng.width || curPng.height !== basePng.height;

        const width = Math.max(curPng.width, basePng.width);
        const height = Math.max(curPng.height, basePng.height);
        const a = pad(basePng, width, height);
        const b = pad(curPng, width, height);
        const diff = new PNG({ width, height });

        const changedPixels = pixelmatch(a.data, b.data, diff.data, width, height, {
          threshold: pixelmatchThreshold,
          includeAA: false,
          alpha: 0.4,
        });
        const pct = (changedPixels / (width * height)) * 100;

        if (pct > diffThresholdPct || dimsChanged) {
          fs.mkdirSync(vpDiffDir, { recursive: true });
          fs.writeFileSync(path.join(vpDiffDir, f), PNG.sync.write(diff));
          report.changed.push({
            viewport: vp.name,
            file: f,
            pct: Number(pct.toFixed(2)),
            dimsChanged,
            baselineSize: `${basePng.width}x${basePng.height}`,
            currentSize: `${curPng.width}x${curPng.height}`,
          });
        } else {
          report.unchanged += 1;
        }
      } catch (err) {
        console.warn(`[compare] could not diff ${vp.name}/${f}: ${err.message}`);
        report.changed.push({ viewport: vp.name, file: f, pct: 0, error: err.message });
      }
    }
  }

  report.changed.sort((x, y) => y.pct - x.pct);
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(
    `[compare] changed=${report.changed.length} new=${report.new.length} removed=${report.removed.length} unchanged=${report.unchanged} missingPages=${report.missingPages.length}`,
  );
  return 0;
}

module.exports = { run };
