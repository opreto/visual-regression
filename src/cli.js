#!/usr/bin/env node
// visual-regression — cross-platform visual + link integration tests.
//
// Usage:
//   visual-regression <command> [siteDir] [--config <path>]
//
// Commands:
//   links     internal link + anchor check         -> output/links.json   (exit 1 on broken)
//   shots     capture screenshots at each viewport -> output/shots/, shot-failures.json
//   compare   diff vs baseline + page inventory    -> output/report.json
//   comment   post/update the PR/MR comment        (no-op without a host/open PR)
//   baseline  publish current shots as the baseline (run on the default branch)
//   enforce   the authoritative pass/fail gate     (exit 1 on links/missing/render failures)
//
// `siteDir` (positional) overrides config.siteDir; SITE_DIR env does too.

const { loadConfig } = require('./config');
const { selectProvider } = require('./providers');

const COMMANDS = ['links', 'shots', 'compare', 'comment', 'baseline', 'enforce'];

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args.shift();
  let configPath;
  let siteDirOverride;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--config' || a === '-c') {
      configPath = args[i + 1];
      i += 1;
    } else if (a.startsWith('--config=')) {
      configPath = a.slice('--config='.length);
    } else if (!a.startsWith('-')) {
      siteDirOverride = a; // first positional is the site dir
    }
  }
  return { command, configPath, siteDirOverride };
}

async function main() {
  const { command, configPath, siteDirOverride } = parseArgs(process.argv);

  if (!command || command === '--help' || command === '-h') {
    console.log('usage: visual-regression <links|shots|compare|comment|baseline|enforce> [siteDir] [--config <path>]');
    process.exit(command ? 0 : 1);
  }
  if (!COMMANDS.includes(command)) {
    console.error(`unknown command: ${command}\nexpected one of: ${COMMANDS.join(', ')}`);
    process.exit(1);
  }

  const cfg = loadConfig({ configPath, siteDirOverride });
  const provider = selectProvider(cfg);

  let exitCode = 0;
  switch (command) {
    case 'links':
      exitCode = require('./core/links').run(cfg);
      break;
    case 'shots':
      exitCode = await require('./core/screenshot').run(cfg);
      break;
    case 'compare':
      exitCode = await require('./core/compare').run(cfg, provider);
      break;
    case 'comment':
      if (provider.name === 'none') {
        console.log('[comment] no CI provider detected — skipping');
      } else if (!provider.canComment()) {
        console.warn(`[comment] ${provider.name} cannot post (missing token) — skipping`);
      } else {
        exitCode = await require('./core/report').run(cfg, provider);
      }
      break;
    case 'baseline':
      exitCode = await require('./core/baseline').run(cfg, provider);
      break;
    case 'enforce':
      exitCode = require('./core/enforce').run(cfg);
      break;
    default:
      exitCode = 1;
  }
  process.exit(exitCode || 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
