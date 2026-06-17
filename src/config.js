// Loads the project's visual-regression.config.js, applies defaults, and
// computes the derived paths the core modules consume. Everything site-specific
// (output dir, hosts, mask selectors, sampling rules, thresholds, provider)
// lives in the project config so the package itself stays generic.

const fs = require('fs');
const path = require('path');

// Hosts that always count as "internal" for link checking — the local dev/CI
// server plus loopback. Project config adds the production host(s) on top.
const LOCAL_HOSTS = [
  'localhost',
  'localhost:4000',
  '127.0.0.1',
  '0.0.0.0',
  '0.0.0.0:4000',
];

const DEFAULT_VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 834, height: 1112 },
  { name: 'mobile', width: 390, height: 844 },
];

const DEFAULTS = {
  siteDir: '_site',
  outputDir: 'output',
  internalHosts: [],
  viewports: DEFAULT_VIEWPORTS,
  maskSelectors: [],
  // Capture-list shaping.
  ignorePaths: ['/404.html', '/404/'],
  extraPaths: [],
  // Each rule thins a templated set of pages down to `sample` representatives.
  //   { match: '^/blog/[^/]+/$', exclude: ['authors', ...], sample: 3 }
  sampleCollections: [],
  // Diff sensitivity.
  diffThresholdPct: 0.2,
  pixelmatchThreshold: 0.1,
  networkIdleTimeoutMs: 5000,
  // Guards / limits.
  minBaselinePages: 20,
  maxCommentRows: 40,
  // Behaviour.
  allowedMissingFile: 'allowed-missing.txt',
  defaultBranch: 'master',
  baselineName: 'visual-baseline',
  provider: 'auto', // 'gitlab' | 'github' | 'auto'
};

function safeHost(url) {
  try {
    return new URL(url).host;
  } catch (_) {
    return null;
  }
}

// Find the config file: explicit path, else visual-regression.config.{js,cjs} in cwd.
function findConfigPath(explicit) {
  if (explicit) {
    const p = path.resolve(explicit);
    if (!fs.existsSync(p)) throw new Error(`config not found: ${p}`);
    return p;
  }
  for (const name of ['visual-regression.config.js', 'visual-regression.config.cjs']) {
    const p = path.resolve(process.cwd(), name);
    if (fs.existsSync(p)) return p;
  }
  throw new Error(
    'no visual-regression.config.js found in ' +
      process.cwd() +
      ' (pass --config <path> to point elsewhere)',
  );
}

// Load + normalise the config. siteDirOverride comes from a CLI positional arg.
function loadConfig({ configPath, siteDirOverride } = {}) {
  const file = findConfigPath(configPath);
  const dir = path.dirname(file);
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const raw = require(file);
  const cfg = { ...DEFAULTS, ...raw };

  // Resolve paths relative to the config file's directory.
  const resolveDir = (p) => path.resolve(dir, p);
  const siteDir = path.resolve(
    siteDirOverride || process.env.SITE_DIR || resolveDir(cfg.siteDir),
  );
  const outputDir = resolveDir(cfg.outputDir);
  const allowedMissingPath = resolveDir(cfg.allowedMissingFile);

  const internalHosts = new Set(
    [
      ...LOCAL_HOSTS,
      ...cfg.internalHosts,
      ...(process.env.SITE_URL ? [safeHost(process.env.SITE_URL)] : []),
    ].filter(Boolean),
  );

  const shotsDir = path.join(outputDir, 'shots');
  const baselineDir = path.join(outputDir, 'baseline');
  const diffDir = path.join(outputDir, 'diff');

  return {
    ...cfg,
    configFile: file,
    configDir: dir,
    siteDir,
    outputDir,
    internalHosts,
    allowedMissingPath,
    // Derived output paths (replaces the old hard-coded constants).
    shotsDir,
    baselineDir,
    diffDir,
    reportPath: path.join(outputDir, 'report.json'),
    linksPath: path.join(outputDir, 'links.json'),
    shotFailuresPath: path.join(outputDir, 'shot-failures.json'),
    inventoryPath: path.join(outputDir, 'inventory.json'),
    baselineInventoryPath: path.join(baselineDir, 'inventory.json'),
    baselineShotsDir: path.join(baselineDir, 'shots'),
  };
}

module.exports = { loadConfig, DEFAULTS, DEFAULT_VIEWPORTS, LOCAL_HOSTS };
