// Publishes the current screenshots + page inventory as the new baseline (via
// the provider). Runs on the default branch after a merge, so every PR/MR diffs
// against the latest production-bound visuals and page set.

const fs = require('fs');
const path = require('path');
const { tarEntries } = require('./archive');
const { buildInventory } = require('./inventory');

async function run(cfg, provider) {
  const { shotsDir, inventoryPath, outputDir, minBaselinePages, siteDir } = cfg;

  if (!fs.existsSync(shotsDir) || fs.readdirSync(shotsDir).length === 0) {
    throw new Error(`no screenshots found at ${shotsDir} — run the shots step first`);
  }

  // Snapshot the full set of generated pages so PRs can detect pages that
  // disappear (e.g. broken pagination dropping /blog/page2/).
  const inventory = buildInventory(siteDir);
  // Don't seed the baseline from an incomplete build — otherwise every future
  // PR diffs against a broken reference and can't detect the missing pages.
  if (inventory.length < minBaselinePages) {
    throw new Error(
      `only ${inventory.length} pages found (< ${minBaselinePages}) — refusing to publish a ` +
        'likely-incomplete baseline. If the site really is this small, lower minBaselinePages ' +
        'in visual-regression.config.js.',
    );
  }
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(inventoryPath, JSON.stringify(inventory, null, 2));
  console.log(`[baseline] inventoried ${inventory.length} pages`);

  // Package shots/ + inventory.json relative to the output dir, mirroring the
  // layout compare.js expects after extraction.
  const tarPath = path.join(outputDir, 'shots.tar.gz');
  const buffer = tarEntries(outputDir, ['shots', 'inventory.json'], tarPath);
  console.log(`[baseline] packaged ${(buffer.length / 1024 / 1024).toFixed(1)} MB`);
  await provider.uploadBaseline(buffer);
  console.log(`[baseline] published ${cfg.baselineName}`);
  return 0;
}

module.exports = { run };
