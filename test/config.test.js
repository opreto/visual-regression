'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');

function withTempConfig(body, cfgSource) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-cfg-'));
  const file = path.join(dir, 'visual-regression.config.js');
  fs.writeFileSync(file, cfgSource);
  try {
    body(dir, file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('loadConfig: applies defaults and merges project values', () => {
  withTempConfig((dir, file) => {
    const cfg = loadConfig({ configPath: file });
    assert.equal(cfg.diffThresholdPct, 0.2, 'default carried through');
    assert.equal(cfg.minBaselinePages, 5, 'override wins');
    assert.equal(cfg.defaultBranch, 'main');
    assert.equal(cfg.baselineName, 'visual-baseline', 'default');
  }, 'module.exports = { minBaselinePages: 5, defaultBranch: "main" };');
});

test('loadConfig: internalHosts always include local hosts plus project hosts', () => {
  withTempConfig((dir, file) => {
    const cfg = loadConfig({ configPath: file });
    assert.ok(cfg.internalHosts.has('localhost'));
    assert.ok(cfg.internalHosts.has('127.0.0.1'));
    assert.ok(cfg.internalHosts.has('www.example.com'));
  }, 'module.exports = { internalHosts: ["www.example.com"] };');
});

test('loadConfig: derived paths are rooted at the config directory', () => {
  withTempConfig((dir, file) => {
    const cfg = loadConfig({ configPath: file });
    assert.equal(cfg.outputDir, path.join(dir, 'output'));
    assert.equal(cfg.reportPath, path.join(dir, 'output', 'report.json'));
    assert.equal(cfg.shotsDir, path.join(dir, 'output', 'shots'));
    assert.equal(cfg.siteDir, path.resolve(dir, 'build'));
    assert.equal(cfg.allowedMissingPath, path.join(dir, 'allowed-missing.txt'));
  }, 'module.exports = { siteDir: "build" };');
});

test('loadConfig: siteDir positional override wins', () => {
  withTempConfig((dir, file) => {
    const cfg = loadConfig({ configPath: file, siteDirOverride: '/tmp/elsewhere' });
    assert.equal(cfg.siteDir, '/tmp/elsewhere');
  }, 'module.exports = { siteDir: "build" };');
});

test('loadConfig: missing config throws a clear error', () => {
  assert.throws(
    () => loadConfig({ configPath: '/nonexistent/visual-regression.config.js' }),
    /config not found/,
  );
});
